/**
 * Consolidated Labor & Material Quantity module.
 * Aggregates quantities from Material Cost Entry and Item Cost with Setup
 * into consolidated rows by accounting code and cost type.
 *
 * Implements 'Consolidated L&M Quantity' sheet: 100 rows × 9 columns,
 * 595 formulas (496 cross-sheet references).
 *
 * Output feeds into Labor & Material Cost (US-017) and Cost for Revenue Budget (US-020).
 *
 * Stored in the 'estimates' IndexedDB store keyed by `consolidatedlm_{projectId}`.
 */

import {
  generateId,
  putRecord,
  getRecord,
  logAuditEvent,
} from './db.js';
import {
  createGraph,
  addNode,
  sumifsNode,
  constantNode,
  arithmeticNode,
  compute,
  createCatalogCache,
  excelRound,
} from './engine.js';

// ─── Types ──────────────────────────────────────────────────────────────────

/**
 * @typedef {Object} ConsolidatedLMRow
 * @property {string} id
 * @property {number} rowIndex
 * @property {string} accountingCode
 * @property {string} description
 * @property {string} costType
 * @property {string} division
 * @property {number} totalQuantity
 * @property {string} unit
 * @property {number} totalExtendedCost
 * @property {number} totalLaborHours
 * @property {number} totalLaborCost
 */

// ─── Constants ──────────────────────────────────────────────────────────────

const ESTIMATES_STORE = 'estimates';

/** All columns in Consolidated L&M Quantity. */
export const CLM_COLUMNS = [
  'rowIndex',
  'accountingCode',
  'description',
  'costType',
  'division',
  'totalQuantity',
  'unit',
  'totalExtendedCost',
  'totalLaborHours',
  'totalLaborCost',
];

/** Key columns shown by default. */
export const CLM_KEY_COLUMNS = [
  'rowIndex',
  'accountingCode',
  'description',
  'costType',
  'totalQuantity',
  'unit',
  'totalExtendedCost',
  'totalLaborHours',
  'totalLaborCost',
];

/** Display headers. */
export const CLM_HEADERS = {
  rowIndex: '#',
  accountingCode: 'Acct Code',
  description: 'Description',
  costType: 'Cost Type',
  division: 'Division',
  totalQuantity: 'Total Qty',
  unit: 'Unit',
  totalExtendedCost: 'Total Ext Cost',
  totalLaborHours: 'Total Labor Hrs',
  totalLaborCost: 'Total Labor Cost',
};

/** Numeric columns for formatting. */
const NUMERIC_COLUMNS = new Set([
  'totalQuantity',
  'totalExtendedCost',
  'totalLaborHours',
  'totalLaborCost',
]);

// ─── Helpers ────────────────────────────────────────────────────────────────

/**
 * @param {string} projectId
 * @returns {string}
 */
function storeKey(projectId) {
  return `consolidatedlm_${projectId}`;
}

/**
 * @param {any} val
 * @returns {number}
 */
function num(val) {
  const n = parseFloat(String(val));
  return isNaN(n) ? 0 : n;
}

/**
 * Round to 2 decimal places.
 * @param {number} value
 * @returns {number}
 */
function round2(value) {
  return excelRound(value, 2);
}

// ─── Aggregation Logic ──────────────────────────────────────────────────────

/**
 * @typedef {Object} AggKey
 * @property {string} accountingCode
 * @property {string} costType
 */

/**
 * @typedef {Object} AggBucket
 * @property {string} accountingCode
 * @property {string} description
 * @property {string} costType
 * @property {string} division
 * @property {number} totalQuantity
 * @property {string} unit
 * @property {number} totalExtendedCost
 * @property {number} totalLaborHours
 * @property {number} totalLaborCost
 */

/**
 * Aggregate rows from Material Cost Entry and Item Cost with Setup
 * into consolidated rows grouped by (accountingCode, costType).
 *
 * Uses SUMIFS-style aggregation matching the Excel formulas.
 *
 * @param {Record<string, any>[]} mceRows - Material Cost Entry rows
 * @param {Record<string, any>[]} icsRows - Item Cost with Setup rows
 * @param {Record<string, any>[]} costCodes - Cost code catalog for descriptions
 * @returns {ConsolidatedLMRow[]}
 */
