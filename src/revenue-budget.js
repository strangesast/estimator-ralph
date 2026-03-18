/**
 * Revenue Budget module.
 * Implements three related sheets:
 *
 * 1. 'Cost for Revenue Budget': 2000 rows × 12 columns, 4,034 formulas
 *    (99% cross-refs using XLOOKUP + FILTER + SEQUENCE)
 *    Maps each cost line item to a revenue line with markup.
 *
 * 2. 'Revenue Budget Accumulation': 99 rows × 12 columns, 125 formulas, 100 cross-refs
 *    Aggregates revenue by division.
 *
 * 3. 'Revenue Budget': 100 rows × 7 columns — high-level revenue summary.
 *
 * All auto-calculate from upstream data (Cost Budget, L&M Cost, Equip & Travel, All Other Cost).
 *
 * Stored in the 'estimates' IndexedDB store keyed by `revenuebudget_{projectId}`.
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
  filterNode,
  sortNode,
  xlookupNode,
  sequenceNode,
  compute,
  createCatalogCache,
  excelRound,
} from './engine.js';

// ─── Types ──────────────────────────────────────────────────────────────────

/**
 * @typedef {Object} CostForRevRow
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
 * @property {number} markupPct
 * @property {number} revenue
 */

/**
 * @typedef {Object} RevAccumRow
 * @property {string} id
 * @property {number} rowIndex
 * @property {string} division
 * @property {string} description
 * @property {number} laborCost
 * @property {number} materialCost
 * @property {number} equipmentCost
 * @property {number} otherCost
 * @property {number} totalCost
 * @property {number} markupPct
 * @property {number} totalRevenue
 * @property {number} margin
 */

/**
 * @typedef {Object} RevBudgetRow
 * @property {string} id
 * @property {number} rowIndex
 * @property {string} division
 * @property {number} totalCost
 * @property {number} totalRevenue
 * @property {number} margin
 * @property {number} marginPct
 */

// ─── Constants ──────────────────────────────────────────────────────────────

const ESTIMATES_STORE = 'estimates';

/** Default markup percentage applied to costs to get revenue. */
const DEFAULT_MARKUP_PCT = 15;

/** All columns for Cost for Revenue Budget. */
export const CRB_COLUMNS = [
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
  'markupPct',
  'revenue',
];

/** Key columns shown by default for Cost for Revenue Budget. */
export const CRB_KEY_COLUMNS = [
  'rowIndex',
  'accountingCode',
  'description',
  'division',
  'totalCost',
  'markupPct',
  'revenue',
];

/** Display headers for Cost for Revenue Budget. */
export const CRB_HEADERS = {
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
  totalCost: 'Total Cost',
  markupPct: 'Markup %',
  revenue: 'Revenue',
};

/** All columns for Revenue Budget Accumulation. */
export const RBA_COLUMNS = [
  'rowIndex',
  'division',
  'description',
  'laborCost',
  'materialCost',
  'equipmentCost',
  'otherCost',
  'totalCost',
  'markupPct',
  'totalRevenue',
  'margin',
];

/** Key columns shown by default for Revenue Budget Accumulation. */
export const RBA_KEY_COLUMNS = [
  'rowIndex',
  'division',
  'totalCost',
  'markupPct',
  'totalRevenue',
  'margin',
];

/** Display headers for Revenue Budget Accumulation. */
export const RBA_HEADERS = {
  rowIndex: '#',
  division: 'Division',
  description: 'Description',
  laborCost: 'Labor $',
  materialCost: 'Material $',
  equipmentCost: 'Equipment $',
  otherCost: 'Other $',
  totalCost: 'Total Cost',
  markupPct: 'Avg Markup %',
  totalRevenue: 'Total Revenue',
  margin: 'Margin',
};

/** All columns for Revenue Budget (summary). */
export const RB_COLUMNS = [
  'rowIndex',
  'division',
  'totalCost',
  'totalRevenue',
  'margin',
  'marginPct',
];

