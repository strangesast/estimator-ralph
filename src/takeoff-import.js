/**
 * Takeoff data import module for ExcelEstimates.
 * Supports item-cost CSV and Construct Connect CSV formats.
 * Guides the estimator through: file upload → scope detection → confirmation → import.
 */

import { el, pageHeader, emptyState, formatCurrency } from './ui.js';
import {
  STORES,
  getAllRecords,
  getRecord,
  putRecord,
  deleteRecord,
  logAuditEvent,
  generateId,
  markNeedsRecalculation,
} from './db.js';

// ===== Types =====

/**
 * @typedef {Object} TakeoffFile
 * @property {string} id
 * @property {string} projectId
 * @property {string} scopeSelectionId
 * @property {string} filename
 * @property {'item-cost'|'construct-connect'} format
 * @property {number} rowCount
 * @property {string[]} warnings
 * @property {string} createdAt
 * @property {string} updatedAt
 */

/**
 * @typedef {Object} RecordPartition
 * @property {string} id
 * @property {string} projectId
 * @property {string} takeoffFileId
 * @property {string} scopeSelectionId
 * @property {string} scopeDefinitionId
 * @property {string} scopeName
 * @property {number} recordCount
 * @property {string} createdAt
 * @property {string} updatedAt
 */

/**
 * @typedef {Object} TakeoffRecord
 * @property {string} id
 * @property {string} projectId
 * @property {string} takeoffFileId
 * @property {string} partitionId
 * @property {string} scopeSelectionId
 * @property {Record<string, any>} data - Raw CSV field values
 * @property {string} createdAt
 * @property {string} updatedAt
 */

/**
 * @typedef {Object} ParsedRow
 * @property {Record<string, any>} data
 * @property {string[]} warnings
 * @property {string|null} detectedScope - Scope field value or suggested match
 */

/**
 * @typedef {Object} ScopeAssignment
 * @property {string} scopeSelectionId
 * @property {string} scopeDefinitionId
 * @property {string} scopeName
 * @property {number[]} rowIndices - Indices into the parsed rows array
 */

// ===== CSV Parser =====

/**
 * Parse a CSV string into an array of string arrays.
 * Handles quoted fields with embedded commas and newlines.
 * @param {string} csvString
 * @returns {string[][]}
 */
function parseCSV(csvString) {
  /** @type {string[][]} */
  const rows = [];
  let i = 0;
  const len = csvString.length;

  while (i < len) {
    /** @type {string[]} */
    const row = [];
    while (i < len) {
      let value = '';
      if (csvString[i] === '"') {
        i++;
        while (i < len) {
          if (csvString[i] === '"') {
            if (i + 1 < len && csvString[i + 1] === '"') {
              value += '"';
              i += 2;
            } else {
              i++;
              break;
            }
          } else {
            value += csvString[i];
            i++;
          }
        }
        if (i < len && csvString[i] === ',') {
          i++;
          row.push(value);
          continue;
        }
      } else {
        while (i < len && csvString[i] !== ',' && csvString[i] !== '\r' && csvString[i] !== '\n') {
          value += csvString[i];
          i++;
        }
        if (i < len && csvString[i] === ',') {
          i++;
          row.push(value);
          continue;
        }
      }
      row.push(value);
      break;
    }
    if (i < len && csvString[i] === '\r') i++;
    if (i < len && csvString[i] === '\n') i++;
    if (row.length > 0 && !(row.length === 1 && row[0] === '')) {
      rows.push(row);
    }
  }
  return rows;
}

/**
 * Normalize a header string for matching.
 * @param {string} header
 * @returns {string}
 */
function normalizeHeader(header) {
  return header.trim().toLowerCase().replace(/[\s_-]+/g, '_');
}

/**
 * Parse a numeric value from a string, handling currency symbols and commas.
 * @param {string} raw
 * @param {number} fallback
 * @returns {number}
 */
function parseNumber(raw, fallback = 0) {
  if (!raw || typeof raw !== 'string') return fallback;
  const cleaned = raw.replace(/[$,\s]/g, '');
  const val = Number(cleaned);
  return isNaN(val) ? fallback : val;
}

// ===== Format Detection & Parsing =====

/** @type {string[]} */
const ITEM_COST_HEADERS = [
  'scope', 'area_designation_1', 'area_designation_2', 'area_designation_3',
  'accounting_code', 'item_name', 'cost_type', 'unit_cost', 'takeoff_quantity',
  'purchase_unit', 'extended_cost', 'measured_quantity', 'takeoff_unit',
  'plan_name', 'item_description', 'takeoff_name',
];

/** @type {string[]} */
const CC_HEADERS = [
  'no', 'notes', 'bid_area_tier_1', 'bid_area_tier_2', 'takeoff_item',
  'result', 'uom', 'bid_total', 'subtotal',
];

/**
 * Detect CSV format from headers.
 * @param {string[]} headers - Normalized header strings
 * @returns {'item-cost'|'construct-connect'|null}
 */
function detectFormat(headers) {
  const normalized = headers.map(normalizeHeader);

  // Check for item-cost format
  const hasScope = normalized.some((h) => h === 'scope');
  const hasAccountingCode = normalized.some((h) => h === 'accounting_code' || h === 'acct_code');
  const hasItemName = normalized.some((h) => h === 'item_name' || h === 'itemname');
  if (hasScope && (hasAccountingCode || hasItemName)) return 'item-cost';

  // Check for Construct Connect format
  const hasBidArea = normalized.some((h) => h === 'bid_area_tier_1' || h === 'bid_area_tier1');
  const hasTakeoffItem = normalized.some((h) => h === 'takeoff_item' || h === 'takeoffitem');
  const hasBidTotal = normalized.some((h) => h === 'bid_total' || h === 'bidtotal');
  if ((hasBidArea || hasTakeoffItem) && hasBidTotal) return 'construct-connect';

  return null;
}

/**
 * Find column index by candidate header names.
 * @param {string[]} headers - Normalized headers
 * @param {string[]} candidates - Names to look for
 * @returns {number}
 */
function findCol(headers, candidates) {
  for (const c of candidates) {
    const idx = headers.indexOf(c);
    if (idx >= 0) return idx;
  }
  return -1;
}

/**
 * Parse item-cost format CSV rows.
 * @param {string[][]} rows - Raw CSV rows (including header)
 * @returns {{parsedRows: ParsedRow[], warnings: string[], headers: string[]}}
 */
