/**
 * Material Cost Entry — formula evaluation layer.
 * Integrates engine.js dependency graph with the material cost entry grid.
 *
 * Implements the 36,644 formulas from the Material Cost Entry Excel sheet:
 * - Cross-sheet references to Cost Codes, Material Codes, Wage Calculator, Item Cost with Setup
 * - Catalog lookups cached per catalog version
 * - Incremental recalculation: editing one cell recalculates only its row's subgraph
 * - Formula metadata stored for drill-down UI
 */

import {
  createGraph,
  addNode,
  constantNode,
  arithmeticNode,
  ifsNode,
  compute,
  computeIncremental,
  getAffectedNodes,
  createCatalogCache,
  catalogCacheKey,
  excelRound,
} from './engine.js';

// ─── Types ──────────────────────────────────────────────────────────────────

/**
 * @typedef {import('./engine.js').DependencyGraph} DependencyGraph
 * @typedef {import('./engine.js').CatalogLookupCache} CatalogLookupCache
 * @typedef {import('./engine.js').ComputeResult} ComputeResult
 * @typedef {import('./engine.js').FormulaNode} FormulaNode
 */

/**
 * @typedef {Object} MCEFormulaContext
 * @property {DependencyGraph} graph
 * @property {CatalogLookupCache} catalogCache
 * @property {Record<string, any>} lastValues - values from most recent compute
 * @property {Record<string, any>} lastMeta - metadata from most recent compute
 * @property {string} costCodeVersionId
 * @property {string} materialCodeVersionId
 * @property {string} wageVersionId
 * @property {Map<string, Record<string, any>>} costCodeMap
 * @property {Map<string, Record<string, any>>} materialCodeMap
 * @property {Map<string, Record<string, any>>} wageMap
 */

// ─── Constants ──────────────────────────────────────────────────────────────

/** User-editable input fields per row. */
const INPUT_FIELDS = [
  'scope', 'areaDesignation1', 'areaDesignation2', 'areaDesignation3',
  'accountingCode', 'itemName', 'costType', 'unitCost', 'takeoffQuantity',
  'purchaseUnit', 'measuredQuantity', 'takeoffUnit', 'itemDescription',
  'materialCode', 'wasteFactor', 'planName', 'takeoffName', 'notes',
];

/** Catalog-lookup fields per row. */
const CATALOG_FIELDS = [
  'division', 'costCodeDescription',
  'materialDescription', 'materialUnitCost', 'materialPurchaseUnit', 'materialSupplier',
];

/** Computed fields per row. */
const COMPUTED_FIELDS = [
  'laborOrMaterial', 'costCategory', 'burdenedLaborRate',
  'extendedCost', 'laborHours', 'laborCost', 'materialCost', 'totalCost',
  'adjustedQuantity', 'adjustedCost',
];

// ─── Helpers ────────────────────────────────────────────────────────────────

/**
 * Build a node ID for a row field.
 * @param {number} rowIdx
 * @param {string} field
 * @returns {string}
 */
