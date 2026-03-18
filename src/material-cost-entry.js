/**
 * Material Cost Entry — data model and virtualized grid UI.
 * Matches the Excel 'Material Cost Entry' sheet: up to 2004 rows × 129 columns.
 *
 * Key features:
 * - Virtualized rendering for large datasets (only visible rows rendered)
 * - Editable user-input cells, read-only computed cells
 * - Catalog auto-lookup from cost codes and material cost codes
 *
 * Stored in the 'estimates' IndexedDB store keyed by `materialcost_{projectId}`.
 */

import {
  generateId,
  putRecord,
  getRecord,
  logAuditEvent,
} from './db.js';
import {
  buildMCEFormulaGraph,
  evaluateAll,
  evaluateIncremental,
  applyComputedValues,
  getCellFormula,
  getAffectedCells,
  addRowToGraph,
  rebuildGraph,
} from './mce-formulas.js';
import {
  openDrillDown,
  createDrillDownEntry,
  buildFormulaProvider,
} from './drill-down.js';

// ─── Types ──────────────────────────────────────────────────────────────────

/**
 * @typedef {Object} MaterialCostRow
 * @property {string} id
 * @property {number} rowIndex
 * @property {string} scope
 * @property {string} areaDesignation1
 * @property {string} areaDesignation2
 * @property {string} areaDesignation3
 * @property {string} accountingCode
 * @property {string} itemName
 * @property {string} costType
 * @property {number} unitCost
 * @property {number} takeoffQuantity
 * @property {string} purchaseUnit
 * @property {number} extendedCost
 * @property {number} measuredQuantity
 * @property {string} takeoffUnit
 * @property {string} itemDescription
 * @property {string} division
 * @property {string} costCodeDescription
 * @property {string} laborOrMaterial
 * @property {number} burdenedLaborRate
 * @property {number} laborHours
 * @property {number} laborCost
 * @property {number} materialCost
 * @property {number} totalCost
 * @property {string} costCategory
 * @property {string} materialCode
 * @property {string} materialDescription
 * @property {number} materialUnitCost
 * @property {string} materialPurchaseUnit
 * @property {string} materialSupplier
 * @property {number} wasteFactor
 * @property {number} adjustedQuantity
 * @property {number} adjustedCost
 * @property {string} planName
 * @property {string} takeoffName
 * @property {string} notes
 * @property {boolean} isComputed
 */

/**
 * @typedef {'user'|'computed'|'catalog'} CellType
 */

// ─── Constants ──────────────────────────────────────────────────────────────

const ESTIMATES_STORE = 'estimates';
const ROW_HEIGHT = 32;
const OVERSCAN = 5;

/** All columns in the Material Cost Entry. */
export const MCE_COLUMNS = [
  'rowIndex',
  'scope',
  'areaDesignation1',
  'areaDesignation2',
  'areaDesignation3',
  'accountingCode',
  'itemName',
  'costType',
  'unitCost',
  'takeoffQuantity',
  'purchaseUnit',
  'extendedCost',
  'measuredQuantity',
  'takeoffUnit',
  'itemDescription',
  'division',
  'costCodeDescription',
  'laborOrMaterial',
  'burdenedLaborRate',
  'laborHours',
  'laborCost',
  'materialCost',
  'totalCost',
  'costCategory',
  'materialCode',
  'materialDescription',
  'materialUnitCost',
  'materialPurchaseUnit',
  'materialSupplier',
  'wasteFactor',
  'adjustedQuantity',
  'adjustedCost',
  'planName',
  'takeoffName',
  'notes',
];

/** Key columns shown by default. */
export const MCE_KEY_COLUMNS = [
  'rowIndex',
  'scope',
  'accountingCode',
  'itemName',
  'costType',
  'unitCost',
  'takeoffQuantity',
  'extendedCost',
  'materialCode',
  'totalCost',
];