function parseItemCostFormat(rows) {
  const headers = rows[0].map(normalizeHeader);
  /** @type {ParsedRow[]} */
  const parsedRows = [];
  /** @type {string[]} */
  const warnings = [];

  const cols = {
    scope: findCol(headers, ['scope']),
    area1: findCol(headers, ['area_designation_1', 'area_1']),
    area2: findCol(headers, ['area_designation_2', 'area_2']),
    area3: findCol(headers, ['area_designation_3', 'area_3']),
    accountingCode: findCol(headers, ['accounting_code', 'acct_code']),
    itemName: findCol(headers, ['item_name', 'itemname']),
    costType: findCol(headers, ['cost_type', 'costtype']),
    unitCost: findCol(headers, ['unit_cost', 'unitcost']),
    takeoffQty: findCol(headers, ['takeoff_quantity', 'takeoff_qty', 'quantity']),
    purchaseUnit: findCol(headers, ['purchase_unit', 'purchaseunit', 'unit']),
    extendedCost: findCol(headers, ['extended_cost', 'extendedcost', 'ext_cost']),
    measuredQty: findCol(headers, ['measured_quantity', 'measured_qty']),
    takeoffUnit: findCol(headers, ['takeoff_unit', 'takeoffunit']),
    planName: findCol(headers, ['plan_name', 'planname']),
    itemDescription: findCol(headers, ['item_description', 'description']),
    takeoffName: findCol(headers, ['takeoff_name', 'takeoffname']),
  };

  for (let r = 1; r < rows.length; r++) {
    const row = rows[r];
    /** @type {string[]} */
    const rowWarnings = [];

    const scope = cols.scope >= 0 ? (row[cols.scope] || '').trim() : '';
    const itemName = cols.itemName >= 0 ? (row[cols.itemName] || '').trim() : '';
    const unitCost = cols.unitCost >= 0 ? parseNumber((row[cols.unitCost] || '').trim()) : 0;
    const takeoffQty = cols.takeoffQty >= 0 ? parseNumber((row[cols.takeoffQty] || '').trim()) : 0;
    const extendedCost = cols.extendedCost >= 0 ? parseNumber((row[cols.extendedCost] || '').trim()) : 0;

    // Validation
    if (!itemName && !scope) {
      rowWarnings.push(`Row ${r + 1}: missing item name and scope, skipped.`);
      warnings.push(rowWarnings[0]);
      continue;
    }
    if (cols.unitCost >= 0 && isNaN(Number((row[cols.unitCost] || '').trim().replace(/[$,\s]/g, '')))) {
      rowWarnings.push(`Row ${r + 1}: non-numeric unit cost "${row[cols.unitCost]}".`);
    }
    if (cols.takeoffQty >= 0 && (row[cols.takeoffQty] || '').trim() && isNaN(Number((row[cols.takeoffQty] || '').trim().replace(/[$,\s]/g, '')))) {
      rowWarnings.push(`Row ${r + 1}: non-numeric takeoff quantity.`);
    }
    if (!scope) {
      rowWarnings.push(`Row ${r + 1}: missing scope field.`);
    }

    warnings.push(...rowWarnings);

    /** @type {Record<string, any>} */
    const data = {
      scope,
      area_designation_1: cols.area1 >= 0 ? (row[cols.area1] || '').trim() : '',
      area_designation_2: cols.area2 >= 0 ? (row[cols.area2] || '').trim() : '',
      area_designation_3: cols.area3 >= 0 ? (row[cols.area3] || '').trim() : '',
      accounting_code: cols.accountingCode >= 0 ? (row[cols.accountingCode] || '').trim() : '',
      item_name: itemName,
      cost_type: cols.costType >= 0 ? (row[cols.costType] || '').trim() : '',
      unit_cost: unitCost,
      takeoff_quantity: takeoffQty,
      purchase_unit: cols.purchaseUnit >= 0 ? (row[cols.purchaseUnit] || '').trim() : '',
      extended_cost: extendedCost,
      measured_quantity: cols.measuredQty >= 0 ? parseNumber((row[cols.measuredQty] || '').trim()) : 0,
      takeoff_unit: cols.takeoffUnit >= 0 ? (row[cols.takeoffUnit] || '').trim() : '',
      plan_name: cols.planName >= 0 ? (row[cols.planName] || '').trim() : '',
      item_description: cols.itemDescription >= 0 ? (row[cols.itemDescription] || '').trim() : '',
      takeoff_name: cols.takeoffName >= 0 ? (row[cols.takeoffName] || '').trim() : '',
    };

    parsedRows.push({ data, warnings: rowWarnings, detectedScope: scope || null });
  }

  return { parsedRows, warnings, headers: rows[0] };
}

/**
 * Parse Construct Connect format CSV rows.
 * @param {string[][]} rows - Raw CSV rows (including header)
 * @returns {{parsedRows: ParsedRow[], warnings: string[], headers: string[]}}
 */
function parseConstructConnectFormat(rows) {
  const headers = rows[0].map(normalizeHeader);
  /** @type {ParsedRow[]} */
  const parsedRows = [];
  /** @type {string[]} */
  const warnings = [];

  const cols = {
    no: findCol(headers, ['no', 'no.']),
    notes: findCol(headers, ['notes']),
    bidArea1: findCol(headers, ['bid_area_tier_1', 'bid_area_tier1']),
    bidArea2: findCol(headers, ['bid_area_tier_2', 'bid_area_tier2']),
    takeoffItem: findCol(headers, ['takeoff_item', 'takeoffitem']),
    result: findCol(headers, ['result']),
    uom: findCol(headers, ['uom']),
    bidTotal: findCol(headers, ['bid_total', 'bidtotal']),
    subtotal: findCol(headers, ['subtotal']),
  };

  for (let r = 1; r < rows.length; r++) {
    const row = rows[r];
    /** @type {string[]} */
    const rowWarnings = [];

    const bidArea = cols.bidArea1 >= 0 ? (row[cols.bidArea1] || '').trim() : '';
    const takeoffItem = cols.takeoffItem >= 0 ? (row[cols.takeoffItem] || '').trim() : '';
    const result = cols.result >= 0 ? parseNumber((row[cols.result] || '').trim()) : 0;
    const bidTotal = cols.bidTotal >= 0 ? parseNumber((row[cols.bidTotal] || '').trim()) : 0;

    if (!takeoffItem && !bidArea) {
      rowWarnings.push(`Row ${r + 1}: missing takeoff item and bid area, skipped.`);
      warnings.push(rowWarnings[0]);
      continue;
    }
    if (cols.bidTotal >= 0 && (row[cols.bidTotal] || '').trim() && isNaN(Number((row[cols.bidTotal] || '').trim().replace(/[$,\s]/g, '')))) {
      rowWarnings.push(`Row ${r + 1}: non-numeric bid total.`);
    }
    if (!bidArea) {
      rowWarnings.push(`Row ${r + 1}: missing bid area.`);
    }

    warnings.push(...rowWarnings);

    /** @type {Record<string, any>} */
    const data = {
      no: cols.no >= 0 ? (row[cols.no] || '').trim() : '',
      notes: cols.notes >= 0 ? (row[cols.notes] || '').trim() : '',
      bid_area_tier_1: bidArea,
      bid_area_tier_2: cols.bidArea2 >= 0 ? (row[cols.bidArea2] || '').trim() : '',
      takeoff_item: takeoffItem,
      result,
      uom: cols.uom >= 0 ? (row[cols.uom] || '').trim() : '',
      bid_total: bidTotal,
      subtotal: cols.subtotal >= 0 ? parseNumber((row[cols.subtotal] || '').trim()) : 0,
    };

    // Use bid area as scope for detection
    parsedRows.push({ data, warnings: rowWarnings, detectedScope: bidArea || null });
  }

  return { parsedRows, warnings, headers: rows[0] };
}

