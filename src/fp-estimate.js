/**
 * FP Estimate module.
 * Implements 'FP Estimate': 604 rows × 64 columns, 225 formulas (62 cross-sheet refs).
 *
 * Auto-calculates from upstream data: Material Cost Entry, scopes, wages,
 * Cost Budget, and Revenue Budget.
 * Final Proposal estimate — extends DR estimate with revenue/margin analysis,
 * bid pricing, scope-level and division-level summaries.
 *
 * Stored in the 'estimates' IndexedDB store keyed by `fpestimate_{projectId}`.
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
  compute,
  createCatalogCache,
  excelRound,
} from './engine.js';

// ─── Types ──────────────────────────────────────────────────────────────────

/**
 * @typedef {Object} FPEstimateRow
 * @property {string} id
 * @property {number} rowIndex
 * @property {string} scope
 * @property {string} accountingCode
 * @property {string} description
 * @property {string} costType
 * @property {string} division
 * @property {string} laborOrMaterial
 * @property {string} costCategory
 * @property {number} takeoffQuantity
 * @property {string} purchaseUnit
 * @property {number} unitCost
 * @property {number} extendedCost
 * @property {number} laborHours
 * @property {number} laborRate
 * @property {number} laborCost
 * @property {number} materialQuantity
 * @property {number} materialUnitCost
 * @property {number} materialCost
 * @property {number} wasteFactor
 * @property {number} adjustedQuantity
 * @property {number} adjustedCost
 * @property {number} totalCost
 * @property {string} areaDesignation1
 * @property {string} areaDesignation2
 * @property {string} areaDesignation3
 * @property {string} itemName
 * @property {string} materialCode
 * @property {string} materialDescription
 * @property {string} materialPurchaseUnit
 * @property {string} materialSupplier
 * @property {number} burdenedLaborRate
 * @property {number} measuredQuantity
 * @property {string} takeoffUnit
 * @property {string} planName
 * @property {string} takeoffName
 * @property {string} notes
 * @property {number} scopeLaborTotal
 * @property {number} scopeMaterialTotal
 * @property {number} scopeTotal
 * @property {number} divisionLaborTotal
 * @property {number} divisionMaterialTotal
 * @property {number} divisionTotal
 * @property {number} laborPct
 * @property {number} materialPct
 * @property {number} markupPct
 * @property {number} markedUpCost
 * @property {number} contingencyPct
 * @property {number} contingencyAmount
 * @property {number} bidPrice
 * @property {number} revenue
 * @property {number} margin
 * @property {number} marginPct
 * @property {number} costPerUnit
 * @property {number} revenuePerUnit
 * @property {number} profitPerUnit
 * @property {number} scopeRevenue
 * @property {number} scopeMargin
 * @property {number} divisionRevenue
 * @property {number} divisionMargin
 * @property {number} overheadAllocation
 * @property {number} overheadPct
 * @property {number} grandTotalCost
 * @property {string} estimateType
 * @property {string} bidStatus
 * @property {string} proposalNotes
 */

// ─── Constants ──────────────────────────────────────────────────────────────

const ESTIMATES_STORE = 'estimates';

/** All columns for FP Estimate. */
export const FP_COLUMNS = [
  'rowIndex',
  'scope',
  'accountingCode',
  'description',
  'costType',
  'division',
  'laborOrMaterial',
  'costCategory',
  'takeoffQuantity',
  'purchaseUnit',
  'unitCost',
  'extendedCost',
  'laborHours',
  'laborRate',
  'laborCost',
  'materialQuantity',
  'materialUnitCost',
  'materialCost',
  'wasteFactor',
  'adjustedQuantity',
  'adjustedCost',
  'totalCost',
  'areaDesignation1',
  'areaDesignation2',
  'areaDesignation3',
  'itemName',
  'materialCode',
  'materialDescription',
  'materialPurchaseUnit',
  'materialSupplier',
  'burdenedLaborRate',
  'measuredQuantity',
  'takeoffUnit',
  'planName',
  'takeoffName',
  'notes',
  'scopeLaborTotal',
  'scopeMaterialTotal',
  'scopeTotal',
  'divisionLaborTotal',
  'divisionMaterialTotal',
  'divisionTotal',
  'laborPct',
  'materialPct',
  'markupPct',
  'markedUpCost',
  'contingencyPct',
  'contingencyAmount',
  'bidPrice',
  'revenue',
  'margin',
  'marginPct',
  'costPerUnit',
  'revenuePerUnit',
  'profitPerUnit',
  'scopeRevenue',
  'scopeMargin',
  'divisionRevenue',
  'divisionMargin',
  'overheadAllocation',
  'overheadPct',
  'grandTotalCost',
  'estimateType',
  'bidStatus',
  'proposalNotes',
];

