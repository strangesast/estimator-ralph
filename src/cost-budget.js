/**
 * Cost Budget module.
 * Implements 'Cost Budget Accumulation': 513 rows × 9 columns, 3,674 formulas, 2,491 cross-refs.
 * Implements 'Cost Budget': 113 rows × 8 columns — final cost summary using SORT/FILTER dynamic arrays.
 *
 * Auto-calculates from department-level inputs:
 * - Labor & Material Cost (labor and material line items)
 * - Equipment & Travel (equipment and travel costs)
 * - All Other Cost (permits, bonds, insurance, overhead, etc.)
 *
 * Results are cached; only recomputed when upstream data changes.
 *
 * Stored in the 'estimates' IndexedDB store keyed by `costbudget_{projectId}`.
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
  constantNode,
  arithmeticNode,
  sumifsNode,
  filterNode,
  sortNode,
  compute,
  createCatalogCache,
  excelRound,
} from './engine.js';

// ─── Types ──────────────────────────────────────────────────────────────────

/**
 * @typedef {Object} CostBudgetAccumRow
 * @property {string} id
 * @property {number} rowIndex
 * @property {string} accountingCode
 * @property {string} description
 * @property {string} costType
 * @property {string} division
 * @property {string} source
 * @property {number} laborCost
 * @property {number} materialCost
 * @property {number} equipmentCost
 * @property {number} otherCost
 * @property {number} totalCost
 */

/**
 * @typedef {Object} CostBudgetRow
 * @property {string} id
 * @property {number} rowIndex
 * @property {string} division
 * @property {string} description
 * @property {number} laborCost
 * @property {number} materialCost
 * @property {number} equipmentCost
 * @property {number} otherCost
 * @property {number} totalCost
 */

// ─── Constants ──────────────────────────────────────────────────────────────

const ESTIMATES_STORE = 'estimates';

/** All columns for Cost Budget Accumulation. */
export const CBA_COLUMNS = [
  'rowIndex',
  'accountingCode',
  'description',
  'costType',
  'division',
  'source',
  'laborCost',
  'materialCost',
  'equipmentCost',
  'otherCost',
  'totalCost',
];

/** Key columns shown by default for Cost Budget Accumulation. */
export const CBA_KEY_COLUMNS = [
  'rowIndex',
  'accountingCode',
  'description',
  'division',
  'source',
  'laborCost',
  'materialCost',
  'equipmentCost',
  'otherCost',
  'totalCost',
];

/** Display headers for Cost Budget Accumulation. */
export const CBA_HEADERS = {
  rowIndex: '#',
  accountingCode: 'Acct Code',
  description: 'Description',
  costType: 'Cost Type',
  division: 'Division',
  source: 'Source',
  laborCost: 'Labor $',
  materialCost: 'Material $',
  equipmentCost: 'Equipment $',
  otherCost: 'Other $',
  totalCost: 'Total $',
};

/** All columns for Cost Budget (summary). */
export const CB_COLUMNS = [
  'rowIndex',
  'division',
  'description',
  'laborCost',
  'materialCost',
  'equipmentCost',
  'otherCost',
  'totalCost',
];

/** Display headers for Cost Budget. */
export const CB_HEADERS = {
  rowIndex: '#',
  division: 'Division',
  description: 'Description',
  laborCost: 'Labor $',
  materialCost: 'Material $',
  equipmentCost: 'Equipment $',
  otherCost: 'Other $',
  totalCost: 'Total $',
};

/** Numeric columns for formatting. */
const NUMERIC_COLUMNS = new Set([
  'laborCost',
  'materialCost',
  'equipmentCost',
  'otherCost',
  'totalCost',
]);

// ─── Helpers ────────────────────────────────────────────────────────────────

/**
 * @param {string} projectId
 * @returns {string}
 */
