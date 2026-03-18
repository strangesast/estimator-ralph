/**
 * Item Cost with Setup — automated transformation module.
 * Maps raw Item Cost CSV data (16 columns) into a 30-column working format
 * using INDEX/MATCH lookups against the cost codes catalog.
 *
 * This is primarily a mapping/transformation layer from raw CSV to structured
 * working data. 99% of formulas are cross-sheet references.
 *
 * Stored in the 'estimates' IndexedDB store keyed by `itemcostsetup_{projectId}`.
 */

import {
  generateId,
  putRecord,
  getRecord,
  logAuditEvent,
} from './db.js';

// ─── Types ──────────────────────────────────────────────────────────────────

/**
 * @typedef {Object} ItemCostSetupRow
 * @property {string} id
 * @property {number} rowIndex
 * @property {string} scope
 * @property {string} areaDesignation1
 * @property {string} areaDesignation2
 * @property {string} areaDesignation3
 * @property {string} accountingCode
 * @property {string} itemName
 * @property {string} costType
 * @property {number} unitCost
 * @property {number} takeoffQuantity
 * @property {string} purchaseUnit
 * @property {number} extendedCost
 * @property {number} measuredQuantity
 * @property {string} takeoffUnit
 * @property {string} planName
 * @property {string} itemDescription
 * @property {string} takeoffName
 * @property {string} division
 * @property {string} costCodeDescription
 * @property {string} costCodeDivision
 * @property {string} laborOrMaterial
 * @property {number} burdenedLaborRate
 * @property {number} laborHours
 * @property {number} laborCost
 * @property {number} materialCost
 * @property {number} totalCost
 * @property {string} costCategory
 * @property {string} accountingCodePrefix
 * @property {string} accountingCodeSuffix
 * @property {string} sourceField
 */

/**
 * @typedef {Object} TransformResult
 * @property {ItemCostSetupRow[]} rows
 * @property {number} rowCount
 * @property {string} timestamp
 * @property {string} sourceVersion
 * @property {Record<string, string>} fieldSources
 */

// ─── Constants ──────────────────────────────────────────────────────────────

const ESTIMATES_STORE = 'estimates';

/** All 30 columns in the Item Cost with Setup output. */
export const ITEM_COST_SETUP_COLUMNS = [
  'rowIndex',
  'scope',
  'areaDesignation1',
  'areaDesignation2',
  'areaDesignation3',
  'accountingCode',
  'accountingCodePrefix',
  'accountingCodeSuffix',
  'itemName',
  'costType',
  'unitCost',
  'takeoffQuantity',
  'purchaseUnit',
  'extendedCost',
  'measuredQuantity',
  'takeoffUnit',
  'planName',
  'itemDescription',
  'takeoffName',
  'division',
  'costCodeDescription',
  'costCodeDivision',
  'laborOrMaterial',
  'burdenedLaborRate',
  'laborHours',
  'laborCost',
  'materialCost',
  'totalCost',
  'costCategory',
  'sourceField',
];

/** Key columns shown by default. */
export const ITEM_COST_SETUP_KEY_COLUMNS = [
  'rowIndex',
  'scope',
  'accountingCode',
  'itemName',
  'costType',
  'unitCost',
  'takeoffQuantity',
  'extendedCost',
  'division',
  'laborOrMaterial',
  'laborCost',
  'materialCost',
  'totalCost',
];

/** Display headers for columns. */
export const ITEM_COST_SETUP_HEADERS = {
  rowIndex: '#',
  scope: 'Scope',
  areaDesignation1: 'Area Designation 1',
  areaDesignation2: 'Area Designation 2',
  areaDesignation3: 'Area Designation 3',
  accountingCode: 'Accounting Code',
  accountingCodePrefix: 'Acct Code Prefix',
  accountingCodeSuffix: 'Acct Code Suffix',
  itemName: 'Item Name',
  costType: 'Cost Type',
  unitCost: 'Unit Cost',
  takeoffQuantity: 'Takeoff Qty',
  purchaseUnit: 'Purchase Unit',
  extendedCost: 'Extended Cost',
  measuredQuantity: 'Measured Qty',
  takeoffUnit: 'Takeoff Unit',
  planName: 'Plan Name',
  itemDescription: 'Item Description',
  takeoffName: 'Takeoff Name',
  division: 'Division',
  costCodeDescription: 'Cost Code Desc',
  costCodeDivision: 'Cost Code Division',
  laborOrMaterial: 'Labor/Material',
  burdenedLaborRate: 'Burdened Labor Rate',
  laborHours: 'Labor Hours',
  laborCost: 'Labor Cost',
  materialCost: 'Material Cost',
  totalCost: 'Total Cost',
  costCategory: 'Cost Category',
  sourceField: 'Source',
};