/** Key columns shown by default. */
export const FP_KEY_COLUMNS = [
  'rowIndex',
  'scope',
  'accountingCode',
  'description',
  'division',
  'laborOrMaterial',
  'laborCost',
  'materialCost',
  'totalCost',
  'markupPct',
  'bidPrice',
  'revenue',
  'margin',
  'marginPct',
  'grandTotalCost',
];

/** Display headers. */
export const FP_HEADERS = {
  rowIndex: '#',
  scope: 'Scope',
  accountingCode: 'Acct Code',
  description: 'Description',
  costType: 'Cost Type',
  division: 'Division',
  laborOrMaterial: 'Labor/Material',
  costCategory: 'Category',
  takeoffQuantity: 'Takeoff Qty',
  purchaseUnit: 'Purchase Unit',
  unitCost: 'Unit Cost',
  extendedCost: 'Extended Cost',
  laborHours: 'Labor Hours',
  laborRate: 'Labor Rate',
  laborCost: 'Labor Cost',
  materialQuantity: 'Material Qty',
  materialUnitCost: 'Mat Unit Cost',
  materialCost: 'Material Cost',
  wasteFactor: 'Waste Factor',
  adjustedQuantity: 'Adj Qty',
  adjustedCost: 'Adj Cost',
  totalCost: 'Total Cost',
  areaDesignation1: 'Area Desig 1',
  areaDesignation2: 'Area Desig 2',
  areaDesignation3: 'Area Desig 3',
  itemName: 'Item Name',
  materialCode: 'Material Code',
  materialDescription: 'Material Desc',
  materialPurchaseUnit: 'Mat Purch Unit',
  materialSupplier: 'Supplier',
  burdenedLaborRate: 'Burdened Rate',
  measuredQuantity: 'Measured Qty',
  takeoffUnit: 'Takeoff Unit',
  planName: 'Plan Name',
  takeoffName: 'Takeoff Name',
  notes: 'Notes',
  scopeLaborTotal: 'Scope Labor Total',
  scopeMaterialTotal: 'Scope Material Total',
  scopeTotal: 'Scope Total',
  divisionLaborTotal: 'Div Labor Total',
  divisionMaterialTotal: 'Div Material Total',
  divisionTotal: 'Div Total',
  laborPct: 'Labor %',
  materialPct: 'Material %',
  markupPct: 'Markup %',
  markedUpCost: 'Marked Up Cost',
  contingencyPct: 'Contingency %',
  contingencyAmount: 'Contingency $',
  bidPrice: 'Bid Price',
  revenue: 'Revenue',
  margin: 'Margin',
  marginPct: 'Margin %',
  costPerUnit: 'Cost/Unit',
  revenuePerUnit: 'Revenue/Unit',
  profitPerUnit: 'Profit/Unit',
  scopeRevenue: 'Scope Revenue',
  scopeMargin: 'Scope Margin',
  divisionRevenue: 'Div Revenue',
  divisionMargin: 'Div Margin',
  overheadAllocation: 'Overhead $',
  overheadPct: 'Overhead %',
  grandTotalCost: 'Grand Total',
  estimateType: 'Estimate Type',
  bidStatus: 'Bid Status',
  proposalNotes: 'Proposal Notes',
};

/** Numeric columns for formatting. */
const NUMERIC_COLUMNS = new Set([
  'takeoffQuantity',
  'unitCost',
  'extendedCost',
  'laborHours',
  'laborRate',
  'laborCost',
  'materialQuantity',
  'materialUnitCost',
  'materialCost',
  'wasteFactor',
  'adjustedQuantity',
  'adjustedCost',
  'totalCost',
  'burdenedLaborRate',
  'measuredQuantity',
  'scopeLaborTotal',
  'scopeMaterialTotal',
  'scopeTotal',
  'divisionLaborTotal',
  'divisionMaterialTotal',
  'divisionTotal',
  'laborPct',
  'materialPct',
  'markupPct',
  'markedUpCost',
  'contingencyPct',
  'contingencyAmount',
  'bidPrice',
  'revenue',
  'margin',
  'marginPct',
  'costPerUnit',
  'revenuePerUnit',
  'profitPerUnit',
  'scopeRevenue',
  'scopeMargin',
  'divisionRevenue',
  'divisionMargin',
  'overheadAllocation',
  'overheadPct',
  'grandTotalCost',
]);

