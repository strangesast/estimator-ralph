/**
 * All Other Cost module.
 * Implements 'All Other Cost' sheet: 38 rows × 8 columns, 99 formulas, 75 cross-refs.
 *
 * Captures miscellaneous costs not covered by L&M or Equipment & Travel:
 * permits, bonds, insurance, overhead allocations, contingency, etc.
 *
 * Stored in the 'estimates' IndexedDB store keyed by `allothercost_{projectId}`.
 */

import {
  generateId,
  putRecord,
  getRecord,
  logAuditEvent,
} from './db.js';
import { excelRound } from './engine.js';

// ─── Types ──────────────────────────────────────────────────────────────────

/**
 * @typedef {Object} AllOtherCostRow
 * @property {string} id
 * @property {number} rowIndex
 * @property {string} accountingCode
 * @property {string} description
 * @property {string} costCategory
 * @property {number} quantity
 * @property {string} unit
 * @property {number} unitCost
 * @property {number} extendedCost
 * @property {string} notes
 */

// ─── Constants ──────────────────────────────────────────────────────────────

const ESTIMATES_STORE = 'estimates';

/** All columns. */
export const AOC_COLUMNS = [
  'rowIndex',
  'accountingCode',
  'description',
  'costCategory',
  'quantity',
  'unit',
  'unitCost',
  'extendedCost',
  'notes',
];

/** Key columns shown by default. */
export const AOC_KEY_COLUMNS = [
  'rowIndex',
  'accountingCode',
  'description',
  'costCategory',
  'quantity',
  'unitCost',
  'extendedCost',
];

/** Display headers. */
export const AOC_HEADERS = {
  rowIndex: '#',
  accountingCode: 'Acct Code',
  description: 'Description',
  costCategory: 'Category',
  quantity: 'Qty',
  unit: 'Unit',
  unitCost: 'Unit Cost',
  extendedCost: 'Extended Cost',
  notes: 'Notes',
};

/** Numeric columns. */
const NUMERIC_COLUMNS = new Set([
  'quantity',
  'unitCost',
  'extendedCost',
]);

/** Editable columns. */
const EDITABLE_COLUMNS = new Set([
  'accountingCode',
  'description',
  'costCategory',
  'quantity',
  'unit',
  'unitCost',
  'notes',
]);

/** Common cost categories (defaults — use getOtherCostCategories() for data-driven list). */
export const COST_CATEGORIES = [
  'Permits & Fees',
  'Bonds',
  'Insurance',
  'General Conditions',
  'Overhead',
  'Contingency',
  'Taxes',
  'Warranty',
  'Cleanup',
  'Testing & Inspection',
  'Temporary Utilities',
  'Other',
];

/**
 * Get other cost categories from the configurer catalog with fallback to defaults.
 * @returns {Promise<string[]>}
 */
export async function getOtherCostCategories() {
  try {
    const { getCategoriesByGroup } = await import('./configurer.js');
    const cats = await getCategoriesByGroup('other');
    if (cats.length > 0) return cats.map((c) => c.name);
  } catch (_e) { /* fallback */ }
  return COST_CATEGORIES;
}

// ─── Helpers ────────────────────────────────────────────────────────────────

/**
 * @param {string} projectId
 * @returns {string}
 */