/** Display headers. */
export const MCE_HEADERS = {
  rowIndex: '#',
  scope: 'Scope',
  areaDesignation1: 'Area Desig 1',
  areaDesignation2: 'Area Desig 2',
  areaDesignation3: 'Area Desig 3',
  accountingCode: 'Acct Code',
  itemName: 'Item Name',
  costType: 'Cost Type',
  unitCost: 'Unit Cost',
  takeoffQuantity: 'Takeoff Qty',
  purchaseUnit: 'Purchase Unit',
  extendedCost: 'Extended Cost',
  measuredQuantity: 'Measured Qty',
  takeoffUnit: 'Takeoff Unit',
  itemDescription: 'Item Description',
  division: 'Division',
  costCodeDescription: 'Cost Code Desc',
  laborOrMaterial: 'Labor/Material',
  burdenedLaborRate: 'Burdened Rate',
  laborHours: 'Labor Hours',
  laborCost: 'Labor Cost',
  materialCost: 'Material Cost',
  totalCost: 'Total Cost',
  costCategory: 'Category',
  materialCode: 'Material Code',
  materialDescription: 'Material Desc',
  materialUnitCost: 'Mat Unit Cost',
  materialPurchaseUnit: 'Mat Purch Unit',
  materialSupplier: 'Supplier',
  wasteFactor: 'Waste Factor',
  adjustedQuantity: 'Adj Qty',
  adjustedCost: 'Adj Cost',
  planName: 'Plan Name',
  takeoffName: 'Takeoff Name',
  notes: 'Notes',
};

/** Columns that are user-editable (not computed). */
const EDITABLE_COLUMNS = new Set([
  'scope',
  'areaDesignation1',
  'areaDesignation2',
  'areaDesignation3',
  'accountingCode',
  'itemName',
  'costType',
  'unitCost',
  'takeoffQuantity',
  'purchaseUnit',
  'measuredQuantity',
  'takeoffUnit',
  'itemDescription',
  'materialCode',
  'wasteFactor',
  'planName',
  'takeoffName',
  'notes',
]);

/** Columns populated via catalog lookup. */
const CATALOG_COLUMNS = new Set([
  'division',
  'costCodeDescription',
  'materialDescription',
  'materialUnitCost',
  'materialPurchaseUnit',
  'materialSupplier',
]);

/** Numeric columns that should be formatted. */
const NUMERIC_COLUMNS = new Set([
  'unitCost',
  'takeoffQuantity',
  'extendedCost',
  'measuredQuantity',
  'burdenedLaborRate',
  'laborHours',
  'laborCost',
  'materialCost',
  'totalCost',
  'materialUnitCost',
  'wasteFactor',
  'adjustedQuantity',
  'adjustedCost',
]);

// ─── Helpers ────────────────────────────────────────────────────────────────

/**
 * @param {string} projectId
 * @returns {string}
 */
function storeKey(projectId) {
  return `materialcost_${projectId}`;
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
  if (!isFinite(value)) return 0;
  const factor = 100;
  const shifted = value * factor;
  const rounded = value >= 0 ? Math.round(shifted) : -Math.round(-shifted);
  return rounded / factor;
}

/**
 * Determine the cell type for a column.
 * @param {string} col
 * @returns {CellType}
 */
export function getCellType(col) {
  if (EDITABLE_COLUMNS.has(col)) return 'user';
  if (CATALOG_COLUMNS.has(col)) return 'catalog';
  return 'computed';
}

/**
 * Check if a column is editable.
 * @param {string} col
 * @returns {boolean}
 */
export function isEditable(col) {
  return EDITABLE_COLUMNS.has(col);
}

// ─── Catalog Lookups ────────────────────────────────────────────────────────

/**
 * Build a lookup map from cost codes array.
 * @param {Record<string, any>[]} costCodes
 * @returns {Map<string, Record<string, any>>}
 */
function buildCostCodeMap(costCodes) {
  /** @type {Map<string, Record<string, any>>} */
  const map = new Map();
  for (const cc of costCodes) {
    if (cc.code) map.set(String(cc.code).trim(), cc);
  }
  return map;
}

/**
 * Build a lookup map from material codes array.
 * @param {Record<string, any>[]} materialCodes
 * @returns {Map<string, Record<string, any>>}
 */
function buildMaterialCodeMap(materialCodes) {
  /** @type {Map<string, Record<string, any>>} */
  const map = new Map();
  for (const mc of materialCodes) {
    if (mc.code) map.set(String(mc.code).trim(), mc);
  }
  return map;
}

/**
 * Build a lookup map from wage entries.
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

// ─── Row Computation ────────────────────────────────────────────────────────

/**
 * Recompute derived/lookup fields for a single row.
 * @param {Record<string, any>} row
 * @param {Map<string, Record<string, any>>} costCodeMap
 * @param {Map<string, Record<string, any>>} materialCodeMap
 * @param {Map<string, Record<string, any>>} wageMap
 * @returns {MaterialCostRow}
 */