/** Percentage columns for display formatting. */
const PCT_COLUMNS = new Set([
  'laborPct',
  'materialPct',
  'markupPct',
  'contingencyPct',
  'marginPct',
  'overheadPct',
]);

/** Default markup percentage for FP estimate. */
const DEFAULT_MARKUP_PCT = 15;

/** Default contingency percentage for FP estimate. */
const DEFAULT_CONTINGENCY_PCT = 5;

/** Default overhead percentage for FP estimate. */
const DEFAULT_OVERHEAD_PCT = 8;

// ─── Helpers ────────────────────────────────────────────────────────────────

/**
 * @param {string} projectId
 * @returns {string}
 */
function storeKey(projectId) {
  return `fpestimate_${projectId}`;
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
 * Build FP Estimate rows from upstream data.
 *
 * The FP estimate extends the DR estimate pattern with revenue/margin analysis,
 * bid pricing, overhead allocation, and proposal-level fields.
 *
 * @param {Record<string, any>[]} mceRows - Material Cost Entry rows
 * @param {Record<string, any>[]} scopeRows - Scopes data
 * @param {Record<string, any>[]} wageRows - Wage calculator entries
 * @param {Record<string, any>[]} costBudgetRows - Cost Budget accumulation rows
 * @param {Record<string, any>[]} revenueBudgetRows - Revenue Budget rows
 * @param {{ markupPct?: number, contingencyPct?: number, overheadPct?: number }} [options]
 * @returns {FPEstimateRow[]}
 */
export function computeFPEstimate(mceRows, scopeRows, wageRows, costBudgetRows, revenueBudgetRows, options = {}) {
  const markupPct = options.markupPct != null ? num(options.markupPct) : DEFAULT_MARKUP_PCT;
  const contingencyPct = options.contingencyPct != null ? num(options.contingencyPct) : DEFAULT_CONTINGENCY_PCT;
  const overheadPct = options.overheadPct != null ? num(options.overheadPct) : DEFAULT_OVERHEAD_PCT;

  // Build lookup maps
  /** @type {Map<string, Record<string, any>>} */
  const scopeMap = new Map();
  for (const s of scopeRows) {
    if (s.scopeCode) scopeMap.set(String(s.scopeCode).trim(), s);
  }

  /** @type {Map<string, Record<string, any>>} */
  const wageMap = new Map();
  for (const w of wageRows) {
    const key = String(w.laborType || w.tradeCode || w.code || '').trim();
    if (key) wageMap.set(key, w);
  }

  // Build cost budget lookup by accountingCode for cross-ref
  /** @type {Map<string, Record<string, any>>} */
  const costBudgetMap = new Map();
  for (const cb of costBudgetRows) {
    const code = String(cb.accountingCode || '').trim();
    if (code) costBudgetMap.set(code, cb);
  }

  // Build revenue budget lookup by division for cross-ref
  /** @type {Map<string, Record<string, any>>} */
  const revBudgetMap = new Map();
  for (const rb of revenueBudgetRows) {
    const div = String(rb.division || '').trim();
    if (div) revBudgetMap.set(div, rb);
  }

  /** @type {FPEstimateRow[]} */
  const rows = [];

  for (let i = 0; i < mceRows.length; i++) {
    const mce = mceRows[i];
    const lm = String(mce.laborOrMaterial || '').toUpperCase();
    const costType = String(mce.costType || '');
    const scope = String(mce.scope || '').trim();
    const division = String(mce.division || '').trim();
    const accountingCode = String(mce.accountingCode || '').trim();

    // Labor calculations
    const takeoffQty = num(mce.takeoffQuantity);
    const unitCost = num(mce.unitCost);
    const extendedCost = round2(takeoffQty * unitCost);

    let laborHours = num(mce.laborHours);
    let laborRate = num(mce.burdenedLaborRate);
    let laborCost = 0;

    if (lm === 'LABOR' || costType.toUpperCase() === 'LABOR' || costType.toUpperCase() === 'PRODUCTION QUANTITY') {
      if (laborRate === 0 && accountingCode) {
        const prefix = accountingCode.split('-')[0] || '';
        const wageEntry = wageMap.get(prefix) || wageMap.get(accountingCode);
        if (wageEntry) {
          laborRate = num(wageEntry.burdenedRate);
        }
      }
      laborHours = laborHours > 0 ? laborHours : takeoffQty;
      laborCost = round2(laborHours * laborRate);
    }

    // Material calculations
    const materialQuantity = num(mce.measuredQuantity || mce.takeoffQuantity);
    const materialUnitCost = num(mce.materialUnitCost || mce.unitCost);
    let materialCost = 0;

    if (lm === 'MATERIAL') {
      materialCost = round2(materialQuantity * materialUnitCost);
    }

    // Waste factor
    const wasteFactor = num(mce.wasteFactor);
    const adjustedQuantity = wasteFactor > 0
      ? round2(takeoffQty * (1 + wasteFactor / 100))
      : takeoffQty;
    const adjustedCost = wasteFactor > 0
      ? round2(adjustedQuantity * unitCost)
      : extendedCost;

    // Total cost for this line
    const totalCost = round2(laborCost + materialCost + (lm !== 'LABOR' && lm !== 'MATERIAL' ? extendedCost : 0));

    // Markup and contingency
    const markedUpCost = round2(totalCost * (1 + markupPct / 100));
    const contingencyAmount = round2(markedUpCost * contingencyPct / 100);

    // Overhead allocation
    const overheadAllocation = round2(totalCost * overheadPct / 100);

    // Bid price = marked up cost + contingency + overhead
    const bidPrice = round2(markedUpCost + contingencyAmount + overheadAllocation);

    // Revenue from revenue budget cross-ref or bid price
    const revBudgetEntry = revBudgetMap.get(division);
    const revMultiplier = revBudgetEntry ? num(revBudgetEntry.totalRevenue) / Math.max(num(revBudgetEntry.totalCost), 1) : 1;
    const revenue = round2(totalCost * Math.max(revMultiplier, 1));

    // Margin
    const margin = round2(revenue - totalCost);
    const marginPct = revenue > 0 ? round2((margin / revenue) * 100) : 0;

    // Per-unit metrics
    const qty = takeoffQty > 0 ? takeoffQty : 1;
    const costPerUnit = round2(totalCost / qty);
    const revenuePerUnit = round2(revenue / qty);
    const profitPerUnit = round2(margin / qty);

    // Grand total
    const grandTotalCost = bidPrice;

    rows.push({
      id: generateId(),
      rowIndex: rows.length + 1,
      scope,
      accountingCode,
      description: String(mce.itemDescription || mce.itemName || ''),
      costType,
      division,
      laborOrMaterial: String(mce.laborOrMaterial || ''),
      costCategory: String(mce.costCategory || ''),
      takeoffQuantity: round2(takeoffQty),
      purchaseUnit: String(mce.purchaseUnit || ''),
      unitCost: round2(unitCost),
      extendedCost: round2(extendedCost),
      laborHours: round2(laborHours),
      laborRate: round2(laborRate),
      laborCost,
      materialQuantity: round2(materialQuantity),
      materialUnitCost: round2(materialUnitCost),
      materialCost,
      wasteFactor: round2(wasteFactor),
      adjustedQuantity: round2(adjustedQuantity),
      adjustedCost: round2(adjustedCost),
      totalCost,
      areaDesignation1: String(mce.areaDesignation1 || ''),
      areaDesignation2: String(mce.areaDesignation2 || ''),
      areaDesignation3: String(mce.areaDesignation3 || ''),
      itemName: String(mce.itemName || ''),
      materialCode: String(mce.materialCode || ''),
      materialDescription: String(mce.materialDescription || ''),
      materialPurchaseUnit: String(mce.materialPurchaseUnit || ''),
      materialSupplier: String(mce.materialSupplier || ''),
      burdenedLaborRate: round2(laborRate),
      measuredQuantity: round2(num(mce.measuredQuantity)),
      takeoffUnit: String(mce.takeoffUnit || ''),
      planName: String(mce.planName || ''),
      takeoffName: String(mce.takeoffName || ''),
      notes: String(mce.notes || ''),
      // Aggregates — computed after loop
      scopeLaborTotal: 0,
      scopeMaterialTotal: 0,
      scopeTotal: 0,
      divisionLaborTotal: 0,
      divisionMaterialTotal: 0,
      divisionTotal: 0,
      laborPct: 0,
      materialPct: 0,
      markupPct: round2(markupPct),
      markedUpCost,
      contingencyPct: round2(contingencyPct),
      contingencyAmount,
      bidPrice,
      revenue,
      margin,
      marginPct,
      costPerUnit,
      revenuePerUnit,
      profitPerUnit,
      scopeRevenue: 0,
      scopeMargin: 0,
      divisionRevenue: 0,
      divisionMargin: 0,
      overheadAllocation,
      overheadPct: round2(overheadPct),
      grandTotalCost,
      estimateType: 'FP',
      bidStatus: 'Draft',
      proposalNotes: '',
    });
  }

  // Compute scope-level and division-level aggregates
  /** @type {Map<string, { laborTotal: number, materialTotal: number, total: number, revenue: number, margin: number }>} */
  const scopeAgg = new Map();
  /** @type {Map<string, { laborTotal: number, materialTotal: number, total: number, revenue: number, margin: number }>} */
  const divisionAgg = new Map();

  for (const row of rows) {
    const sk = row.scope || 'Unassigned';
    if (!scopeAgg.has(sk)) scopeAgg.set(sk, { laborTotal: 0, materialTotal: 0, total: 0, revenue: 0, margin: 0 });
    const sa = /** @type {{ laborTotal: number, materialTotal: number, total: number, revenue: number, margin: number }} */ (scopeAgg.get(sk));
    sa.laborTotal += row.laborCost;
    sa.materialTotal += row.materialCost;
    sa.total += row.totalCost;
    sa.revenue += row.revenue;
    sa.margin += row.margin;

    const dk = row.division || 'Unassigned';
    if (!divisionAgg.has(dk)) divisionAgg.set(dk, { laborTotal: 0, materialTotal: 0, total: 0, revenue: 0, margin: 0 });
    const da = /** @type {{ laborTotal: number, materialTotal: number, total: number, revenue: number, margin: number }} */ (divisionAgg.get(dk));
    da.laborTotal += row.laborCost;
    da.materialTotal += row.materialCost;
    da.total += row.totalCost;
    da.revenue += row.revenue;
    da.margin += row.margin;
  }

  // Apply aggregates and percentages
  let grandLabor = 0;
  let grandMaterial = 0;
  for (const row of rows) {
    grandLabor += row.laborCost;
    grandMaterial += row.materialCost;
  }
  const grandCost = grandLabor + grandMaterial;

  for (const row of rows) {
    const sk = row.scope || 'Unassigned';
    const dk = row.division || 'Unassigned';
    const sa = /** @type {{ laborTotal: number, materialTotal: number, total: number, revenue: number, margin: number }} */ (scopeAgg.get(sk));
    const da = /** @type {{ laborTotal: number, materialTotal: number, total: number, revenue: number, margin: number }} */ (divisionAgg.get(dk));

    row.scopeLaborTotal = round2(sa.laborTotal);
    row.scopeMaterialTotal = round2(sa.materialTotal);
    row.scopeTotal = round2(sa.total);
    row.scopeRevenue = round2(sa.revenue);
    row.scopeMargin = round2(sa.margin);

    row.divisionLaborTotal = round2(da.laborTotal);
    row.divisionMaterialTotal = round2(da.materialTotal);
    row.divisionTotal = round2(da.total);
    row.divisionRevenue = round2(da.revenue);
    row.divisionMargin = round2(da.margin);

    row.laborPct = grandCost > 0 ? round2((row.laborCost / grandCost) * 100) : 0;
    row.materialPct = grandCost > 0 ? round2((row.materialCost / grandCost) * 100) : 0;
  }

  return rows;
}

// ─── Graph-based computation ────────────────────────────────────────────────

/**
 * Compute with dependency graph for formula traceability.
 *
 * @param {Record<string, any>[]} mceRows
 * @param {Record<string, any>[]} scopeRows
 * @param {Record<string, any>[]} wageRows
 * @param {Record<string, any>[]} costBudgetRows
 * @param {Record<string, any>[]} revenueBudgetRows
 * @param {{ markupPct?: number, contingencyPct?: number, overheadPct?: number }} [options]
 * @returns {{ rows: FPEstimateRow[], graphValues: Record<string, any> }}
 */
export function computeWithGraph(mceRows, scopeRows, wageRows, costBudgetRows, revenueBudgetRows, options = {}) {
  const rows = computeFPEstimate(mceRows, scopeRows, wageRows, costBudgetRows, revenueBudgetRows, options);

  const graph = createGraph();

  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    const prefix = `fp.${i}`;

    addNode(graph, constantNode(`${prefix}.laborHours`, row.laborHours));
    addNode(graph, constantNode(`${prefix}.laborRate`, row.laborRate));
    addNode(graph, constantNode(`${prefix}.materialQuantity`, row.materialQuantity));
    addNode(graph, constantNode(`${prefix}.materialUnitCost`, row.materialUnitCost));
    addNode(graph, constantNode(`${prefix}.markupPct`, row.markupPct));
    addNode(graph, constantNode(`${prefix}.contingencyPct`, row.contingencyPct));
    addNode(graph, constantNode(`${prefix}.overheadPct`, row.overheadPct));

    addNode(graph, arithmeticNode(
      `${prefix}.laborCost`,
      [`${prefix}.laborHours`, `${prefix}.laborRate`],
      (v) => round2(num(v[`${prefix}.laborHours`]) * num(v[`${prefix}.laborRate`])),
      'laborHours × laborRate'
    ));

    addNode(graph, arithmeticNode(
      `${prefix}.materialCost`,
      [`${prefix}.materialQuantity`, `${prefix}.materialUnitCost`],
      (v) => round2(num(v[`${prefix}.materialQuantity`]) * num(v[`${prefix}.materialUnitCost`])),
      'materialQuantity × materialUnitCost'
    ));

    addNode(graph, constantNode(`${prefix}.totalCost`, row.totalCost));

    addNode(graph, arithmeticNode(
      `${prefix}.markedUpCost`,
      [`${prefix}.totalCost`, `${prefix}.markupPct`],
      (v) => round2(num(v[`${prefix}.totalCost`]) * (1 + num(v[`${prefix}.markupPct`]) / 100)),
      'totalCost × (1 + markupPct / 100)'
    ));

    addNode(graph, arithmeticNode(
      `${prefix}.contingencyAmount`,
      [`${prefix}.markedUpCost`, `${prefix}.contingencyPct`],
      (v) => round2(num(v[`${prefix}.markedUpCost`]) * num(v[`${prefix}.contingencyPct`]) / 100),
      'markedUpCost × contingencyPct / 100'
    ));

    addNode(graph, arithmeticNode(
      `${prefix}.overheadAllocation`,
      [`${prefix}.totalCost`, `${prefix}.overheadPct`],
      (v) => round2(num(v[`${prefix}.totalCost`]) * num(v[`${prefix}.overheadPct`]) / 100),
      'totalCost × overheadPct / 100'
    ));

    addNode(graph, arithmeticNode(
      `${prefix}.bidPrice`,
      [`${prefix}.markedUpCost`, `${prefix}.contingencyAmount`, `${prefix}.overheadAllocation`],
      (v) => round2(num(v[`${prefix}.markedUpCost`]) + num(v[`${prefix}.contingencyAmount`]) + num(v[`${prefix}.overheadAllocation`])),
      'markedUpCost + contingencyAmount + overheadAllocation'
    ));

    addNode(graph, constantNode(`${prefix}.revenue`, row.revenue));

    addNode(graph, arithmeticNode(
      `${prefix}.margin`,
      [`${prefix}.revenue`, `${prefix}.totalCost`],
      (v) => round2(num(v[`${prefix}.revenue`]) - num(v[`${prefix}.totalCost`])),
      'revenue - totalCost'
    ));

    addNode(graph, arithmeticNode(
      `${prefix}.marginPct`,
      [`${prefix}.margin`, `${prefix}.revenue`],
      (v) => {
        const rev = num(v[`${prefix}.revenue`]);
        return rev > 0 ? round2((num(v[`${prefix}.margin`]) / rev) * 100) : 0;
      },
      '(margin / revenue) × 100'
    ));
  }

  const catalogCache = createCatalogCache();
  const result = compute({}, {}, graph, catalogCache);

  return { rows, graphValues: result.values };
}