function storeKey(projectId) {
  return `allothercost_${projectId}`;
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
 * @param {number} value
 * @returns {number}
 */
function round2(value) {
  return excelRound(value, 2);
}

// ─── Computation ────────────────────────────────────────────────────────────

/**
 * Compute derived fields for a single row.
 * @param {Record<string, any>} row
 * @returns {Record<string, any>}
 */
export function computeRow(row) {
  const quantity = num(row.quantity);
  const unitCost = num(row.unitCost);
  const extendedCost = round2(quantity * unitCost);

  return {
    ...row,
    extendedCost,
  };
}

/**
 * Compute all other cost rows from project/scope configuration.
 *
 * @param {Record<string, any>[]} scopeRows - Scopes data
 * @param {Record<string, any>[]} costCodes - Cost code catalog
 * @param {Record<string, any>[]} existingRows - Previously saved rows
 * @returns {AllOtherCostRow[]}
 */
export function computeAllOtherCost(scopeRows, costCodes, existingRows) {
  // If we have existing rows, just recompute derived fields
  if (existingRows.length > 0) {
    return existingRows.map((row, i) => {
      const computed = computeRow(row);
      return /** @type {AllOtherCostRow} */ ({
        ...computed,
        id: row.id || generateId(),
        rowIndex: i + 1,
      });
    });
  }

  // Build cost code lookup
  /** @type {Map<string, Record<string, any>>} */
  const costCodeMap = new Map();
  for (const cc of costCodes) {
    if (cc.code) costCodeMap.set(String(cc.code).trim(), cc);
  }

  // Generate initial rows from scopes that have "other" cost types
  /** @type {AllOtherCostRow[]} */
  const rows = [];
  let idx = 0;

  for (const scope of scopeRows) {
    const acctCode = String(scope.accountingCode || '').trim();
    const costType = String(scope.costType || '').trim().toUpperCase();
    const cc = acctCode ? costCodeMap.get(acctCode) : undefined;

    // Check if scope relates to "other" cost types
    const isOther = costType === 'OTHER' ||
      costType === 'GENERAL CONDITIONS' ||
      costType === 'OVERHEAD' ||
      costType === 'CONTINGENCY' ||
      costType === 'BOND' ||
      costType === 'PERMIT' ||
      costType === 'INSURANCE' ||
      String(scope.otherCost || '') !== '' ||
      String(scope.otherUnitCost || '') !== '';

    if (!isOther) continue;

    idx++;
    const baseRow = {
      id: generateId(),
      rowIndex: idx,
      accountingCode: acctCode,
      description: cc ? String(cc.description || '') : String(scope.description || ''),
      costCategory: costType || 'Other',
      quantity: num(scope.takeoffQuantity || scope.estimatedQuantity || 1),
      unit: String(scope.unitOfMeasure || 'LS'),
      unitCost: num(scope.otherUnitCost || 0),
      notes: '',
    };

    const computed = computeRow(baseRow);
    rows.push(/** @type {AllOtherCostRow} */ (computed));
  }

  return rows;
}

// ─── Summary ────────────────────────────────────────────────────────────────

/**
 * Get summary totals.
 * @param {AllOtherCostRow[]} rows
 * @returns {{ totalCost: number, totalRows: number, byCategory: Record<string, number> }}
 */
export function getSummary(rows) {
  let totalCost = 0;
  /** @type {Record<string, number>} */
  const byCategory = {};

  for (const row of rows) {
    totalCost += row.extendedCost;
    const cat = row.costCategory || 'Other';
    byCategory[cat] = (byCategory[cat] || 0) + row.extendedCost;
  }

  return {
    totalCost: round2(totalCost),
    totalRows: rows.length,
    byCategory,
  };
}

// ─── CRUD ───────────────────────────────────────────────────────────────────

/**
 * Get all other cost data for a project.
 * @param {string} projectId
 * @returns {Promise<AllOtherCostRow[]>}
 */
export async function getAllOtherCostData(projectId) {
  const record = await getRecord(ESTIMATES_STORE, storeKey(projectId));
  if (!record) return [];
  return /** @type {AllOtherCostRow[]} */ (record.data || []);
}

/**
 * Get metadata.
 * @param {string} projectId
 * @returns {Promise<Record<string, any>|undefined>}
 */
export async function getAllOtherCostMeta(projectId) {
  return getRecord(ESTIMATES_STORE, storeKey(projectId));
}

/**
 * Add a new row.
 * @param {string} projectId
 * @returns {Promise<AllOtherCostRow[]>}
 */
export async function addRow(projectId) {
  const rows = await getAllOtherCostData(projectId);
  const newRow = computeRow({
    id: generateId(),
    rowIndex: rows.length + 1,
    accountingCode: '',
    description: '',
    costCategory: 'Other',
    quantity: 1,
    unit: 'LS',
    unitCost: 0,
    notes: '',
  });
  rows.push(/** @type {AllOtherCostRow} */ (newRow));
  await saveData(projectId, rows);
  return rows;
}

/**
 * Update a cell value.
 * @param {string} projectId
 * @param {string} rowId
 * @param {string} field
 * @param {any} value
 * @returns {Promise<AllOtherCostRow[]>}
 */
export async function updateCell(projectId, rowId, field, value) {
  const rows = await getAllOtherCostData(projectId);
  const row = rows.find((r) => r.id === rowId);
  if (!row) return rows;
  /** @type {Record<string, any>} */
  const r = row;
  r[field] = NUMERIC_COLUMNS.has(field) ? num(value) : value;
  const computed = computeRow(r);
  Object.assign(row, computed);
  await saveData(projectId, rows);
  return rows;
}

/**
 * Delete a row.
 * @param {string} projectId
 * @param {string} rowId
 * @returns {Promise<AllOtherCostRow[]>}
 */
export async function deleteRow(projectId, rowId) {
  let rows = await getAllOtherCostData(projectId);
  rows = rows.filter((r) => r.id !== rowId);
  rows.forEach((r, i) => { r.rowIndex = i + 1; });
  await saveData(projectId, rows);
  return rows;
}

/**
 * Save data to store.
 * @param {string} projectId
 * @param {AllOtherCostRow[]} rows
 * @param {string} [author]
 * @returns {Promise<void>}
 */
async function saveData(projectId, rows, author = 'user') {
  /** @type {Record<string, any>} */
  const record = {
    id: storeKey(projectId),
    projectId,
    type: 'all_other_cost',
    data: rows,
    version: generateId(),
    timestamp: new Date().toISOString(),
    rowCount: rows.length,
    author,
  };
  await putRecord(ESTIMATES_STORE, record);
}

/**
 * Compute and save all other cost data.
 * @param {string} projectId
 * @param {Record<string, any>[]} scopeRows
 * @param {Record<string, any>[]} costCodes
 * @param {string} [author]
 * @returns {Promise<AllOtherCostRow[]>}
 */
export async function computeAndSave(projectId, scopeRows, costCodes, author = 'system') {
  const existingRows = await getAllOtherCostData(projectId);
  const rows = computeAllOtherCost(scopeRows, costCodes, existingRows);

  /** @type {Record<string, any>} */
  const record = {
    id: storeKey(projectId),
    projectId,
    type: 'all_other_cost',
    data: rows,
    version: generateId(),
    timestamp: new Date().toISOString(),
    rowCount: rows.length,
    author,
    changeSummary: `All Other Cost: ${rows.length} rows`,
  };

  await putRecord(ESTIMATES_STORE, record);
  await logAuditEvent(
    'compute_all_other_cost',
    'project',
    projectId,
    record.version,
    author,
    { changeSummary: record.changeSummary, rowCount: rows.length }
  );

  return rows;
}

/**
 * Check if a column is numeric.
 * @param {string} col
 * @returns {boolean}
 */
export function isNumeric(col) {
  return NUMERIC_COLUMNS.has(col);
}

/**
 * Check if a column is editable.
 * @param {string} col
 * @returns {boolean}
 */
export function isEditable(col) {
  return EDITABLE_COLUMNS.has(col);
}