function computeRow(row, costCodeMap, materialCodeMap, wageMap) {
  const accountingCode = String(row.accountingCode || '').trim();
  const costType = String(row.costType || '').trim().toUpperCase();
  const unitCost = num(row.unitCost);
  const takeoffQty = num(row.takeoffQuantity);
  const measuredQty = num(row.measuredQuantity);
  const wasteFactor = num(row.wasteFactor) || 1;
  const matCodeKey = String(row.materialCode || '').trim();

  // Cost code lookup
  const costCode = costCodeMap.get(accountingCode);
  const division = costCode ? String(costCode.division || '') : '';
  const costCodeDescription = costCode ? String(costCode.description || '') : '';

  // Material code lookup
  const matCode = materialCodeMap.get(matCodeKey);
  const materialDescription = matCode ? String(matCode.description || '') : '';
  const materialUnitCost = matCode ? num(matCode.unitCost) : 0;
  const materialPurchaseUnit = matCode ? String(matCode.purchaseUnit || '') : '';
  const materialSupplier = matCode ? String(matCode.supplier || '') : '';

  // Labor/Material classification
  const isLabor = costType === 'LABOR' || costType === 'PRODUCTION QUANTITY';
  const isMaterial = costType === 'MATERIAL';
  const laborOrMaterial = isLabor ? 'Labor' : (isMaterial ? 'Material' : costType);
  let costCategory = 'Other';
  if (isLabor) costCategory = 'Labor';
  else if (isMaterial) costCategory = 'Material';
  else if (costType) costCategory = costType;

  // Wage lookup for labor items
  let burdenedLaborRate = 0;
  if (isLabor && division) {
    const wageEntry = wageMap.get(division);
    if (wageEntry) burdenedLaborRate = num(wageEntry.burdenedRate);
  }

  const laborHours = isLabor ? takeoffQty : 0;
  const extendedCost = round2(unitCost * takeoffQty);
  const laborCost = isLabor
    ? (burdenedLaborRate > 0 ? round2(burdenedLaborRate * laborHours) : round2(extendedCost))
    : 0;
  const materialCost = isMaterial ? round2(extendedCost) : 0;
  const totalCost = isLabor ? laborCost : (isMaterial ? materialCost : round2(extendedCost));

  // Adjusted values with waste factor
  const adjustedQuantity = round2(takeoffQty * wasteFactor);
  const adjustedCost = round2(totalCost * wasteFactor);

  return {
    id: row.id || generateId(),
    rowIndex: num(row.rowIndex),
    scope: String(row.scope || ''),
    areaDesignation1: String(row.areaDesignation1 || ''),
    areaDesignation2: String(row.areaDesignation2 || ''),
    areaDesignation3: String(row.areaDesignation3 || ''),
    accountingCode,
    itemName: String(row.itemName || ''),
    costType: String(row.costType || ''),
    unitCost,
    takeoffQuantity: takeoffQty,
    purchaseUnit: String(row.purchaseUnit || ''),
    extendedCost,
    measuredQuantity: measuredQty,
    takeoffUnit: String(row.takeoffUnit || ''),
    itemDescription: String(row.itemDescription || ''),
    division,
    costCodeDescription,
    laborOrMaterial,
    burdenedLaborRate: round2(burdenedLaborRate),
    laborHours,
    laborCost,
    materialCost,
    totalCost,
    costCategory,
    materialCode: matCodeKey,
    materialDescription,
    materialUnitCost: round2(materialUnitCost),
    materialPurchaseUnit,
    materialSupplier,
    wasteFactor,
    adjustedQuantity,
    adjustedCost,
    planName: String(row.planName || ''),
    takeoffName: String(row.takeoffName || ''),
    notes: String(row.notes || ''),
    isComputed: false,
  };
}

// ─── Public API ─────────────────────────────────────────────────────────────

/**
 * Get material cost entry data for a project.
 * @param {string} projectId
 * @returns {Promise<MaterialCostRow[]>}
 */
export async function getMaterialCostEntries(projectId) {
  const record = await getRecord(ESTIMATES_STORE, storeKey(projectId));
  if (!record) return [];
  return /** @type {MaterialCostRow[]} */ (record.data || []);
}

