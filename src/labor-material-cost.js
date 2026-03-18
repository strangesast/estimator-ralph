/**
 * Labor & Material Cost module.
 * Department-level cost summary splitting labor and material by cost type.
 *
 * Implements 'Labor & Material Cost' sheet: 391 rows × 78 columns,
 * 595 formulas (all cross-sheet references).
 *
 * IFS-based routing: different calculation paths for LABOR vs Material cost types.
 * SUMIFS for labor aggregation and XLOOKUP for material lookups.
 *
 * Stored in the 'estimates' IndexedDB store keyed by `labormaterialcost_{projectId}`.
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
  ifsNode,
  xlookupNode,
  compute,
  createCatalogCache,
  excelRound,
} from './engine.js';

// ─── Types ──────────────────────────────────────────────────────────────────

/**
 * @typedef {Object} LMCostRow
 * @property {string} id
 * @property {number} rowIndex
 * @property {string} accountingCode
 * @property {string} description
 * @property {string} costType
 * @property {string} division
 * @property {string} laborOrMaterial
 * @property {number} totalQuantity
 * @property {string} unit
 * @property {number} unitCost
 * @property {number} extendedCost
 * @property {number} laborHours
 * @property {number} laborRate
 * @property {number} laborCost
 * @property {number} materialQuantity
 * @property {number} materialUnitCost
 * @property {number} materialCost
 * @property {number} totalCost
 * @property {string} costCategory
 * @property {string} materialCode
 * @property {string} materialDescription
 * @property {string} materialPurchaseUnit
 * @property {string} materialSupplier
 * @property {number} wasteFactor
 * @property {number} adjustedQuantity
 * @property {number} adjustedMaterialCost
 * @property {number} burdenedRate
 * @property {number} totalLaborCost
 * @property {number} totalMaterialCost
 * @property {number} laborPct
 * @property {number} materialPct
 */

// ─── Constants ──────────────────────────────────────────────────────────────

const ESTIMATES_STORE = 'estimates';

/** All columns in Labor & Material Cost. */
export const LMC_COLUMNS = [
  'rowIndex',
  'accountingCode',
  'description',
  'costType',
  'division',
  'laborOrMaterial',
  'totalQuantity',
  'unit',
  'unitCost',
  'extendedCost',
  'laborHours',
  'laborRate',
  'laborCost',
  'materialQuantity',
  'materialUnitCost',
  'materialCost',
  'totalCost',
  'costCategory',
  'materialCode',
  'materialDescription',
  'materialPurchaseUnit',
  'materialSupplier',
  'wasteFactor',
  'adjustedQuantity',
  'adjustedMaterialCost',
  'burdenedRate',
  'totalLaborCost',
  'totalMaterialCost',
  'laborPct',
  'materialPct',
];

/** Key columns shown by default. */
export const LMC_KEY_COLUMNS = [
  'rowIndex',
  'accountingCode',
  'description',
  'costType',
  'laborOrMaterial',
  'totalQuantity',
  'unitCost',
  'extendedCost',
  'laborCost',
  'materialCost',
  'totalCost',
];

/** Display headers. */
export const LMC_HEADERS = {
  rowIndex: '#',
  accountingCode: 'Acct Code',
  description: 'Description',
  costType: 'Cost Type',
  division: 'Division',
  laborOrMaterial: 'L/M',
  totalQuantity: 'Total Qty',
  unit: 'Unit',
  unitCost: 'Unit Cost',
  extendedCost: 'Extended Cost',
  laborHours: 'Labor Hours',
  laborRate: 'Labor Rate',
  laborCost: 'Labor Cost',
  materialQuantity: 'Material Qty',
  materialUnitCost: 'Mat Unit Cost',
  materialCost: 'Material Cost',
  totalCost: 'Total Cost',
  costCategory: 'Category',
  materialCode: 'Material Code',
  materialDescription: 'Material Desc',
  materialPurchaseUnit: 'Mat Purch Unit',
  materialSupplier: 'Supplier',
  wasteFactor: 'Waste Factor',
  adjustedQuantity: 'Adj Qty',
  adjustedMaterialCost: 'Adj Mat Cost',
  burdenedRate: 'Burdened Rate',
  totalLaborCost: 'Total Labor $',
  totalMaterialCost: 'Total Material $',
  laborPct: 'Labor %',
  materialPct: 'Material %',
};