// ===== Scope Detection =====

/**
 * @typedef {Object} ScopeDefinitionInfo
 * @property {string} id
 * @property {string} code
 * @property {string} name
 * @property {string} category
 * @property {string[]} takeoff_categories
 */

/**
 * @typedef {Object} ScopeSelectionInfo
 * @property {string} id
 * @property {string} projectId
 * @property {string} scopeDefinitionId
 * @property {boolean} active
 * @property {string[]} activated_template_ids
 */

/**
 * Detect scope assignments for parsed rows by matching scope field values against scope definitions.
 * Returns a map of scope name/key → assignment.
 * @param {ParsedRow[]} parsedRows
 * @param {ScopeSelectionInfo[]} selections - Active scope selections for this project
 * @param {ScopeDefinitionInfo[]} scopeDefs - All scope definitions
 * @returns {ScopeAssignment[]}
 */
function detectScopeAssignments(parsedRows, selections, scopeDefs) {
  // Build lookup: scopeDefinitionId → { selection, definition }
  /** @type {Map<string, {sel: ScopeSelectionInfo, def: ScopeDefinitionInfo}>} */
  const activeScopeMap = new Map();
  for (const sel of selections) {
    if (!sel.active) continue;
    const def = scopeDefs.find((d) => d.id === sel.scopeDefinitionId);
    if (def) {
      activeScopeMap.set(def.id, { sel, def });
    }
  }

  // Group rows by their detectedScope value
  /** @type {Map<string, number[]>} */
  const scopeGroups = new Map();
  for (let i = 0; i < parsedRows.length; i++) {
    const key = (parsedRows[i].detectedScope || 'Unassigned').toLowerCase().trim();
    if (!scopeGroups.has(key)) scopeGroups.set(key, []);
    /** @type {number[]} */ (scopeGroups.get(key)).push(i);
  }

  /** @type {ScopeAssignment[]} */
  const assignments = [];

  for (const [scopeKey, rowIndices] of scopeGroups) {
    // Try to match scope key against active scope definitions
    let matched = false;
    for (const [, { sel, def }] of activeScopeMap) {
      const nameMatch = def.name.toLowerCase() === scopeKey ||
        def.code.toLowerCase() === scopeKey;
      const categoryMatch = def.takeoff_categories.some((tc) =>
        scopeKey.includes(tc.toLowerCase()) || tc.toLowerCase().includes(scopeKey)
      );
      if (nameMatch || categoryMatch) {
        // Check if this scope already has an assignment
        const existing = assignments.find((a) => a.scopeSelectionId === sel.id);
        if (existing) {
          existing.rowIndices.push(...rowIndices);
        } else {
          assignments.push({
            scopeSelectionId: sel.id,
            scopeDefinitionId: def.id,
            scopeName: def.name,
            rowIndices: [...rowIndices],
          });
        }
        matched = true;
        break;
      }
    }
    if (!matched) {
      // Unmatched rows go into an "Unassigned" bucket
      const unassigned = assignments.find((a) => a.scopeSelectionId === '__unassigned__');
      if (unassigned) {
        unassigned.rowIndices.push(...rowIndices);
      } else {
        assignments.push({
          scopeSelectionId: '__unassigned__',
          scopeDefinitionId: '',
          scopeName: `Unassigned (${scopeKey})`,
          rowIndices: [...rowIndices],
        });
      }
    }
  }

  return assignments;
}

// ===== Web Worker for large files =====

/**
 * Parse CSV in a Web Worker if row count exceeds threshold.
 * @param {string} csvText
 * @param {'item-cost'|'construct-connect'} format
 * @returns {Promise<{parsedRows: ParsedRow[], warnings: string[], headers: string[]}>}
 */
function parseInWorker(csvText, format) {
  return new Promise((resolve, reject) => {
    const workerCode = `
      ${parseCSV.toString()}
      ${normalizeHeader.toString()}
      ${parseNumber.toString()}
      ${findCol.toString()}
      ${parseItemCostFormat.toString()}
      ${parseConstructConnectFormat.toString()}

      self.onmessage = function(e) {
        try {
          const { csvText, format } = e.data;
          const rows = parseCSV(csvText);
          let result;
          if (format === 'construct-connect') {
            result = parseConstructConnectFormat(rows);
          } else {
            result = parseItemCostFormat(rows);
          }
          self.postMessage({ ok: true, result });
        } catch (err) {
          self.postMessage({ ok: false, error: err.message });
        }
      };
    `;
    const blob = new Blob([workerCode], { type: 'application/javascript' });
    const url = URL.createObjectURL(blob);
    const worker = new Worker(url);

    worker.onmessage = (e) => {
      URL.revokeObjectURL(url);
      worker.terminate();
      if (e.data.ok) {
        resolve(e.data.result);
      } else {
        reject(new Error(e.data.error));
      }
    };
    worker.onerror = (err) => {
      URL.revokeObjectURL(url);
      worker.terminate();
      reject(new Error(err.message || 'Worker error'));
    };
    worker.postMessage({ csvText, format });
  });
}

// ===== Sample CSV Data =====