/** Display headers for Revenue Budget. */
export const RB_HEADERS = {
  rowIndex: '#',
  division: 'Division',
  totalCost: 'Total Cost',
  totalRevenue: 'Total Revenue',
  margin: 'Margin',
  marginPct: 'Margin %',
};

/** Numeric columns for formatting. */
const NUMERIC_COLUMNS = new Set([
  'laborCost',
  'materialCost',
  'equipmentCost',
  'otherCost',
  'totalCost',
  'markupPct',
  'revenue',
  'totalRevenue',
  'margin',
  'marginPct',
]);

// ─── Helpers ────────────────────────────────────────────────────────────────

/**
 * @param {string} projectId
 * @returns {string}
 */
function storeKey(projectId) {
  return `revenuebudget_${projectId}`;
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

// ─── Cost for Revenue Budget ────────────────────────────────────────────────

/**
 * Build Cost for Revenue Budget rows from cost budget accumulation data.
 * Uses XLOOKUP + FILTER + SEQUENCE patterns to map cost lines to revenue lines.
 *
 * Each cost line gets a markup percentage applied to compute revenue.
 *
 * @param {Record<string, any>[]} accumRows - Cost Budget Accumulation rows
 * @param {Record<string, any>} [markupOverrides] - Optional per-division markup overrides
 * @returns {CostForRevRow[]}
 */
export function computeCostForRevenue(accumRows, markupOverrides = {}) {
  /** @type {CostForRevRow[]} */
  const rows = [];

  for (let i = 0; i < accumRows.length; i++) {
    const ar = accumRows[i];
    const division = String(ar.division || '').trim();
    const laborCost = num(ar.laborCost);
    const materialCost = num(ar.materialCost);
    const equipmentCost = num(ar.equipmentCost);
    const otherCost = num(ar.otherCost);
    const totalCost = round2(laborCost + materialCost + equipmentCost + otherCost);

    if (totalCost === 0) continue;

    // Markup: use override if available, else default
    const markupPct = markupOverrides[division] != null
      ? num(markupOverrides[division])
      : DEFAULT_MARKUP_PCT;
    const revenue = round2(totalCost * (1 + markupPct / 100));

    rows.push({
      id: generateId(),
      rowIndex: rows.length + 1,
      accountingCode: String(ar.accountingCode || '').trim(),
      description: String(ar.description || ''),
      costType: String(ar.costType || ''),
      division,
      source: String(ar.source || ''),
      laborCost: round2(laborCost),
      materialCost: round2(materialCost),
      equipmentCost: round2(equipmentCost),
      otherCost: round2(otherCost),
      totalCost,
      markupPct: round2(markupPct),
      revenue,
    });
  }

  return rows;
}

// ─── Revenue Budget Accumulation ────────────────────────────────────────────

/**
 * Aggregate Cost for Revenue rows by division.
 * Implements 'Revenue Budget Accumulation': 99 rows × 12 columns.
 *
 * @param {CostForRevRow[]} crbRows
 * @returns {RevAccumRow[]}
 */
export function computeRevenueBudgetAccum(crbRows) {
  /** @type {Map<string, { laborCost: number, materialCost: number, equipmentCost: number, otherCost: number, totalCost: number, totalRevenue: number, descriptions: Set<string>, markupSum: number, count: number }>} */
  const divMap = new Map();

  for (const row of crbRows) {
    const div = row.division || 'Unassigned';
    if (!divMap.has(div)) {
      divMap.set(div, {
        laborCost: 0, materialCost: 0, equipmentCost: 0, otherCost: 0,
        totalCost: 0, totalRevenue: 0, descriptions: new Set(), markupSum: 0, count: 0,
      });
    }
    const entry = /** @type {{ laborCost: number, materialCost: number, equipmentCost: number, otherCost: number, totalCost: number, totalRevenue: number, descriptions: Set<string>, markupSum: number, count: number }} */ (divMap.get(div));
    entry.laborCost += row.laborCost;
    entry.materialCost += row.materialCost;
    entry.equipmentCost += row.equipmentCost;
    entry.otherCost += row.otherCost;
    entry.totalCost += row.totalCost;
    entry.totalRevenue += row.revenue;
    entry.markupSum += row.markupPct;
    entry.count++;
    if (row.description) entry.descriptions.add(row.description);
  }

  // SORT by division name (alphabetical)
  const sortedDivisions = Array.from(divMap.keys()).sort();

  /** @type {RevAccumRow[]} */
  const rows = [];
  let idx = 0;

  for (const div of sortedDivisions) {
    const entry = /** @type {{ laborCost: number, materialCost: number, equipmentCost: number, otherCost: number, totalCost: number, totalRevenue: number, descriptions: Set<string>, markupSum: number, count: number }} */ (divMap.get(div));
    const totalCost = round2(entry.totalCost);
    const totalRevenue = round2(entry.totalRevenue);
    const margin = round2(totalRevenue - totalCost);
    const avgMarkup = entry.count > 0 ? round2(entry.markupSum / entry.count) : 0;
    idx++;

    rows.push({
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
      markupPct: avgMarkup,
      totalRevenue,
      margin,
    });
  }

  return rows;
}

// ─── Revenue Budget (Summary) ───────────────────────────────────────────────

/**
 * Generate the final Revenue Budget summary from accumulation.
 * Implements 'Revenue Budget': 100 rows × 7 columns.
 *
 * @param {RevAccumRow[]} accumRows
 * @returns {RevBudgetRow[]}
 */
export function computeRevenueBudget(accumRows) {
  /** @type {RevBudgetRow[]} */
  const rows = [];

  for (let i = 0; i < accumRows.length; i++) {
    const ar = accumRows[i];
    const marginPct = ar.totalRevenue > 0
      ? round2((ar.margin / ar.totalRevenue) * 100)
      : 0;

    rows.push({
      id: generateId(),
      rowIndex: i + 1,
      division: ar.division,
      totalCost: ar.totalCost,
      totalRevenue: ar.totalRevenue,
      margin: ar.margin,
      marginPct,
    });
  }

  return rows;
}

// ─── Graph-based computation ────────────────────────────────────────────────

/**
 * Compute with dependency graph for formula traceability.
 *
 * @param {Record<string, any>[]} costAccumRows - Cost Budget Accumulation rows
 * @param {Record<string, any>} [markupOverrides]
 * @returns {{ crbRows: CostForRevRow[], rbaRows: RevAccumRow[], rbRows: RevBudgetRow[], graphValues: Record<string, any> }}
 */
export function computeWithGraph(costAccumRows, markupOverrides = {}) {
  const crbRows = computeCostForRevenue(costAccumRows, markupOverrides);
  const rbaRows = computeRevenueBudgetAccum(crbRows);
  const rbRows = computeRevenueBudget(rbaRows);

  // Build engine graph for formula traceability
  const graph = createGraph();

  // Cost for Revenue Budget row nodes
  for (let i = 0; i < crbRows.length; i++) {
    const row = crbRows[i];
    const prefix = `crb.${i}`;

    addNode(graph, constantNode(`${prefix}.totalCost`, row.totalCost));
    addNode(graph, constantNode(`${prefix}.markupPct`, row.markupPct));

    addNode(graph, arithmeticNode(
      `${prefix}.revenue`,
      [`${prefix}.totalCost`, `${prefix}.markupPct`],
      (v) => round2(num(v[`${prefix}.totalCost`]) * (1 + num(v[`${prefix}.markupPct`]) / 100)),
      'totalCost * (1 + markupPct / 100)'
    ));
  }

  // Revenue Budget Accumulation nodes
  for (let i = 0; i < rbaRows.length; i++) {
    const row = rbaRows[i];
    const prefix = `rba.${i}`;

    addNode(graph, constantNode(`${prefix}.division`, row.division));
    addNode(graph, constantNode(`${prefix}.totalCost`, row.totalCost));
    addNode(graph, constantNode(`${prefix}.totalRevenue`, row.totalRevenue));

    addNode(graph, arithmeticNode(
      `${prefix}.margin`,
      [`${prefix}.totalRevenue`, `${prefix}.totalCost`],
      (v) => round2(num(v[`${prefix}.totalRevenue`]) - num(v[`${prefix}.totalCost`])),
      'totalRevenue - totalCost'
    ));
  }

  // Revenue Budget nodes
  for (let i = 0; i < rbRows.length; i++) {
    const row = rbRows[i];
    const prefix = `rb.${i}`;

    addNode(graph, constantNode(`${prefix}.totalCost`, row.totalCost));
    addNode(graph, constantNode(`${prefix}.totalRevenue`, row.totalRevenue));
    addNode(graph, constantNode(`${prefix}.margin`, row.margin));

    addNode(graph, arithmeticNode(
      `${prefix}.marginPct`,
      [`${prefix}.margin`, `${prefix}.totalRevenue`],
      (v) => {
        const rev = num(v[`${prefix}.totalRevenue`]);
        return rev > 0 ? round2((num(v[`${prefix}.margin`]) / rev) * 100) : 0;
      },
      'margin / totalRevenue * 100'
    ));
  }

  const catalogCache = createCatalogCache();
  const result = compute({}, {}, graph, catalogCache);

  return { crbRows, rbaRows, rbRows, graphValues: result.values };
}

// ─── Formula Info ───────────────────────────────────────────────────────────

/**
 * Get formula info for a revenue budget field.
 *
 * @param {string} sheetType - 'costForRevenue', 'accumulation', or 'budget'
 * @param {number} rowIdx
 * @param {string} field
 * @returns {{ formula: string, sources: string[], type: string }}
 */
export function getRevenueBudgetFormulaInfo(sheetType, rowIdx, field) {
  if (sheetType === 'costForRevenue') {
    switch (field) {
      case 'totalCost':
        return {
          formula: 'XLOOKUP from Cost Budget Accumulation: laborCost + materialCost + equipmentCost + otherCost',
          sources: ['Cost Budget Accumulation'],
          type: 'xlookup',
        };
      case 'markupPct':
        return {
          formula: 'Markup % (default 15%, overridable per division)',
          sources: ['Configuration'],
          type: 'constant',
        };
      case 'revenue':
        return {
          formula: 'totalCost × (1 + markupPct / 100)',
          sources: ['Cost for Revenue Budget (self)'],
          type: 'arithmetic',
        };
      default:
        return {
          formula: `XLOOKUP from Cost Budget Accumulation[${field}]`,
          sources: ['Cost Budget Accumulation'],
          type: 'xlookup',
        };
    }
  }

  if (sheetType === 'accumulation') {
    switch (field) {
      case 'totalCost':
      case 'totalRevenue':
      case 'laborCost':
      case 'materialCost':
      case 'equipmentCost':
      case 'otherCost':
        return {
          formula: `SUMIFS(CostForRevenueBudget[${field}], division=thisDivision)`,
          sources: ['Cost for Revenue Budget'],
          type: 'sumifs',
        };
      case 'margin':
        return {
          formula: 'totalRevenue - totalCost',
          sources: ['Revenue Budget Accumulation (self)'],
          type: 'arithmetic',
        };
      case 'markupPct':
        return {
          formula: 'AVERAGE(markupPct) for division',
          sources: ['Cost for Revenue Budget'],
          type: 'arithmetic',
        };
      default:
        return {
          formula: `SORT(UNIQUE(CostForRevenueBudget[division]))`,
          sources: ['Cost for Revenue Budget'],
          type: 'filter',
        };
    }
  }

  // Revenue Budget summary
  switch (field) {
    case 'totalCost':
    case 'totalRevenue':
      return {
        formula: `SUM from Revenue Budget Accumulation[${field}]`,
        sources: ['Revenue Budget Accumulation'],
        type: 'reference',
      };
    case 'margin':
      return {
        formula: 'totalRevenue - totalCost',
        sources: ['Revenue Budget (self)'],
        type: 'arithmetic',
      };
    case 'marginPct':
      return {
        formula: 'margin / totalRevenue × 100',
        sources: ['Revenue Budget (self)'],
        type: 'arithmetic',
      };
    default:
      return {
        formula: `From Revenue Budget Accumulation`,
        sources: ['Revenue Budget Accumulation'],
        type: 'reference',
      };
  }
}

// ─── Summary ────────────────────────────────────────────────────────────────

/**
 * Get summary totals from revenue budget data.
 * @param {RevBudgetRow[]} rbRows
 * @returns {{ totalCost: number, totalRevenue: number, totalMargin: number, marginPct: number, divisionCount: number }}
 */
export function getSummary(rbRows) {
  let totalCost = 0;
  let totalRevenue = 0;

  for (const row of rbRows) {
    totalCost += row.totalCost;
    totalRevenue += row.totalRevenue;
  }

  const totalMargin = round2(totalRevenue - totalCost);
  const marginPct = totalRevenue > 0 ? round2((totalMargin / totalRevenue) * 100) : 0;

  return {
    totalCost: round2(totalCost),
    totalRevenue: round2(totalRevenue),
    totalMargin,
    marginPct,
    divisionCount: rbRows.length,
  };
}

// ─── Public API ─────────────────────────────────────────────────────────────

/**
 * Get revenue budget data for a project.
 * @param {string} projectId
 * @returns {Promise<{ crbRows: CostForRevRow[], rbaRows: RevAccumRow[], rbRows: RevBudgetRow[] }>}
 */
export async function getRevenueBudgetData(projectId) {
  const record = await getRecord(ESTIMATES_STORE, storeKey(projectId));
  if (!record) return { crbRows: [], rbaRows: [], rbRows: [] };
  return {
    crbRows: /** @type {CostForRevRow[]} */ (record.crbData || []),
    rbaRows: /** @type {RevAccumRow[]} */ (record.rbaData || []),
    rbRows: /** @type {RevBudgetRow[]} */ (record.rbData || []),
  };
}

/**
 * Get revenue budget metadata.
 * @param {string} projectId
 * @returns {Promise<Record<string, any>|undefined>}
 */
export async function getRevenueBudgetMeta(projectId) {
  return getRecord(ESTIMATES_STORE, storeKey(projectId));
}

/**
 * Compute and save revenue budget for a project.
 *
 * @param {string} projectId
 * @param {Record<string, any>[]} costAccumRows - Cost Budget Accumulation rows
 * @param {Record<string, any>} [markupOverrides] - Optional per-division markup overrides
 * @param {string} [author]
 * @returns {Promise<{ crbRows: CostForRevRow[], rbaRows: RevAccumRow[], rbRows: RevBudgetRow[] }>}
 */
export async function computeAndSave(projectId, costAccumRows, markupOverrides = {}, author = 'system') {
  const { crbRows, rbaRows, rbRows } = computeWithGraph(costAccumRows, markupOverrides);

  /** @type {Record<string, any>} */
  const record = {
    id: storeKey(projectId),
    projectId,
    type: 'revenue_budget',
    crbData: crbRows,
    rbaData: rbaRows,
    rbData: rbRows,
    version: generateId(),
    timestamp: new Date().toISOString(),
    crbRowCount: crbRows.length,
    rbaRowCount: rbaRows.length,
    rbRowCount: rbRows.length,
    author,
    changeSummary: `Revenue Budget: ${crbRows.length} cost-for-rev → ${rbaRows.length} accum → ${rbRows.length} budget rows`,
  };

  await putRecord(ESTIMATES_STORE, record);
  await logAuditEvent(
    'compute_revenue_budget',
    'project',
    projectId,
    record.version,
    author,
    { changeSummary: record.changeSummary, crbRowCount: crbRows.length, rbaRowCount: rbaRows.length, rbRowCount: rbRows.length }
  );

  return { crbRows, rbaRows, rbRows };
}

/**
 * Check if a column is numeric (for formatting).
 * @param {string} col
 * @returns {boolean}
 */
export function isNumeric(col) {
  return NUMERIC_COLUMNS.has(col);
}