// ─── Formula Info ───────────────────────────────────────────────────────────

/**
 * Get formula info for an FP estimate field.
 *
 * @param {number} rowIdx
 * @param {string} field
 * @returns {{ formula: string, sources: string[], type: string }}
 */
export function getFPFormulaInfo(rowIdx, field) {
  switch (field) {
    case 'laborCost':
      return {
        formula: 'laborHours × burdenedLaborRate',
        sources: ['Material Cost Entry', 'Wage Calculator'],
        type: 'arithmetic',
      };
    case 'materialCost':
      return {
        formula: 'materialQuantity × materialUnitCost',
        sources: ['Material Cost Entry', 'Material Cost Codes'],
        type: 'arithmetic',
      };
    case 'totalCost':
      return {
        formula: 'laborCost + materialCost (+ extendedCost for other types)',
        sources: ['FP Estimate (self)'],
        type: 'arithmetic',
      };
    case 'markedUpCost':
      return {
        formula: 'totalCost × (1 + markupPct / 100)',
        sources: ['FP Estimate (self)'],
        type: 'arithmetic',
      };
    case 'contingencyAmount':
      return {
        formula: 'markedUpCost × contingencyPct / 100',
        sources: ['FP Estimate (self)'],
        type: 'arithmetic',
      };
    case 'overheadAllocation':
      return {
        formula: 'totalCost × overheadPct / 100',
        sources: ['FP Estimate (self)'],
        type: 'arithmetic',
      };
    case 'bidPrice':
      return {
        formula: 'markedUpCost + contingencyAmount + overheadAllocation',
        sources: ['FP Estimate (self)'],
        type: 'arithmetic',
      };
    case 'revenue':
      return {
        formula: 'totalCost × revenueMultiplier (from Revenue Budget by division)',
        sources: ['Revenue Budget', 'FP Estimate (self)'],
        type: 'xlookup',
      };
    case 'margin':
      return {
        formula: 'revenue - totalCost',
        sources: ['FP Estimate (self)'],
        type: 'arithmetic',
      };
    case 'marginPct':
      return {
        formula: '(margin / revenue) × 100',
        sources: ['FP Estimate (self)'],
        type: 'arithmetic',
      };
    case 'costPerUnit':
      return {
        formula: 'totalCost / takeoffQuantity',
        sources: ['FP Estimate (self)'],
        type: 'arithmetic',
      };
    case 'revenuePerUnit':
      return {
        formula: 'revenue / takeoffQuantity',
        sources: ['FP Estimate (self)'],
        type: 'arithmetic',
      };
    case 'profitPerUnit':
      return {
        formula: 'margin / takeoffQuantity',
        sources: ['FP Estimate (self)'],
        type: 'arithmetic',
      };
    case 'grandTotalCost':
      return {
        formula: 'bidPrice (markedUpCost + contingency + overhead)',
        sources: ['FP Estimate (self)'],
        type: 'arithmetic',
      };
    case 'scopeLaborTotal':
    case 'scopeMaterialTotal':
    case 'scopeTotal':
    case 'scopeRevenue':
    case 'scopeMargin':
      return {
        formula: `SUMIFS(${field.replace('scope', '').replace('Total', '')}, scope=thisScope)`,
        sources: ['FP Estimate (self)'],
        type: 'sumifs',
      };
    case 'divisionLaborTotal':
    case 'divisionMaterialTotal':
    case 'divisionTotal':
    case 'divisionRevenue':
    case 'divisionMargin':
      return {
        formula: `SUMIFS(${field.replace('division', '').replace('Total', '')}, division=thisDivision)`,
        sources: ['FP Estimate (self)'],
        type: 'sumifs',
      };
    case 'laborPct':
      return {
        formula: 'laborCost / grandTotal × 100',
        sources: ['FP Estimate (self)'],
        type: 'arithmetic',
      };
    case 'materialPct':
      return {
        formula: 'materialCost / grandTotal × 100',
        sources: ['FP Estimate (self)'],
        type: 'arithmetic',
      };
    default:
      return {
        formula: `From Material Cost Entry[${field}]`,
        sources: ['Material Cost Entry'],
        type: 'reference',
      };
  }
}