// ─── Helpers ────────────────────────────────────────────────────────────────

/**
 * Get the store key for item cost setup data.
 * @param {string} projectId
 * @returns {string}
 */
function setupKey(projectId) {
  return `itemcostsetup_${projectId}`;
}

/**
 * Parse an accounting code into prefix and suffix parts.
 * E.g. '010-680' → { prefix: '010', suffix: '680' }
 * @param {string} code
 * @returns {{ prefix: string, suffix: string }}
 */
function parseAccountingCode(code) {
  if (!code) return { prefix: '', suffix: '' };
  const dashIdx = code.indexOf('-');
  if (dashIdx >= 0) {
    return {
      prefix: code.substring(0, dashIdx).trim(),
      suffix: code.substring(dashIdx + 1).trim(),
    };
  }
  return { prefix: code.trim(), suffix: '' };
}

/**
 * Safe numeric parse — returns 0 for non-numeric values.
 * @param {any} val
 * @returns {number}
 */
function num(val) {
  const n = parseFloat(String(val));
  return isNaN(n) ? 0 : n;
}

/**
 * Round to 2 decimal places (Excel-style round half away from zero).
 * @param {number} value
 * @returns {number}
 */
function round2(value) {
  if (!isFinite(value)) return 0;
  const factor = 100;
  const shifted = value * factor;
  const rounded = value >= 0 ? Math.round(shifted) : -Math.round(-shifted);
  return rounded / factor;
}

// ─── INDEX/MATCH: Cost Code Lookup ──────────────────────────────────────────

/**
 * Build a lookup map from cost codes array, keyed by code.
 * @param {Record<string, any>[]} costCodes
 * @returns {Map<string, Record<string, any>>}
 */
function buildCostCodeMap(costCodes) {
  /** @type {Map<string, Record<string, any>>} */
  const map = new Map();
  for (const cc of costCodes) {
    if (cc.code) {
      map.set(String(cc.code).trim(), cc);
    }
  }
  return map;
}

/**
 * Build a lookup map from wage entries, keyed by trade/classification.
 * @param {Record<string, any>[]} wageEntries
 * @returns {Map<string, Record<string, any>>}
 */
function buildWageMap(wageEntries) {
  /** @type {Map<string, Record<string, any>>} */
  const map = new Map();
  for (const w of wageEntries) {
    const key = String(w.trade || w.classification || w.code || '').trim();
    if (key) {
      map.set(key, w);
    }
  }
  return map;
}

// ─── Transformation ─────────────────────────────────────────────────────────

/**
 * Transform a single item cost row into an Item Cost with Setup row.
 * Uses INDEX/MATCH patterns against cost codes and wage data.
 *
 * @param {Record<string, any>} itemRow - raw item cost row
 * @param {number} index - 0-based row index
 * @param {Map<string, Record<string, any>>} costCodeMap - cost code lookup by code
 * @param {Map<string, Record<string, any>>} wageMap - wage entry lookup by trade
 * @returns {ItemCostSetupRow}
 */
