/**
 * DR Estimate module.
 * Implements 'DR Estimate': 303 rows × 52 columns, 92 formulas.
 *
 * Auto-calculates from Material Cost Entry, scopes, and wages.
 * Design-Right estimate — summarizes costs by scope/division with wage-based labor calculations.
 *
 * Stored in the 'estimates' IndexedDB store keyed by `drestimate_{projectId}`.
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
  compute,
  createCatalogCache,
  excelRound,
} from './engine.js';

// ─── Types ──────────────────────────────────────────────────────────────────

/**
 * @typedef {Object} DREstimateRow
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
 * @property {number} grandTotalCost
 * @property {string} estimateType
 */

// ─── Constants ──────────────────────────────────────────────────────────────

const ESTIMATES_STORE = 'estimates';

/** All columns for DR Estimate. */
export const DR_COLUMNS = [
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
  'grandTotalCost',
  'estimateType',
];

/** Key columns shown by default. */
export const DR_KEY_COLUMNS = [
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
  'markedUpCost',
  'grandTotalCost',
];

/** Display headers. */
export const DR_HEADERS = {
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
  grandTotalCost: 'Grand Total',
  estimateType: 'Estimate Type',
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
  'grandTotalCost',
]);

/** Default markup percentage for DR estimate. */
const DEFAULT_MARKUP_PCT = 10;

/** Default contingency percentage for DR estimate. */
const DEFAULT_CONTINGENCY_PCT = 5;

// ─── Helpers ────────────────────────────────────────────────────────────────

/**
 * @param {string} projectId
 * @returns {string}
 */
function storeKey(projectId) {
  return `drestimate_${projectId}`;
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
 * Build DR Estimate rows from Material Cost Entry data, scopes, and wages.
 *
 * The DR estimate pulls line items from MCE, enriches with scope and wage data,
 * then computes scope-level and division-level aggregates plus markup/contingency.
 *
 * @param {Record<string, any>[]} mceRows - Material Cost Entry rows
 * @param {Record<string, any>[]} scopeRows - Scopes data
 * @param {Record<string, any>[]} wageRows - Wage calculator entries
 * @param {{ markupPct?: number, contingencyPct?: number }} [options]
 * @returns {DREstimateRow[]}
 */
export function computeDREstimate(mceRows, scopeRows, wageRows, options = {}) {
  const markupPct = options.markupPct != null ? num(options.markupPct) : DEFAULT_MARKUP_PCT;
  const contingencyPct = options.contingencyPct != null ? num(options.contingencyPct) : DEFAULT_CONTINGENCY_PCT;

  // Build lookup maps for scopes and wages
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

  /** @type {DREstimateRow[]} */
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
      // Lookup burdened rate from wage table if not already set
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
    let materialQuantity = num(mce.measuredQuantity || mce.takeoffQuantity);
    let materialUnitCost = num(mce.materialUnitCost || mce.unitCost);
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
    const grandTotalCost = round2(markedUpCost + contingencyAmount);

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
      // Scope/division aggregates — computed after loop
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
      grandTotalCost,
      estimateType: 'DR',
    });
  }

  // Compute scope-level and division-level aggregates
  /** @type {Map<string, { laborTotal: number, materialTotal: number, total: number }>} */
  const scopeAgg = new Map();
  /** @type {Map<string, { laborTotal: number, materialTotal: number, total: number }>} */
  const divisionAgg = new Map();

  for (const row of rows) {
    // Scope aggregation
    const sk = row.scope || 'Unassigned';
    if (!scopeAgg.has(sk)) scopeAgg.set(sk, { laborTotal: 0, materialTotal: 0, total: 0 });
    const sa = /** @type {{ laborTotal: number, materialTotal: number, total: number }} */ (scopeAgg.get(sk));
    sa.laborTotal += row.laborCost;
    sa.materialTotal += row.materialCost;
    sa.total += row.totalCost;

    // Division aggregation
    const dk = row.division || 'Unassigned';
    if (!divisionAgg.has(dk)) divisionAgg.set(dk, { laborTotal: 0, materialTotal: 0, total: 0 });
    const da = /** @type {{ laborTotal: number, materialTotal: number, total: number }} */ (divisionAgg.get(dk));
    da.laborTotal += row.laborCost;
    da.materialTotal += row.materialCost;
    da.total += row.totalCost;
  }

  // Apply aggregates and percentages back to rows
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
    const sa = /** @type {{ laborTotal: number, materialTotal: number, total: number }} */ (scopeAgg.get(sk));
    const da = /** @type {{ laborTotal: number, materialTotal: number, total: number }} */ (divisionAgg.get(dk));

    row.scopeLaborTotal = round2(sa.laborTotal);
    row.scopeMaterialTotal = round2(sa.materialTotal);
    row.scopeTotal = round2(sa.total);
    row.divisionLaborTotal = round2(da.laborTotal);
    row.divisionMaterialTotal = round2(da.materialTotal);
    row.divisionTotal = round2(da.total);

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
 * @param {{ markupPct?: number, contingencyPct?: number }} [options]
 * @returns {{ rows: DREstimateRow[], graphValues: Record<string, any> }}
 */