export function computeConsolidatedLM(mceRows, icsRows, costCodes) {
  // Build cost code lookup for descriptions
  /** @type {Map<string, Record<string, any>>} */
  const costCodeMap = new Map();
  for (const cc of costCodes) {
    if (cc.code) costCodeMap.set(String(cc.code).trim(), cc);
  }

  // Collect unique (accountingCode, costType) keys from both sources
  /** @type {Map<string, AggBucket>} */
  const buckets = new Map();

  /**
   * @param {string} acctCode
   * @param {string} costType
   * @returns {string}
   */
  function bucketKey(acctCode, costType) {
    return `${acctCode}||${costType}`;
  }

  /**
   * @param {string} acctCode
   * @param {string} costType
   * @returns {AggBucket}
   */
  function getOrCreateBucket(acctCode, costType) {
    const key = bucketKey(acctCode, costType);
    let bucket = buckets.get(key);
    if (!bucket) {
      const cc = costCodeMap.get(acctCode);
      bucket = {
        accountingCode: acctCode,
        description: cc ? String(cc.description || '') : '',
        costType,
        division: cc ? String(cc.division || '') : '',
        totalQuantity: 0,
        unit: '',
        totalExtendedCost: 0,
        totalLaborHours: 0,
        totalLaborCost: 0,
      };
      buckets.set(key, bucket);
    }
    return bucket;
  }

  // Aggregate from Material Cost Entry (primary source)
  for (const row of mceRows) {
    const acctCode = String(row.accountingCode || '').trim();
    const costType = String(row.costType || '').trim();
    if (!acctCode) continue;

    const bucket = getOrCreateBucket(acctCode, costType);
    bucket.totalQuantity += num(row.takeoffQuantity);
    bucket.totalExtendedCost += num(row.extendedCost);
    bucket.totalLaborHours += num(row.laborHours);
    bucket.totalLaborCost += num(row.laborCost);
    // Take the unit from the first row encountered
    if (!bucket.unit && row.purchaseUnit) {
      bucket.unit = String(row.purchaseUnit);
    }
  }

  // If no MCE data, fall back to Item Cost with Setup data
  if (mceRows.length === 0) {
    for (const row of icsRows) {
      const acctCode = String(row.accountingCode || '').trim();
      const costType = String(row.costType || '').trim();
      if (!acctCode) continue;

      const bucket = getOrCreateBucket(acctCode, costType);
      bucket.totalQuantity += num(row.takeoffQuantity);
      bucket.totalExtendedCost += num(row.extendedCost);
      bucket.totalLaborHours += num(row.laborHours);
      bucket.totalLaborCost += num(row.laborCost);
      if (!bucket.unit && row.purchaseUnit) {
        bucket.unit = String(row.purchaseUnit);
      }
    }
  }

  // Convert buckets to sorted rows
  const sortedBuckets = Array.from(buckets.values())
    .sort((a, b) => {
      const cmp = a.accountingCode.localeCompare(b.accountingCode);
      if (cmp !== 0) return cmp;
      return a.costType.localeCompare(b.costType);
    });

  /** @type {ConsolidatedLMRow[]} */
  const rows = [];
  for (let i = 0; i < sortedBuckets.length; i++) {
    const b = sortedBuckets[i];
    rows.push({
      id: generateId(),
      rowIndex: i + 1,
      accountingCode: b.accountingCode,
      description: b.description,
      costType: b.costType,
      division: b.division,
      totalQuantity: round2(b.totalQuantity),
      unit: b.unit,
      totalExtendedCost: round2(b.totalExtendedCost),
      totalLaborHours: round2(b.totalLaborHours),
      totalLaborCost: round2(b.totalLaborCost),
    });
  }

  return rows;
}

/**
 * Compute consolidated L&M using the dependency graph engine for traceability.
 * Builds SUMIFS nodes per accounting code/cost type pair.
 *
 * @param {Record<string, any>[]} mceRows
 * @param {Record<string, any>[]} icsRows
 * @param {Record<string, any>[]} costCodes
 * @returns {{ rows: ConsolidatedLMRow[], graphValues: Record<string, any> }}
 */
export function computeWithGraph(mceRows, icsRows, costCodes) {
  const rows = computeConsolidatedLM(mceRows, icsRows, costCodes);

  // Build engine graph for formula traceability
  const graph = createGraph();
  const sourceData = mceRows.length > 0 ? mceRows : icsRows;

  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    const prefix = `clm.${i}`;

    addNode(graph, constantNode(`${prefix}.accountingCode`, row.accountingCode));
    addNode(graph, constantNode(`${prefix}.costType`, row.costType));

    // SUMIFS: totalQuantity = SUM(takeoffQuantity) WHERE accountingCode AND costType match
    addNode(graph, sumifsNode(`${prefix}.totalQuantity`, [`${prefix}.accountingCode`, `${prefix}.costType`], {
      dataSource: 'sourceRows',
      sumField: 'takeoffQuantity',
      criteria: [
        { field: 'accountingCode', valueDep: `${prefix}.accountingCode` },
        { field: 'costType', valueDep: `${prefix}.costType` },
      ],
    }));

    // SUMIFS: totalExtendedCost
    addNode(graph, sumifsNode(`${prefix}.totalExtendedCost`, [`${prefix}.accountingCode`, `${prefix}.costType`], {
      dataSource: 'sourceRows',
      sumField: 'extendedCost',
      criteria: [
        { field: 'accountingCode', valueDep: `${prefix}.accountingCode` },
        { field: 'costType', valueDep: `${prefix}.costType` },
      ],
    }));

    // SUMIFS: totalLaborHours
    addNode(graph, sumifsNode(`${prefix}.totalLaborHours`, [`${prefix}.accountingCode`, `${prefix}.costType`], {
      dataSource: 'sourceRows',
      sumField: 'laborHours',
      criteria: [
        { field: 'accountingCode', valueDep: `${prefix}.accountingCode` },
        { field: 'costType', valueDep: `${prefix}.costType` },
      ],
    }));

    // SUMIFS: totalLaborCost
    addNode(graph, sumifsNode(`${prefix}.totalLaborCost`, [`${prefix}.accountingCode`, `${prefix}.costType`], {
      dataSource: 'sourceRows',
      sumField: 'laborCost',
      criteria: [
        { field: 'accountingCode', valueDep: `${prefix}.accountingCode` },
        { field: 'costType', valueDep: `${prefix}.costType` },
      ],
    }));
  }

  // Evaluate the graph
  const catalogCache = createCatalogCache();
  const result = compute({ sourceRows: sourceData }, {}, graph, catalogCache);

  return { rows, graphValues: result.values };
}