function transformRow(itemRow, index, costCodeMap, wageMap) {
  const accountingCode = String(itemRow.accountingCode || '').trim();
  const { prefix, suffix } = parseAccountingCode(accountingCode);
  const costType = String(itemRow.costType || '').trim().toUpperCase();
  const unitCost = num(itemRow.unitCost);
  const takeoffQty = num(itemRow.takeoffQuantity);
  const extCost = num(itemRow.extendedCost);
  const measuredQty = num(itemRow.measuredQuantity);

  // INDEX/MATCH: look up cost code by accounting code
  const costCode = costCodeMap.get(accountingCode);
  const division = costCode ? String(costCode.division || '') : '';
  const costCodeDescription = costCode ? String(costCode.description || '') : '';
  const costCodeDivision = costCode ? String(costCode.division || '') : '';

  // Determine labor vs material from cost type
  const isLabor = costType === 'LABOR' || costType === 'PRODUCTION QUANTITY';
  const isMaterial = costType === 'MATERIAL';
  const laborOrMaterial = isLabor ? 'Labor' : (isMaterial ? 'Material' : costType);

  // Cost category assignment
  let costCategory = 'Other';
  if (isLabor) costCategory = 'Labor';
  else if (isMaterial) costCategory = 'Material';
  else if (costType) costCategory = costType;

  // INDEX/MATCH: look up burdened labor rate from wage table
  // Match by division or accounting code prefix to wage entries
  let burdenedLaborRate = 0;
  if (isLabor && division) {
    const wageEntry = wageMap.get(division);
    if (wageEntry) {
      burdenedLaborRate = num(wageEntry.burdenedRate);
    }
  }

  // Calculate labor hours: for labor items, hours = takeoff quantity
  const laborHours = isLabor ? takeoffQty : 0;

  // Calculate costs
  // Labor cost = burdened rate × hours, or extended cost if no wage lookup
  const laborCost = isLabor
    ? (burdenedLaborRate > 0 ? round2(burdenedLaborRate * laborHours) : round2(extCost))
    : 0;

  // Material cost = extended cost for material items
  const materialCost = isMaterial ? round2(extCost) : 0;

  // Total cost = labor cost + material cost (or extended cost for other types)
  const totalCost = isLabor ? laborCost : (isMaterial ? materialCost : round2(extCost));

  // Source field tracking — which source produced this working field
  const sourceField = 'Item Cost CSV → Item Cost with Setup';

  return {
    id: generateId(),
    rowIndex: index + 1,
    scope: String(itemRow.scope || ''),
    areaDesignation1: String(itemRow.areaDesignation1 || ''),
    areaDesignation2: String(itemRow.areaDesignation2 || ''),
    areaDesignation3: String(itemRow.areaDesignation3 || ''),
    accountingCode,
    accountingCodePrefix: prefix,
    accountingCodeSuffix: suffix,
    itemName: String(itemRow.itemName || ''),
    costType: String(itemRow.costType || ''),
    unitCost,
    takeoffQuantity: takeoffQty,
    purchaseUnit: String(itemRow.purchaseUnit || ''),
    extendedCost: extCost,
    measuredQuantity: measuredQty,
    takeoffUnit: String(itemRow.takeoffUnit || ''),
    planName: String(itemRow.planName || ''),
    itemDescription: String(itemRow.itemDescription || ''),
    takeoffName: String(itemRow.takeoffName || ''),
    division,
    costCodeDescription,
    costCodeDivision,
    laborOrMaterial,
    burdenedLaborRate: round2(burdenedLaborRate),
    laborHours,
    laborCost,
    materialCost,
    totalCost,
    costCategory,
    sourceField,
  };
}

/**
 * Get the field source mapping — shows which source field produced which working field.
 * @returns {Record<string, string>}
 */