/**
 * Get material cost entry metadata.
 * @param {string} projectId
 * @returns {Promise<Record<string, any>|undefined>}
 */
export async function getMaterialCostMeta(projectId) {
  return getRecord(ESTIMATES_STORE, storeKey(projectId));
}

/**
 * Save material cost entry data for a project.
 * @param {string} projectId
 * @param {MaterialCostRow[]} rows
 * @param {string} [author]
 * @param {string} [changeSummary]
 * @returns {Promise<void>}
 */
export async function saveMaterialCostEntries(projectId, rows, author = 'user', changeSummary = '') {
  /** @type {Record<string, any>} */
  const record = {
    id: storeKey(projectId),
    projectId,
    type: 'material_cost_entry',
    data: rows,
    version: generateId(),
    timestamp: new Date().toISOString(),
    rowCount: rows.length,
    author,
    changeSummary: changeSummary || `Updated material cost entries: ${rows.length} rows`,
  };

  await putRecord(ESTIMATES_STORE, record);
  await logAuditEvent(
    'update_material_cost_entry',
    'project',
    projectId,
    record.version,
    author,
    { changeSummary: record.changeSummary, rowCount: rows.length }
  );
}

/**
 * Pure initialization of material cost entries from Item Cost with Setup data.
 * Does NOT persist to IndexedDB. Used for deterministic recomputation.
 *
 * @param {Record<string, any>[]} itemCostSetupRows
 * @param {Record<string, any>[]} costCodes
 * @param {Record<string, any>[]} materialCodes
 * @param {Record<string, any>[]} wageEntries
 * @returns {MaterialCostRow[]}
 */
export function initFromItemCostSetupPure(itemCostSetupRows, costCodes, materialCodes, wageEntries) {
  const costCodeMap = buildCostCodeMap(costCodes);
  const materialCodeMap = buildMaterialCodeMap(materialCodes);
  const wageMap = buildWageMap(wageEntries);

  /** @type {MaterialCostRow[]} */
  const rows = [];
  for (let i = 0; i < itemCostSetupRows.length; i++) {
    const src = itemCostSetupRows[i];
    const row = computeRow({
      ...src,
      rowIndex: i + 1,
      wasteFactor: 1,
      materialCode: '',
      notes: '',
    }, costCodeMap, materialCodeMap, wageMap);
    rows.push(row);
  }

  evaluateFormulas(rows, costCodes, materialCodes, wageEntries);
  return rows;
}

/**
 * Initialize material cost entries from Item Cost with Setup data.
 * @param {string} projectId
 * @param {Record<string, any>[]} itemCostSetupRows
 * @param {Record<string, any>[]} costCodes
 * @param {Record<string, any>[]} materialCodes
 * @param {Record<string, any>[]} wageEntries
 * @param {string} [author]
 * @returns {Promise<MaterialCostRow[]>}
 */
export async function initFromItemCostSetup(projectId, itemCostSetupRows, costCodes, materialCodes, wageEntries, author = 'system') {
  const costCodeMap = buildCostCodeMap(costCodes);
  const materialCodeMap = buildMaterialCodeMap(materialCodes);
  const wageMap = buildWageMap(wageEntries);

  /** @type {MaterialCostRow[]} */
  const rows = [];
  for (let i = 0; i < itemCostSetupRows.length; i++) {
    const src = itemCostSetupRows[i];
    const row = computeRow({
      ...src,
      rowIndex: i + 1,
      wasteFactor: 1,
      materialCode: '',
      notes: '',
    }, costCodeMap, materialCodeMap, wageMap);
    rows.push(row);
  }

  // Build and evaluate formula graph for all rows
  evaluateFormulas(rows, costCodes, materialCodes, wageEntries);

  await saveMaterialCostEntries(projectId, rows, author, `Initialized from Item Cost with Setup: ${rows.length} rows`);
  return rows;
}

/**
 * Update a single cell in the material cost entry grid.
 * Returns the updated row with recomputed fields.
 * @param {string} projectId
 * @param {number} rowIdx - 0-based index in the rows array
 * @param {string} column
 * @param {any} value
 * @param {Record<string, any>[]} costCodes
 * @param {Record<string, any>[]} materialCodes
 * @param {Record<string, any>[]} wageEntries
 * @returns {Promise<MaterialCostRow|undefined>}
 */
