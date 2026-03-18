/**
 * EF Estimate module.
 * Implements 'EF Estimate': 2426 rows × 150 columns, 537 formulas (128 cross-sheet refs).
 *
 * Auto-calculates from upstream data: Material Cost Entry, scopes, wages,
 * Cost Budget, Revenue Budget, DR Estimate, and FP Estimate.
 * Detailed Final estimate — the most comprehensive estimate sheet with
 * full line-item detail, cost breakdowns, revenue/margin analysis, and
 * cross-references to all upstream data sources.
 *
 * Stored in the 'estimates' IndexedDB store keyed by `efestimate_{projectId}`.
 * Requires virtualized rendering due to large row count.
 */

import {
  generateId,
  putRecord,
  getRecord,
  logAuditEvent,
} from './db.js';
import {
  openDrillDown,
  createDrillDownEntry,
  buildFormulaProvider,
} from './drill-down.js';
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
 * @typedef {Object} EFEstimateRow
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
 * @property {string} itemDescription
 * @property {string} accountingCodePrefix
 * @property {string} accountingCodeSuffix
 * @property {number} baseRate
 * @property {number} burdenTotal
 * @property {number} overtimeRate
 * @property {number} productionQuantity
 * @property {number} productionRate
 * @property {number} productionCost
 * @property {number} equipmentCost
 * @property {number} travelCost
 * @property {number} otherCost
 * @property {number} subcontractCost
 * @property {number} directCost
 * @property {number} indirectCost
 * @property {number} totalDirectCost
 * @property {number} profitMargin
 * @property {number} sellingPrice
 * @property {number} costVariance
 * @property {number} costVariancePct
 * @property {number} budgetedCost
 * @property {number} actualCost
 * @property {number} earnedValue
 * @property {number} scheduleVariance
 * @property {number} costPerformanceIndex
 * @property {string} drEstimateRef
 * @property {number} drCost
 * @property {number} drVariance
 * @property {string} fpEstimateRef
 * @property {number} fpCost
 * @property {number} fpVariance
 * @property {number} costBudgetRef
 * @property {number} revenueBudgetRef
 * @property {string} laborType
 * @property {number} laborProductivity
 * @property {number} crewSize
 * @property {number} crewHours
 * @property {number} duration
 * @property {string} phaseCode
 * @property {string} activityCode
 * @property {number} weightFactor
 * @property {number} weightedCost
 * @property {number} cumulativeCost
 * @property {number} cumulativePct
 * @property {number} materialWastePct
 * @property {number} materialWasteAmount
 * @property {number} adjustedMaterialCost
 * @property {number} laborBurdenPct
 * @property {number} laborBurdenAmount
 * @property {number} totalLaborWithBurden
 * @property {number} fringeRate
 * @property {number} fringeCost
 * @property {number} insuranceRate
 * @property {number} insuranceCost
 * @property {number} bondRate
 * @property {number} bondCost
 * @property {number} taxRate
 * @property {number} taxAmount
 * @property {number} permitCost
 * @property {number} mobilizationCost
 * @property {number} demobilizationCost
 * @property {number} escalationPct
 * @property {number} escalationAmount
 * @property {number} escalatedCost
 * @property {number} riskFactor
 * @property {number} riskAmount
 * @property {number} managementReserve
 * @property {number} finalEstimate
 * @property {string} confidenceLevel
 * @property {string} estimateClass
 * @property {string} basisOfEstimate
 * @property {string} assumptions
 * @property {string} exclusions
 * @property {string} qualifications
 */

// ─── Constants ──────────────────────────────────────────────────────────────

const ESTIMATES_STORE = 'estimates';

/** Key columns shown by default. */
export const EF_KEY_COLUMNS = [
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
  'finalEstimate',
];

/** All columns for EF Estimate (150 columns). */
export const EF_COLUMNS = [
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
  'itemDescription',
  'accountingCodePrefix',
  'accountingCodeSuffix',
  'baseRate',
  'burdenTotal',
  'overtimeRate',
  'productionQuantity',
  'productionRate',
  'productionCost',
  'equipmentCost',
  'travelCost',
  'otherCost',
  'subcontractCost',
  'directCost',
  'indirectCost',
  'totalDirectCost',
  'profitMargin',
  'sellingPrice',
  'costVariance',
  'costVariancePct',
  'budgetedCost',
  'actualCost',
  'earnedValue',
  'scheduleVariance',
  'costPerformanceIndex',
  'drEstimateRef',
  'drCost',
  'drVariance',
  'fpEstimateRef',
  'fpCost',
  'fpVariance',
  'costBudgetRef',
  'revenueBudgetRef',
  'laborType',
  'laborProductivity',
  'crewSize',
  'crewHours',
  'duration',
  'phaseCode',
  'activityCode',
  'weightFactor',
  'weightedCost',
  'cumulativeCost',
  'cumulativePct',
  'materialWastePct',
  'materialWasteAmount',
  'adjustedMaterialCost',
  'laborBurdenPct',
  'laborBurdenAmount',
  'totalLaborWithBurden',
  'fringeRate',
  'fringeCost',
  'insuranceRate',
  'insuranceCost',
  'bondRate',
  'bondCost',
  'taxRate',
  'taxAmount',
  'permitCost',
  'mobilizationCost',
  'demobilizationCost',
  'escalationPct',
  'escalationAmount',
  'escalatedCost',
  'riskFactor',
  'riskAmount',
  'managementReserve',
  'finalEstimate',
  'confidenceLevel',
  'estimateClass',
  'basisOfEstimate',
  'assumptions',
  'exclusions',
  'qualifications',
];

