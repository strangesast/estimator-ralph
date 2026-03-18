/**
 * Estimate diff and change identification module.
 * Compares any two estimate versions at three levels:
 * 1. Input changes (user-entered data)
 * 2. Catalog changes (pinned catalog version differences)
 * 3. Output changes (computed value differences)
 *
 * Traces output changes to their root cause (input or catalog change).
 */

import { getEstimateVersion, getCatalogVersion } from './db.js';
import { getTypeLabel } from './estimate-versions.js';

// ── Types ────────────────────────────────────────────────────────────────────

/**
 * @typedef {Object} CellChange
 * @property {string} dataType
 * @property {number} rowIndex
 * @property {string} field
 * @property {any} valueA
 * @property {any} valueB
 * @property {'added'|'removed'|'modified'} changeType
 */

/**
 * @typedef {Object} CatalogChange
 * @property {string} catalogType
 * @property {string|null} versionA
 * @property {string|null} versionB
 * @property {boolean} changed
 * @property {number} addedCount
 * @property {number} removedCount
 * @property {number} modifiedCount
 */

/**
 * @typedef {Object} DiffSummary
 * @property {number} totalInputChanges
 * @property {number} totalOutputChanges
 * @property {number} totalCatalogChanges
 * @property {number} dollarImpact
 * @property {Record<string, { inputs: number, outputs: number }>} byCategory
 */

/**
 * @typedef {Object} VersionDiffResult
 * @property {string} versionIdA
 * @property {string} versionIdB
 * @property {string} versionNameA
 * @property {string} versionNameB
 * @property {CellChange[]} inputChanges
 * @property {CellChange[]} outputChanges
 * @property {CatalogChange[]} catalogChanges
 * @property {DiffSummary} summary
 * @property {number} durationMs
 */

// ── Input vs Output classification ──────────────────────────────────────────

/** Data types considered "input" (user-entered or imported data) */
const INPUT_TYPES = new Set([
  'scopes', 'itemcost', 'constructconnect', 'floorest',
  'equiptravel', 'allothercost', 'changeorder', 'tasks',
]);

/** Fields to skip during comparison (metadata, IDs, timestamps) */
const SKIP_FIELDS = new Set([
  'id', 'createdAt', 'updatedAt', 'projectId', 'type',
  'version', 'timestamp', 'sourceVersion', 'author',
  'changeSummary', 'rowCount', 'isComputed',
]);

/** Fields that represent dollar amounts (for dollar impact calculation) */
const DOLLAR_FIELDS = new Set([
  'extendedCost', 'unitCost', 'totalCost', 'totalMaterialCost',
  'totalLaborCost', 'laborCost', 'materialCost', 'grandTotal',
  'bidTotal', 'subtotal', 'cost', 'amount', 'total', 'revenue',
  'margin', 'overhead', 'netCost', 'grossCost', 'markupAmount',
  'budgetAmount', 'revenueAmount', 'accumulatedCost',
]);

// ── Helpers ──────────────────────────────────────────────────────────────────

/**
 * Compare two values for equality, handling floating-point precision.
 * @param {any} a
 * @param {any} b
 * @returns {boolean}
 */
function valuesEqual(a, b) {
  if (a === b) return true;
  if (a == null && b == null) return true;
  if (a == null || b == null) return false;
  if (typeof a === 'number' && typeof b === 'number') {
    if (!isFinite(a) && !isFinite(b)) return true;
    return Math.abs(a - b) < 1e-10;
  }
  if (typeof a === 'string' && typeof b === 'string') return a === b;
  return JSON.stringify(a) === JSON.stringify(b);
}

/**
 * Extract row data array from a snapshot record.
 * @param {Record<string, any>|undefined} record
 * @returns {Record<string, any>[]}
 */
function extractRows(record) {
  if (!record) return [];
  if (Array.isArray(record.data)) return record.data;
  return [];
}

/**
 * Compare two arrays of row data and return cell-level changes.
 * @param {string} dataType
 * @param {Record<string, any>[]} rowsA
 * @param {Record<string, any>[]} rowsB
 * @returns {CellChange[]}
 */