export async function updateCell(projectId, rowIdx, column, value, costCodes, materialCodes, wageEntries) {
  if (!EDITABLE_COLUMNS.has(column)) return undefined;

  const rows = await getMaterialCostEntries(projectId);
  if (rowIdx < 0 || rowIdx >= rows.length) return undefined;

  const costCodeMap = buildCostCodeMap(costCodes);
  const materialCodeMap = buildMaterialCodeMap(materialCodes);
  const wageMap = buildWageMap(wageEntries);

  // Update the raw value
  /** @type {Record<string, any>} */
  const rowData = { ...rows[rowIdx] };
  rowData[column] = value;

  // Recompute the row using inline computation
  const updated = computeRow(rowData, costCodeMap, materialCodeMap, wageMap);
  rows[rowIdx] = updated;

  // Also run incremental engine evaluation for dependency tracking
  evaluateIncrementalCell(rows, rowIdx, column, value);

  await saveMaterialCostEntries(projectId, rows, 'user', `Edited row ${rowIdx + 1}, column ${column}`);
  return updated;
}

/**
 * Add a new empty row to material cost entries.
 * @param {string} projectId
 * @param {Record<string, any>[]} costCodes
 * @param {Record<string, any>[]} materialCodes
 * @param {Record<string, any>[]} wageEntries
 * @returns {Promise<MaterialCostRow>}
 */
export async function addRow(projectId, costCodes, materialCodes, wageEntries) {
  const rows = await getMaterialCostEntries(projectId);
  const costCodeMap = buildCostCodeMap(costCodes);
  const materialCodeMap = buildMaterialCodeMap(materialCodes);
  const wageMap = buildWageMap(wageEntries);

  const newRow = computeRow({
    id: generateId(),
    rowIndex: rows.length + 1,
    scope: '',
    accountingCode: '',
    itemName: '',
    costType: '',
    unitCost: 0,
    takeoffQuantity: 0,
    purchaseUnit: '',
    measuredQuantity: 0,
    takeoffUnit: '',
    itemDescription: '',
    materialCode: '',
    wasteFactor: 1,
    planName: '',
    takeoffName: '',
    notes: '',
  }, costCodeMap, materialCodeMap, wageMap);

  rows.push(newRow);
  await saveMaterialCostEntries(projectId, rows, 'user', `Added row ${rows.length}`);
  return newRow;
}

/**
 * Delete a row from material cost entries.
 * @param {string} projectId
 * @param {number} rowIdx - 0-based index
 * @returns {Promise<boolean>}
 */
export async function deleteRow(projectId, rowIdx) {
  const rows = await getMaterialCostEntries(projectId);
  if (rowIdx < 0 || rowIdx >= rows.length) return false;
  rows.splice(rowIdx, 1);
  // Reindex
  for (let i = 0; i < rows.length; i++) {
    rows[i].rowIndex = i + 1;
  }
  await saveMaterialCostEntries(projectId, rows, 'user', `Deleted row ${rowIdx + 1}`);
  return true;
}

// ─── Formula Engine Integration ─────────────────────────────────────────────

/**
 * @typedef {import('./mce-formulas.js').MCEFormulaContext} MCEFormulaContext
 */

/** Module-level formula context — shared across grid renders for incremental recalc. */
/** @type {MCEFormulaContext|null} */
let _formulaCtx = null;

/**
 * Build and evaluate the formula graph for all rows.
 * Returns rows with all computed values applied.
 *
 * @param {MaterialCostRow[]} rows
 * @param {Record<string, any>[]} costCodes
 * @param {Record<string, any>[]} materialCodes
 * @param {Record<string, any>[]} wageEntries
 * @param {string} [costCodeVersionId]
 * @param {string} [materialCodeVersionId]
 * @param {string} [wageVersionId]
 * @returns {MaterialCostRow[]}
 */
export function evaluateFormulas(rows, costCodes, materialCodes, wageEntries, costCodeVersionId = 'latest', materialCodeVersionId = 'latest', wageVersionId = 'latest') {
  _formulaCtx = buildMCEFormulaGraph(rows, costCodes, materialCodes, wageEntries,
    costCodeVersionId, materialCodeVersionId, wageVersionId);
  const result = evaluateAll(_formulaCtx, rows);
  applyComputedValues(rows, result.values);
  return rows;
}