const SAMPLE_ITEM_COST_CSV = `Scope,Area Designation 1,Area Designation 2,Area Designation 3,Accounting Code,Item Name,Cost Type,Unit Cost,Takeoff Quantity,Purchase Unit,Extended Cost,Measured Quantity,Takeoff Unit,Plan Name,Item Description,Takeoff Name
Gypsum Underlayment,Level 1,Lobby,Zone A,09-2100,Gypsum Self-Leveling Underlayment,MATERIAL,$5.25,1200,SF,$6300.00,1200,SF,Floor Plan L1,Self-leveling gypsum pour,L1 Lobby Underlayment
Gypsum Underlayment,Level 1,Corridor,Zone A,09-2100,Gypsum Self-Leveling Underlayment,MATERIAL,$5.25,850,SF,$4462.50,850,SF,Floor Plan L1,Self-leveling gypsum pour,L1 Corridor Underlayment
Gypsum Underlayment,Level 2,Office Area,Zone B,09-2100,Gypsum Self-Leveling Underlayment,MATERIAL,$5.25,2400,SF,$12600.00,2400,SF,Floor Plan L2,Self-leveling gypsum pour,L2 Office Underlayment
Gypsum Underlayment,Level 2,Break Room,Zone B,09-2100,Gypsum Self-Leveling Underlayment,MATERIAL,$5.25,320,SF,$1680.00,320,SF,Floor Plan L2,Self-leveling gypsum pour,L2 Break Room
Gypsum Underlayment,Level 1,Lobby,Zone A,09-2100,Primer - Gypsum Substrate,MATERIAL,$0.85,1200,SF,$1020.00,1200,SF,Floor Plan L1,Primer for gypsum substrate,L1 Lobby Primer
Gypsum Underlayment,Level 2,Office Area,Zone B,09-2100,Primer - Gypsum Substrate,MATERIAL,$0.85,2400,SF,$2040.00,2400,SF,Floor Plan L2,Primer for gypsum substrate,L2 Office Primer
Metal Framing,Level 1,Lobby,Zone A,05-4100,3-5/8" Metal Stud 25ga,MATERIAL,$2.10,450,LF,$945.00,450,LF,Partition Plan L1,Light gauge steel stud,L1 Lobby Walls
Metal Framing,Level 1,Corridor,Zone A,05-4100,3-5/8" Metal Stud 25ga,MATERIAL,$2.10,380,LF,$798.00,380,LF,Partition Plan L1,Light gauge steel stud,L1 Corridor Walls
Metal Framing,Level 2,Office Area,Zone B,05-4100,3-5/8" Metal Stud 25ga,MATERIAL,$2.10,1200,LF,$2520.00,1200,LF,Partition Plan L2,Light gauge steel stud,L2 Office Walls
Metal Framing,Level 1,Lobby,Zone A,05-4100,Track - Top & Bottom,MATERIAL,$1.45,300,LF,$435.00,300,LF,Partition Plan L1,Steel track for studs,L1 Lobby Track
Metal Framing,Level 2,Office Area,Zone B,05-4100,Track - Top & Bottom,MATERIAL,$1.45,800,LF,$1160.00,800,LF,Partition Plan L2,Steel track for studs,L2 Office Track
Acoustical Ceilings,Level 1,Lobby,Zone A,09-5100,2x4 Acoustical Ceiling Tile,MATERIAL,$3.75,1100,SF,$4125.00,1100,SF,RCP L1,Standard ceiling tile,L1 Lobby Ceiling
Acoustical Ceilings,Level 1,Corridor,Zone A,09-5100,2x4 Acoustical Ceiling Tile,MATERIAL,$3.75,650,SF,$2437.50,650,SF,RCP L1,Standard ceiling tile,L1 Corridor Ceiling
Acoustical Ceilings,Level 2,Office Area,Zone B,09-5100,2x4 Acoustical Ceiling Tile,MATERIAL,$3.75,2200,SF,$8250.00,2200,SF,RCP L2,Standard ceiling tile,L2 Office Ceiling
Acoustical Ceilings,Level 1,Lobby,Zone A,09-5100,Main Tee Grid,MATERIAL,$1.20,550,LF,$660.00,550,LF,RCP L1,Ceiling grid main tee,L1 Lobby Grid
Acoustical Ceilings,Level 2,Office Area,Zone B,09-5100,Main Tee Grid,MATERIAL,$1.20,1100,LF,$1320.00,1100,LF,RCP L2,Ceiling grid main tee,L2 Office Grid
Interior Demolition,Level 1,Lobby,Zone A,02-4100,Remove Existing Ceiling,LABOR,$2.50,1100,SF,$2750.00,1100,SF,Demo Plan L1,Remove existing ACT,L1 Lobby Demo
Interior Demolition,Level 1,Corridor,Zone A,02-4100,Remove Existing Flooring,LABOR,$1.75,850,SF,$1487.50,850,SF,Demo Plan L1,Remove existing VCT,L1 Corridor Demo
Interior Demolition,Level 2,Office Area,Zone B,02-4100,Remove Existing Partitions,LABOR,$3.25,600,LF,$1950.00,600,LF,Demo Plan L2,Remove non-bearing partitions,L2 Office Demo
Drywall & Finishing,Level 1,Lobby,Zone A,09-2900,5/8" Type X Drywall,MATERIAL,$0.95,900,SF,$855.00,900,SF,Partition Plan L1,Fire-rated drywall,L1 Lobby Drywall
Drywall & Finishing,Level 2,Office Area,Zone B,09-2900,5/8" Type X Drywall,MATERIAL,$0.95,2400,SF,$2280.00,2400,SF,Partition Plan L2,Fire-rated drywall,L2 Office Drywall
Drywall & Finishing,Level 1,Lobby,Zone A,09-2900,Joint Compound,MATERIAL,$0.35,900,SF,$315.00,900,SF,Partition Plan L1,All-purpose mud,L1 Lobby Finish
Drywall & Finishing,Level 2,Office Area,Zone B,09-2900,Joint Compound,MATERIAL,$0.35,2400,SF,$840.00,2400,SF,Partition Plan L2,All-purpose mud,L2 Office Finish`;

const SAMPLE_CC_CSV = `No.,Notes,Bid Area Tier 1,Bid Area Tier 2,Takeoff Item,Result,UOM,Bid Total,Subtotal
1,,Gypsum Underlayment,Level 1,Self-Leveling Underlayment,2050,SF,$10762.50,$10762.50
2,,Gypsum Underlayment,Level 2,Self-Leveling Underlayment,2720,SF,$14280.00,$14280.00
3,,Gypsum Underlayment,Level 1,Substrate Primer,2050,SF,$1742.50,$1742.50
4,,Metal Framing,Level 1,3-5/8 Metal Stud 25ga,830,LF,$1743.00,$1743.00
5,,Metal Framing,Level 2,3-5/8 Metal Stud 25ga,1200,LF,$2520.00,$2520.00
6,,Metal Framing,Level 1,Top & Bottom Track,300,LF,$435.00,$435.00
7,,Metal Framing,Level 2,Top & Bottom Track,800,LF,$1160.00,$1160.00
8,,Acoustical Ceilings,Level 1,2x4 Ceiling Tile,1750,SF,$6562.50,$6562.50
9,,Acoustical Ceilings,Level 2,2x4 Ceiling Tile,2200,SF,$8250.00,$8250.00
10,,Acoustical Ceilings,Level 1,Main Tee Grid,875,LF,$1050.00,$1050.00
11,,Acoustical Ceilings,Level 2,Main Tee Grid,1100,LF,$1320.00,$1320.00
12,,Interior Demolition,Level 1,Remove Existing ACT,1750,SF,$4375.00,$4375.00
13,,Interior Demolition,Level 1,Remove Existing Flooring,850,SF,$1487.50,$1487.50
14,,Interior Demolition,Level 2,Remove Partitions,600,LF,$1950.00,$1950.00`;