/** Display headers. */
export const EF_HEADERS = {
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
  itemDescription: 'Item Description',
  accountingCodePrefix: 'Acct Prefix',
  accountingCodeSuffix: 'Acct Suffix',
  baseRate: 'Base Rate',
  burdenTotal: 'Burden Total',
  overtimeRate: 'OT Rate',
  productionQuantity: 'Prod Qty',
  productionRate: 'Prod Rate',
  productionCost: 'Prod Cost',
  equipmentCost: 'Equipment $',
  travelCost: 'Travel $',
  otherCost: 'Other $',
  subcontractCost: 'Subcontract $',
  directCost: 'Direct Cost',
  indirectCost: 'Indirect Cost',
  totalDirectCost: 'Total Direct',
  profitMargin: 'Profit Margin',
  sellingPrice: 'Selling Price',
  costVariance: 'Cost Variance',
  costVariancePct: 'Cost Var %',
  budgetedCost: 'Budgeted Cost',
  actualCost: 'Actual Cost',
  earnedValue: 'Earned Value',
  scheduleVariance: 'Schedule Var',
  costPerformanceIndex: 'CPI',
  drEstimateRef: 'DR Ref',
  drCost: 'DR Cost',
  drVariance: 'DR Variance',
  fpEstimateRef: 'FP Ref',
  fpCost: 'FP Cost',
  fpVariance: 'FP Variance',
  costBudgetRef: 'Cost Budget Ref',
  revenueBudgetRef: 'Rev Budget Ref',
  laborType: 'Labor Type',
  laborProductivity: 'Labor Prod',
  crewSize: 'Crew Size',
  crewHours: 'Crew Hours',
  duration: 'Duration',
  phaseCode: 'Phase Code',
  activityCode: 'Activity Code',
  weightFactor: 'Weight Factor',
  weightedCost: 'Weighted Cost',
  cumulativeCost: 'Cumulative Cost',
  cumulativePct: 'Cumulative %',
  materialWastePct: 'Mat Waste %',
  materialWasteAmount: 'Mat Waste $',
  adjustedMaterialCost: 'Adj Mat Cost',
  laborBurdenPct: 'Labor Burden %',
  laborBurdenAmount: 'Labor Burden $',
  totalLaborWithBurden: 'Total Labor w/ Burden',
  fringeRate: 'Fringe Rate',
  fringeCost: 'Fringe Cost',
  insuranceRate: 'Insurance Rate',
  insuranceCost: 'Insurance Cost',
  bondRate: 'Bond Rate',
  bondCost: 'Bond Cost',
  taxRate: 'Tax Rate',
  taxAmount: 'Tax Amount',
  permitCost: 'Permit Cost',
  mobilizationCost: 'Mobilization $',
  demobilizationCost: 'Demobilization $',
  escalationPct: 'Escalation %',
  escalationAmount: 'Escalation $',
  escalatedCost: 'Escalated Cost',
  riskFactor: 'Risk Factor',
  riskAmount: 'Risk Amount',
  managementReserve: 'Mgmt Reserve',
  finalEstimate: 'Final Estimate',
  confidenceLevel: 'Confidence',
  estimateClass: 'Estimate Class',
  basisOfEstimate: 'Basis of Est',
  assumptions: 'Assumptions',
  exclusions: 'Exclusions',
  qualifications: 'Qualifications',
};

/** Numeric columns for formatting. */
const NUMERIC_COLUMNS = new Set([
  'takeoffQuantity', 'unitCost', 'extendedCost', 'laborHours', 'laborRate',
  'laborCost', 'materialQuantity', 'materialUnitCost', 'materialCost',
  'wasteFactor', 'adjustedQuantity', 'adjustedCost', 'totalCost',
  'burdenedLaborRate', 'measuredQuantity',
  'scopeLaborTotal', 'scopeMaterialTotal', 'scopeTotal',
  'divisionLaborTotal', 'divisionMaterialTotal', 'divisionTotal',
  'laborPct', 'materialPct', 'markupPct', 'markedUpCost',
  'contingencyPct', 'contingencyAmount', 'bidPrice', 'revenue',
  'margin', 'marginPct', 'costPerUnit', 'revenuePerUnit', 'profitPerUnit',
  'scopeRevenue', 'scopeMargin', 'divisionRevenue', 'divisionMargin',
  'overheadAllocation', 'overheadPct', 'grandTotalCost',
  'baseRate', 'burdenTotal', 'overtimeRate',
  'productionQuantity', 'productionRate', 'productionCost',
  'equipmentCost', 'travelCost', 'otherCost', 'subcontractCost',
  'directCost', 'indirectCost', 'totalDirectCost', 'profitMargin', 'sellingPrice',
  'costVariance', 'costVariancePct', 'budgetedCost', 'actualCost',
  'earnedValue', 'scheduleVariance', 'costPerformanceIndex',
  'drCost', 'drVariance', 'fpCost', 'fpVariance',
  'costBudgetRef', 'revenueBudgetRef',
  'laborProductivity', 'crewSize', 'crewHours', 'duration',
  'weightFactor', 'weightedCost', 'cumulativeCost', 'cumulativePct',
  'materialWastePct', 'materialWasteAmount', 'adjustedMaterialCost',
  'laborBurdenPct', 'laborBurdenAmount', 'totalLaborWithBurden',
  'fringeRate', 'fringeCost', 'insuranceRate', 'insuranceCost',
  'bondRate', 'bondCost', 'taxRate', 'taxAmount',
  'permitCost', 'mobilizationCost', 'demobilizationCost',
  'escalationPct', 'escalationAmount', 'escalatedCost',
  'riskFactor', 'riskAmount', 'managementReserve', 'finalEstimate',
]);