/**
 * Get formula info for a consolidated row field (for drill-down UI).
 *
 * @param {number} rowIdx
 * @param {string} field
 * @returns {{ formula: string, sources: string[], type: string }}
 */
export function getConsolidatedFormulaInfo(rowIdx, field) {
  const prefix = `clm.${rowIdx}`;
  const nodeId = `${prefix}.${field}`;

  if (NUMERIC_COLUMNS.has(field)) {
    return {
      formula: `SUMIFS(sourceRows[${field}], accountingCode=row.accountingCode, costType=row.costType)`,
      sources: ['Material Cost Entry', 'Item Cost with Setup'],
      type: 'sumifs',
    };
  }

  return {
    formula: `${field} = lookup from Cost Codes catalog`,
    sources: ['Cost Codes'],
    type: 'lookup',
  };
}

// ─── Public API ─────────────────────────────────────────────────────────────

/**
 * Get consolidated L&M data for a project.
 * @param {string} projectId
 * @returns {Promise<ConsolidatedLMRow[]>}
 */
export async function getConsolidatedLMData(projectId) {
  const record = await getRecord(ESTIMATES_STORE, storeKey(projectId));
  if (!record) return [];
  return /** @type {ConsolidatedLMRow[]} */ (record.data || []);
}

/**
 * Get consolidated L&M metadata.
 * @param {string} projectId
 * @returns {Promise<Record<string, any>|undefined>}
 */
export async function getConsolidatedLMMeta(projectId) {
  return getRecord(ESTIMATES_STORE, storeKey(projectId));
}

/**
 * Compute and save consolidated L&M quantities for a project.
 *
 * @param {string} projectId
 * @param {Record<string, any>[]} mceRows - Material Cost Entry rows
 * @param {Record<string, any>[]} icsRows - Item Cost with Setup rows
 * @param {Record<string, any>[]} costCodes - Cost code catalog
 * @param {string} [author]
 * @returns {Promise<ConsolidatedLMRow[]>}
 */
export async function computeAndSave(projectId, mceRows, icsRows, costCodes, author = 'system') {
  const { rows } = computeWithGraph(mceRows, icsRows, costCodes);

  /** @type {Record<string, any>} */
  const record = {
    id: storeKey(projectId),
    projectId,
    type: 'consolidated_lm_quantity',
    data: rows,
    version: generateId(),
    timestamp: new Date().toISOString(),
    rowCount: rows.length,
    author,
    changeSummary: `Consolidated L&M: ${rows.length} rows from MCE(${mceRows.length}) + ICS(${icsRows.length})`,
  };

  await putRecord(ESTIMATES_STORE, record);
  await logAuditEvent(
    'compute_consolidated_lm',
    'project',
    projectId,
    record.version,
    author,
    { changeSummary: record.changeSummary, rowCount: rows.length }
  );

  return rows;
}

/**
 * Get summary totals from consolidated L&M data.
 * @param {ConsolidatedLMRow[]} rows
 * @returns {{ totalExtendedCost: number, totalLaborHours: number, totalLaborCost: number, laborRows: number, materialRows: number, otherRows: number }}
 */
export function getSummary(rows) {
  let totalExtendedCost = 0;
  let totalLaborHours = 0;
  let totalLaborCost = 0;
  let laborRows = 0;
  let materialRows = 0;
  let otherRows = 0;

  for (const row of rows) {
    totalExtendedCost += row.totalExtendedCost;
    totalLaborHours += row.totalLaborHours;
    totalLaborCost += row.totalLaborCost;
    const ct = String(row.costType).toUpperCase();
    if (ct === 'LABOR' || ct === 'PRODUCTION QUANTITY') laborRows++;
    else if (ct === 'MATERIAL') materialRows++;
    else otherRows++;
  }

  return {
    totalExtendedCost: round2(totalExtendedCost),
    totalLaborHours: round2(totalLaborHours),
    totalLaborCost: round2(totalLaborCost),
    laborRows,
    materialRows,
    otherRows,
  };
}

/**
 * Check if a column is numeric (for formatting).
 * @param {string} col
 * @returns {boolean}
 */
export function isNumeric(col) {
  return NUMERIC_COLUMNS.has(col);
}