// ===== Import Storage =====

/**
 * Store imported records grouped by scope partitions.
 * @param {string} projectId
 * @param {string} scopeSelectionId
 * @param {TakeoffFile} takeoffFile
 * @param {ScopeAssignment[]} assignments
 * @param {ParsedRow[]} parsedRows
 * @returns {Promise<{partitions: RecordPartition[], totalRecords: number}>}
 */
async function storeImportedRecords(projectId, scopeSelectionId, takeoffFile, assignments, parsedRows) {
  /** @type {RecordPartition[]} */
  const partitions = [];
  let totalRecords = 0;

  for (const assignment of assignments) {
    if (assignment.scopeSelectionId === '__unassigned__') continue;

    const partition = /** @type {RecordPartition} */ (await putRecord(STORES.recordPartitions, {
      projectId,
      takeoffFileId: takeoffFile.id,
      scopeSelectionId: assignment.scopeSelectionId,
      scopeDefinitionId: assignment.scopeDefinitionId,
      scopeName: assignment.scopeName,
      recordCount: assignment.rowIndices.length,
    }));
    partitions.push(partition);

    // Store individual records
    for (const rowIdx of assignment.rowIndices) {
      const row = parsedRows[rowIdx];
      await putRecord(STORES.records, {
        projectId,
        takeoffFileId: takeoffFile.id,
        partitionId: partition.id,
        scopeSelectionId: assignment.scopeSelectionId,
        data: row.data,
      });
      totalRecords++;
    }

    // Flag active calculations for recalculation
    const allCalcs = await getAllRecords(STORES.activeCalculations);
    const scopeCalcs = allCalcs.filter((c) =>
      c.projectId === projectId && c.scopeSelectionId === assignment.scopeSelectionId
    );
    for (const calc of scopeCalcs) {
      try {
        await markNeedsRecalculation(STORES.activeCalculations, calc.id);
      } catch (_) {
        // Calculation may not exist yet
      }
    }
  }

  return { partitions, totalRecords };
}

// ===== UI: Multi-Step Import Wizard =====

/**
 * Render the material takeoff import page for a specific scope.
 * @param {HTMLElement} container
 * @param {string} projectId
 * @param {string} scopeSelectionId
 */
export async function renderTakeoffImport(container, projectId, scopeSelectionId) {
  const project = /** @type {import('./projects.js').Project|undefined} */ (await getRecord(STORES.projects, projectId));
  if (!project) {
    container.appendChild(emptyState('Project not found', 'The project you are looking for does not exist.'));
    return;
  }

  const selection = /** @type {ScopeSelectionInfo|undefined} */ (await getRecord(STORES.scopeSelections, scopeSelectionId));
  if (!selection) {
    container.appendChild(emptyState('Scope not found', 'This scope selection does not exist.'));
    return;
  }

  const scopeDef = /** @type {ScopeDefinitionInfo|undefined} */ (await getRecord(STORES.scopeDefinitions, selection.scopeDefinitionId));
  const scopeName = scopeDef ? scopeDef.name : 'Unknown Scope';

  // Check for existing takeoff data
  const existingRecords = /** @type {TakeoffRecord[]} */ (await getAllRecords(STORES.records));
  const scopeRecords = existingRecords.filter((r) => r.projectId === projectId && r.scopeSelectionId === scopeSelectionId);

  const existingPartitions = /** @type {RecordPartition[]} */ (await getAllRecords(STORES.recordPartitions));
  const scopePartitions = existingPartitions.filter((p) => p.projectId === projectId && p.scopeSelectionId === scopeSelectionId);

  // Breadcrumb
  const breadcrumb = el('div', { className: 'proj-breadcrumb' },
    el('a', { href: '#/projects', className: 'proj-breadcrumb__link' }, 'Projects'),
    el('span', { className: 'proj-breadcrumb__sep' }, ' / '),
    el('a', { href: `#/project/${projectId}/overview`, className: 'proj-breadcrumb__link' }, project.name),
    el('span', { className: 'proj-breadcrumb__sep' }, ' / '),
    el('span', { className: 'proj-breadcrumb__current' }, `Material Takeoff: ${scopeName}`),
  );
  container.appendChild(breadcrumb);

  container.appendChild(
    pageHeader(`Material Takeoff: ${scopeName}`, 'Import takeoff CSV data. Records will be matched to scopes and linked to calculations.'),
  );

  if (scopeRecords.length > 0) {
    // Show existing data summary
    renderExistingData(container, projectId, scopeSelectionId, scopeName, scopeRecords, scopePartitions);
  }

  // Step 1: File Upload
  renderUploadStep(container, projectId, scopeSelectionId, scopeName);
}

/**
 * Render existing takeoff data summary.
 * @param {HTMLElement} container
 * @param {string} projectId
 * @param {string} scopeSelectionId
 * @param {string} scopeName
 * @param {TakeoffRecord[]} records
 * @param {RecordPartition[]} partitions
 */
function renderExistingData(container, projectId, scopeSelectionId, scopeName, records, partitions) {
  const totalCost = records.reduce((sum, r) => {
    const cost = r.data.extended_cost || r.data.bid_total || 0;
    return sum + (typeof cost === 'number' ? cost : 0);
  }, 0);

  const summary = el('div', { className: 'card tkoff-existing' },
    el('div', { className: 'tkoff-existing__header' },
      el('h3', {}, 'Existing Takeoff Data'),
      el('button', {
        className: 'btn btn--sm btn--danger',
        onClick: async () => {
          if (!confirm(`Remove all ${records.length} takeoff records for ${scopeName}? This cannot be undone.`)) return;
          for (const r of records) {
            await deleteRecord(STORES.records, r.id);
          }
          for (const p of partitions) {
            await deleteRecord(STORES.recordPartitions, p.id);
          }
          container.innerHTML = '';
          await renderTakeoffImport(container, projectId, scopeSelectionId);
        },
      }, 'Clear Data'),
    ),
    el('div', { className: 'tkoff-existing__stats' },
      el('div', { className: 'tkoff-stat' },
        el('span', { className: 'tkoff-stat__value' }, `${records.length}`),
        el('span', { className: 'tkoff-stat__label' }, 'Records'),
      ),
      el('div', { className: 'tkoff-stat' },
        el('span', { className: 'tkoff-stat__value' }, `${partitions.length}`),
        el('span', { className: 'tkoff-stat__label' }, 'Partitions'),
      ),
      el('div', { className: 'tkoff-stat' },
        el('span', { className: 'tkoff-stat__value' }, formatCurrency(totalCost)),
        el('span', { className: 'tkoff-stat__label' }, 'Total Cost'),
      ),
    ),
    // Show records table preview
    renderRecordPreviewTable(records.slice(0, 10), records.length),
  );
  container.appendChild(summary);
}