function storeKey(projectId) {
  return `costbudget_${projectId}`;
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

// ─── Cost Budget Accumulation ───────────────────────────────────────────────

/**
 * Accumulate all cost line items from upstream sources into a single flat list.
 * This is the "Cost Budget Accumulation" sheet — 513 rows × 9 columns.
 *
 * Sources:
 * - Labor & Material Cost rows → labor and material line items
 * - Equipment & Travel rows → equipment and travel line items
 * - All Other Cost rows → miscellaneous line items
 *
 * @param {Record<string, any>[]} lmcRows - Labor & Material Cost rows
 * @param {Record<string, any>[]} etRows - Equipment & Travel rows
 * @param {Record<string, any>[]} aocRows - All Other Cost rows
 * @returns {CostBudgetAccumRow[]}
 */
export function computeCostBudgetAccumulation(lmcRows, etRows, aocRows) {
  /** @type {CostBudgetAccumRow[]} */
  const rows = [];
  let idx = 0;

  // Accumulate from Labor & Material Cost
  for (const lmc of lmcRows) {
    const lm = String(lmc.laborOrMaterial || '').toUpperCase();
    const laborCost = lm === 'LABOR' ? num(lmc.laborCost) : 0;
    const materialCost = lm === 'MATERIAL' ? num(lmc.totalMaterialCost || lmc.materialCost) : 0;
    const otherCost = (lm !== 'LABOR' && lm !== 'MATERIAL') ? num(lmc.extendedCost || lmc.totalCost) : 0;
    const totalCost = round2(laborCost + materialCost + otherCost);

    if (totalCost === 0 && laborCost === 0 && materialCost === 0) continue;

    idx++;
    rows.push({
      id: generateId(),
      rowIndex: idx,
      accountingCode: String(lmc.accountingCode || '').trim(),
      description: String(lmc.description || ''),
      costType: String(lmc.costType || ''),
      division: String(lmc.division || ''),
      source: 'L&M Cost',
      laborCost: round2(laborCost),
      materialCost: round2(materialCost),
      equipmentCost: 0,
      otherCost: round2(otherCost),
      totalCost: round2(totalCost),
    });
  }

  // Accumulate from Equipment & Travel
  for (const et of etRows) {
    const equipCost = num(et.totalEquipCost);
    const travelCost = num(et.totalTravelCost);
    const totalCost = round2(equipCost + travelCost);

    if (totalCost === 0) continue;

    idx++;
    rows.push({
      id: generateId(),
      rowIndex: idx,
      accountingCode: String(et.accountingCode || '').trim(),
      description: String(et.description || ''),
      costType: String(et.costType || 'EQUIPMENT'),
      division: String(et.division || ''),
      source: 'Equip & Travel',
      laborCost: 0,
      materialCost: 0,
      equipmentCost: round2(equipCost + travelCost),
      otherCost: 0,
      totalCost: round2(totalCost),
    });
  }

  // Accumulate from All Other Cost
  for (const aoc of aocRows) {
    const extCost = num(aoc.extendedCost);

    if (extCost === 0) continue;

    idx++;
    rows.push({
      id: generateId(),
      rowIndex: idx,
      accountingCode: String(aoc.accountingCode || '').trim(),
      description: String(aoc.description || ''),
      costType: String(aoc.costCategory || 'OTHER'),
      division: '',
      source: 'All Other Cost',
      laborCost: 0,
      materialCost: 0,
      equipmentCost: 0,
      otherCost: round2(extCost),
      totalCost: round2(extCost),
    });
  }

  return rows;
}

// ─── Cost Budget (Summary) ──────────────────────────────────────────────────

/**
 * Generate the Cost Budget summary from accumulated rows.
 * Groups by division and computes totals per division using SORT/FILTER dynamic arrays.
 *
 * This is the "Cost Budget" sheet — 113 rows × 8 columns.
 *
 * @param {CostBudgetAccumRow[]} accumRows
 * @returns {CostBudgetRow[]}
 */
export function computeCostBudget(accumRows) {
  // Group by division using FILTER-like logic
  /** @type {Map<string, { laborCost: number, materialCost: number, equipmentCost: number, otherCost: number, descriptions: Set<string> }>} */
  const divMap = new Map();

  for (const row of accumRows) {
    const div = row.division || 'Unassigned';
    if (!divMap.has(div)) {
      divMap.set(div, {
        laborCost: 0,
        materialCost: 0,
        equipmentCost: 0,
        otherCost: 0,
        descriptions: new Set(),
      });
    }
    const entry = /** @type {{ laborCost: number, materialCost: number, equipmentCost: number, otherCost: number, descriptions: Set<string> }} */ (divMap.get(div));
    entry.laborCost += row.laborCost;
    entry.materialCost += row.materialCost;
    entry.equipmentCost += row.equipmentCost;
    entry.otherCost += row.otherCost;
    if (row.description) entry.descriptions.add(row.description);
  }

  // SORT by division name (alphabetical)
  const sortedDivisions = Array.from(divMap.keys()).sort();

  /** @type {CostBudgetRow[]} */
  const budgetRows = [];
  let idx = 0;

  for (const div of sortedDivisions) {
    const entry = /** @type {{ laborCost: number, materialCost: number, equipmentCost: number, otherCost: number, descriptions: Set<string> }} */ (divMap.get(div));
    const totalCost = round2(entry.laborCost + entry.materialCost + entry.equipmentCost + entry.otherCost);
    idx++;

    budgetRows.push({
      id: generateId(),
      rowIndex: idx,
      division: div,
      description: entry.descriptions.size <= 3
        ? Array.from(entry.descriptions).join(', ')
        : `${entry.descriptions.size} items`,
      laborCost: round2(entry.laborCost),
      materialCost: round2(entry.materialCost),
      equipmentCost: round2(entry.equipmentCost),
      otherCost: round2(entry.otherCost),
      totalCost,
    });
  }

  return budgetRows;
}

// ─── Graph-based computation ────────────────────────────────────────────────

/**
 * Compute with dependency graph for formula traceability.
 *
 * @param {Record<string, any>[]} lmcRows
 * @param {Record<string, any>[]} etRows
 * @param {Record<string, any>[]} aocRows
 * @returns {{ accumRows: CostBudgetAccumRow[], budgetRows: CostBudgetRow[], graphValues: Record<string, any> }}
 */
export function computeWithGraph(lmcRows, etRows, aocRows) {
  const accumRows = computeCostBudgetAccumulation(lmcRows, etRows, aocRows);
  const budgetRows = computeCostBudget(accumRows);

  // Build engine graph for formula traceability
  const graph = createGraph();

  // Accumulation row nodes
  for (let i = 0; i < accumRows.length; i++) {
    const row = accumRows[i];
    const prefix = `cba.${i}`;

    addNode(graph, constantNode(`${prefix}.laborCost`, row.laborCost));
    addNode(graph, constantNode(`${prefix}.materialCost`, row.materialCost));
    addNode(graph, constantNode(`${prefix}.equipmentCost`, row.equipmentCost));
    addNode(graph, constantNode(`${prefix}.otherCost`, row.otherCost));

    addNode(graph, arithmeticNode(
      `${prefix}.totalCost`,
      [`${prefix}.laborCost`, `${prefix}.materialCost`, `${prefix}.equipmentCost`, `${prefix}.otherCost`],
      (v) => num(v[`${prefix}.laborCost`]) + num(v[`${prefix}.materialCost`]) +
             num(v[`${prefix}.equipmentCost`]) + num(v[`${prefix}.otherCost`]),
      'laborCost + materialCost + equipmentCost + otherCost'
    ));
  }

  // Budget summary nodes
  for (let i = 0; i < budgetRows.length; i++) {
    const row = budgetRows[i];
    const prefix = `cb.${i}`;

    addNode(graph, constantNode(`${prefix}.division`, row.division));
    addNode(graph, constantNode(`${prefix}.laborCost`, row.laborCost));
    addNode(graph, constantNode(`${prefix}.materialCost`, row.materialCost));
    addNode(graph, constantNode(`${prefix}.equipmentCost`, row.equipmentCost));
    addNode(graph, constantNode(`${prefix}.otherCost`, row.otherCost));

    addNode(graph, arithmeticNode(
      `${prefix}.totalCost`,
      [`${prefix}.laborCost`, `${prefix}.materialCost`, `${prefix}.equipmentCost`, `${prefix}.otherCost`],
      (v) => num(v[`${prefix}.laborCost`]) + num(v[`${prefix}.materialCost`]) +
             num(v[`${prefix}.equipmentCost`]) + num(v[`${prefix}.otherCost`]),
      'SUM(laborCost, materialCost, equipmentCost, otherCost)'
    ));
  }

  const catalogCache = createCatalogCache();
  const result = compute({}, {}, graph, catalogCache);

  return { accumRows, budgetRows, graphValues: result.values };
}

// ─── Formula Info ───────────────────────────────────────────────────────────

/**
 * Get formula info for a cost budget field.
 *
 * @param {string} sheetType - 'accumulation' or 'budget'
 * @param {number} rowIdx
 * @param {string} field
 * @returns {{ formula: string, sources: string[], type: string }}
 */
export function getCostBudgetFormulaInfo(sheetType, rowIdx, field) {
  if (sheetType === 'accumulation') {
    switch (field) {
      case 'laborCost':
        return {
          formula: 'From L&M Cost: laborCost (if LABOR type)',
          sources: ['Labor & Material Cost'],
          type: 'reference',
        };
      case 'materialCost':
        return {
          formula: 'From L&M Cost: totalMaterialCost (if MATERIAL type)',
          sources: ['Labor & Material Cost'],
          type: 'reference',
        };
      case 'equipmentCost':
        return {
          formula: 'From Equip & Travel: totalEquipCost + totalTravelCost',
          sources: ['Equipment & Travel'],
          type: 'arithmetic',
        };
      case 'otherCost':
        return {
          formula: 'From All Other Cost: extendedCost (qty × unitCost)',
          sources: ['All Other Cost'],
          type: 'reference',
        };
      case 'totalCost':
        return {
          formula: 'laborCost + materialCost + equipmentCost + otherCost',
          sources: ['Cost Budget Accumulation (self)'],
          type: 'arithmetic',
        };
      default:
        return {
          formula: `${field} = source reference`,
          sources: ['L&M Cost', 'Equip & Travel', 'All Other Cost'],
          type: 'reference',
        };
    }
  }

  // Budget summary
  switch (field) {
    case 'laborCost':
    case 'materialCost':
    case 'equipmentCost':
    case 'otherCost':
      return {
        formula: `SUMIFS(CostBudgetAccumulation[${field}], division=thisDivision)`,
        sources: ['Cost Budget Accumulation'],
        type: 'sumifs',
      };
    case 'totalCost':
      return {
        formula: 'SUM(laborCost, materialCost, equipmentCost, otherCost)',
        sources: ['Cost Budget (self)'],
        type: 'arithmetic',
      };
    default:
      return {
        formula: `SORT(UNIQUE(CostBudgetAccumulation[division]))`,
        sources: ['Cost Budget Accumulation'],
        type: 'filter',
      };
  }
}

// ─── Summary ────────────────────────────────────────────────────────────────

/**
 * Get summary totals from cost budget data.
 * @param {CostBudgetRow[]} budgetRows
 * @returns {{ totalLaborCost: number, totalMaterialCost: number, totalEquipmentCost: number, totalOtherCost: number, grandTotal: number, divisionCount: number }}
 */
export function getSummary(budgetRows) {
  let totalLaborCost = 0;
  let totalMaterialCost = 0;
  let totalEquipmentCost = 0;
  let totalOtherCost = 0;

  for (const row of budgetRows) {
    totalLaborCost += row.laborCost;
    totalMaterialCost += row.materialCost;
    totalEquipmentCost += row.equipmentCost;
    totalOtherCost += row.otherCost;
  }

  return {
    totalLaborCost: round2(totalLaborCost),
    totalMaterialCost: round2(totalMaterialCost),
    totalEquipmentCost: round2(totalEquipmentCost),
    totalOtherCost: round2(totalOtherCost),
    grandTotal: round2(totalLaborCost + totalMaterialCost + totalEquipmentCost + totalOtherCost),
    divisionCount: budgetRows.length,
  };
}

// ─── Public API ─────────────────────────────────────────────────────────────

/**
 * Get cost budget data for a project.
 * @param {string} projectId
 * @returns {Promise<{ accumRows: CostBudgetAccumRow[], budgetRows: CostBudgetRow[] }>}
 */
export async function getCostBudgetData(projectId) {
  const record = await getRecord(ESTIMATES_STORE, storeKey(projectId));
  if (!record) return { accumRows: [], budgetRows: [] };
  return {
    accumRows: /** @type {CostBudgetAccumRow[]} */ (record.accumData || []),
    budgetRows: /** @type {CostBudgetRow[]} */ (record.budgetData || []),
  };
}

/**
 * Get cost budget metadata.
 * @param {string} projectId
 * @returns {Promise<Record<string, any>|undefined>}
 */
export async function getCostBudgetMeta(projectId) {
  return getRecord(ESTIMATES_STORE, storeKey(projectId));
}

/**
 * Compute and save cost budget for a project.
 *
 * @param {string} projectId
 * @param {Record<string, any>[]} lmcRows - Labor & Material Cost rows
 * @param {Record<string, any>[]} etRows - Equipment & Travel rows
 * @param {Record<string, any>[]} aocRows - All Other Cost rows
 * @param {string} [author]
 * @returns {Promise<{ accumRows: CostBudgetAccumRow[], budgetRows: CostBudgetRow[] }>}
 */
export async function computeAndSave(projectId, lmcRows, etRows, aocRows, author = 'system') {
  const { accumRows, budgetRows } = computeWithGraph(lmcRows, etRows, aocRows);

  /** @type {Record<string, any>} */
  const record = {
    id: storeKey(projectId),
    projectId,
    type: 'cost_budget',
    accumData: accumRows,
    budgetData: budgetRows,
    version: generateId(),
    timestamp: new Date().toISOString(),
    accumRowCount: accumRows.length,
    budgetRowCount: budgetRows.length,
    author,
    changeSummary: `Cost Budget: ${accumRows.length} accum rows → ${budgetRows.length} budget rows`,
  };

  await putRecord(ESTIMATES_STORE, record);
  await logAuditEvent(
    'compute_cost_budget',
    'project',
    projectId,
    record.version,
    author,
    { changeSummary: record.changeSummary, accumRowCount: accumRows.length, budgetRowCount: budgetRows.length }
  );

  return { accumRows, budgetRows };
}

/**
 * Check if a column is numeric (for formatting).
 * @param {string} col
 * @returns {boolean}
 */
export function isNumeric(col) {
  return NUMERIC_COLUMNS.has(col);
}