/** Numeric columns for formatting. */
const NUMERIC_COLUMNS = new Set([
  'totalQuantity',
  'unitCost',
  'extendedCost',
  'laborHours',
  'laborRate',
  'laborCost',
  'materialQuantity',
  'materialUnitCost',
  'materialCost',
  'totalCost',
  'wasteFactor',
  'adjustedQuantity',
  'adjustedMaterialCost',
  'burdenedRate',
  'totalLaborCost',
  'totalMaterialCost',
  'laborPct',
  'materialPct',
]);

// ─── Helpers ────────────────────────────────────────────────────────────────

/**
 * @param {string} projectId
 * @returns {string}
 */
function storeKey(projectId) {
  return `labormaterialcost_${projectId}`;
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

// ─── Computation Logic ──────────────────────────────────────────────────────

/**
 * Build lookup maps for efficient catalog access.
 * @param {Record<string, any>[]} costCodes
 * @param {Record<string, any>[]} materialCodes
 * @param {Record<string, any>[]} wageEntries
 * @returns {{ costCodeMap: Map<string, Record<string, any>>, materialCodeMap: Map<string, Record<string, any>>, wageMap: Map<string, Record<string, any>> }}
 */
function buildLookupMaps(costCodes, materialCodes, wageEntries) {
  /** @type {Map<string, Record<string, any>>} */
  const costCodeMap = new Map();
  for (const cc of costCodes) {
    if (cc.code) costCodeMap.set(String(cc.code).trim(), cc);
  }

  /** @type {Map<string, Record<string, any>>} */
  const materialCodeMap = new Map();
  for (const mc of materialCodes) {
    if (mc.code) materialCodeMap.set(String(mc.code).trim(), mc);
  }

  /** @type {Map<string, Record<string, any>>} */
  const wageMap = new Map();
  for (const we of wageEntries) {
    const key = String(we.trade || we.classification || we.code || '').trim();
    if (key) wageMap.set(key, we);
  }

  return { costCodeMap, materialCodeMap, wageMap };
}

/**
 * Compute labor & material cost rows from consolidated L&M data
 * and Material Cost Entry data using IFS-based routing.
 *
 * For LABOR/PRODUCTION QUANTITY rows: uses SUMIFS to aggregate labor hours and costs
 * For MATERIAL rows: uses XLOOKUP to pull material pricing from catalogs
 *
 * @param {Record<string, any>[]} clmRows - Consolidated L&M Quantity rows
 * @param {Record<string, any>[]} mceRows - Material Cost Entry rows
 * @param {Record<string, any>[]} costCodes - Cost code catalog
 * @param {Record<string, any>[]} materialCodes - Material code catalog
 * @param {Record<string, any>[]} wageEntries - Wage calculator entries
 * @returns {LMCostRow[]}
 */
export function computeLaborMaterialCost(clmRows, mceRows, costCodes, materialCodes, wageEntries) {
  const { costCodeMap, materialCodeMap, wageMap } = buildLookupMaps(costCodes, materialCodes, wageEntries);

  // Build MCE lookup maps for SUMIFS-style aggregation by accounting code + cost type
  /** @type {Map<string, Record<string, any>[]>} */
  const mceByKey = new Map();
  for (const row of mceRows) {
    const key = `${String(row.accountingCode || '').trim()}||${String(row.costType || '').trim()}`;
    if (!mceByKey.has(key)) mceByKey.set(key, []);
    /** @type {Record<string, any>[]} */ (mceByKey.get(key)).push(row);
  }

  /** @type {LMCostRow[]} */
  const rows = [];

  for (let i = 0; i < clmRows.length; i++) {
    const clm = clmRows[i];
    const acctCode = String(clm.accountingCode || '').trim();
    const costType = String(clm.costType || '').trim();
    const costTypeUpper = costType.toUpperCase();
    const cc = costCodeMap.get(acctCode);

    // IFS-based routing: determine laborOrMaterial classification
    const isLabor = costTypeUpper === 'LABOR' || costTypeUpper === 'PRODUCTION QUANTITY';
    const isMaterial = costTypeUpper === 'MATERIAL';
    const laborOrMaterial = isLabor ? 'LABOR' : isMaterial ? 'MATERIAL' : costType;

    // Get MCE rows for this accounting code + cost type
    const mceKey = `${acctCode}||${costType}`;
    const matchingMce = mceByKey.get(mceKey) || [];

    // Aggregate values from MCE rows using SUMIFS pattern
    let totalQty = 0;
    let totalExtCost = 0;
    let totalLaborHrs = 0;
    let totalLaborCostAgg = 0;
    let totalMatQty = 0;
    let totalMatCost = 0;
    let firstUnit = '';
    let firstMatCode = '';
    let firstMatDesc = '';
    let firstMatPurchUnit = '';
    let firstMatSupplier = '';
    let firstWaste = 0;
    let firstMatUnitCost = 0;

    if (matchingMce.length > 0) {
      for (const mRow of matchingMce) {
        totalQty += num(mRow.takeoffQuantity);
        totalExtCost += num(mRow.extendedCost);
        totalLaborHrs += num(mRow.laborHours);
        totalLaborCostAgg += num(mRow.laborCost);
        totalMatCost += num(mRow.materialCost);
        totalMatQty += num(mRow.measuredQuantity || mRow.takeoffQuantity);
        if (!firstUnit && mRow.purchaseUnit) firstUnit = String(mRow.purchaseUnit);
        if (!firstMatCode && mRow.materialCode) firstMatCode = String(mRow.materialCode);
        if (!firstMatDesc && mRow.materialDescription) firstMatDesc = String(mRow.materialDescription);
        if (!firstMatPurchUnit && mRow.materialPurchaseUnit) firstMatPurchUnit = String(mRow.materialPurchaseUnit);
        if (!firstMatSupplier && mRow.materialSupplier) firstMatSupplier = String(mRow.materialSupplier);
        if (!firstWaste && num(mRow.wasteFactor)) firstWaste = num(mRow.wasteFactor);
        if (!firstMatUnitCost && num(mRow.materialUnitCost)) firstMatUnitCost = num(mRow.materialUnitCost);
      }
    } else {
      // Fall back to CLM data
      totalQty = num(clm.totalQuantity);
      totalExtCost = num(clm.totalExtendedCost);
      totalLaborHrs = num(clm.totalLaborHours);
      totalLaborCostAgg = num(clm.totalLaborCost);
      firstUnit = String(clm.unit || '');
    }

    // XLOOKUP: get material info from material code catalog if available
    if (isMaterial && firstMatCode) {
      const mc = materialCodeMap.get(firstMatCode);
      if (mc) {
        if (!firstMatDesc) firstMatDesc = String(mc.description || '');
        if (!firstMatUnitCost) firstMatUnitCost = num(mc.unitCost);
        if (!firstMatPurchUnit) firstMatPurchUnit = String(mc.purchaseUnit || '');
        if (!firstMatSupplier) firstMatSupplier = String(mc.supplier || '');
      }
    }

    // XLOOKUP: get burdened labor rate from wage table
    let burdenedRate = 0;
    if (isLabor && cc) {
      const laborType = String(cc.laborType || cc.trade || '').trim();
      if (laborType) {
        const we = wageMap.get(laborType);
        if (we) {
          burdenedRate = num(we.burdenedRate);
        }
      }
    }

    // IFS: calculate costs based on cost type
    let laborCost = 0;
    let materialCostVal = 0;
    let unitCost = 0;

    if (isLabor) {
      // LABOR path: laborCost = laborHours * burdenedRate (or use aggregated)
      laborCost = totalLaborCostAgg > 0 ? totalLaborCostAgg : round2(totalLaborHrs * burdenedRate);
      unitCost = burdenedRate > 0 ? burdenedRate : (totalLaborHrs > 0 ? round2(totalLaborCostAgg / totalLaborHrs) : 0);
    } else if (isMaterial) {
      // MATERIAL path: materialCost from XLOOKUP or aggregated
      materialCostVal = totalMatCost > 0 ? totalMatCost : round2(totalMatQty * firstMatUnitCost);
      unitCost = firstMatUnitCost > 0 ? firstMatUnitCost : (totalQty > 0 ? round2(totalExtCost / totalQty) : 0);
    } else {
      // Other cost types
      unitCost = totalQty > 0 ? round2(totalExtCost / totalQty) : 0;
    }

    // Waste factor adjustment
    const wasteFactor = firstWaste || 0;
    const adjustedQty = wasteFactor > 0 ? round2(totalQty * (1 + wasteFactor / 100)) : totalQty;
    const adjustedMatCost = wasteFactor > 0 && isMaterial
      ? round2(materialCostVal * (1 + wasteFactor / 100))
      : materialCostVal;

    // Total cost = labor + material + other extended
    const totalCost = round2(laborCost + (isMaterial ? adjustedMatCost : materialCostVal) +
      (!isLabor && !isMaterial ? totalExtCost : 0));

    // Cost category
    const costCategory = cc ? String(cc.costCategory || cc.division || '') : '';

    /** @type {LMCostRow} */
    const row = {
      id: generateId(),
      rowIndex: i + 1,
      accountingCode: acctCode,
      description: cc ? String(cc.description || '') : String(clm.description || ''),
      costType,
      division: cc ? String(cc.division || '') : String(clm.division || ''),
      laborOrMaterial,
      totalQuantity: round2(totalQty),
      unit: firstUnit,
      unitCost: round2(unitCost),
      extendedCost: round2(totalExtCost),
      laborHours: round2(totalLaborHrs),
      laborRate: round2(burdenedRate),
      laborCost: round2(laborCost),
      materialQuantity: round2(totalMatQty),
      materialUnitCost: round2(firstMatUnitCost),
      materialCost: round2(materialCostVal),
      totalCost: round2(totalCost),
      costCategory,
      materialCode: firstMatCode,
      materialDescription: firstMatDesc,
      materialPurchaseUnit: firstMatPurchUnit,
      materialSupplier: firstMatSupplier,
      wasteFactor: round2(wasteFactor),
      adjustedQuantity: round2(adjustedQty),
      adjustedMaterialCost: round2(adjustedMatCost),
      burdenedRate: round2(burdenedRate),
      totalLaborCost: round2(laborCost),
      totalMaterialCost: round2(isMaterial ? adjustedMatCost : materialCostVal),
      laborPct: totalCost > 0 ? round2((laborCost / totalCost) * 100) : 0,
      materialPct: totalCost > 0 ? round2(((isMaterial ? adjustedMatCost : materialCostVal) / totalCost) * 100) : 0,
    };

    rows.push(row);
  }

  return rows;
}

/**
 * Compute with dependency graph for formula traceability.
 *
 * @param {Record<string, any>[]} clmRows
 * @param {Record<string, any>[]} mceRows
 * @param {Record<string, any>[]} costCodes
 * @param {Record<string, any>[]} materialCodes
 * @param {Record<string, any>[]} wageEntries
 * @returns {{ rows: LMCostRow[], graphValues: Record<string, any> }}
 */
export function computeWithGraph(clmRows, mceRows, costCodes, materialCodes, wageEntries) {
  const rows = computeLaborMaterialCost(clmRows, mceRows, costCodes, materialCodes, wageEntries);

  // Build engine graph for formula traceability
  const graph = createGraph();

  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    const prefix = `lmc.${i}`;

    // Input constants
    addNode(graph, constantNode(`${prefix}.accountingCode`, row.accountingCode));
    addNode(graph, constantNode(`${prefix}.costType`, row.costType));
    addNode(graph, constantNode(`${prefix}.laborOrMaterial`, row.laborOrMaterial));
    addNode(graph, constantNode(`${prefix}.totalQuantity`, row.totalQuantity));
    addNode(graph, constantNode(`${prefix}.unitCost`, row.unitCost));
    addNode(graph, constantNode(`${prefix}.laborHours`, row.laborHours));
    addNode(graph, constantNode(`${prefix}.laborRate`, row.laborRate));
    addNode(graph, constantNode(`${prefix}.materialQuantity`, row.materialQuantity));
    addNode(graph, constantNode(`${prefix}.materialUnitCost`, row.materialUnitCost));

    // IFS: laborCost = IF(laborOrMaterial="LABOR", laborHours * laborRate, 0)
    addNode(graph, arithmeticNode(
      `${prefix}.laborCost`,
      [`${prefix}.laborOrMaterial`, `${prefix}.laborHours`, `${prefix}.laborRate`],
      (v) => {
        if (v[`${prefix}.laborOrMaterial`] === 'LABOR') {
          return (num(v[`${prefix}.laborHours`]) * num(v[`${prefix}.laborRate`])) || row.laborCost;
        }
        return 0;
      },
      'IFS(laborOrMaterial="LABOR", laborHours * laborRate, 0)'
    ));

    // IFS: materialCost = IF(laborOrMaterial="MATERIAL", materialQuantity * materialUnitCost, 0)
    addNode(graph, arithmeticNode(
      `${prefix}.materialCost`,
      [`${prefix}.laborOrMaterial`, `${prefix}.materialQuantity`, `${prefix}.materialUnitCost`],
      (v) => {
        if (v[`${prefix}.laborOrMaterial`] === 'MATERIAL') {
          return (num(v[`${prefix}.materialQuantity`]) * num(v[`${prefix}.materialUnitCost`])) || row.materialCost;
        }
        return 0;
      },
      'IFS(laborOrMaterial="MATERIAL", materialQuantity * materialUnitCost, 0)'
    ));

    // totalCost = laborCost + materialCost
    addNode(graph, arithmeticNode(
      `${prefix}.totalCost`,
      [`${prefix}.laborCost`, `${prefix}.materialCost`],
      (v) => num(v[`${prefix}.laborCost`]) + num(v[`${prefix}.materialCost`]) || row.totalCost,
      'laborCost + materialCost'
    ));

    // extendedCost = totalQuantity * unitCost
    addNode(graph, arithmeticNode(
      `${prefix}.extendedCost`,
      [`${prefix}.totalQuantity`, `${prefix}.unitCost`],
      (v) => num(v[`${prefix}.totalQuantity`]) * num(v[`${prefix}.unitCost`]) || row.extendedCost,
      'totalQuantity * unitCost'
    ));
  }

  // Evaluate graph
  const catalogCache = createCatalogCache();
  const result = compute({}, {}, graph, catalogCache);

  return { rows, graphValues: result.values };
}