// ─── Summary ────────────────────────────────────────────────────────────────

/**
 * Get summary totals from FP estimate data.
 * @param {FPEstimateRow[]} rows
 * @returns {{ totalLaborCost: number, totalMaterialCost: number, totalBaseCost: number, totalMarkup: number, totalContingency: number, totalOverhead: number, totalBidPrice: number, totalRevenue: number, totalMargin: number, marginPct: number, grandTotal: number, rowCount: number, scopeCount: number, divisionCount: number }}
 */
export function getSummary(rows) {
  let totalLaborCost = 0;
  let totalMaterialCost = 0;
  let totalBaseCost = 0;
  let totalMarkup = 0;
  let totalContingency = 0;
  let totalOverhead = 0;
  let totalBidPrice = 0;
  let totalRevenue = 0;
  let totalMargin = 0;
  const scopes = new Set();
  const divisions = new Set();

  for (const row of rows) {
    totalLaborCost += row.laborCost;
    totalMaterialCost += row.materialCost;
    totalBaseCost += row.totalCost;
    totalMarkup += (row.markedUpCost - row.totalCost);
    totalContingency += row.contingencyAmount;
    totalOverhead += row.overheadAllocation;
    totalBidPrice += row.bidPrice;
    totalRevenue += row.revenue;
    totalMargin += row.margin;
    if (row.scope) scopes.add(row.scope);
    if (row.division) divisions.add(row.division);
  }

  const grandTotal = round2(totalBidPrice);
  const marginPct = totalRevenue > 0 ? round2((totalMargin / totalRevenue) * 100) : 0;

  return {
    totalLaborCost: round2(totalLaborCost),
    totalMaterialCost: round2(totalMaterialCost),
    totalBaseCost: round2(totalBaseCost),
    totalMarkup: round2(totalMarkup),
    totalContingency: round2(totalContingency),
    totalOverhead: round2(totalOverhead),
    totalBidPrice: round2(totalBidPrice),
    totalRevenue: round2(totalRevenue),
    totalMargin: round2(totalMargin),
    marginPct,
    grandTotal,
    rowCount: rows.length,
    scopeCount: scopes.size,
    divisionCount: divisions.size,
  };
}