export function computeWithGraph(mceRows, scopeRows, wageRows, options = {}) {
  const rows = computeDREstimate(mceRows, scopeRows, wageRows, options);

  const graph = createGraph();

  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    const prefix = `dr.${i}`;

    addNode(graph, constantNode(`${prefix}.laborHours`, row.laborHours));
    addNode(graph, constantNode(`${prefix}.laborRate`, row.laborRate));
    addNode(graph, constantNode(`${prefix}.materialQuantity`, row.materialQuantity));
    addNode(graph, constantNode(`${prefix}.materialUnitCost`, row.materialUnitCost));
    addNode(graph, constantNode(`${prefix}.markupPct`, row.markupPct));
    addNode(graph, constantNode(`${prefix}.contingencyPct`, row.contingencyPct));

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
      `${prefix}.grandTotalCost`,
      [`${prefix}.markedUpCost`, `${prefix}.contingencyAmount`],
      (v) => round2(num(v[`${prefix}.markedUpCost`]) + num(v[`${prefix}.contingencyAmount`])),
      'markedUpCost + contingencyAmount'
    ));
  }

  const catalogCache = createCatalogCache();
  const result = compute({}, {}, graph, catalogCache);

  return { rows, graphValues: result.values };
}

// ─── Formula Info ───────────────────────────────────────────────────────────

/**
 * Get formula info for a DR estimate field.
 *
 * @param {number} rowIdx
 * @param {string} field
 * @returns {{ formula: string, sources: string[], type: string }}
 */