export function getFieldSources() {
  return {
    rowIndex: 'Generated (row number)',
    scope: 'Item Cost CSV → Scope',
    areaDesignation1: 'Item Cost CSV → Area Designation 1',
    areaDesignation2: 'Item Cost CSV → Area Designation 2',
    areaDesignation3: 'Item Cost CSV → Area Designation 3',
    accountingCode: 'Item Cost CSV → Accounting Code',
    accountingCodePrefix: 'Derived: LEFT(Accounting Code, SEARCH("-", Accounting Code) - 1)',
    accountingCodeSuffix: 'Derived: RIGHT(Accounting Code, LEN(Accounting Code) - SEARCH("-", Accounting Code))',
    itemName: 'Item Cost CSV → Item Name',
    costType: 'Item Cost CSV → Cost Type',
    unitCost: 'Item Cost CSV → Unit Cost',
    takeoffQuantity: 'Item Cost CSV → Takeoff Quantity',
    purchaseUnit: 'Item Cost CSV → Purchase Unit',
    extendedCost: 'Item Cost CSV → Extended Cost',
    measuredQuantity: 'Item Cost CSV → Measured Quantity',
    takeoffUnit: 'Item Cost CSV → Takeoff Unit',
    planName: 'Item Cost CSV → Plan Name',
    itemDescription: 'Item Cost CSV → Item Description',
    takeoffName: 'Item Cost CSV → Takeoff Name',
    division: 'INDEX/MATCH: Cost Codes[Division] WHERE Code = Accounting Code',
    costCodeDescription: 'INDEX/MATCH: Cost Codes[Description] WHERE Code = Accounting Code',
    costCodeDivision: 'INDEX/MATCH: Cost Codes[Division] WHERE Code = Accounting Code',
    laborOrMaterial: 'Derived: IFS(Cost Type = "LABOR" → "Labor", Cost Type = "MATERIAL" → "Material", else Cost Type)',
    burdenedLaborRate: 'INDEX/MATCH: Wage Calculator[Burdened Rate] WHERE Trade = Division',
    laborHours: 'Derived: IF(Labor, Takeoff Quantity, 0)',
    laborCost: 'Derived: IF(Labor, Burdened Rate × Labor Hours, 0)',
    materialCost: 'Derived: IF(Material, Extended Cost, 0)',
    totalCost: 'Derived: Labor Cost + Material Cost (or Extended Cost for other types)',
    costCategory: 'Derived: IFS(LABOR → "Labor", MATERIAL → "Material", else Cost Type)',
    sourceField: 'Metadata: transformation source',
  };
}

// ─── Public API ─────────────────────────────────────────────────────────────

/**
 * Pure transformation of item cost data into the working format.
 * Does NOT persist to IndexedDB. Used for deterministic recomputation.
 *
 * @param {Record<string, any>[]} itemCostRows - raw item cost rows
 * @param {Record<string, any>[]} costCodes - cost code catalog data
 * @param {Record<string, any>[]} wageEntries - wage calculator entries
 * @returns {ItemCostSetupRow[]}
 */
export function transformItemCostsPure(itemCostRows, costCodes, wageEntries) {
  const costCodeMap = buildCostCodeMap(costCodes);
  const wageMap = buildWageMap(wageEntries);

  /** @type {ItemCostSetupRow[]} */
  const rows = [];
  for (let i = 0; i < itemCostRows.length; i++) {
    const row = transformRow(itemCostRows[i], i, costCodeMap, wageMap);
    rows.push(row);
  }
  return rows;
}

/**
 * Run the full transformation of item cost data into the working format.
 * This is the main entry point — called when item cost CSV data changes.
 *
 * @param {string} projectId
 * @param {Record<string, any>[]} itemCostRows - raw item cost rows
 * @param {Record<string, any>[]} costCodes - cost code catalog data
 * @param {Record<string, any>[]} wageEntries - wage calculator entries
 * @param {string} sourceVersion - version ID of the source item cost data
 * @param {string} [author]
 * @returns {Promise<TransformResult>}
 */
export async function transformItemCosts(projectId, itemCostRows, costCodes, wageEntries, sourceVersion, author = 'system') {
  const costCodeMap = buildCostCodeMap(costCodes);
  const wageMap = buildWageMap(wageEntries);

  /** @type {ItemCostSetupRow[]} */
  const rows = [];

  for (let i = 0; i < itemCostRows.length; i++) {
    const row = transformRow(itemCostRows[i], i, costCodeMap, wageMap);
    rows.push(row);
  }

  const timestamp = new Date().toISOString();
  const fieldSources = getFieldSources();

  /** @type {Record<string, any>} */
  const record = {
    id: setupKey(projectId),
    projectId,
    type: 'item_cost_setup',
    data: rows,
    version: generateId(),
    timestamp,
    sourceVersion,
    rowCount: rows.length,
    fieldSources,
    author: author || 'system',
    changeSummary: `Transformation: ${rows.length} rows from item cost data`,
  };

  await putRecord(ESTIMATES_STORE, record);
  await logAuditEvent(
    'transform_item_cost_setup',
    'project',
    projectId,
    record.version,
    author || 'system',
    {
      changeSummary: record.changeSummary,
      rowCount: rows.length,
      sourceVersion,
    }
  );

  return { rows, rowCount: rows.length, timestamp, sourceVersion, fieldSources };
}