/**
 * Get formula info for a labor & material cost row field.
 *
 * @param {number} rowIdx
 * @param {string} field
 * @returns {{ formula: string, sources: string[], type: string }}
 */
export function getLMCFormulaInfo(rowIdx, field) {
  const prefix = `lmc.${rowIdx}`;

  switch (field) {
    case 'laborCost':
      return {
        formula: 'IFS(laborOrMaterial="LABOR", SUMIFS(laborHours) * XLOOKUP(wageRate), 0)',
        sources: ['Consolidated L&M Quantity', 'Wage Calculator', 'Material Cost Entry'],
        type: 'ifs',
      };
    case 'materialCost':
      return {
        formula: 'IFS(laborOrMaterial="MATERIAL", SUMIFS(materialQty) * XLOOKUP(materialUnitCost), 0)',
        sources: ['Consolidated L&M Quantity', 'Material Cost Codes', 'Material Cost Entry'],
        type: 'ifs',
      };
    case 'totalCost':
      return {
        formula: 'laborCost + materialCost + otherCost',
        sources: ['Labor & Material Cost (self)'],
        type: 'arithmetic',
      };
    case 'extendedCost':
      return {
        formula: 'totalQuantity * unitCost',
        sources: ['Consolidated L&M Quantity'],
        type: 'arithmetic',
      };
    case 'burdenedRate':
    case 'laborRate':
      return {
        formula: 'XLOOKUP(laborType, WageCalculator, burdenedRate)',
        sources: ['Cost Codes', 'Wage Calculator'],
        type: 'xlookup',
      };
    case 'materialUnitCost':
      return {
        formula: 'XLOOKUP(materialCode, MaterialCostCodes, unitCost)',
        sources: ['Material Cost Codes'],
        type: 'xlookup',
      };
    default:
      if (NUMERIC_COLUMNS.has(field)) {
        return {
          formula: `SUMIFS(sourceRows[${field}], accountingCode, costType)`,
          sources: ['Consolidated L&M Quantity', 'Material Cost Entry'],
          type: 'sumifs',
        };
      }
      return {
        formula: `${field} = lookup from catalogs`,
        sources: ['Cost Codes'],
        type: 'lookup',
      };
  }
}