export function getDRFormulaInfo(rowIdx, field) {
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
        sources: ['DR Estimate (self)'],
        type: 'arithmetic',
      };
    case 'markedUpCost':
      return {
        formula: 'totalCost × (1 + markupPct / 100)',
        sources: ['DR Estimate (self)'],
        type: 'arithmetic',
      };
    case 'contingencyAmount':
      return {
        formula: 'markedUpCost × contingencyPct / 100',
        sources: ['DR Estimate (self)'],
        type: 'arithmetic',
      };
    case 'grandTotalCost':
      return {
        formula: 'markedUpCost + contingencyAmount',
        sources: ['DR Estimate (self)'],
        type: 'arithmetic',
      };
    case 'scopeLaborTotal':
    case 'scopeMaterialTotal':
    case 'scopeTotal':
      return {
        formula: `SUMIFS(${field.replace('scope', '').replace('Total', '')}, scope=thisScope)`,
        sources: ['DR Estimate (self)'],
        type: 'sumifs',
      };
    case 'divisionLaborTotal':
    case 'divisionMaterialTotal':
    case 'divisionTotal':
      return {
        formula: `SUMIFS(${field.replace('division', '').replace('Total', '')}, division=thisDivision)`,
        sources: ['DR Estimate (self)'],
        type: 'sumifs',
      };
    case 'laborPct':
      return {
        formula: 'laborCost / grandTotal × 100',
        sources: ['DR Estimate (self)'],
        type: 'arithmetic',
      };
    case 'materialPct':
      return {
        formula: 'materialCost / grandTotal × 100',
        sources: ['DR Estimate (self)'],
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
 * Get summary totals from DR estimate data.
 * @param {DREstimateRow[]} rows
 * @returns {{ totalLaborCost: number, totalMaterialCost: number, totalBaseCost: number, totalMarkup: number, totalContingency: number, grandTotal: number, rowCount: number, scopeCount: number, divisionCount: number }}
 */
export function getSummary(rows) {
  let totalLaborCost = 0;
  let totalMaterialCost = 0;
  let totalBaseCost = 0;
  let totalMarkup = 0;
  let totalContingency = 0;
  let grandTotal = 0;
  const scopes = new Set();
  const divisions = new Set();

  for (const row of rows) {
    totalLaborCost += row.laborCost;
    totalMaterialCost += row.materialCost;
    totalBaseCost += row.totalCost;
    totalMarkup += (row.markedUpCost - row.totalCost);
    totalContingency += row.contingencyAmount;
    grandTotal += row.grandTotalCost;
    if (row.scope) scopes.add(row.scope);
    if (row.division) divisions.add(row.division);
  }

  return {
    totalLaborCost: round2(totalLaborCost),
    totalMaterialCost: round2(totalMaterialCost),
    totalBaseCost: round2(totalBaseCost),
    totalMarkup: round2(totalMarkup),
    totalContingency: round2(totalContingency),
    grandTotal: round2(grandTotal),
    rowCount: rows.length,
    scopeCount: scopes.size,
    divisionCount: divisions.size,
  };
}

/**
 * Get summary by division.
 * @param {DREstimateRow[]} rows
 * @returns {{ division: string, laborCost: number, materialCost: number, totalCost: number, grandTotal: number }[]}
 */
export function getDivisionSummary(rows) {
  /** @type {Map<string, { laborCost: number, materialCost: number, totalCost: number, grandTotal: number }>} */
  const divMap = new Map();

  for (const row of rows) {
    const div = row.division || 'Unassigned';
    if (!divMap.has(div)) divMap.set(div, { laborCost: 0, materialCost: 0, totalCost: 0, grandTotal: 0 });
    const entry = /** @type {{ laborCost: number, materialCost: number, totalCost: number, grandTotal: number }} */ (divMap.get(div));
    entry.laborCost += row.laborCost;
    entry.materialCost += row.materialCost;
    entry.totalCost += row.totalCost;
    entry.grandTotal += row.grandTotalCost;
  }

  return Array.from(divMap.entries())
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([division, entry]) => ({
      division,
      laborCost: round2(entry.laborCost),
      materialCost: round2(entry.materialCost),
      totalCost: round2(entry.totalCost),
      grandTotal: round2(entry.grandTotal),
    }));
}

// ─── Public API ─────────────────────────────────────────────────────────────

/**
 * Get DR estimate data for a project.
 * @param {string} projectId
 * @returns {Promise<DREstimateRow[]>}
 */
export async function getDREstimateData(projectId) {
  const record = await getRecord(ESTIMATES_STORE, storeKey(projectId));
  if (!record) return [];
  return /** @type {DREstimateRow[]} */ (record.data || []);
}

/**
 * Get DR estimate metadata.
 * @param {string} projectId
 * @returns {Promise<Record<string, any>|undefined>}
 */
export async function getDREstimateMeta(projectId) {
  return getRecord(ESTIMATES_STORE, storeKey(projectId));
}

/**
 * Compute and save DR estimate for a project.
 *
 * @param {string} projectId
 * @param {Record<string, any>[]} mceRows - Material Cost Entry rows
 * @param {Record<string, any>[]} scopeRows - Scopes data
 * @param {Record<string, any>[]} wageRows - Wage calculator entries
 * @param {{ markupPct?: number, contingencyPct?: number }} [options]
 * @param {string} [author]
 * @returns {Promise<DREstimateRow[]>}
 */
export async function computeAndSave(projectId, mceRows, scopeRows, wageRows, options = {}, author = 'system') {
  const { rows } = computeWithGraph(mceRows, scopeRows, wageRows, options);

  /** @type {Record<string, any>} */
  const record = {
    id: storeKey(projectId),
    projectId,
    type: 'dr_estimate',
    data: rows,
    version: generateId(),
    timestamp: new Date().toISOString(),
    rowCount: rows.length,
    author,
    changeSummary: `DR Estimate: ${rows.length} rows from MCE data`,
  };

  await putRecord(ESTIMATES_STORE, record);
  await logAuditEvent(
    'compute_dr_estimate',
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