/**
 * Render a preview table of records.
 * @param {TakeoffRecord[]} records
 * @param {number} totalCount
 * @returns {HTMLElement}
 */
function renderRecordPreviewTable(records, totalCount) {
  if (records.length === 0) return el('div');

  // Determine columns from first record
  const firstData = records[0].data;
  const isItemCost = 'item_name' in firstData;

  const headers = isItemCost
    ? ['Item Name', 'Scope', 'Cost Type', 'Qty', 'Unit Cost', 'Extended']
    : ['Takeoff Item', 'Bid Area', 'Result', 'UOM', 'Bid Total'];

  const table = el('table', { className: 'table tkoff-preview-table' },
    el('thead', {},
      el('tr', {}, ...headers.map((h) => el('th', {}, h))),
    ),
    el('tbody', {}, ...records.map((r) => {
      const d = r.data;
      if (isItemCost) {
        return el('tr', {},
          el('td', {}, d.item_name || ''),
          el('td', {}, d.scope || ''),
          el('td', {}, d.cost_type || ''),
          el('td', { className: 'text-right' }, `${d.takeoff_quantity || 0}`),
          el('td', { className: 'text-right' }, formatCurrency(d.unit_cost || 0)),
          el('td', { className: 'text-right' }, formatCurrency(d.extended_cost || 0)),
        );
      }
      return el('tr', {},
        el('td', {}, d.takeoff_item || ''),
        el('td', {}, d.bid_area_tier_1 || ''),
        el('td', { className: 'text-right' }, `${d.result || 0}`),
        el('td', {}, d.uom || ''),
        el('td', { className: 'text-right' }, formatCurrency(d.bid_total || 0)),
      );
    })),
  );

  const wrapper = el('div', { className: 'tkoff-preview-wrapper' },
    table,
    totalCount > records.length
      ? el('p', { className: 'tkoff-preview-more' }, `Showing ${records.length} of ${totalCount} records.`)
      : el('span'),
  );
  return wrapper;
}

/**
 * Render Step 1: file upload.
 * @param {HTMLElement} container
 * @param {string} projectId
 * @param {string} scopeSelectionId
 * @param {string} scopeName
 */
function renderUploadStep(container, projectId, scopeSelectionId, scopeName) {
  const uploadSection = el('div', { className: 'card tkoff-upload' },
    el('h3', { className: 'tkoff-upload__title' }, 'Import Takeoff Data'),
    el('p', { className: 'tkoff-upload__desc' },
      'Upload a CSV file containing takeoff data. The system will detect the format and match records to scopes.',
    ),

    // Format info
    el('div', { className: 'tkoff-format-info' },
      el('div', { className: 'tkoff-format-card' },
        el('h4', {}, 'Item-Cost CSV Format'),
        el('p', { className: 'tkoff-format-card__desc' },
          'Columns: Scope, Area Designation 1-3, Accounting Code, Item Name, Cost Type, Unit Cost, Takeoff Quantity, Purchase Unit, Extended Cost, Measured Quantity, Takeoff Unit, Plan Name, Item Description, Takeoff Name',
        ),
        el('button', {
          className: 'btn btn--sm btn--secondary',
          onClick: () => downloadSampleCSV('item-cost'),
        }, 'Download Sample'),
      ),
      el('div', { className: 'tkoff-format-card' },
        el('h4', {}, 'Construct Connect CSV Format'),
        el('p', { className: 'tkoff-format-card__desc' },
          'Columns: No., Notes, Bid Area Tier 1, [Bid Area Tier 2], Takeoff Item, Result, UOM, Bid Total, Subtotal',
        ),
        el('button', {
          className: 'btn btn--sm btn--secondary',
          onClick: () => downloadSampleCSV('construct-connect'),
        }, 'Download Sample'),
      ),
    ),

    // File upload
    el('div', { className: 'tkoff-upload-area' },
      el('input', {
        type: 'file',
        accept: '.csv',
        id: 'tkoff-file-input',
        className: 'tkoff-file-input',
        onChange: /** @param {Event} e */ (e) => {
          const input = /** @type {HTMLInputElement} */ (e.target);
          if (input.files && input.files[0]) {
            handleFileUpload(input.files[0], container, projectId, scopeSelectionId, scopeName);
          }
        },
      }),
      el('label', { className: 'tkoff-upload-label', for: 'tkoff-file-input' },
        el('span', { className: 'tkoff-upload-label__icon' }, '\uD83D\uDCC1'),
        el('span', { className: 'tkoff-upload-label__text' }, 'Choose a CSV file or drag it here'),
        el('span', { className: 'tkoff-upload-label__hint' }, 'Supports item-cost and Construct Connect formats'),
      ),
    ),

    // Or load sample data
    el('div', { className: 'tkoff-sample-actions' },
      el('span', { className: 'tkoff-sample-actions__divider' }, 'or'),
      el('button', {
        className: 'btn btn--secondary',
        onClick: () => loadSampleTakeoff(container, projectId, scopeSelectionId, scopeName, 'item-cost'),
      }, 'Load Sample Item-Cost Data'),
      el('button', {
        className: 'btn btn--secondary',
        onClick: () => loadSampleTakeoff(container, projectId, scopeSelectionId, scopeName, 'construct-connect'),
      }, 'Load Sample CC Data'),
    ),
  );

  container.appendChild(uploadSection);
}

/**
 * Download a sample CSV file.
 * @param {'item-cost'|'construct-connect'} format
 */