/** Percentage columns for display formatting. */
const PCT_COLUMNS = new Set([
  'laborPct', 'materialPct', 'markupPct', 'contingencyPct', 'marginPct',
  'overheadPct', 'costVariancePct', 'cumulativePct',
  'materialWastePct', 'laborBurdenPct', 'escalationPct',
]);

/** Default options. */
const DEFAULT_MARKUP_PCT = 15;
const DEFAULT_CONTINGENCY_PCT = 5;
const DEFAULT_OVERHEAD_PCT = 8;
const DEFAULT_ESCALATION_PCT = 3;
const DEFAULT_RISK_FACTOR = 0.05;
const DEFAULT_BOND_RATE = 0.015;
const DEFAULT_INSURANCE_RATE = 0.02;
const DEFAULT_TAX_RATE = 0;

/** Virtualized grid constants. */
const ROW_HEIGHT = 32;
const OVERSCAN = 5;

// ─── Helpers ────────────────────────────────────────────────────────────────

/**
 * @param {string} projectId
 * @returns {string}
 */
function storeKey(projectId) {
  return `efestimate_${projectId}`;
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
 * Build EF Estimate rows from upstream data.
 *
 * The EF estimate is the most detailed estimate sheet combining data from
 * all upstream sources with additional cost analysis, risk, escalation,
 * and cross-references to DR and FP estimates.
 *
 * @param {Record<string, any>[]} mceRows - Material Cost Entry rows
 * @param {Record<string, any>[]} scopeRows - Scopes data
 * @param {Record<string, any>[]} wageRows - Wage calculator entries
 * @param {Record<string, any>[]} costBudgetRows - Cost Budget accumulation rows
 * @param {Record<string, any>[]} revenueBudgetRows - Revenue Budget rows
 * @param {Record<string, any>[]} drRows - DR Estimate rows
 * @param {Record<string, any>[]} fpRows - FP Estimate rows
 * @param {Record<string, any>} [options]
 * @returns {EFEstimateRow[]}
 */
export function computeEFEstimate(mceRows, scopeRows, wageRows, costBudgetRows, revenueBudgetRows, drRows, fpRows, options = {}) {
  const markupPct = options.markupPct != null ? num(options.markupPct) : DEFAULT_MARKUP_PCT;
  const contingencyPct = options.contingencyPct != null ? num(options.contingencyPct) : DEFAULT_CONTINGENCY_PCT;
  const overheadPct = options.overheadPct != null ? num(options.overheadPct) : DEFAULT_OVERHEAD_PCT;
  const escalationPct = options.escalationPct != null ? num(options.escalationPct) : DEFAULT_ESCALATION_PCT;
  const riskFactor = options.riskFactor != null ? num(options.riskFactor) : DEFAULT_RISK_FACTOR;
  const bondRate = options.bondRate != null ? num(options.bondRate) : DEFAULT_BOND_RATE;
  const insuranceRate = options.insuranceRate != null ? num(options.insuranceRate) : DEFAULT_INSURANCE_RATE;
  const taxRate = options.taxRate != null ? num(options.taxRate) : DEFAULT_TAX_RATE;

  // Build lookup maps
  /** @type {Map<string, Record<string, any>>} */
  const wageMap = new Map();
  for (const w of wageRows) {
    const key = String(w.laborType || w.tradeCode || w.code || '').trim();
    if (key) wageMap.set(key, w);
  }

  /** @type {Map<string, Record<string, any>>} */
  const costBudgetMap = new Map();
  for (const cb of costBudgetRows) {
    const code = String(cb.accountingCode || '').trim();
    if (code) costBudgetMap.set(code, cb);
  }

  /** @type {Map<string, Record<string, any>>} */
  const revBudgetMap = new Map();
  for (const rb of revenueBudgetRows) {
    const div = String(rb.division || '').trim();
    if (div) revBudgetMap.set(div, rb);
  }

  // DR and FP lookup by accountingCode for cross-ref
  /** @type {Map<string, Record<string, any>>} */
  const drMap = new Map();
  for (const dr of drRows) {
    const code = String(dr.accountingCode || '').trim();
    if (code && !drMap.has(code)) drMap.set(code, dr);
  }

  /** @type {Map<string, Record<string, any>>} */
  const fpMap = new Map();
  for (const fp of fpRows) {
    const code = String(fp.accountingCode || '').trim();
    if (code && !fpMap.has(code)) fpMap.set(code, fp);
  }

  /** @type {EFEstimateRow[]} */
  const rows = [];

  for (let i = 0; i < mceRows.length; i++) {
    const mce = mceRows[i];
    const lm = String(mce.laborOrMaterial || '').toUpperCase();
    const costType = String(mce.costType || '');
    const scope = String(mce.scope || '').trim();
    const division = String(mce.division || '').trim();
    const accountingCode = String(mce.accountingCode || '').trim();
    const acctParts = accountingCode.split('-');
    const accountingCodePrefix = acctParts[0] || '';
    const accountingCodeSuffix = acctParts.length > 1 ? acctParts.slice(1).join('-') : '';

    // Labor calculations
    const takeoffQty = num(mce.takeoffQuantity);
    const unitCost = num(mce.unitCost);
    const extendedCost = round2(takeoffQty * unitCost);

    let laborHours = num(mce.laborHours);
    let laborRate = num(mce.burdenedLaborRate);
    let baseRate = 0;
    let burdenTotal = 0;
    let overtimeRate = 0;
    let laborType = '';

    if (lm === 'LABOR' || costType.toUpperCase() === 'LABOR' || costType.toUpperCase() === 'PRODUCTION QUANTITY') {
      if (laborRate === 0 && accountingCode) {
        const wageEntry = wageMap.get(accountingCodePrefix) || wageMap.get(accountingCode);
        if (wageEntry) {
          laborRate = num(wageEntry.burdenedRate);
          baseRate = num(wageEntry.baseRate);
          burdenTotal = num(wageEntry.totalBurden);
          overtimeRate = num(wageEntry.overtimeRate);
          laborType = String(wageEntry.laborType || wageEntry.tradeCode || '');
        }
      } else {
        const wageEntry = wageMap.get(accountingCodePrefix) || wageMap.get(accountingCode);
        if (wageEntry) {
          baseRate = num(wageEntry.baseRate);
          burdenTotal = num(wageEntry.totalBurden);
          overtimeRate = num(wageEntry.overtimeRate);
          laborType = String(wageEntry.laborType || wageEntry.tradeCode || '');
        }
      }
      laborHours = laborHours > 0 ? laborHours : takeoffQty;
    }

    const laborCost = round2(laborHours * laborRate);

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

    // Material waste
    const materialWastePct = wasteFactor;
    const materialWasteAmount = round2(materialCost * materialWastePct / 100);
    const adjustedMaterialCost = round2(materialCost + materialWasteAmount);

    // Labor burden
    const laborBurdenPct = laborRate > 0 && baseRate > 0 ? round2(((laborRate - baseRate) / baseRate) * 100) : 0;
    const laborBurdenAmount = round2(laborCost - (laborHours * baseRate));
    const totalLaborWithBurden = laborCost;

    // Production calculations
    const productionQuantity = costType.toUpperCase() === 'PRODUCTION QUANTITY' ? takeoffQty : 0;
    const productionRate = productionQuantity > 0 && laborHours > 0 ? round2(productionQuantity / laborHours) : 0;
    const productionCost = costType.toUpperCase() === 'PRODUCTION QUANTITY' ? laborCost : 0;

    // Total cost for this line
    const totalCost = round2(
      (lm === 'LABOR' || costType.toUpperCase() === 'LABOR' || costType.toUpperCase() === 'PRODUCTION QUANTITY' ? laborCost : 0) +
      (lm === 'MATERIAL' ? materialCost : 0) +
      (lm !== 'LABOR' && lm !== 'MATERIAL' && costType.toUpperCase() !== 'LABOR' && costType.toUpperCase() !== 'PRODUCTION QUANTITY' ? extendedCost : 0)
    );

    // Equipment, travel, other, subcontract from MCE
    const equipmentCost = num(mce.equipmentCost);
    const travelCost = num(mce.travelCost);
    const otherCost = num(mce.otherCost);
    const subcontractCost = num(mce.subcontractCost);

    // Direct / indirect costs
    const directCost = round2(totalCost + equipmentCost + travelCost + subcontractCost);
    const indirectCost = round2(otherCost);
    const totalDirectCost = round2(directCost + indirectCost);

    // Markup, contingency, overhead
    const markedUpCost = round2(totalCost * (1 + markupPct / 100));
    const contingencyAmount = round2(markedUpCost * contingencyPct / 100);
    const overheadAllocation = round2(totalCost * overheadPct / 100);
    const bidPrice = round2(markedUpCost + contingencyAmount + overheadAllocation);

    // Revenue from revenue budget cross-ref
    const revBudgetEntry = revBudgetMap.get(division);
    const revMultiplier = revBudgetEntry ? num(revBudgetEntry.totalRevenue) / Math.max(num(revBudgetEntry.totalCost), 1) : 1;
    const revenue = round2(totalCost * Math.max(revMultiplier, 1));
    const margin = round2(revenue - totalCost);
    const marginPct = revenue > 0 ? round2((margin / revenue) * 100) : 0;

    // Per-unit metrics
    const qty = takeoffQty > 0 ? takeoffQty : 1;
    const costPerUnit = round2(totalCost / qty);
    const revenuePerUnit = round2(revenue / qty);
    const profitPerUnit = round2(margin / qty);
    const profitMargin = revenue > 0 ? round2((margin / revenue) * 100) : 0;
    const sellingPrice = bidPrice;

    // Fringe, insurance, bond, tax
    const fringeRate = baseRate > 0 ? round2(burdenTotal / baseRate) : 0;
    const fringeCost = round2(laborHours * burdenTotal);
    const insuranceCostVal = round2(totalCost * insuranceRate);
    const bondCostVal = round2(totalCost * bondRate);
    const taxAmount = round2(materialCost * taxRate);
    const permitCost = num(mce.permitCost);
    const mobilizationCost = num(mce.mobilizationCost);
    const demobilizationCost = num(mce.demobilizationCost);

    // Escalation
    const escalationAmount = round2(totalCost * escalationPct / 100);
    const escalatedCost = round2(totalCost + escalationAmount);

    // Risk
    const riskAmount = round2(escalatedCost * riskFactor);
    const managementReserve = round2(riskAmount * 0.5);

    // Final estimate
    const finalEstimate = round2(escalatedCost + riskAmount + managementReserve +
      insuranceCostVal + bondCostVal + taxAmount);

    // Cost budget / revenue budget cross-refs
    const cbEntry = costBudgetMap.get(accountingCode);
    const costBudgetRefVal = cbEntry ? num(cbEntry.totalCost) : 0;
    const revenueBudgetRefVal = revBudgetEntry ? num(revBudgetEntry.totalRevenue) : 0;

    // DR / FP cross-refs
    const drEntry = drMap.get(accountingCode);
    const drCost = drEntry ? num(drEntry.totalCost) : 0;
    const drVariance = drCost > 0 ? round2(totalCost - drCost) : 0;

    const fpEntry = fpMap.get(accountingCode);
    const fpCost = fpEntry ? num(fpEntry.totalCost) : 0;
    const fpVariance = fpCost > 0 ? round2(totalCost - fpCost) : 0;

    // Budgeted / actual / earned value
    const budgetedCost = costBudgetRefVal > 0 ? costBudgetRefVal : totalCost;
    const actualCost = totalCost;
    const earnedValue = totalCost;
    const costVariance = round2(budgetedCost - actualCost);
    const costVariancePct = budgetedCost > 0 ? round2((costVariance / budgetedCost) * 100) : 0;
    const scheduleVariance = 0;
    const costPerformanceIndex = actualCost > 0 ? round2(earnedValue / actualCost) : 1;

    // Labor productivity
    const laborProductivity = laborHours > 0 && takeoffQty > 0 ? round2(takeoffQty / laborHours) : 0;
    const crewSize = num(mce.crewSize) || 1;
    const crewHours = round2(laborHours / crewSize);
    const duration = laborProductivity > 0 ? round2(takeoffQty / (laborProductivity * crewSize)) : 0;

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
      extendedCost,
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
      grandTotalCost: finalEstimate,
      estimateType: 'EF',
      bidStatus: 'Draft',
      proposalNotes: '',
      itemDescription: String(mce.itemDescription || mce.itemName || ''),
      accountingCodePrefix,
      accountingCodeSuffix,
      baseRate: round2(baseRate),
      burdenTotal: round2(burdenTotal),
      overtimeRate: round2(overtimeRate),
      productionQuantity: round2(productionQuantity),
      productionRate,
      productionCost,
      equipmentCost: round2(equipmentCost),
      travelCost: round2(travelCost),
      otherCost: round2(otherCost),
      subcontractCost: round2(subcontractCost),
      directCost,
      indirectCost,
      totalDirectCost,
      profitMargin,
      sellingPrice,
      costVariance,
      costVariancePct,
      budgetedCost: round2(budgetedCost),
      actualCost: round2(actualCost),
      earnedValue: round2(earnedValue),
      scheduleVariance,
      costPerformanceIndex,
      drEstimateRef: drEntry ? String(drEntry.id || '') : '',
      drCost: round2(drCost),
      drVariance,
      fpEstimateRef: fpEntry ? String(fpEntry.id || '') : '',
      fpCost: round2(fpCost),
      fpVariance,
      costBudgetRef: round2(costBudgetRefVal),
      revenueBudgetRef: round2(revenueBudgetRefVal),
      laborType,
      laborProductivity,
      crewSize: round2(crewSize),
      crewHours,
      duration,
      phaseCode: String(mce.phaseCode || ''),
      activityCode: String(mce.activityCode || ''),
      weightFactor: 0,
      weightedCost: 0,
      cumulativeCost: 0,
      cumulativePct: 0,
      materialWastePct: round2(materialWastePct),
      materialWasteAmount,
      adjustedMaterialCost,
      laborBurdenPct,
      laborBurdenAmount,
      totalLaborWithBurden,
      fringeRate,
      fringeCost,
      insuranceRate: round2(insuranceRate * 100),
      insuranceCost: insuranceCostVal,
      bondRate: round2(bondRate * 100),
      bondCost: bondCostVal,
      taxRate: round2(taxRate * 100),
      taxAmount,
      permitCost: round2(permitCost),
      mobilizationCost: round2(mobilizationCost),
      demobilizationCost: round2(demobilizationCost),
      escalationPct: round2(escalationPct),
      escalationAmount,
      escalatedCost,
      riskFactor: round2(riskFactor * 100),
      riskAmount,
      managementReserve,
      finalEstimate,
      confidenceLevel: 'Medium',
      estimateClass: 'Class 3',
      basisOfEstimate: '',
      assumptions: '',
      exclusions: '',
      qualifications: '',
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

  // Apply aggregates, percentages, weight/cumulative
  let grandLabor = 0;
  let grandMaterial = 0;
  for (const row of rows) {
    grandLabor += row.laborCost;
    grandMaterial += row.materialCost;
  }
  const grandCost = grandLabor + grandMaterial;

  let cumulativeTotal = 0;
  let grandFinal = 0;
  for (const row of rows) {
    grandFinal += row.finalEstimate;
  }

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

    // Weight and cumulative
    row.weightFactor = grandFinal > 0 ? round2((row.finalEstimate / grandFinal) * 100) : 0;
    row.weightedCost = round2(row.finalEstimate * row.weightFactor / 100);
    cumulativeTotal += row.finalEstimate;
    row.cumulativeCost = round2(cumulativeTotal);
    row.cumulativePct = grandFinal > 0 ? round2((cumulativeTotal / grandFinal) * 100) : 0;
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
 * @param {Record<string, any>[]} drRows
 * @param {Record<string, any>[]} fpRows
 * @param {Record<string, any>} [options]
 * @returns {{ rows: EFEstimateRow[], graphValues: Record<string, any> }}
 */
export function computeWithGraph(mceRows, scopeRows, wageRows, costBudgetRows, revenueBudgetRows, drRows, fpRows, options = {}) {
  const rows = computeEFEstimate(mceRows, scopeRows, wageRows, costBudgetRows, revenueBudgetRows, drRows, fpRows, options);

  const graph = createGraph();

  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    const prefix = `ef.${i}`;

    addNode(graph, constantNode(`${prefix}.laborHours`, row.laborHours));
    addNode(graph, constantNode(`${prefix}.laborRate`, row.laborRate));
    addNode(graph, constantNode(`${prefix}.materialQuantity`, row.materialQuantity));
    addNode(graph, constantNode(`${prefix}.materialUnitCost`, row.materialUnitCost));
    addNode(graph, constantNode(`${prefix}.markupPct`, row.markupPct));
    addNode(graph, constantNode(`${prefix}.contingencyPct`, row.contingencyPct));
    addNode(graph, constantNode(`${prefix}.overheadPct`, row.overheadPct));
    addNode(graph, constantNode(`${prefix}.escalationPct`, row.escalationPct));
    addNode(graph, constantNode(`${prefix}.riskFactor`, row.riskFactor));

    addNode(graph, arithmeticNode(
      `${prefix}.laborCost`,
      [`${prefix}.laborHours`, `${prefix}.laborRate`],
      (v) => round2(num(v[`${prefix}.laborHours`]) * num(v[`${prefix}.laborRate`])),
      'laborHours * laborRate'
    ));

    addNode(graph, arithmeticNode(
      `${prefix}.materialCost`,
      [`${prefix}.materialQuantity`, `${prefix}.materialUnitCost`],
      (v) => round2(num(v[`${prefix}.materialQuantity`]) * num(v[`${prefix}.materialUnitCost`])),
      'materialQuantity * materialUnitCost'
    ));

    addNode(graph, constantNode(`${prefix}.totalCost`, row.totalCost));

    addNode(graph, arithmeticNode(
      `${prefix}.markedUpCost`,
      [`${prefix}.totalCost`, `${prefix}.markupPct`],
      (v) => round2(num(v[`${prefix}.totalCost`]) * (1 + num(v[`${prefix}.markupPct`]) / 100)),
      'totalCost * (1 + markupPct / 100)'
    ));

    addNode(graph, arithmeticNode(
      `${prefix}.contingencyAmount`,
      [`${prefix}.markedUpCost`, `${prefix}.contingencyPct`],
      (v) => round2(num(v[`${prefix}.markedUpCost`]) * num(v[`${prefix}.contingencyPct`]) / 100),
      'markedUpCost * contingencyPct / 100'
    ));

    addNode(graph, arithmeticNode(
      `${prefix}.overheadAllocation`,
      [`${prefix}.totalCost`, `${prefix}.overheadPct`],
      (v) => round2(num(v[`${prefix}.totalCost`]) * num(v[`${prefix}.overheadPct`]) / 100),
      'totalCost * overheadPct / 100'
    ));

    addNode(graph, arithmeticNode(
      `${prefix}.escalatedCost`,
      [`${prefix}.totalCost`, `${prefix}.escalationPct`],
      (v) => {
        const tc = num(v[`${prefix}.totalCost`]);
        return round2(tc + tc * num(v[`${prefix}.escalationPct`]) / 100);
      },
      'totalCost + totalCost * escalationPct / 100'
    ));

    addNode(graph, arithmeticNode(
      `${prefix}.riskAmount`,
      [`${prefix}.escalatedCost`, `${prefix}.riskFactor`],
      (v) => round2(num(v[`${prefix}.escalatedCost`]) * num(v[`${prefix}.riskFactor`]) / 100),
      'escalatedCost * riskFactor / 100'
    ));

    addNode(graph, arithmeticNode(
      `${prefix}.finalEstimate`,
      [`${prefix}.escalatedCost`, `${prefix}.riskAmount`],
      (v) => round2(num(v[`${prefix}.escalatedCost`]) + num(v[`${prefix}.riskAmount`]) * 1.5),
      'escalatedCost + riskAmount + managementReserve'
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
      '(margin / revenue) * 100'
    ));
  }

  const catalogCache = createCatalogCache();
  const result = compute({}, {}, graph, catalogCache);

  return { rows, graphValues: result.values };
}

// ─── Formula Info ───────────────────────────────────────────────────────────

/**
 * Get formula info for an EF estimate field.
 *
 * @param {number} rowIdx
 * @param {string} field
 * @returns {{ formula: string, sources: string[], type: string }}
 */
export function getEFFormulaInfo(rowIdx, field) {
  switch (field) {
    case 'laborCost':
      return { formula: 'laborHours * burdenedLaborRate', sources: ['Material Cost Entry', 'Wage Calculator'], type: 'arithmetic' };
    case 'materialCost':
      return { formula: 'materialQuantity * materialUnitCost', sources: ['Material Cost Entry', 'Material Cost Codes'], type: 'arithmetic' };
    case 'totalCost':
      return { formula: 'laborCost + materialCost (+ extendedCost for other types)', sources: ['EF Estimate (self)'], type: 'arithmetic' };
    case 'markedUpCost':
      return { formula: 'totalCost * (1 + markupPct / 100)', sources: ['EF Estimate (self)'], type: 'arithmetic' };
    case 'contingencyAmount':
      return { formula: 'markedUpCost * contingencyPct / 100', sources: ['EF Estimate (self)'], type: 'arithmetic' };
    case 'overheadAllocation':
      return { formula: 'totalCost * overheadPct / 100', sources: ['EF Estimate (self)'], type: 'arithmetic' };
    case 'bidPrice':
      return { formula: 'markedUpCost + contingencyAmount + overheadAllocation', sources: ['EF Estimate (self)'], type: 'arithmetic' };
    case 'revenue':
      return { formula: 'totalCost * revenueMultiplier (from Revenue Budget by division)', sources: ['Revenue Budget', 'EF Estimate (self)'], type: 'xlookup' };
    case 'margin':
      return { formula: 'revenue - totalCost', sources: ['EF Estimate (self)'], type: 'arithmetic' };
    case 'marginPct':
      return { formula: '(margin / revenue) * 100', sources: ['EF Estimate (self)'], type: 'arithmetic' };
    case 'escalatedCost':
      return { formula: 'totalCost + totalCost * escalationPct / 100', sources: ['EF Estimate (self)'], type: 'arithmetic' };
    case 'riskAmount':
      return { formula: 'escalatedCost * riskFactor', sources: ['EF Estimate (self)'], type: 'arithmetic' };
    case 'managementReserve':
      return { formula: 'riskAmount * 0.5', sources: ['EF Estimate (self)'], type: 'arithmetic' };
    case 'finalEstimate':
      return { formula: 'escalatedCost + riskAmount + managementReserve + insurance + bond + tax', sources: ['EF Estimate (self)'], type: 'arithmetic' };
    case 'drCost':
      return { formula: 'XLOOKUP(accountingCode, DR Estimate)', sources: ['DR Estimate'], type: 'xlookup' };
    case 'drVariance':
      return { formula: 'totalCost - drCost', sources: ['DR Estimate', 'EF Estimate (self)'], type: 'arithmetic' };
    case 'fpCost':
      return { formula: 'XLOOKUP(accountingCode, FP Estimate)', sources: ['FP Estimate'], type: 'xlookup' };
    case 'fpVariance':
      return { formula: 'totalCost - fpCost', sources: ['FP Estimate', 'EF Estimate (self)'], type: 'arithmetic' };
    case 'costPerformanceIndex':
      return { formula: 'earnedValue / actualCost', sources: ['EF Estimate (self)'], type: 'arithmetic' };
    case 'costVariance':
      return { formula: 'budgetedCost - actualCost', sources: ['Cost Budget', 'EF Estimate (self)'], type: 'arithmetic' };
    case 'costVariancePct':
      return { formula: '(costVariance / budgetedCost) * 100', sources: ['EF Estimate (self)'], type: 'arithmetic' };
    case 'scopeLaborTotal': case 'scopeMaterialTotal': case 'scopeTotal': case 'scopeRevenue': case 'scopeMargin':
      return { formula: `SUMIFS(${field.replace('scope', '').replace('Total', '')}, scope=thisScope)`, sources: ['EF Estimate (self)'], type: 'sumifs' };
    case 'divisionLaborTotal': case 'divisionMaterialTotal': case 'divisionTotal': case 'divisionRevenue': case 'divisionMargin':
      return { formula: `SUMIFS(${field.replace('division', '').replace('Total', '')}, division=thisDivision)`, sources: ['EF Estimate (self)'], type: 'sumifs' };
    case 'laborPct':
      return { formula: 'laborCost / grandTotal * 100', sources: ['EF Estimate (self)'], type: 'arithmetic' };
    case 'materialPct':
      return { formula: 'materialCost / grandTotal * 100', sources: ['EF Estimate (self)'], type: 'arithmetic' };
    default:
      return { formula: `From Material Cost Entry[${field}]`, sources: ['Material Cost Entry'], type: 'reference' };
  }
}

// ─── Summary ────────────────────────────────────────────────────────────────

/**
 * Get summary totals from EF estimate data.
 * @param {EFEstimateRow[]} rows
 * @returns {{ totalLaborCost: number, totalMaterialCost: number, totalBaseCost: number, totalMarkup: number, totalContingency: number, totalOverhead: number, totalBidPrice: number, totalRevenue: number, totalMargin: number, marginPct: number, totalEscalation: number, totalRisk: number, totalManagementReserve: number, totalFinalEstimate: number, rowCount: number, scopeCount: number, divisionCount: number }}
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
  let totalEscalation = 0;
  let totalRisk = 0;
  let totalManagementReserve = 0;
  let totalFinalEstimate = 0;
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
    totalEscalation += row.escalationAmount;
    totalRisk += row.riskAmount;
    totalManagementReserve += row.managementReserve;
    totalFinalEstimate += row.finalEstimate;
    if (row.scope) scopes.add(row.scope);
    if (row.division) divisions.add(row.division);
  }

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
    totalEscalation: round2(totalEscalation),
    totalRisk: round2(totalRisk),
    totalManagementReserve: round2(totalManagementReserve),
    totalFinalEstimate: round2(totalFinalEstimate),
    rowCount: rows.length,
    scopeCount: scopes.size,
    divisionCount: divisions.size,
  };
}

/**
 * Get summary by division.
 * @param {EFEstimateRow[]} rows
 * @returns {{ division: string, laborCost: number, materialCost: number, totalCost: number, bidPrice: number, revenue: number, margin: number, marginPct: number, finalEstimate: number }[]}
 */
export function getDivisionSummary(rows) {
  /** @type {Map<string, { laborCost: number, materialCost: number, totalCost: number, bidPrice: number, revenue: number, margin: number, finalEstimate: number }>} */
  const divMap = new Map();

  for (const row of rows) {
    const div = row.division || 'Unassigned';
    if (!divMap.has(div)) divMap.set(div, { laborCost: 0, materialCost: 0, totalCost: 0, bidPrice: 0, revenue: 0, margin: 0, finalEstimate: 0 });
    const entry = /** @type {{ laborCost: number, materialCost: number, totalCost: number, bidPrice: number, revenue: number, margin: number, finalEstimate: number }} */ (divMap.get(div));
    entry.laborCost += row.laborCost;
    entry.materialCost += row.materialCost;
    entry.totalCost += row.totalCost;
    entry.bidPrice += row.bidPrice;
    entry.revenue += row.revenue;
    entry.margin += row.margin;
    entry.finalEstimate += row.finalEstimate;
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
      finalEstimate: round2(entry.finalEstimate),
    }));
}