function compareRowArrays(dataType, rowsA, rowsB) {
  /** @type {CellChange[]} */
  const changes = [];
  const maxLen = Math.max(rowsA.length, rowsB.length);

  for (let i = 0; i < maxLen; i++) {
    const a = rowsA[i];
    const b = rowsB[i];

    if (!a && b) {
      for (const field of Object.keys(b)) {
        if (SKIP_FIELDS.has(field)) continue;
        changes.push({ dataType, rowIndex: i, field, valueA: undefined, valueB: b[field], changeType: 'added' });
      }
      continue;
    }
    if (a && !b) {
      for (const field of Object.keys(a)) {
        if (SKIP_FIELDS.has(field)) continue;
        changes.push({ dataType, rowIndex: i, field, valueA: a[field], valueB: undefined, changeType: 'removed' });
      }
      continue;
    }

    const allFields = new Set([...Object.keys(a), ...Object.keys(b)]);
    for (const field of allFields) {
      if (SKIP_FIELDS.has(field)) continue;
      const valA = /** @type {Record<string, any>} */ (a)[field];
      const valB = /** @type {Record<string, any>} */ (b)[field];
      if (!valuesEqual(valA, valB)) {
        /** @type {'added'|'removed'|'modified'} */
        let changeType = 'modified';
        if (valA == null) changeType = 'added';
        else if (valB == null) changeType = 'removed';
        changes.push({ dataType, rowIndex: i, field, valueA: valA, valueB: valB, changeType });
      }
    }
  }
  return changes;
}

/**
 * Compare catalog data between two pinned versions.
 * @param {string} catalogType
 * @param {string|null} versionIdA
 * @param {string|null} versionIdB
 * @returns {Promise<CatalogChange>}
 */
async function compareCatalog(catalogType, versionIdA, versionIdB) {
  if (versionIdA === versionIdB) {
    return { catalogType, versionA: versionIdA, versionB: versionIdB, changed: false, addedCount: 0, removedCount: 0, modifiedCount: 0 };
  }

  /** @type {Record<string, any>[]} */
  let dataA = [];
  /** @type {Record<string, any>[]} */
  let dataB = [];

  if (versionIdA) {
    const v = await getCatalogVersion(catalogType, versionIdA);
    if (v && Array.isArray(v.data)) dataA = v.data;
  }
  if (versionIdB) {
    const v = await getCatalogVersion(catalogType, versionIdB);
    if (v && Array.isArray(v.data)) dataB = v.data;
  }

  // Build maps by code field for comparison
  const keyField = catalogType === 'wages' ? 'trade' : 'code';
  /** @type {Map<string, Record<string, any>>} */
  const mapA = new Map();
  for (const row of dataA) {
    const key = /** @type {Record<string, any>} */ (row)[keyField];
    if (key != null) mapA.set(String(key), row);
  }
  /** @type {Map<string, Record<string, any>>} */
  const mapB = new Map();
  for (const row of dataB) {
    const key = /** @type {Record<string, any>} */ (row)[keyField];
    if (key != null) mapB.set(String(key), row);
  }

  let addedCount = 0;
  let removedCount = 0;
  let modifiedCount = 0;

  for (const [key, rowB] of mapB) {
    const rowA = mapA.get(key);
    if (!rowA) {
      addedCount++;
    } else {
      // Check if any fields changed
      const allFields = new Set([...Object.keys(rowA), ...Object.keys(rowB)]);
      for (const field of allFields) {
        if (SKIP_FIELDS.has(field)) continue;
        if (!valuesEqual(/** @type {Record<string, any>} */ (rowA)[field], /** @type {Record<string, any>} */ (rowB)[field])) {
          modifiedCount++;
          break;
        }
      }
    }
  }
  for (const key of mapA.keys()) {
    if (!mapB.has(key)) removedCount++;
  }

  return {
    catalogType,
    versionA: versionIdA,
    versionB: versionIdB,
    changed: addedCount + removedCount + modifiedCount > 0,
    addedCount,
    removedCount,
    modifiedCount,
  };
}