/**
 * Incrementally re-evaluate after a single cell edit.
 * Updates only the affected subgraph for the changed row.
 *
 * @param {MaterialCostRow[]} rows
 * @param {number} rowIdx
 * @param {string} column
 * @param {any} newValue
 * @returns {MaterialCostRow[]}
 */
export function evaluateIncrementalCell(rows, rowIdx, column, newValue) {
  if (!_formulaCtx) return rows;
  const result = evaluateIncremental(_formulaCtx, rowIdx, column, newValue, rows);
  applyComputedValues(rows, result.values);
  return rows;
}

/**
 * Get formula metadata for a cell (for drill-down UI).
 *
 * @param {number} rowIdx
 * @param {string} field
 * @returns {{ formula: string, inputs: Record<string, any>, nodeId: string, type: string } | null}
 */
export function getFormulaInfo(rowIdx, field) {
  if (!_formulaCtx) return null;
  return getCellFormula(_formulaCtx, rowIdx, field);
}

/**
 * Get all cells affected by changing a specific cell (for highlighting).
 *
 * @param {number} rowIdx
 * @param {string} field
 * @returns {string[]}
 */
export function getAffectedByCell(rowIdx, field) {
  if (!_formulaCtx) return [];
  return getAffectedCells(_formulaCtx, rowIdx, field);
}

/**
 * Get the current formula context.
 * @returns {MCEFormulaContext|null}
 */
export function getFormulaContext() {
  return _formulaCtx;
}

// ─── Virtualized Grid Renderer ──────────────────────────────────────────────

/**
 * @typedef {Object} VirtualGridState
 * @property {MaterialCostRow[]} rows
 * @property {string[]} columns
 * @property {number} scrollTop
 * @property {number} viewportHeight
 * @property {string} projectId
 * @property {Record<string, any>[]} costCodes
 * @property {Record<string, any>[]} materialCodes
 * @property {Record<string, any>[]} wageEntries
 * @property {((state: VirtualGridState) => void)|null} onUpdate
 */

/**
 * Render the virtualized grid HTML.
 * Only renders visible rows + overscan for smooth scrolling.
 * @param {VirtualGridState} state
 * @returns {string}
 */
export function renderVirtualGrid(state) {
  const { rows, columns, scrollTop, viewportHeight } = state;
  const totalHeight = rows.length * ROW_HEIGHT;
  const startIdx = Math.max(0, Math.floor(scrollTop / ROW_HEIGHT) - OVERSCAN);
  const visibleCount = Math.ceil(viewportHeight / ROW_HEIGHT) + 2 * OVERSCAN;
  const endIdx = Math.min(rows.length, startIdx + visibleCount);

  const headerCells = columns.map((col) => {
    const cellType = getCellType(col);
    const typeClass = cellType === 'user' ? 'cell-user-input' : (cellType === 'catalog' ? 'cell-catalog' : 'cell-computed');
    return `<th class="vgrid-th ${typeClass}">${/** @type {Record<string, any>} */ (MCE_HEADERS)[col] || col}</th>`;
  }).join('');

  let bodyHtml = '';
  for (let i = startIdx; i < endIdx; i++) {
    const row = rows[i];
    const cells = columns.map((col) => {
      const cellType = getCellType(col);
      const typeClass = cellType === 'user' ? 'cell-user-input' : (cellType === 'catalog' ? 'cell-catalog' : 'cell-computed');
      const isEdit = EDITABLE_COLUMNS.has(col);
      /** @type {Record<string, any>} */
      const r = row;
      const val = r[col] != null ? r[col] : '';
      const displayVal = NUMERIC_COLUMNS.has(col) && typeof val === 'number' ? val.toFixed(2) : String(val);

      if (isEdit) {
        return `<td class="vgrid-td ${typeClass}" data-row="${i}" data-col="${col}"><span class="vgrid-cell-edit" data-row="${i}" data-col="${col}">${displayVal}</span></td>`;
      }
      return `<td class="vgrid-td ${typeClass}">${displayVal}</td>`;
    }).join('');
    bodyHtml += `<tr class="vgrid-row" style="height:${ROW_HEIGHT}px">${cells}</tr>`;
  }

  const topPad = startIdx * ROW_HEIGHT;
  const bottomPad = Math.max(0, totalHeight - endIdx * ROW_HEIGHT);

  return `
    <div class="vgrid-container" id="mce-vgrid-container">
      <div class="vgrid-scroll" id="mce-vgrid-scroll" style="max-height:${viewportHeight}px;overflow:auto">
        <table class="vgrid-table">
          <thead><tr>${headerCells}<th class="vgrid-th" style="width:60px">Actions</th></tr></thead>
          <tbody>
            ${topPad > 0 ? `<tr class="vgrid-spacer"><td colspan="${columns.length + 1}" style="height:${topPad}px;padding:0;border:none"></td></tr>` : ''}
            ${bodyHtml}
            ${bottomPad > 0 ? `<tr class="vgrid-spacer"><td colspan="${columns.length + 1}" style="height:${bottomPad}px;padding:0;border:none"></td></tr>` : ''}
          </tbody>
        </table>
      </div>
    </div>`;
}