/**
 * Get summary by division.
 * @param {FPEstimateRow[]} rows
 * @returns {{ division: string, laborCost: number, materialCost: number, totalCost: number, bidPrice: number, revenue: number, margin: number, marginPct: number }[]}
 */
export function getDivisionSummary(rows) {
  /** @type {Map<string, { laborCost: number, materialCost: number, totalCost: number, bidPrice: number, revenue: number, margin: number }>} */
  const divMap = new Map();

  for (const row of rows) {
    const div = row.division || 'Unassigned';
    if (!divMap.has(div)) divMap.set(div, { laborCost: 0, materialCost: 0, totalCost: 0, bidPrice: 0, revenue: 0, margin: 0 });
    const entry = /** @type {{ laborCost: number, materialCost: number, totalCost: number, bidPrice: number, revenue: number, margin: number }} */ (divMap.get(div));
    entry.laborCost += row.laborCost;
    entry.materialCost += row.materialCost;
    entry.totalCost += row.totalCost;
    entry.bidPrice += row.bidPrice;
    entry.revenue += row.revenue;
    entry.margin += row.margin;
  }

  return Array.from(divMap.entries())
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([division, entry]) => ({
      division,
      laborCost: round2(entry.laborCost),
      materialCost: round2(entry.materialCost),
      totalCost: round2(entry.totalCost),
      bidPrice: round2(entry.bidPrice),
      revenue: round2(entry.revenue),
      margin: round2(entry.margin),
      marginPct: entry.revenue > 0 ? round2((entry.margin / entry.revenue) * 100) : 0,
    }));
}