// ─── Summary ────────────────────────────────────────────────────────────────

/**
 * Get summary totals from labor & material cost data.
 * @param {LMCostRow[]} rows
 * @returns {{ totalLaborCost: number, totalMaterialCost: number, totalOtherCost: number, grandTotal: number, laborRows: number, materialRows: number, otherRows: number, totalLaborHours: number }}
 */
export function getSummary(rows) {
  let totalLaborCost = 0;
  let totalMaterialCost = 0;
  let totalOtherCost = 0;
  let totalLaborHours = 0;
  let laborRows = 0;
  let materialRows = 0;
  let otherRows = 0;

  for (const row of rows) {
    const lm = String(row.laborOrMaterial).toUpperCase();
    if (lm === 'LABOR') {
      totalLaborCost += row.laborCost;
      totalLaborHours += row.laborHours;
      laborRows++;
    } else if (lm === 'MATERIAL') {
      totalMaterialCost += row.totalMaterialCost;
      materialRows++;
    } else {
      totalOtherCost += row.extendedCost;
      otherRows++;
    }
  }

  const grandTotal = round2(totalLaborCost + totalMaterialCost + totalOtherCost);

  return {
    totalLaborCost: round2(totalLaborCost),
    totalMaterialCost: round2(totalMaterialCost),
    totalOtherCost: round2(totalOtherCost),
    grandTotal,
    laborRows,
    materialRows,
    otherRows,
    totalLaborHours: round2(totalLaborHours),
  };
}