/**
 * Render the virtualized grid properly into the DOM and attach scroll/edit handlers.
 * This is the main entry point for the grid UI.
 * @param {HTMLElement} container
 * @param {VirtualGridState} state
 */
export function mountVirtualGrid(container, state) {
  /** @type {VirtualGridState} */
  const gridState = { ...state, scrollTop: 0, viewportHeight: state.viewportHeight || 500 };

  function render() {
    const { rows, columns, scrollTop: st, viewportHeight: vh } = gridState;
    const totalHeight = rows.length * ROW_HEIGHT;
    const startIdx = Math.max(0, Math.floor(st / ROW_HEIGHT) - OVERSCAN);
    const visibleCount = Math.ceil(vh / ROW_HEIGHT) + 2 * OVERSCAN;
    const endIdx = Math.min(rows.length, startIdx + visibleCount);

    const headerCells = columns.map((col) => {
      const cellType = getCellType(col);
      const typeClass = cellType === 'user' ? 'cell-user-input' : (cellType === 'catalog' ? 'cell-catalog' : 'cell-computed');
      return `<th class="vgrid-th ${typeClass}">${/** @type {Record<string, any>} */ (MCE_HEADERS)[col] || col}</th>`;
    }).join('');

    let bodyHtml = '';
    for (let i = startIdx; i < endIdx; i++) {
      const row = rows[i];
      /** @type {Record<string, any>} */
      const r = row;
      const cells = columns.map((col) => {
        const cellType = getCellType(col);
        const typeClass = cellType === 'user' ? 'cell-user-input' : (cellType === 'catalog' ? 'cell-catalog' : 'cell-computed');
        const isEdit = EDITABLE_COLUMNS.has(col);
        const val = r[col] != null ? r[col] : '';
        const displayVal = NUMERIC_COLUMNS.has(col) && typeof val === 'number' ? val.toFixed(2) : String(val);

        if (isEdit) {
          return `<td class="vgrid-td ${typeClass} vgrid-editable" data-row="${i}" data-col="${col}">${displayVal}</td>`;
        }
        return `<td class="vgrid-td ${typeClass} dd-clickable" data-dd-row="${i}" data-dd-col="${col}">${displayVal}</td>`;
      }).join('');
      bodyHtml += `<tr class="vgrid-row" style="height:${ROW_HEIGHT}px">${cells}<td class="vgrid-td action-cell"><button class="btn btn-sm btn-danger" data-action="mce-delete" data-row="${i}">Del</button></td></tr>`;
    }

    const topPad = startIdx * ROW_HEIGHT;
    const bottomPad = Math.max(0, totalHeight - endIdx * ROW_HEIGHT);

    container.innerHTML = `
      <div class="vgrid-scroll" id="mce-vgrid-scroll" style="max-height:${vh}px;overflow:auto">
        <table class="vgrid-table data-table">
          <thead><tr>${headerCells}<th class="vgrid-th" style="width:60px">Actions</th></tr></thead>
          <tbody id="mce-vgrid-body">
            ${topPad > 0 ? `<tr class="vgrid-spacer"><td colspan="${columns.length + 1}" style="height:${topPad}px;padding:0;border:none"></td></tr>` : ''}
            ${bodyHtml}
            ${bottomPad > 0 ? `<tr class="vgrid-spacer"><td colspan="${columns.length + 1}" style="height:${bottomPad}px;padding:0;border:none"></td></tr>` : ''}
          </tbody>
        </table>
      </div>`;

    // Re-attach scroll handler
    const scrollEl = document.getElementById('mce-vgrid-scroll');
    if (scrollEl) {
      scrollEl.scrollTop = st;
      scrollEl.addEventListener('scroll', onScroll);
    }
  }

  /** @type {number|null} */
  let rafId = null;

  /**
   * @param {Event} e
   */
  function onScroll(e) {
    const target = /** @type {HTMLElement} */ (e.target);
    gridState.scrollTop = target.scrollTop;
    if (rafId) cancelAnimationFrame(rafId);
    rafId = requestAnimationFrame(() => {
      render();
      rafId = null;
    });
  }

  // Click handler for editable cells and delete buttons
  container.addEventListener('click', async (e) => {
    const target = /** @type {HTMLElement} */ (e.target);

    // Delete row
    if (target.dataset.action === 'mce-delete') {
      const rowIdx = parseInt(target.dataset.row || '-1', 10);
      if (rowIdx >= 0 && confirm(`Delete row ${rowIdx + 1}?`)) {
        await deleteRow(gridState.projectId, rowIdx);
        gridState.rows = await getMaterialCostEntries(gridState.projectId);
        render();
      }
      return;
    }

    // Drill-down click on computed/catalog cells
    const ddCell = target.closest('.dd-clickable');
    if (ddCell) {
      const ddEl = /** @type {HTMLElement} */ (ddCell);
      const ddRowIdx = parseInt(ddEl.dataset.ddRow || '-1', 10);
      const ddCol = ddEl.dataset.ddCol || '';
      if (ddRowIdx >= 0 && ddCol) {
        const formulaInfo = getFormulaInfo(ddRowIdx, ddCol);
        const cellType = getCellType(ddCol);
        const rowData = gridState.rows[ddRowIdx];
        const val = rowData ? /** @type {Record<string, any>} */ (rowData)[ddCol] : undefined;
        const entry = createDrillDownEntry(ddCol, val, cellType, formulaInfo);
        entry.sources = entry.sources.length ? entry.sources : ['Material Cost Entry'];
        const provider = buildFormulaProvider(
          'Material Cost Entry',
          (ri, f) => getFormulaInfo(ri, f),
          (f) => getCellType(f),
          (ri, f) => {
            const rd = gridState.rows[ri];
            return rd ? /** @type {Record<string, any>} */ (rd)[f] : undefined;
          }
        );
        openDrillDown(entry, provider);
      }
      return;
    }

    // Editable cell click — inline edit
    const td = target.closest('.vgrid-editable');
    if (!td) return;
    const cellEl = /** @type {HTMLElement} */ (td);
    const rowIdxStr = cellEl.dataset.row;
    const col = cellEl.dataset.col;
    if (rowIdxStr === undefined || !col) return;
    const rowIdx = parseInt(rowIdxStr, 10);

    // Already editing?
    if (cellEl.querySelector('input')) return;

    const currentVal = cellEl.textContent || '';
    const input = document.createElement('input');
    input.type = NUMERIC_COLUMNS.has(col) ? 'number' : 'text';
    input.value = currentVal;
    input.className = 'vgrid-inline-input';
    input.step = 'any';
    cellEl.textContent = '';
    cellEl.appendChild(input);
    input.focus();
    input.select();

    /**
     * @param {boolean} save
     */
    async function finishEdit(save) {
      if (!cellEl.contains(input)) return;
      if (save) {
        const newVal = NUMERIC_COLUMNS.has(col || '') ? parseFloat(input.value) || 0 : input.value;
        const updated = await updateCell(
          gridState.projectId,
          rowIdx,
          col || '',
          newVal,
          gridState.costCodes,
          gridState.materialCodes,
          gridState.wageEntries
        );
        if (updated) {
          gridState.rows[rowIdx] = updated;
        }
      }
      render();
    }

    input.addEventListener('blur', () => finishEdit(true));
    input.addEventListener('keydown', (/** @type {KeyboardEvent} */ ke) => {
      if (ke.key === 'Enter') {
        ke.preventDefault();
        finishEdit(true);
      } else if (ke.key === 'Escape') {
        ke.preventDefault();
        finishEdit(false);
      }
    });
  });

  // Initial render
  render();
}
