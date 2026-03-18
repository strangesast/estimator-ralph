/**
 * Deterministic recomputation module.
 * Re-runs the full calculation chain from a version snapshot using pinned catalog versions.
 * Produces byte-identical output when inputs and catalogs are unchanged.
 * Compares recomputed outputs against stored snapshot and flags differences.
 */

import { getCatalogVersion } from './db.js';
import { transformItemCostsPure } from './item-cost-setup.js';
import { initFromItemCostSetupPure, evaluateFormulas as evaluateMCEFormulas } from './material-cost-entry.js';
import { evaluateFormulas as evaluateFloorFormulas } from './floor-estimating.js';
import { computeWithGraph as computeConsolidatedLM } from './consolidated-lm.js';
import { computeWithGraph as computeLaborMaterialCost } from './labor-material-cost.js';
import { computeEquipTravel } from './equip-travel.js';
import { computeAllOtherCost } from './all-other-cost.js';
import { computeWithGraph as computeCostBudget } from './cost-budget.js';
import { computeWithGraph as computeRevenueBudget } from './revenue-budget.js';
import { computeWithGraph as computeDREstimate } from './dr-estimate.js';
import { computeWithGraph as computeFPEstimate } from './fp-estimate.js';
import { computeWithGraph as computeEFEstimate } from './ef-estimate.js';
import { computeWithGraph as computeProposal } from './proposal.js';
import { computeWithGraph as computeChangeOrder } from './change-order.js';
import { computeWithGraph as computeTasks } from './tasks.js';

// ─── Types ──────────────────────────────────────────────────────────────────

/**
 * @typedef {Object} CellDiff
 * @property {string} dataType - which estimate data type (e.g. 'itemcostsetup')
 * @property {number} rowIndex - 0-based row index
 * @property {string} field - column/field name
 * @property {any} originalValue - value from the snapshot
 * @property {any} recomputedValue - value from recomputation
 */

/**
 * @typedef {Object} RecomputeResult
 * @property {boolean} identical - true if all outputs match
 * @property {number} totalCellsChecked - total number of cells compared
 * @property {number} diffCount - number of differing cells
 * @property {CellDiff[]} diffs - list of differing cells
 * @property {Record<string, { checked: number, diffs: number }>} summary - per-type summary
 * @property {number} durationMs - total recomputation time
 */

// ─── Helpers ────────────────────────────────────────────────────────────────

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
 * Extract cost budget data from snapshot record.
 * @param {Record<string, any>|undefined} record
 * @returns {{ accumData: Record<string, any>[], budgetData: Record<string, any>[] }}
 */
function extractCostBudgetData(record) {
  if (!record) return { accumData: [], budgetData: [] };
  return {
    accumData: Array.isArray(record.accumData) ? record.accumData : [],
    budgetData: Array.isArray(record.budgetData) ? record.budgetData : [],
  };
}

/**
 * Extract revenue budget data from snapshot record.
 * @param {Record<string, any>|undefined} record
 * @returns {{ crbData: Record<string, any>[], rbaData: Record<string, any>[], rbData: Record<string, any>[] }}
 */
function extractRevenueBudgetData(record) {
  if (!record) return { crbData: [], rbaData: [], rbData: [] };
  return {
    crbData: Array.isArray(record.crbData) ? record.crbData : [],
    rbaData: Array.isArray(record.rbaData) ? record.rbaData : [],
    rbData: Array.isArray(record.rbData) ? record.rbData : [],
  };
}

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
  // Handle floating-point comparison (10 decimal places)
  if (typeof a === 'number' && typeof b === 'number') {
    if (!isFinite(a) && !isFinite(b)) return true;
    return Math.abs(a - b) < 1e-10;
  }
  // String comparison
  if (typeof a === 'string' && typeof b === 'string') return a === b;
  // For objects/arrays, use JSON serialization
  return JSON.stringify(a) === JSON.stringify(b);
}

/**
 * Fields to skip during comparison (metadata, IDs, timestamps).
 */