/**
 * Calculate dollar impact from output changes.
 * @param {CellChange[]} changes
 * @returns {number}
 */
function calculateDollarImpact(changes) {
  let impact = 0;
  for (const c of changes) {
    if (!DOLLAR_FIELDS.has(c.field)) continue;
    const a = typeof c.valueA === 'number' ? c.valueA : 0;
    const b = typeof c.valueB === 'number' ? c.valueB : 0;
    impact += b - a;
  }
  return impact;
}

// ── Main Diff ────────────────────────────────────────────────────────────────

/**
 * Compare two estimate versions and produce a three-level diff.
 * @param {string} projectId
 * @param {string} versionIdA - "from" version
 * @param {string} versionIdB - "to" version
 * @returns {Promise<VersionDiffResult>}
 */
export async function diffVersions(projectId, versionIdA, versionIdB) {
  const startTime = performance.now();

  const versionA = await getEstimateVersion(projectId, versionIdA);
  const versionB = await getEstimateVersion(projectId, versionIdB);
  if (!versionA) throw new Error(`Version not found: ${versionIdA}`);
  if (!versionB) throw new Error(`Version not found: ${versionIdB}`);

  const dataA = versionA.data || {};
  const dataB = versionB.data || {};
  const pinsA = versionA.catalogPins || {};
  const pinsB = versionB.catalogPins || {};

  // 1. Compare catalogs
  const catalogChanges = await Promise.all([
    compareCatalog('cost_codes', pinsA.costCodeVersionId || null, pinsB.costCodeVersionId || null),
    compareCatalog('material_codes', pinsA.materialCodeVersionId || null, pinsB.materialCodeVersionId || null),
    compareCatalog('wages', pinsA.wageVersionId || null, pinsB.wageVersionId || null),
  ]);

  // 2. Compare all data types
  const allDataTypes = new Set([...Object.keys(dataA), ...Object.keys(dataB)]);
  /** @type {CellChange[]} */
  const inputChanges = [];
  /** @type {CellChange[]} */
  const outputChanges = [];
  /** @type {Record<string, { inputs: number, outputs: number }>} */
  const byCategory = {};

  for (const dataType of allDataTypes) {
    const recordA = dataA[dataType];
    const recordB = dataB[dataType];

    // Handle multi-field records (cost budget, revenue budget, change order)
    if (dataType === 'costbudget') {
      const accumA = recordA && Array.isArray(recordA.accumData) ? recordA.accumData : [];
      const accumB = recordB && Array.isArray(recordB.accumData) ? recordB.accumData : [];
      const budgetA = recordA && Array.isArray(recordA.budgetData) ? recordA.budgetData : [];
      const budgetB = recordB && Array.isArray(recordB.budgetData) ? recordB.budgetData : [];
      const accumChanges = compareRowArrays('costbudget_accum', accumA, accumB);
      const budgetChanges = compareRowArrays('costbudget', budgetA, budgetB);
      outputChanges.push(...accumChanges, ...budgetChanges);
      byCategory['costbudget'] = { inputs: 0, outputs: accumChanges.length + budgetChanges.length };
      continue;
    }
    if (dataType === 'revenuebudget') {
      const crbA = recordA && Array.isArray(recordA.crbData) ? recordA.crbData : [];
      const crbB = recordB && Array.isArray(recordB.crbData) ? recordB.crbData : [];
      const rbaA = recordA && Array.isArray(recordA.rbaData) ? recordA.rbaData : [];
      const rbaB = recordB && Array.isArray(recordB.rbaData) ? recordB.rbaData : [];
      const rbA = recordA && Array.isArray(recordA.rbData) ? recordA.rbData : [];
      const rbB = recordB && Array.isArray(recordB.rbData) ? recordB.rbData : [];
      const crbChanges = compareRowArrays('revenuebudget_crb', crbA, crbB);
      const rbaChanges = compareRowArrays('revenuebudget_rba', rbaA, rbaB);
      const rbChanges = compareRowArrays('revenuebudget', rbA, rbB);
      outputChanges.push(...crbChanges, ...rbaChanges, ...rbChanges);
      byCategory['revenuebudget'] = { inputs: 0, outputs: crbChanges.length + rbaChanges.length + rbChanges.length };
      continue;
    }
    if (dataType === 'changeorder') {
      const coDataA = extractRows(recordA);
      const coDataB = extractRows(recordB);
      const coBudgetA = recordA && Array.isArray(recordA.budgetData) ? recordA.budgetData : [];
      const coBudgetB = recordB && Array.isArray(recordB.budgetData) ? recordB.budgetData : [];
      const coChanges = compareRowArrays('changeorder', coDataA, coDataB);
      const coBudgetChanges = compareRowArrays('changeorder_budget', coBudgetA, coBudgetB);
      inputChanges.push(...coChanges);
      outputChanges.push(...coBudgetChanges);
      byCategory['changeorder'] = { inputs: coChanges.length, outputs: coBudgetChanges.length };
      continue;
    }

    const rowsA = extractRows(recordA);
    const rowsB = extractRows(recordB);
    const changes = compareRowArrays(dataType, rowsA, rowsB);

    if (INPUT_TYPES.has(dataType)) {
      inputChanges.push(...changes);
      byCategory[dataType] = { inputs: changes.length, outputs: 0 };
    } else {
      outputChanges.push(...changes);
      byCategory[dataType] = { inputs: 0, outputs: changes.length };
    }
  }

  const totalCatalogChanges = catalogChanges.reduce((sum, c) => sum + c.addedCount + c.removedCount + c.modifiedCount, 0);
  const dollarImpact = calculateDollarImpact(outputChanges);

  const durationMs = Math.round(performance.now() - startTime);

  return {
    versionIdA,
    versionIdB,
    versionNameA: versionA.versionName || versionIdA,
    versionNameB: versionB.versionName || versionIdB,
    inputChanges,
    outputChanges,
    catalogChanges,
    summary: {
      totalInputChanges: inputChanges.length,
      totalOutputChanges: outputChanges.length,
      totalCatalogChanges,
      dollarImpact,
      byCategory,
    },
    durationMs,
  };
}