/**
 * Run incremental transformation — only re-transform rows whose inputs changed.
 * Compares old item cost data with new and only recomputes changed rows.
 *
 * @param {string} projectId
 * @param {Record<string, any>[]} newItemCostRows - new item cost rows
 * @param {Record<string, any>[]} oldItemCostRows - previous item cost rows
 * @param {Record<string, any>[]} costCodes - cost code catalog data
 * @param {Record<string, any>[]} wageEntries - wage calculator entries
 * @param {string} sourceVersion
 * @param {string} [author]
 * @returns {Promise<TransformResult>}
 */
export async function transformItemCostsIncremental(projectId, newItemCostRows, oldItemCostRows, costCodes, wageEntries, sourceVersion, author = 'system') {
  // If row count changed, do full re-transform
  if (newItemCostRows.length !== oldItemCostRows.length) {
    return transformItemCosts(projectId, newItemCostRows, costCodes, wageEntries, sourceVersion, author);
  }

  const costCodeMap = buildCostCodeMap(costCodes);
  const wageMap = buildWageMap(wageEntries);

  // Get existing setup data
  const existing = await getItemCostSetupData(projectId);
  if (!existing || existing.length !== oldItemCostRows.length) {
    return transformItemCosts(projectId, newItemCostRows, costCodes, wageEntries, sourceVersion, author);
  }

  /** @type {ItemCostSetupRow[]} */
  const rows = [...existing];
  let changedCount = 0;

  for (let i = 0; i < newItemCostRows.length; i++) {
    // Check if this row's inputs changed
    const oldRow = oldItemCostRows[i];
    const newRow = newItemCostRows[i];
    const inputsChanged =
      newRow.accountingCode !== oldRow.accountingCode ||
      newRow.costType !== oldRow.costType ||
      newRow.unitCost !== oldRow.unitCost ||
      newRow.takeoffQuantity !== oldRow.takeoffQuantity ||
      newRow.extendedCost !== oldRow.extendedCost ||
      newRow.measuredQuantity !== oldRow.measuredQuantity ||
      newRow.scope !== oldRow.scope ||
      newRow.itemName !== oldRow.itemName;

    if (inputsChanged) {
      rows[i] = transformRow(newRow, i, costCodeMap, wageMap);
      changedCount++;
    }
  }

  if (changedCount > 0) {
    const timestamp = new Date().toISOString();
    /** @type {Record<string, any>} */
    const record = {
      id: setupKey(projectId),
      projectId,
      type: 'item_cost_setup',
      data: rows,
      version: generateId(),
      timestamp,
      sourceVersion,
      rowCount: rows.length,
      fieldSources: getFieldSources(),
      author: author || 'system',
      changeSummary: `Incremental transformation: ${changedCount} of ${rows.length} rows updated`,
    };

    await putRecord(ESTIMATES_STORE, record);
    await logAuditEvent(
      'transform_item_cost_setup',
      'project',
      projectId,
      record.version,
      author || 'system',
      {
        changeSummary: record.changeSummary,
        rowCount: rows.length,
        changedCount,
        sourceVersion,
      }
    );
  }

  return { rows, rowCount: rows.length, timestamp: new Date().toISOString(), sourceVersion, fieldSources: getFieldSources() };
}

/**
 * Get the transformed item cost setup data for a project.
 * @param {string} projectId
 * @returns {Promise<ItemCostSetupRow[]>}
 */
export async function getItemCostSetupData(projectId) {
  const record = await getRecord(ESTIMATES_STORE, setupKey(projectId));
  if (!record) return [];
  return /** @type {ItemCostSetupRow[]} */ (record.data || []);
}

/**
 * Get the item cost setup metadata for a project.
 * @param {string} projectId
 * @returns {Promise<Record<string, any>|undefined>}
 */
export async function getItemCostSetupMeta(projectId) {
  return getRecord(ESTIMATES_STORE, setupKey(projectId));
}