const SKIP_FIELDS = new Set([
  'id', 'createdAt', 'updatedAt', 'projectId', 'type',
  'version', 'timestamp', 'sourceVersion', 'author',
  'changeSummary', 'rowCount', 'isComputed',
]);

/**
 * Compare two arrays of row data and return cell-level diffs.
 * @param {string} dataType
 * @param {Record<string, any>[]} originalRows
 * @param {Record<string, any>[]} recomputedRows
 * @returns {{ checked: number, diffs: CellDiff[] }}
 */
function compareRowArrays(dataType, originalRows, recomputedRows) {
  /** @type {CellDiff[]} */
  const diffs = [];
  let checked = 0;

  const maxLen = Math.max(originalRows.length, recomputedRows.length);
  for (let i = 0; i < maxLen; i++) {
    const orig = originalRows[i];
    const recomp = recomputedRows[i];

    if (!orig && recomp) {
      // Extra row in recomputed
      const fields = Object.keys(recomp);
      for (const field of fields) {
        if (SKIP_FIELDS.has(field)) continue;
        checked++;
        diffs.push({ dataType, rowIndex: i, field, originalValue: undefined, recomputedValue: recomp[field] });
      }
      continue;
    }
    if (orig && !recomp) {
      // Missing row in recomputed
      const fields = Object.keys(orig);
      for (const field of fields) {
        if (SKIP_FIELDS.has(field)) continue;
        checked++;
        diffs.push({ dataType, rowIndex: i, field, originalValue: orig[field], recomputedValue: undefined });
      }
      continue;
    }

    // Compare field by field
    const allFields = new Set([...Object.keys(orig), ...Object.keys(recomp)]);
    for (const field of allFields) {
      if (SKIP_FIELDS.has(field)) continue;
      checked++;
      const origVal = /** @type {Record<string, any>} */ (orig)[field];
      const recompVal = /** @type {Record<string, any>} */ (recomp)[field];
      if (!valuesEqual(origVal, recompVal)) {
        diffs.push({ dataType, rowIndex: i, field, originalValue: origVal, recomputedValue: recompVal });
      }
    }
  }

  return { checked, diffs };
}

// ─── Main Recomputation ─────────────────────────────────────────────────────

/**
 * Load pinned catalog data from a version's catalog pins.
 * @param {{ costCodeVersionId: string|null, materialCodeVersionId: string|null, wageVersionId: string|null }} pins
 * @returns {Promise<{ costCodes: Record<string, any>[], materialCodes: Record<string, any>[], wageEntries: Record<string, any>[] }>}
 */
async function loadPinnedCatalogs(pins) {
  /** @type {Record<string, any>[]} */
  let costCodes = [];
  /** @type {Record<string, any>[]} */
  let materialCodes = [];
  /** @type {Record<string, any>[]} */
  let wageEntries = [];

  if (pins.costCodeVersionId) {
    const v = await getCatalogVersion('cost_codes', pins.costCodeVersionId);
    if (v && Array.isArray(v.data)) costCodes = v.data;
  }
  if (pins.materialCodeVersionId) {
    const v = await getCatalogVersion('material_codes', pins.materialCodeVersionId);
    if (v && Array.isArray(v.data)) materialCodes = v.data;
  }
  if (pins.wageVersionId) {
    const v = await getCatalogVersion('wages', pins.wageVersionId);
    if (v && Array.isArray(v.data)) wageEntries = v.data;
  }

  return { costCodes, materialCodes, wageEntries };
}

/**
 * Recompute an estimate version from its snapshot and pinned catalogs.
 * The calculation engine uses no ambient/global state, randomness, or time-dependent values.
 * Recomputation works regardless of current catalog state (uses pinned historical versions).
 *
 * @param {Record<string, any>} version - full version record from estimate_versions store
 * @returns {Promise<RecomputeResult>}
 */