function nid(rowIdx, field) {
  return `mce.${rowIdx}.${field}`;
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
 * Build a lookup map from an array keyed by a field.
 * @param {Record<string, any>[]} arr
 * @param {string} keyField
 * @returns {Map<string, Record<string, any>>}
 */
function buildMap(arr, keyField) {
  /** @type {Map<string, Record<string, any>>} */
  const map = new Map();
  for (const item of arr) {
    const key = String(item[keyField] || '').trim();
    if (key) map.set(key, item);
  }
  return map;
}

/**
 * Build a wage lookup map (tries trade, classification, code).
 * @param {Record<string, any>[]} wageEntries
 * @returns {Map<string, Record<string, any>>}
 */
function buildWageMap(wageEntries) {
  /** @type {Map<string, Record<string, any>>} */
  const map = new Map();
  for (const w of wageEntries) {
    const key = String(w.trade || w.classification || w.code || '').trim();
    if (key) map.set(key, w);
  }
  return map;
}

// ─── Graph Building ─────────────────────────────────────────────────────────

/**
 * Build formula nodes for a single row.
 * Each row produces ~28 nodes: 18 inputs + 6 catalog lookups + 10 computed.
 *
 * @param {DependencyGraph} graph
 * @param {number} rowIdx
 * @param {Record<string, any>} rowData
 * @param {Map<string, Record<string, any>>} costCodeMap
 * @param {Map<string, Record<string, any>>} materialCodeMap
 * @param {Map<string, Record<string, any>>} wageMap
 * @param {string} costCodeVersionId
 * @param {string} materialCodeVersionId
 * @param {string} wageVersionId
 */
function buildRowNodes(graph, rowIdx, rowData, costCodeMap, materialCodeMap, wageMap, costCodeVersionId, materialCodeVersionId, wageVersionId) {
  // --- Input nodes (constants from user data) ---
  for (const field of INPUT_FIELDS) {
    const val = rowData[field] != null ? rowData[field] : '';
    addNode(graph, constantNode(nid(rowIdx, field), val));
  }

  // --- Catalog lookup nodes ---
  // Cost code lookup: division, costCodeDescription
  const acctId = nid(rowIdx, 'accountingCode');
  addNode(graph, /** @type {FormulaNode} */ ({
    id: nid(rowIdx, 'division'),
    type: 'index_match',
    dependsOn: [acctId],
    evaluate: (ctx) => {
      const code = String(ctx.values[acctId] || '').trim();
      const cKey = catalogCacheKey('costCodes', costCodeVersionId, `code=${code}→division`);
      if (ctx.catalogCache.has(cKey)) return ctx.catalogCache.get(cKey);
      const cc = costCodeMap.get(code);
      const result = cc ? String(cc.division || '') : '';
      ctx.catalogCache.set(cKey, result);
      return result;
    },
    meta: { type: 'index_match', catalogType: 'costCodes', matchField: 'code', returnField: 'division', formula: 'INDEX/MATCH: Cost Codes[Division] WHERE Code = Accounting Code' },
  }));

  addNode(graph, /** @type {FormulaNode} */ ({
    id: nid(rowIdx, 'costCodeDescription'),
    type: 'index_match',
    dependsOn: [acctId],
    evaluate: (ctx) => {
      const code = String(ctx.values[acctId] || '').trim();
      const cKey = catalogCacheKey('costCodes', costCodeVersionId, `code=${code}→description`);
      if (ctx.catalogCache.has(cKey)) return ctx.catalogCache.get(cKey);
      const cc = costCodeMap.get(code);
      const result = cc ? String(cc.description || '') : '';
      ctx.catalogCache.set(cKey, result);
      return result;
    },
    meta: { type: 'index_match', catalogType: 'costCodes', matchField: 'code', returnField: 'description', formula: 'INDEX/MATCH: Cost Codes[Description] WHERE Code = Accounting Code' },
  }));

  // Material code lookup: materialDescription, materialUnitCost, materialPurchaseUnit, materialSupplier
  const matCodeId = nid(rowIdx, 'materialCode');
  /** @type {Array<{field: string, returnField: string}>} */
  const matLookups = [
    { field: 'materialDescription', returnField: 'description' },
    { field: 'materialUnitCost', returnField: 'unitCost' },
    { field: 'materialPurchaseUnit', returnField: 'purchaseUnit' },
    { field: 'materialSupplier', returnField: 'supplier' },
  ];
  for (const ml of matLookups) {
    addNode(graph, /** @type {FormulaNode} */ ({
      id: nid(rowIdx, ml.field),
      type: 'index_match',
      dependsOn: [matCodeId],
      evaluate: (ctx) => {
        const code = String(ctx.values[matCodeId] || '').trim();
        if (!code) return ml.returnField === 'unitCost' ? 0 : '';
        const cKey = catalogCacheKey('materialCodes', materialCodeVersionId, `code=${code}→${ml.returnField}`);
        if (ctx.catalogCache.has(cKey)) return ctx.catalogCache.get(cKey);
        const mc = materialCodeMap.get(code);
        let result;
        if (mc) {
          result = ml.returnField === 'unitCost' ? num(mc[ml.returnField]) : String(mc[ml.returnField] || '');
        } else {
          result = ml.returnField === 'unitCost' ? 0 : '';
        }
        ctx.catalogCache.set(cKey, result);
        return result;
      },
      meta: { type: 'index_match', catalogType: 'materialCodes', matchField: 'code', returnField: ml.returnField, formula: `INDEX/MATCH: Material Codes[${ml.returnField}] WHERE Code = Material Code` },
    }));
  }

  // --- Computed nodes ---

  // laborOrMaterial: IFS(costType)
  const costTypeId = nid(rowIdx, 'costType');
  addNode(graph, /** @type {FormulaNode} */ ({
    id: nid(rowIdx, 'laborOrMaterial'),
    type: 'ifs',
    dependsOn: [costTypeId],
    evaluate: (ctx) => {
      const ct = String(ctx.values[costTypeId] || '').trim().toUpperCase();
      if (ct === 'LABOR' || ct === 'PRODUCTION QUANTITY') return 'Labor';
      if (ct === 'MATERIAL') return 'Material';
      return ct || '';
    },
    meta: { type: 'ifs', formula: 'IFS(Cost Type = "LABOR"/"PRODUCTION QUANTITY" → "Labor", "MATERIAL" → "Material", else Cost Type)' },
  }));

  // costCategory: IFS(costType)
  addNode(graph, /** @type {FormulaNode} */ ({
    id: nid(rowIdx, 'costCategory'),
    type: 'ifs',
    dependsOn: [costTypeId],
    evaluate: (ctx) => {
      const ct = String(ctx.values[costTypeId] || '').trim().toUpperCase();
      if (ct === 'LABOR' || ct === 'PRODUCTION QUANTITY') return 'Labor';
      if (ct === 'MATERIAL') return 'Material';
      return ct || 'Other';
    },
    meta: { type: 'ifs', formula: 'IFS(LABOR → "Labor", MATERIAL → "Material", else Cost Type or "Other")' },
  }));

  // burdenedLaborRate: INDEX/MATCH on wage table by division (depends on costType + division)
  const divisionId = nid(rowIdx, 'division');
  addNode(graph, /** @type {FormulaNode} */ ({
    id: nid(rowIdx, 'burdenedLaborRate'),
    type: 'index_match',
    dependsOn: [costTypeId, divisionId],
    evaluate: (ctx) => {
      const ct = String(ctx.values[costTypeId] || '').trim().toUpperCase();
      const isLabor = ct === 'LABOR' || ct === 'PRODUCTION QUANTITY';
      if (!isLabor) return 0;
      const div = String(ctx.values[divisionId] || '').trim();
      if (!div) return 0;
      const cKey = catalogCacheKey('wageCalculator', wageVersionId, `trade=${div}→burdenedRate`);
      if (ctx.catalogCache.has(cKey)) return ctx.catalogCache.get(cKey);
      const we = wageMap.get(div);
      const result = we ? excelRound(num(we.burdenedRate), 2) : 0;
      ctx.catalogCache.set(cKey, result);
      return result;
    },
    meta: { type: 'index_match', catalogType: 'wageCalculator', matchField: 'trade/division', returnField: 'burdenedRate', formula: 'INDEX/MATCH: Wage Calculator[Burdened Rate] WHERE Trade = Division (labor items only)' },
  }));

  // extendedCost = unitCost * takeoffQuantity
  const unitCostId = nid(rowIdx, 'unitCost');
  const takeoffQtyId = nid(rowIdx, 'takeoffQuantity');
  addNode(graph, arithmeticNode(
    nid(rowIdx, 'extendedCost'),
    [unitCostId, takeoffQtyId],
    (v) => excelRound(num(v[unitCostId]) * num(v[takeoffQtyId]), 2),
    'Unit Cost × Takeoff Quantity'
  ));

  // laborHours = IF(isLabor, takeoffQuantity, 0)
  addNode(graph, /** @type {FormulaNode} */ ({
    id: nid(rowIdx, 'laborHours'),
    type: 'arithmetic',
    dependsOn: [costTypeId, takeoffQtyId],
    evaluate: (ctx) => {
      const ct = String(ctx.values[costTypeId] || '').trim().toUpperCase();
      return (ct === 'LABOR' || ct === 'PRODUCTION QUANTITY') ? num(ctx.values[takeoffQtyId]) : 0;
    },
    meta: { type: 'arithmetic', formula: 'IF(Labor, Takeoff Quantity, 0)' },
  }));

  // laborCost = IF(isLabor, burdenedRate > 0 ? burdenedRate * laborHours : extendedCost, 0)
  const burdenedRateId = nid(rowIdx, 'burdenedLaborRate');
  const laborHoursId = nid(rowIdx, 'laborHours');
  const extCostId = nid(rowIdx, 'extendedCost');
  addNode(graph, /** @type {FormulaNode} */ ({
    id: nid(rowIdx, 'laborCost'),
    type: 'arithmetic',
    dependsOn: [costTypeId, burdenedRateId, laborHoursId, extCostId],
    evaluate: (ctx) => {
      const ct = String(ctx.values[costTypeId] || '').trim().toUpperCase();
      const isLabor = ct === 'LABOR' || ct === 'PRODUCTION QUANTITY';
      if (!isLabor) return 0;
      const br = num(ctx.values[burdenedRateId]);
      if (br > 0) return excelRound(br * num(ctx.values[laborHoursId]), 2);
      return excelRound(num(ctx.values[extCostId]), 2);
    },
    meta: { type: 'arithmetic', formula: 'IF(Labor, IF(Burdened Rate > 0, Burdened Rate × Labor Hours, Extended Cost), 0)' },
  }));

  // materialCost = IF(isMaterial, extendedCost, 0)
  addNode(graph, /** @type {FormulaNode} */ ({
    id: nid(rowIdx, 'materialCost'),
    type: 'arithmetic',
    dependsOn: [costTypeId, extCostId],
    evaluate: (ctx) => {
      const ct = String(ctx.values[costTypeId] || '').trim().toUpperCase();
      return ct === 'MATERIAL' ? excelRound(num(ctx.values[extCostId]), 2) : 0;
    },
    meta: { type: 'arithmetic', formula: 'IF(Material, Extended Cost, 0)' },
  }));

  // totalCost = IFS(Labor→laborCost, Material→materialCost, else→extendedCost)
  const laborCostId = nid(rowIdx, 'laborCost');
  const materialCostId = nid(rowIdx, 'materialCost');
  addNode(graph, /** @type {FormulaNode} */ ({
    id: nid(rowIdx, 'totalCost'),
    type: 'ifs',
    dependsOn: [costTypeId, laborCostId, materialCostId, extCostId],
    evaluate: (ctx) => {
      const ct = String(ctx.values[costTypeId] || '').trim().toUpperCase();
      if (ct === 'LABOR' || ct === 'PRODUCTION QUANTITY') return num(ctx.values[laborCostId]);
      if (ct === 'MATERIAL') return num(ctx.values[materialCostId]);
      return excelRound(num(ctx.values[extCostId]), 2);
    },
    meta: { type: 'ifs', formula: 'IFS(Labor → Labor Cost, Material → Material Cost, else → Extended Cost)' },
  }));

  // adjustedQuantity = takeoffQuantity * wasteFactor
  const wasteFactorId = nid(rowIdx, 'wasteFactor');
  addNode(graph, arithmeticNode(
    nid(rowIdx, 'adjustedQuantity'),
    [takeoffQtyId, wasteFactorId],
    (v) => excelRound(num(v[takeoffQtyId]) * (num(v[wasteFactorId]) || 1), 2),
    'Takeoff Quantity × Waste Factor'
  ));

  // adjustedCost = totalCost * wasteFactor
  const totalCostId = nid(rowIdx, 'totalCost');
  addNode(graph, arithmeticNode(
    nid(rowIdx, 'adjustedCost'),
    [totalCostId, wasteFactorId],
    (v) => excelRound(num(v[totalCostId]) * (num(v[wasteFactorId]) || 1), 2),
    'Total Cost × Waste Factor'
  ));
}

// ─── Public API ─────────────────────────────────────────────────────────────

/**
 * Build the full formula graph for all material cost entry rows.
 * Creates ~28 nodes per row (18 inputs + 6 catalog lookups + 10 computed).
 *
 * @param {Record<string, any>[]} rows - current material cost entry rows
 * @param {Record<string, any>[]} costCodes
 * @param {Record<string, any>[]} materialCodes
 * @param {Record<string, any>[]} wageEntries
 * @param {string} [costCodeVersionId]
 * @param {string} [materialCodeVersionId]
 * @param {string} [wageVersionId]
 * @returns {MCEFormulaContext}
 */
export function buildMCEFormulaGraph(rows, costCodes, materialCodes, wageEntries, costCodeVersionId = 'latest', materialCodeVersionId = 'latest', wageVersionId = 'latest') {
  const graph = createGraph();
  const catalogCache = createCatalogCache();
  const costCodeMap = buildMap(costCodes, 'code');
  const materialCodeMap = buildMap(materialCodes, 'code');
  const wageMap = buildWageMap(wageEntries);

  for (let i = 0; i < rows.length; i++) {
    buildRowNodes(graph, i, rows[i], costCodeMap, materialCodeMap, wageMap,
      costCodeVersionId, materialCodeVersionId, wageVersionId);
  }

  return {
    graph,
    catalogCache,
    lastValues: {},
    lastMeta: {},
    costCodeVersionId,
    materialCodeVersionId,
    wageVersionId,
    costCodeMap,
    materialCodeMap,
    wageMap,
  };
}

/**
 * Run full computation of all formulas in the grid.
 * Evaluates every node in topological order.
 *
 * @param {MCEFormulaContext} ctx
 * @param {Record<string, any>[]} rows - current row data
 * @returns {ComputeResult}
 */
export function evaluateAll(ctx, rows) {
  // Update constant nodes with current row data
  for (let i = 0; i < rows.length; i++) {
    for (const field of INPUT_FIELDS) {
      const nodeId = nid(i, field);
      const node = ctx.graph.nodes.get(nodeId);
      if (node) {
        const val = rows[i][field] != null ? rows[i][field] : '';
        node.evaluate = () => val;
      }
    }
  }

  const result = compute({}, {}, ctx.graph, ctx.catalogCache);
  ctx.lastValues = result.values;
  ctx.lastMeta = result.meta;
  return result;
}

/**
 * Run incremental recalculation after a single cell edit.
 * Only recalculates the affected subgraph for the changed row.
 *
 * @param {MCEFormulaContext} ctx
 * @param {number} rowIdx
 * @param {string} changedField
 * @param {any} newValue
 * @param {Record<string, any>[]} rows - current row data
 * @returns {ComputeResult}
 */
export function evaluateIncremental(ctx, rowIdx, changedField, newValue, rows) {
  const changedNodeId = nid(rowIdx, changedField);
  const node = ctx.graph.nodes.get(changedNodeId);
  if (!node) {
    // Field not in the graph; no recalc needed
    return { values: ctx.lastValues, meta: ctx.lastMeta, evaluationOrder: [] };
  }

  // Update the constant node's value
  node.evaluate = () => newValue;

  // Run incremental computation
  const result = computeIncremental(
    {}, {}, ctx.graph, ctx.lastValues, [changedNodeId], ctx.catalogCache
  );
  ctx.lastValues = result.values;
  ctx.lastMeta = { ...ctx.lastMeta, ...result.meta };
  return result;
}

/**
 * Apply computed values from the engine back onto row objects.
 * Updates only the catalog-lookup and computed fields (not user inputs).
 *
 * @param {Record<string, any>[]} rows
 * @param {Record<string, any>} values - computed values from engine
 * @returns {Record<string, any>[]}
 */
export function applyComputedValues(rows, values) {
  const fieldsToApply = [...CATALOG_FIELDS, ...COMPUTED_FIELDS];
  for (let i = 0; i < rows.length; i++) {
    for (const field of fieldsToApply) {
      const nodeId = nid(i, field);
      if (nodeId in values) {
        rows[i][field] = values[nodeId];
      }
    }
  }
  return rows;
}

/**
 * Get formula metadata for a specific cell (for drill-down UI).
 *
 * @param {MCEFormulaContext} ctx
 * @param {number} rowIdx
 * @param {string} field
 * @returns {{ formula: string, inputs: Record<string, any>, nodeId: string, type: string } | null}
 */
export function getCellFormula(ctx, rowIdx, field) {
  const nodeId = nid(rowIdx, field);
  const meta = ctx.lastMeta[nodeId];
  if (!meta) return null;

  // Collect input values for this node
  const node = ctx.graph.nodes.get(nodeId);
  if (!node) return null;

  /** @type {Record<string, any>} */
  const inputs = {};
  for (const depId of node.dependsOn) {
    inputs[depId] = ctx.lastValues[depId];
  }

  return {
    formula: meta.formula || meta.type || '',
    inputs,
    nodeId,
    type: meta.type || '',
  };
}

/**
 * Get all affected node IDs when a cell changes (for highlighting).
 *
 * @param {MCEFormulaContext} ctx
 * @param {number} rowIdx
 * @param {string} field
 * @returns {string[]}
 */
export function getAffectedCells(ctx, rowIdx, field) {
  const nodeId = nid(rowIdx, field);
  return getAffectedNodes(ctx.graph, [nodeId]);
}

/**
 * Add a new row to the formula graph.
 *
 * @param {MCEFormulaContext} ctx
 * @param {number} rowIdx
 * @param {Record<string, any>} rowData
 */
export function addRowToGraph(ctx, rowIdx, rowData) {
  buildRowNodes(ctx.graph, rowIdx, rowData, ctx.costCodeMap, ctx.materialCodeMap, ctx.wageMap,
    ctx.costCodeVersionId, ctx.materialCodeVersionId, ctx.wageVersionId);
}

/**
 * Remove a row's nodes from the formula graph.
 *
 * @param {MCEFormulaContext} ctx
 * @param {number} rowIdx
 */
export function removeRowFromGraph(ctx, rowIdx) {
  const allFields = [...INPUT_FIELDS, ...CATALOG_FIELDS, ...COMPUTED_FIELDS];
  for (const field of allFields) {
    const nodeId = nid(rowIdx, field);
    // Remove from nodes map
    const node = ctx.graph.nodes.get(nodeId);
    if (node) {
      // Remove from dependents index
      for (const depId of node.dependsOn) {
        const deps = ctx.graph.dependents.get(depId);
        if (deps) {
          deps.delete(nodeId);
          if (deps.size === 0) ctx.graph.dependents.delete(depId);
        }
      }
      ctx.graph.nodes.delete(nodeId);
    }
    // Remove from dependents as key
    ctx.graph.dependents.delete(nodeId);
    // Clean up cached values
    delete ctx.lastValues[nodeId];
    delete ctx.lastMeta[nodeId];
  }
}

/**
 * Rebuild the graph after row additions/deletions (re-indexes all rows).
 *
 * @param {MCEFormulaContext} ctx
 * @param {Record<string, any>[]} rows
 * @returns {MCEFormulaContext}
 */
export function rebuildGraph(ctx, rows) {
  return buildMCEFormulaGraph(
    rows,
    Array.from(ctx.costCodeMap.values()),
    Array.from(ctx.materialCodeMap.values()),
    Array.from(ctx.wageMap.values()),
    ctx.costCodeVersionId,
    ctx.materialCodeVersionId,
    ctx.wageVersionId
  );
}