// ── CSV Export ────────────────────────────────────────────────────────────────

/**
 * Export diff result as CSV string.
 * @param {VersionDiffResult} diff
 * @returns {string}
 */
export function exportDiffAsCSV(diff) {
  const rows = [
    ['Level', 'Data Type', 'Row', 'Field', 'Change Type', 'Value A (' + diff.versionNameA + ')', 'Value B (' + diff.versionNameB + ')'],
  ];

  // Catalog changes summary
  for (const cc of diff.catalogChanges) {
    if (cc.changed) {
      rows.push([
        'Catalog',
        cc.catalogType,
        '',
        '',
        'changed',
        cc.versionA || '(none)',
        cc.versionB || '(none)',
      ]);
    }
  }

  // Input changes
  for (const c of diff.inputChanges) {
    rows.push([
      'Input',
      getTypeLabel(c.dataType) || c.dataType,
      String(c.rowIndex + 1),
      c.field,
      c.changeType,
      c.valueA != null ? String(c.valueA) : '',
      c.valueB != null ? String(c.valueB) : '',
    ]);
  }

  // Output changes
  for (const c of diff.outputChanges) {
    rows.push([
      'Output',
      getTypeLabel(c.dataType) || c.dataType,
      String(c.rowIndex + 1),
      c.field,
      c.changeType,
      c.valueA != null ? String(c.valueA) : '',
      c.valueB != null ? String(c.valueB) : '',
    ]);
  }

  // CSV encode
  return rows.map((row) =>
    row.map((cell) => {
      const s = String(cell);
      if (s.includes(',') || s.includes('"') || s.includes('\n')) {
        return '"' + s.replace(/"/g, '""') + '"';
      }
      return s;
    }).join(',')
  ).join('\n') + '\n';
}