// ─── Public API ─────────────────────────────────────────────────────────────

/**
 * Get FP estimate data for a project.
 * @param {string} projectId
 * @returns {Promise<FPEstimateRow[]>}
 */
export async function getFPEstimateData(projectId) {
  const record = await getRecord(ESTIMATES_STORE, storeKey(projectId));
  if (!record) return [];
  return /** @type {FPEstimateRow[]} */ (record.data || []);
}

/**
 * Get FP estimate metadata.
 * @param {string} projectId
 * @returns {Promise<Record<string, any>|undefined>}
 */
export async function getFPEstimateMeta(projectId) {
  return getRecord(ESTIMATES_STORE, storeKey(projectId));
}

/**
 * Compute and save FP estimate for a project.
 *
 * @param {string} projectId
 * @param {Record<string, any>[]} mceRows
 * @param {Record<string, any>[]} scopeRows
 * @param {Record<string, any>[]} wageRows
 * @param {Record<string, any>[]} costBudgetRows
 * @param {Record<string, any>[]} revenueBudgetRows
 * @param {{ markupPct?: number, contingencyPct?: number, overheadPct?: number }} [options]
 * @param {string} [author]
 * @returns {Promise<FPEstimateRow[]>}
 */
export async function computeAndSave(projectId, mceRows, scopeRows, wageRows, costBudgetRows, revenueBudgetRows, options = {}, author = 'system') {
  const { rows } = computeWithGraph(mceRows, scopeRows, wageRows, costBudgetRows, revenueBudgetRows, options);

  /** @type {Record<string, any>} */
  const record = {
    id: storeKey(projectId),
    projectId,
    type: 'fp_estimate',
    data: rows,
    version: generateId(),
    timestamp: new Date().toISOString(),
    rowCount: rows.length,
    author,
    changeSummary: `FP Estimate: ${rows.length} rows from MCE data`,
  };

  await putRecord(ESTIMATES_STORE, record);
  await logAuditEvent(
    'compute_fp_estimate',
    'project',
    projectId,
    record.version,
    author,
    { changeSummary: record.changeSummary, rowCount: rows.length }
  );

  return rows;
}

/**
 * Check if a column is numeric (for formatting).
 * @param {string} col
 * @returns {boolean}
 */
export function isNumeric(col) {
  return NUMERIC_COLUMNS.has(col);
}

/**
 * Check if a column is a percentage (for display formatting).
 * @param {string} col
 * @returns {boolean}
 */
export function isPctColumn(col) {
  return PCT_COLUMNS.has(col);
}