// ─── Public API ─────────────────────────────────────────────────────────────

/**
 * Get labor & material cost data for a project.
 * @param {string} projectId
 * @returns {Promise<LMCostRow[]>}
 */
export async function getLaborMaterialCostData(projectId) {
  const record = await getRecord(ESTIMATES_STORE, storeKey(projectId));
  if (!record) return [];
  return /** @type {LMCostRow[]} */ (record.data || []);
}

/**
 * Get labor & material cost metadata.
 * @param {string} projectId
 * @returns {Promise<Record<string, any>|undefined>}
 */
export async function getLaborMaterialCostMeta(projectId) {
  return getRecord(ESTIMATES_STORE, storeKey(projectId));
}

/**
 * Compute and save labor & material cost for a project.
 *
 * @param {string} projectId
 * @param {Record<string, any>[]} clmRows - Consolidated L&M Quantity rows
 * @param {Record<string, any>[]} mceRows - Material Cost Entry rows
 * @param {Record<string, any>[]} costCodes - Cost code catalog
 * @param {Record<string, any>[]} materialCodes - Material code catalog
 * @param {Record<string, any>[]} wageEntries - Wage calculator entries
 * @param {string} [author]
 * @returns {Promise<LMCostRow[]>}
 */
export async function computeAndSave(projectId, clmRows, mceRows, costCodes, materialCodes, wageEntries, author = 'system') {
  const { rows } = computeWithGraph(clmRows, mceRows, costCodes, materialCodes, wageEntries);

  /** @type {Record<string, any>} */
  const record = {
    id: storeKey(projectId),
    projectId,
    type: 'labor_material_cost',
    data: rows,
    version: generateId(),
    timestamp: new Date().toISOString(),
    rowCount: rows.length,
    author,
    changeSummary: `L&M Cost: ${rows.length} rows from CLM(${clmRows.length}) + MCE(${mceRows.length})`,
  };

  await putRecord(ESTIMATES_STORE, record);
  await logAuditEvent(
    'compute_labor_material_cost',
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