function downloadSampleCSV(format) {
  const csv = format === 'item-cost' ? SAMPLE_ITEM_COST_CSV : SAMPLE_CC_CSV;
  const filename = format === 'item-cost' ? 'sample-item-cost-takeoff.csv' : 'sample-construct-connect-takeoff.csv';
  const blob = new Blob([csv], { type: 'text/csv' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

/**
 * Load sample takeoff data directly (without file upload).
 * @param {HTMLElement} container
 * @param {string} projectId
 * @param {string} scopeSelectionId
 * @param {string} scopeName
 * @param {'item-cost'|'construct-connect'} format
 */
async function loadSampleTakeoff(container, projectId, scopeSelectionId, scopeName, format) {
  const csv = format === 'item-cost' ? SAMPLE_ITEM_COST_CSV : SAMPLE_CC_CSV;
  await processCSVText(csv, `sample-${format}.csv`, container, projectId, scopeSelectionId, scopeName);
}

/**
 * Handle file upload from the input element.
 * @param {File} file
 * @param {HTMLElement} container
 * @param {string} projectId
 * @param {string} scopeSelectionId
 * @param {string} scopeName
 */
function handleFileUpload(file, container, projectId, scopeSelectionId, scopeName) {
  const reader = new FileReader();
  reader.onload = async (e) => {
    const text = /** @type {string} */ (e.target?.result || '');
    await processCSVText(text, file.name, container, projectId, scopeSelectionId, scopeName);
  };
  reader.readAsText(file);
}

/**
 * Process CSV text: parse, detect format, show scope detection step.
 * @param {string} csvText
 * @param {string} filename
 * @param {HTMLElement} container
 * @param {string} projectId
 * @param {string} scopeSelectionId
 * @param {string} scopeName
 */
async function processCSVText(csvText, filename, container, projectId, scopeSelectionId, scopeName) {
  // Quick parse to detect format
  const rawRows = parseCSV(csvText);
  if (rawRows.length < 2) {
    alert('CSV file has no data rows.');
    return;
  }

  const format = detectFormat(rawRows[0]);
  if (!format) {
    alert('Unrecognized CSV format. Please use item-cost or Construct Connect format.');
    return;
  }

  // Parse rows — use worker for large files
  const dataRowCount = rawRows.length - 1;
  /** @type {{parsedRows: ParsedRow[], warnings: string[], headers: string[]}} */
  let result;

  if (dataRowCount > 10000) {
    try {
      result = await parseInWorker(csvText, format);
    } catch (_) {
      // Fallback to main thread
      result = format === 'construct-connect'
        ? parseConstructConnectFormat(rawRows)
        : parseItemCostFormat(rawRows);
    }
  } else {
    result = format === 'construct-connect'
      ? parseConstructConnectFormat(rawRows)
      : parseItemCostFormat(rawRows);
  }

  // Load scope data for detection
  const selections = /** @type {ScopeSelectionInfo[]} */ (
    await getAllRecords(STORES.scopeSelections)
  ).filter((s) => s.projectId === projectId);

  const scopeDefs = /** @type {ScopeDefinitionInfo[]} */ (
    await getAllRecords(STORES.scopeDefinitions)
  );

  // Detect scopes
  const assignments = detectScopeAssignments(result.parsedRows, selections, scopeDefs);

  // Show scope detection step
  renderScopeDetectionStep(container, projectId, scopeSelectionId, scopeName, filename, format, result, assignments, selections, scopeDefs);
}

/**
 * Render Step 2: Scope detection and confirmation.
 * @param {HTMLElement} container
 * @param {string} projectId
 * @param {string} scopeSelectionId
 * @param {string} scopeName
 * @param {string} filename
 * @param {'item-cost'|'construct-connect'} format
 * @param {{parsedRows: ParsedRow[], warnings: string[], headers: string[]}} parseResult
 * @param {ScopeAssignment[]} assignments
 * @param {ScopeSelectionInfo[]} selections
 * @param {ScopeDefinitionInfo[]} scopeDefs
 */
function renderScopeDetectionStep(container, projectId, scopeSelectionId, scopeName, filename, format, parseResult, assignments, selections, scopeDefs) {
  // Remove upload section, keep breadcrumb and header
  const uploadCard = container.querySelector('.tkoff-upload');
  if (uploadCard) uploadCard.remove();

  const { parsedRows, warnings } = parseResult;
  const assignedCount = assignments.reduce((sum, a) => a.scopeSelectionId !== '__unassigned__' ? sum + a.rowIndices.length : sum, 0);
  const unassignedAssignment = assignments.find((a) => a.scopeSelectionId === '__unassigned__');
  const unassignedCount = unassignedAssignment ? unassignedAssignment.rowIndices.length : 0;

  const detectionCard = el('div', { className: 'card tkoff-detection', id: 'tkoff-detection-step' },
    el('h3', {}, 'Step 2: Review Scope Assignments'),
    el('p', {},
      `Parsed ${parsedRows.length} records from "${filename}" (${format} format). ` +
      `${assignedCount} records matched to scopes, ${unassignedCount} unassigned.`,
    ),

    // Warnings
    warnings.length > 0
      ? el('details', { className: 'tkoff-warnings' },
          el('summary', { className: 'tkoff-warnings__summary' },
            `${warnings.length} validation warning${warnings.length !== 1 ? 's' : ''}`,
          ),
          el('ul', { className: 'tkoff-warnings__list' },
            ...warnings.slice(0, 50).map((w) => el('li', {}, w)),
            warnings.length > 50 ? el('li', {}, `...and ${warnings.length - 50} more`) : el('span'),
          ),
        )
      : el('span'),

    // Scope assignment cards
    el('div', { className: 'tkoff-assignments' },
      ...assignments.map((assignment) => {
        const isUnassigned = assignment.scopeSelectionId === '__unassigned__';
        return el('div', { className: `tkoff-assignment-card ${isUnassigned ? 'tkoff-assignment-card--unassigned' : ''}` },
          el('div', { className: 'tkoff-assignment-card__header' },
            el('span', { className: 'tkoff-assignment-card__name' }, assignment.scopeName),
            el('span', { className: 'chip chip--material' }, `${assignment.rowIndices.length} records`),
          ),
          isUnassigned
            ? el('div', { className: 'tkoff-assignment-card__body' },
                el('p', { className: 'tkoff-assignment-card__note' },
                  'These records did not match any active scope. They will be skipped unless reassigned.',
                ),
                // Reassignment dropdown
                el('div', { className: 'tkoff-reassign' },
                  el('label', { className: 'form-label' }, 'Reassign to:'),
                  el('select', {
                    className: 'form-input tkoff-reassign__select',
                    dataset: { assignmentIdx: String(assignments.indexOf(assignment)) },
                    onChange: /** @param {Event} e */ (e) => {
                      const select = /** @type {HTMLSelectElement} */ (e.target);
                      const val = select.value;
                      if (val) {
                        const sel = selections.find((s) => s.id === val);
                        const def = sel ? scopeDefs.find((d) => d.id === sel.scopeDefinitionId) : null;
                        if (sel && def) {
                          assignment.scopeSelectionId = sel.id;
                          assignment.scopeDefinitionId = def.id;
                          assignment.scopeName = def.name;
                          // Update the card visually
                          const nameEl = select.closest('.tkoff-assignment-card')?.querySelector('.tkoff-assignment-card__name');
                          if (nameEl) nameEl.textContent = `${def.name} (reassigned)`;
                        }
                      } else {
                        assignment.scopeSelectionId = '__unassigned__';
                        assignment.scopeDefinitionId = '';
                      }
                    },
                  },
                    el('option', { value: '' }, 'Skip these records'),
                    ...selections.filter((s) => s.active).map((s) => {
                      const def = scopeDefs.find((d) => d.id === s.scopeDefinitionId);
                      return el('option', { value: s.id }, def ? def.name : s.id);
                    }),
                  ),
                ),
              )
            : el('div', { className: 'tkoff-assignment-card__body' },
                el('p', { className: 'tkoff-assignment-card__note' },
                  'Matched by scope field value and takeoff categories.',
                ),
              ),
        );
      }),
    ),

    // Actions
    el('div', { className: 'tkoff-detection__actions' },
      el('button', {
        className: 'btn btn--secondary',
        onClick: () => {
          const step = document.getElementById('tkoff-detection-step');
          if (step) step.remove();
          // Re-show the upload section
          renderUploadStep(container, projectId, scopeSelectionId, scopeName);
        },
      }, 'Back'),
      el('button', {
        className: 'btn btn--primary',
        onClick: () => performImport(container, projectId, scopeSelectionId, scopeName, filename, format, parsedRows, assignments, warnings),
      }, `Import ${assignedCount} Records`),
    ),
  );

  container.appendChild(detectionCard);
}

/**
 * Perform the actual import: store records, create partitions, log audit event.
 * @param {HTMLElement} container
 * @param {string} projectId
 * @param {string} scopeSelectionId
 * @param {string} scopeName
 * @param {string} filename
 * @param {'item-cost'|'construct-connect'} format
 * @param {ParsedRow[]} parsedRows
 * @param {ScopeAssignment[]} assignments
 * @param {string[]} warnings
 */
async function performImport(container, projectId, scopeSelectionId, scopeName, filename, format, parsedRows, assignments, warnings) {
  // Disable import button
  const importBtn = container.querySelector('.tkoff-detection__actions .btn--primary');
  if (importBtn) {
    /** @type {HTMLButtonElement} */ (importBtn).disabled = true;
    importBtn.textContent = 'Importing...';
  }

  try {
    // Create takeoff file record
    const assignedCount = assignments.reduce((sum, a) => a.scopeSelectionId !== '__unassigned__' ? sum + a.rowIndices.length : sum, 0);
    const takeoffFile = /** @type {TakeoffFile} */ (await putRecord(STORES.takeoffFiles, {
      projectId,
      scopeSelectionId,
      filename,
      format,
      rowCount: assignedCount,
      warnings: warnings.slice(0, 100),
    }));

    // Store records grouped by partition
    const { partitions, totalRecords } = await storeImportedRecords(
      projectId, scopeSelectionId, takeoffFile, assignments, parsedRows,
    );

    // Build scope assignment summary for audit
    /** @type {Record<string, number>} */
    const scopeAssignmentSummary = {};
    for (const a of assignments) {
      if (a.scopeSelectionId !== '__unassigned__') {
        scopeAssignmentSummary[a.scopeName] = a.rowIndices.length;
      }
    }

    // Log audit event
    await logAuditEvent('imported', 'takeoffFiles', takeoffFile.id, null, 'estimator', {
      filename,
      format,
      rowCount: totalRecords,
      scopeAssignments: scopeAssignmentSummary,
      warningCount: warnings.length,
    });

    // Show completion step
    renderCompletionStep(container, projectId, scopeSelectionId, scopeName, totalRecords, partitions, assignments);
  } catch (err) {
    alert(`Import failed: ${err instanceof Error ? err.message : String(err)}`);
    if (importBtn) {
      /** @type {HTMLButtonElement} */ (importBtn).disabled = false;
      importBtn.textContent = 'Import Records';
    }
  }
}

/**
 * Render Step 3: Import complete.
 * @param {HTMLElement} container
 * @param {string} projectId
 * @param {string} scopeSelectionId
 * @param {string} scopeName
 * @param {number} totalRecords
 * @param {RecordPartition[]} partitions
 * @param {ScopeAssignment[]} assignments
 */
function renderCompletionStep(container, projectId, scopeSelectionId, scopeName, totalRecords, partitions, assignments) {
  // Remove detection step
  const detectionStep = document.getElementById('tkoff-detection-step');
  if (detectionStep) detectionStep.remove();

  const activeAssignments = assignments.filter((a) => a.scopeSelectionId !== '__unassigned__');

  const completionCard = el('div', { className: 'card tkoff-complete' },
    el('div', { className: 'tkoff-complete__icon' }, '\u2705'),
    el('h3', { className: 'tkoff-complete__title' }, 'Import Complete'),
    el('p', { className: 'tkoff-complete__summary' },
      `${totalRecords} records imported across ${partitions.length} scope${partitions.length !== 1 ? 's' : ''}.`,
    ),

    // Scope breakdown
    el('div', { className: 'tkoff-complete__breakdown' },
      ...activeAssignments.map((a) =>
        el('div', { className: 'tkoff-complete__scope' },
          el('span', { className: 'chip chip--material' }, a.scopeName),
          el('span', {}, `${a.rowIndices.length} records`),
        ),
      ),
    ),

    el('p', { className: 'tkoff-complete__next' },
      'Next: configure calculations for each scope to compute costs from this takeoff data.',
    ),

    el('div', { className: 'tkoff-complete__actions' },
      el('button', {
        className: 'btn btn--secondary',
        onClick: () => {
          container.innerHTML = '';
          renderTakeoffImport(container, projectId, scopeSelectionId);
        },
      }, 'Import More Data'),
      el('a', {
        className: 'btn btn--primary',
        href: `#/project/${projectId}/overview`,
      }, 'Return to Overview'),
    ),
  );

  container.appendChild(completionCard);
}

// ===== Exports for testing =====
export {
  parseCSV,
  normalizeHeader,
  parseNumber,
  detectFormat,
  parseItemCostFormat,
  parseConstructConnectFormat,
  detectScopeAssignments,
  storeImportedRecords,
  SAMPLE_ITEM_COST_CSV,
  SAMPLE_CC_CSV,
  ITEM_COST_HEADERS,
  CC_HEADERS,
};