// ─── Virtualized Grid ───────────────────────────────────────────────────────

/**
 * Mount a virtualized grid for EF estimate data.
 *
 * @param {HTMLElement} container
 * @param {EFEstimateRow[]} rows
 * @param {string[]} columns
 * @param {Record<string, string>} headers
 */
export function mountEFVirtualGrid(container, rows, columns, headers) {
  const totalHeight = rows.length * ROW_HEIGHT;

  const wrapper = document.createElement('div');
  wrapper.className = 'vgrid-wrapper';
  wrapper.style.height = '600px';
  wrapper.style.overflow = 'auto';
  wrapper.style.position = 'relative';

  const table = document.createElement('table');
  table.className = 'data-table vgrid-table';

  // Header
  const thead = document.createElement('thead');
  const headerRow = document.createElement('tr');
  for (const col of columns) {
    const th = document.createElement('th');
    th.textContent = headers[col] || col;
    headerRow.appendChild(th);
  }
  thead.appendChild(headerRow);
  table.appendChild(thead);

  const tbody = document.createElement('tbody');
  table.appendChild(tbody);

  wrapper.appendChild(table);
  container.appendChild(wrapper);

  let rafId = 0;

  function renderVisibleRows() {
    const scrollTop = wrapper.scrollTop - thead.offsetHeight;
    const viewportHeight = wrapper.clientHeight;
    const startIdx = Math.max(0, Math.floor(scrollTop / ROW_HEIGHT) - OVERSCAN);
    const endIdx = Math.min(rows.length, Math.ceil((scrollTop + viewportHeight) / ROW_HEIGHT) + OVERSCAN);

    tbody.innerHTML = '';

    // Top spacer
    if (startIdx > 0) {
      const spacer = document.createElement('tr');
      spacer.style.height = `${startIdx * ROW_HEIGHT}px`;
      tbody.appendChild(spacer);
    }

    for (let i = startIdx; i < endIdx; i++) {
      const row = rows[i];
      /** @type {Record<string, any>} */
      const r = row;
      const tr = document.createElement('tr');
      tr.style.height = `${ROW_HEIGHT}px`;

      for (const col of columns) {
        const td = document.createElement('td');
        const val = r[col] != null ? r[col] : '';
        if (NUMERIC_COLUMNS.has(col) && typeof val === 'number') {
          td.style.textAlign = 'right';
          td.textContent = PCT_COLUMNS.has(col) ? val.toFixed(1) + '%' : val.toFixed(2);
          td.classList.add('dd-clickable');
          td.dataset.ddRow = String(i);
          td.dataset.ddCol = col;
        } else {
          td.textContent = String(val);
        }
        tr.appendChild(td);
      }

      tbody.appendChild(tr);
    }

    // Bottom spacer
    const bottomSpace = (rows.length - endIdx) * ROW_HEIGHT;
    if (bottomSpace > 0) {
      const spacer = document.createElement('tr');
      spacer.style.height = `${bottomSpace}px`;
      tbody.appendChild(spacer);
    }
  }

  // Drill-down click handler for EF estimate cells
  const efProvider = buildFormulaProvider(
    'EF Estimate',
    (ri, f) => getEFFormulaInfo(ri, f),
    (f) => NUMERIC_COLUMNS.has(f) ? 'computed' : 'user',
    (ri, f) => {
      const rd = rows[ri];
      return rd ? /** @type {Record<string, any>} */ (rd)[f] : undefined;
    }
  );
  wrapper.addEventListener('click', (e) => {
    const target = /** @type {HTMLElement} */ (e.target);
    const cell = target.closest('[data-dd-row][data-dd-col]');
    if (!cell) return;
    const el = /** @type {HTMLElement} */ (cell);
    const rowIdx = parseInt(el.dataset.ddRow || '-1', 10);
    const field = el.dataset.ddCol || '';
    if (rowIdx < 0 || !field) return;
    const entry = efProvider(rowIdx, field);
    if (entry) openDrillDown(entry, efProvider);
  });

  wrapper.addEventListener('scroll', () => {
    if (rafId) cancelAnimationFrame(rafId);
    rafId = requestAnimationFrame(renderVisibleRows);
  });

  renderVisibleRows();
}