export async function recomputeFromVersion(version) {
  const startTime = performance.now();

  const pins = version.catalogPins || {};
  const snapshotData = version.data || {};

  // 1. Load pinned catalogs
  const { costCodes, materialCodes, wageEntries } = await loadPinnedCatalogs(pins);

  // 2. Extract input data from snapshot
  const itemCostRows = extractRows(snapshotData.itemcost);
  const scopeRows = extractRows(snapshotData.scopes);
  const ccRows = extractRows(snapshotData.constructconnect);
  const floorEstInputRows = extractRows(snapshotData.floorest);
  const etExistingRows = extractRows(snapshotData.equiptravel);
  const aocExistingRows = extractRows(snapshotData.allothercost);
  const coInputRows = extractRows(snapshotData.changeorder && snapshotData.changeorder.data ? snapshotData.changeorder : snapshotData.changeorder);
  const taskInputRows = extractRows(snapshotData.tasks);

  // 3. Run full computation chain (pure, no side effects)

  // Step 1: Item Cost Setup — transform raw CSV with catalogs
  const icsRows = transformItemCostsPure(itemCostRows, costCodes, wageEntries);

  // Step 2: Material Cost Entry — init from ICS + catalogs + evaluate formulas
  let mceRows;
  const existingMCERows = extractRows(snapshotData.materialcost);
  if (existingMCERows.length > 0) {
    // Re-evaluate formulas on existing MCE rows (preserves user edits like wasteFactor)
    const mceClone = /** @type {any[]} */ (existingMCERows.map((r) => ({ ...r })));
    evaluateMCEFormulas(mceClone, costCodes, materialCodes, wageEntries);
    mceRows = mceClone;
  } else {
    mceRows = initFromItemCostSetupPure(icsRows, costCodes, materialCodes, wageEntries);
  }

  // Step 3: Floor Estimating — recompute geometric formulas
  let floorEstRows = floorEstInputRows;
  if (floorEstInputRows.length > 0) {
    const feResult = evaluateFloorFormulas(/** @type {any[]} */ (floorEstInputRows.map((r) => ({ ...r }))));
    floorEstRows = feResult.rows;
  }

  // Step 4: Equip & Travel — recompute derived fields from existing rows
  const etRows = computeEquipTravel(scopeRows, costCodes, etExistingRows);

  // Step 5: All Other Cost — recompute derived fields from existing rows
  const aocRows = computeAllOtherCost(scopeRows, costCodes, aocExistingRows);

  // Step 6: Consolidated L&M
  const clmResult = computeConsolidatedLM(mceRows, icsRows, costCodes);
  const clmRows = clmResult.rows;

  // Step 7: Labor & Material Cost
  const lmcResult = computeLaborMaterialCost(clmRows, mceRows, costCodes, materialCodes, wageEntries);
  const lmcRows = lmcResult.rows;

  // Step 8: Cost Budget
  const cbResult = computeCostBudget(lmcRows, etRows, aocRows);
  const cbAccumRows = cbResult.accumRows;
  const cbBudgetRows = cbResult.budgetRows;

  // Step 9: Revenue Budget
  const rbResult = computeRevenueBudget(cbAccumRows);
  const rbCrbRows = rbResult.crbRows;
  const rbRbaRows = rbResult.rbaRows;
  const rbRows = rbResult.rbRows;

  // Step 10: DR Estimate
  const drResult = computeDREstimate(mceRows, scopeRows, wageEntries);
  const drRows = drResult.rows;

  // Step 11: FP Estimate
  const fpResult = computeFPEstimate(mceRows, scopeRows, wageEntries, cbBudgetRows, rbRows);
  const fpRows = fpResult.rows;

  // Step 12: EF Estimate
  const efResult = computeEFEstimate(mceRows, scopeRows, wageEntries, cbBudgetRows, rbRows, drRows, fpRows);
  const efRows = efResult.rows;

  // Step 13: Proposal
  const proposalResult = computeProposal(fpRows, cbBudgetRows, rbRows, scopeRows);
  const proposalRows = proposalResult.rows;

  // Step 14: Change Orders (if present)
  let coRows = /** @type {Record<string, any>[]} */ ([]);
  let coBudgetRows = /** @type {Record<string, any>[]} */ ([]);
  if (coInputRows.length > 0) {
    const coResult = computeChangeOrder(coInputRows, mceRows);
    coRows = coResult.coRows;
    coBudgetRows = coResult.budgetRows;
  }

  // Step 15: Tasks (if present)
  let recomputedTaskRows = /** @type {Record<string, any>[]} */ ([]);
  if (taskInputRows.length > 0) {
    const taskResult = computeTasks(taskInputRows, scopeRows, cbBudgetRows, mceRows);
    recomputedTaskRows = taskResult.taskRows;
  }

  // 4. Compare recomputed outputs against snapshot stored outputs
  /** @type {CellDiff[]} */
  const allDiffs = [];
  let totalChecked = 0;
  /** @type {Record<string, { checked: number, diffs: number }>} */
  const summary = {};

  /** @type {Array<{ type: string, original: Record<string, any>[], recomputed: Record<string, any>[] }>} */
  const comparisons = [
    { type: 'itemcostsetup', original: extractRows(snapshotData.itemcostsetup), recomputed: icsRows },
    { type: 'materialcost', original: extractRows(snapshotData.materialcost), recomputed: mceRows },
    { type: 'floorest', original: floorEstInputRows, recomputed: floorEstRows },
    { type: 'consolidatedlm', original: extractRows(snapshotData.consolidatedlm), recomputed: clmRows },
    { type: 'labormaterialcost', original: extractRows(snapshotData.labormaterialcost), recomputed: lmcRows },
    { type: 'equiptravel', original: etExistingRows, recomputed: etRows },
    { type: 'allothercost', original: aocExistingRows, recomputed: aocRows },
    { type: 'drestimate', original: extractRows(snapshotData.drestimate), recomputed: drRows },
    { type: 'fpestimate', original: extractRows(snapshotData.fpestimate), recomputed: fpRows },
    { type: 'efestimate', original: extractRows(snapshotData.efestimate), recomputed: efRows },
    { type: 'proposal', original: extractRows(snapshotData.proposal), recomputed: proposalRows },
  ];

  // Cost budget — multi-field record
  const origCB = extractCostBudgetData(snapshotData.costbudget);
  comparisons.push({ type: 'costbudget_accum', original: origCB.accumData, recomputed: cbAccumRows });
  comparisons.push({ type: 'costbudget', original: origCB.budgetData, recomputed: cbBudgetRows });

  // Revenue budget — multi-field record
  const origRB = extractRevenueBudgetData(snapshotData.revenuebudget);
  comparisons.push({ type: 'revenuebudget_crb', original: origRB.crbData, recomputed: rbCrbRows });
  comparisons.push({ type: 'revenuebudget_rba', original: origRB.rbaData, recomputed: rbRbaRows });
  comparisons.push({ type: 'revenuebudget', original: origRB.rbData, recomputed: rbRows });

  // Change orders
  if (coInputRows.length > 0 && snapshotData.changeorder) {
    const origCO = snapshotData.changeorder;
    comparisons.push({ type: 'changeorder', original: extractRows(origCO), recomputed: coRows });
    comparisons.push({ type: 'changeorder_budget', original: Array.isArray(origCO.budgetData) ? origCO.budgetData : [], recomputed: coBudgetRows });
  }

  // Tasks
  if (taskInputRows.length > 0) {
    comparisons.push({ type: 'tasks', original: taskInputRows, recomputed: recomputedTaskRows });
  }

  for (const { type, original, recomputed } of comparisons) {
    const result = compareRowArrays(type, original, recomputed);
    totalChecked += result.checked;
    allDiffs.push(...result.diffs);
    summary[type] = { checked: result.checked, diffs: result.diffs.length };
  }

  const durationMs = Math.round(performance.now() - startTime);

  return {
    identical: allDiffs.length === 0,
    totalCellsChecked: totalChecked,
    diffCount: allDiffs.length,
    diffs: allDiffs,
    summary,
    durationMs,
  };
}