// ─── Public API ─────────────────────────────────────────────────────────────

/**
 * Get EF estimate data for a project.
 * @param {string} projectId
 * @returns {Promise<EFEstimateRow[]>}
 */
export async function getEFEstimateData(projectId) {
  const record = await getRecord(ESTIMATES_STORE, storeKey(projectId));
  if (!record) return [];
  return /** @type {EFEstimateRow[]} */ (record.data || []);
}

/**
 * Get EF estimate metadata.
 * @param {string} projectId
 * @returns {Promise<Record<string, any>|undefined>}
 */
export async function getEFEstimateMeta(projectId) {
  return getRecord(ESTIMATES_STORE, storeKey(projectId));
}

/**
 * Compute and save EF estimate for a project.
 *
 * @param {string} projectId
 * @param {Record<string, any>[]} mceRows
 * @param {Record<string, any>[]} scopeRows
 * @param {Record<string, any>[]} wageRows
 * @param {Record<string, any>[]} costBudgetRows
 * @param {Record<string, any>[]} revenueBudgetRows
 * @param {Record<string, any>[]} drRows
 * @param {Record<string, any>[]} fpRows
 * @param {Record<string, any>} [options]
 * @param {string} [author]
 * @returns {Promise<EFEstimateRow[]>}
 */
export async function computeAndSave(projectId, mceRows, scopeRows, wageRows, costBudgetRows, revenueBudgetRows, drRows, fpRows, options = {}, author = 'system') {
  const { rows } = computeWithGraph(mceRows, scopeRows, wageRows, costBudgetRows, revenueBudgetRows, drRows, fpRows, options);

  /** @type {Record<string, any>} */
  const record = {
    id: storeKey(projectId),
    projectId,
    type: 'ef_estimate',
    data: rows,
    version: generateId(),
    timestamp: new Date().toISOString(),
    rowCount: rows.length,
    author,
    changeSummary: `EF Estimate: ${rows.length} rows from MCE data`,
  };

  await putRecord(ESTIMATES_STORE, record);
  await logAuditEvent(
    'compute_ef_estimate',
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
