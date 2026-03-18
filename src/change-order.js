/**
 * Change Order module.
 * Implements 'Change Order or Budget': 249 rows × 105 columns, 13 formulas, 11 cross-refs.
 * Implements 'CO Cost Budget': 113 rows × 8 columns, 896 formulas (all cross-refs).
 *
 * Change orders reference the base estimate and show deltas (cost differences).
 * CO Cost Budget groups change order line items by division, mirroring the Cost Budget pattern.
 *
 * Stored in the 'estimates' IndexedDB store keyed by `changeorder_{projectId}`.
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
 * @typedef {Object} ChangeOrderRow
 * @property {string} id
 * @property {number} rowIndex
 * @property {string} changeOrderNumber
 * @property {string} description
 * @property {string} accountingCode
 * @property {string} costType
 * @property {string} division
 * @property {string} scope
 * @property {number} originalQty
 * @property {number} revisedQty
 * @property {number} deltaQty
 * @property {number} unitCost
 * @property {number} originalCost
 * @property {number} revisedCost
 * @property {number} deltaCost
 * @property {string} laborOrMaterial
 * @property {number} laborCost
 * @property {number} materialCost
 * @property {number} equipmentCost
 * @property {number} otherCost
 * @property {number} totalCost
 * @property {string} status
 * @property {string} requestedBy
 * @property {string} approvedBy
 * @property {string} approvedDate
 * @property {string} notes
 * @property {string} reason
 */

/**
 * @typedef {Object} COCostBudgetRow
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

/** All columns for Change Order rows. */
export const CO_COLUMNS = [
  'rowIndex',
  'changeOrderNumber',
  'description',
  'accountingCode',
  'costType',
  'division',
  'scope',
  'originalQty',
  'revisedQty',
  'deltaQty',
  'unitCost',
  'originalCost',
  'revisedCost',
  'deltaCost',
  'laborOrMaterial',
  'laborCost',
  'materialCost',
  'equipmentCost',
  'otherCost',
  'totalCost',
  'status',
  'requestedBy',
  'approvedBy',
  'approvedDate',
  'notes',
  'reason',
];

/** Key columns shown by default. */
export const CO_KEY_COLUMNS = [
  'rowIndex',
  'changeOrderNumber',
  'description',
  'division',
  'costType',
  'deltaQty',
  'unitCost',
  'deltaCost',
  'totalCost',
  'status',
];

/** Display headers for Change Order rows. */
export const CO_HEADERS = {
  rowIndex: '#',
  changeOrderNumber: 'CO #',
  description: 'Description',
  accountingCode: 'Acct Code',
  costType: 'Cost Type',
  division: 'Division',
  scope: 'Scope',
  originalQty: 'Orig Qty',
  revisedQty: 'Revised Qty',
  deltaQty: 'Delta Qty',
  unitCost: 'Unit Cost',
  originalCost: 'Orig Cost',
  revisedCost: 'Revised Cost',
  deltaCost: 'Delta Cost',
  laborOrMaterial: 'L/M',
  laborCost: 'Labor $',
  materialCost: 'Material $',
  equipmentCost: 'Equipment $',
  otherCost: 'Other $',
  totalCost: 'Total $',
  status: 'Status',
  requestedBy: 'Requested By',
  approvedBy: 'Approved By',
  approvedDate: 'Approved Date',
  notes: 'Notes',
  reason: 'Reason',
};

/** All columns for CO Cost Budget (summary by division). */
export const COCB_COLUMNS = [
  'rowIndex',
  'division',
  'description',
  'laborCost',
  'materialCost',
  'equipmentCost',
  'otherCost',
  'totalCost',
];

/** Display headers for CO Cost Budget. */
export const COCB_HEADERS = {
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
  'originalQty',
  'revisedQty',
  'deltaQty',
  'unitCost',
  'originalCost',
  'revisedCost',
  'deltaCost',
  'laborCost',
  'materialCost',
  'equipmentCost',
  'otherCost',
  'totalCost',
]);

/** Valid change order statuses. */
export const CO_STATUSES = ['Draft', 'Pending', 'Approved', 'Rejected'];

/** Editable columns (user-input fields). */
const EDITABLE_COLUMNS = new Set([
  'changeOrderNumber',
  'description',
  'accountingCode',
  'costType',
  'division',
  'scope',
  'originalQty',
  'revisedQty',
  'unitCost',
  'laborOrMaterial',
  'status',
  'requestedBy',
  'approvedBy',
  'approvedDate',
  'notes',
  'reason',
]);

// ─── Helpers ────────────────────────────────────────────────────────────────

/**
 * @param {string} projectId
 * @returns {string}
 */
function storeKey(projectId) {
  return `changeorder_${projectId}`;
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

// ─── Row Computation ────────────────────────────────────────────────────────

/**
 * Compute derived fields for a single change order row.
 * @param {Record<string, any>} row
 * @returns {ChangeOrderRow}
 */
export function computeRow(row) {
  const originalQty = num(row.originalQty);
  const revisedQty = num(row.revisedQty);
  const deltaQty = round2(revisedQty - originalQty);
  const unitCost = num(row.unitCost);
  const originalCost = round2(originalQty * unitCost);
  const revisedCost = round2(revisedQty * unitCost);
  const deltaCost = round2(revisedCost - originalCost);

  // Classify cost by labor/material type
  const lm = String(row.laborOrMaterial || row.costType || '').toUpperCase();
  let laborCost = 0;
  let materialCost = 0;
  let equipmentCost = 0;
  let otherCost = 0;

  if (lm === 'LABOR' || lm === 'PRODUCTION QUANTITY') {
    laborCost = deltaCost;
  } else if (lm === 'MATERIAL') {
    materialCost = deltaCost;
  } else if (lm === 'EQUIPMENT' || lm === 'TRAVEL') {
    equipmentCost = deltaCost;
  } else {
    otherCost = deltaCost;
  }

  const totalCost = round2(laborCost + materialCost + equipmentCost + otherCost);

  return {
    id: row.id || generateId(),
    rowIndex: num(row.rowIndex),
    changeOrderNumber: String(row.changeOrderNumber || ''),
    description: String(row.description || ''),
    accountingCode: String(row.accountingCode || ''),
    costType: String(row.costType || ''),
    division: String(row.division || ''),
    scope: String(row.scope || ''),
    originalQty: round2(originalQty),
    revisedQty: round2(revisedQty),
    deltaQty,
    unitCost: round2(unitCost),
    originalCost,
    revisedCost,
    deltaCost,
    laborOrMaterial: String(row.laborOrMaterial || ''),
    laborCost: round2(laborCost),
    materialCost: round2(materialCost),
    equipmentCost: round2(equipmentCost),
    otherCost: round2(otherCost),
    totalCost,
    status: String(row.status || 'Draft'),
    requestedBy: String(row.requestedBy || ''),
    approvedBy: String(row.approvedBy || ''),
    approvedDate: String(row.approvedDate || ''),
    notes: String(row.notes || ''),
    reason: String(row.reason || ''),
  };
}

// ─── CO Cost Budget (Summary by Division) ───────────────────────────────────

/**
 * Generate CO Cost Budget summary from change order rows.
 * Groups by division and computes totals per division.
 * Mirrors the Cost Budget pattern (113 rows × 8 columns, 896 formulas).
 *
 * @param {ChangeOrderRow[]} coRows
 * @returns {COCostBudgetRow[]}
 */
export function computeCOCostBudget(coRows) {
  /** @type {Map<string, { laborCost: number, materialCost: number, equipmentCost: number, otherCost: number, descriptions: Set<string> }>} */
  const divMap = new Map();

  for (const row of coRows) {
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

  const sortedDivisions = Array.from(divMap.keys()).sort();

  /** @type {COCostBudgetRow[]} */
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

// ─── Graph-based Computation ────────────────────────────────────────────────

/**
 * Compute change orders with dependency graph for formula traceability.
 *
 * @param {Record<string, any>[]} inputRows
 * @param {Record<string, any>[]} baseEstimateRows - Base estimate rows for delta reference
 * @returns {{ coRows: ChangeOrderRow[], budgetRows: COCostBudgetRow[], graphValues: Record<string, any> }}
 */
export function computeWithGraph(inputRows, baseEstimateRows) {
  // Build lookup map from base estimate by accountingCode
  /** @type {Map<string, Record<string, any>>} */
  const baseMap = new Map();
  for (const row of baseEstimateRows) {
    const key = String(row.accountingCode || '').trim();
    if (key) baseMap.set(key, row);
  }

  // Compute change order rows with base estimate reference
  /** @type {ChangeOrderRow[]} */
  const coRows = [];
  let idx = 0;

  for (const input of inputRows) {
    idx++;
    const acctCode = String(input.accountingCode || '').trim();
    const baseRow = baseMap.get(acctCode);

    // If original qty not set, try to pull from base estimate
    const originalQty = input.originalQty != null ? num(input.originalQty)
      : (baseRow ? num(baseRow.totalQuantity || baseRow.quantity || baseRow.takeoffQuantity) : 0);

    const row = computeRow({
      ...input,
      rowIndex: idx,
      originalQty,
    });
    coRows.push(row);
  }

  const budgetRows = computeCOCostBudget(coRows);

  // Build engine graph for formula traceability
  const graph = createGraph();

  for (let i = 0; i < coRows.length; i++) {
    const row = coRows[i];
    const prefix = `co.${i}`;

    addNode(graph, constantNode(`${prefix}.originalQty`, row.originalQty));
    addNode(graph, constantNode(`${prefix}.revisedQty`, row.revisedQty));
    addNode(graph, constantNode(`${prefix}.unitCost`, row.unitCost));

    addNode(graph, arithmeticNode(
      `${prefix}.deltaQty`,
      [`${prefix}.revisedQty`, `${prefix}.originalQty`],
      (v) => num(v[`${prefix}.revisedQty`]) - num(v[`${prefix}.originalQty`]),
      'revisedQty - originalQty'
    ));

    addNode(graph, arithmeticNode(
      `${prefix}.originalCost`,
      [`${prefix}.originalQty`, `${prefix}.unitCost`],
      (v) => round2(num(v[`${prefix}.originalQty`]) * num(v[`${prefix}.unitCost`])),
      'originalQty × unitCost'
    ));

    addNode(graph, arithmeticNode(
      `${prefix}.revisedCost`,
      [`${prefix}.revisedQty`, `${prefix}.unitCost`],
      (v) => round2(num(v[`${prefix}.revisedQty`]) * num(v[`${prefix}.unitCost`])),
      'revisedQty × unitCost'
    ));

    addNode(graph, arithmeticNode(
      `${prefix}.deltaCost`,
      [`${prefix}.revisedCost`, `${prefix}.originalCost`],
      (v) => round2(num(v[`${prefix}.revisedCost`]) - num(v[`${prefix}.originalCost`])),
      'revisedCost - originalCost'
    ));

    addNode(graph, constantNode(`${prefix}.laborCost`, row.laborCost));
    addNode(graph, constantNode(`${prefix}.materialCost`, row.materialCost));
    addNode(graph, constantNode(`${prefix}.equipmentCost`, row.equipmentCost));
    addNode(graph, constantNode(`${prefix}.otherCost`, row.otherCost));

    addNode(graph, arithmeticNode(
      `${prefix}.totalCost`,
      [`${prefix}.laborCost`, `${prefix}.materialCost`, `${prefix}.equipmentCost`, `${prefix}.otherCost`],
      (v) => round2(num(v[`${prefix}.laborCost`]) + num(v[`${prefix}.materialCost`]) +
             num(v[`${prefix}.equipmentCost`]) + num(v[`${prefix}.otherCost`])),
      'laborCost + materialCost + equipmentCost + otherCost'
    ));
  }

  // CO Cost Budget nodes
  for (let i = 0; i < budgetRows.length; i++) {
    const row = budgetRows[i];
    const prefix = `cocb.${i}`;

    addNode(graph, constantNode(`${prefix}.division`, row.division));
    addNode(graph, constantNode(`${prefix}.laborCost`, row.laborCost));
    addNode(graph, constantNode(`${prefix}.materialCost`, row.materialCost));
    addNode(graph, constantNode(`${prefix}.equipmentCost`, row.equipmentCost));
    addNode(graph, constantNode(`${prefix}.otherCost`, row.otherCost));

    addNode(graph, arithmeticNode(
      `${prefix}.totalCost`,
      [`${prefix}.laborCost`, `${prefix}.materialCost`, `${prefix}.equipmentCost`, `${prefix}.otherCost`],
      (v) => round2(num(v[`${prefix}.laborCost`]) + num(v[`${prefix}.materialCost`]) +
             num(v[`${prefix}.equipmentCost`]) + num(v[`${prefix}.otherCost`])),
      'SUM(laborCost, materialCost, equipmentCost, otherCost)'
    ));
  }

  const catalogCache = createCatalogCache();
  const result = compute({}, {}, graph, catalogCache);

  return { coRows, budgetRows, graphValues: result.values };
}

// ─── Formula Info ───────────────────────────────────────────────────────────

/**
 * Get formula info for a change order field.
 * @param {string} sheetType - 'change_order' or 'co_budget'
 * @param {number} _rowIdx
 * @param {string} field
 * @returns {{ formula: string, sources: string[], type: string }}
 */
export function getChangeOrderFormulaInfo(sheetType, _rowIdx, field) {
  if (sheetType === 'change_order') {
    switch (field) {
      case 'deltaQty':
        return { formula: 'revisedQty - originalQty', sources: ['Change Order (self)'], type: 'arithmetic' };
      case 'originalCost':
        return { formula: 'originalQty × unitCost', sources: ['Change Order (self)'], type: 'arithmetic' };
      case 'revisedCost':
        return { formula: 'revisedQty × unitCost', sources: ['Change Order (self)'], type: 'arithmetic' };
      case 'deltaCost':
        return { formula: 'revisedCost - originalCost', sources: ['Change Order (self)'], type: 'arithmetic' };
      case 'laborCost':
      case 'materialCost':
      case 'equipmentCost':
      case 'otherCost':
        return { formula: 'deltaCost classified by laborOrMaterial/costType', sources: ['Change Order (self)'], type: 'ifs' };
      case 'totalCost':
        return { formula: 'laborCost + materialCost + equipmentCost + otherCost', sources: ['Change Order (self)'], type: 'arithmetic' };
      default:
        return { formula: `${field} = user input`, sources: ['User'], type: 'input' };
    }
  }

  // CO Cost Budget
  switch (field) {
    case 'laborCost':
    case 'materialCost':
    case 'equipmentCost':
    case 'otherCost':
      return { formula: `SUMIFS(ChangeOrders[${field}], division=thisDivision)`, sources: ['Change Orders'], type: 'sumifs' };
    case 'totalCost':
      return { formula: 'SUM(laborCost, materialCost, equipmentCost, otherCost)', sources: ['CO Cost Budget (self)'], type: 'arithmetic' };
    default:
      return { formula: `SORT(UNIQUE(ChangeOrders[division]))`, sources: ['Change Orders'], type: 'filter' };
  }
}

// ─── Summary ────────────────────────────────────────────────────────────────

/**
 * Get summary totals from change order data.
 * @param {ChangeOrderRow[]} coRows
 * @returns {{ totalLaborCost: number, totalMaterialCost: number, totalEquipmentCost: number, totalOtherCost: number, grandTotal: number, totalDeltaCost: number, rowCount: number, approvedCount: number, pendingCount: number, draftCount: number }}
 */
export function getSummary(coRows) {
  let totalLaborCost = 0;
  let totalMaterialCost = 0;
  let totalEquipmentCost = 0;
  let totalOtherCost = 0;
  let totalDeltaCost = 0;
  let approvedCount = 0;
  let pendingCount = 0;
  let draftCount = 0;

  for (const row of coRows) {
    totalLaborCost += row.laborCost;
    totalMaterialCost += row.materialCost;
    totalEquipmentCost += row.equipmentCost;
    totalOtherCost += row.otherCost;
    totalDeltaCost += row.deltaCost;

    const status = String(row.status || '').toLowerCase();
    if (status === 'approved') approvedCount++;
    else if (status === 'pending') pendingCount++;
    else if (status === 'draft') draftCount++;
  }

  return {
    totalLaborCost: round2(totalLaborCost),
    totalMaterialCost: round2(totalMaterialCost),
    totalEquipmentCost: round2(totalEquipmentCost),
    totalOtherCost: round2(totalOtherCost),
    grandTotal: round2(totalLaborCost + totalMaterialCost + totalEquipmentCost + totalOtherCost),
    totalDeltaCost: round2(totalDeltaCost),
    rowCount: coRows.length,
    approvedCount,
    pendingCount,
    draftCount,
  };
}

/**
 * Get CO Cost Budget summary.
 * @param {COCostBudgetRow[]} budgetRows
 * @returns {{ totalLaborCost: number, totalMaterialCost: number, totalEquipmentCost: number, totalOtherCost: number, grandTotal: number, divisionCount: number }}
 */
export function getBudgetSummary(budgetRows) {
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

// ─── CRUD Operations ────────────────────────────────────────────────────────

/**
 * Create a blank change order row.
 * @param {number} rowIndex
 * @param {string} [changeOrderNumber]
 * @returns {ChangeOrderRow}
 */
export function createBlankRow(rowIndex, changeOrderNumber) {
  return computeRow({
    id: generateId(),
    rowIndex,
    changeOrderNumber: changeOrderNumber || `CO-${String(rowIndex).padStart(3, '0')}`,
    description: '',
    accountingCode: '',
    costType: '',
    division: '',
    scope: '',
    originalQty: 0,
    revisedQty: 0,
    unitCost: 0,
    laborOrMaterial: '',
    status: 'Draft',
    requestedBy: '',
    approvedBy: '',
    approvedDate: '',
    notes: '',
    reason: '',
  });
}

/**
 * Add a row to existing change order data.
 * @param {string} projectId
 * @param {Record<string, any>} [rowData]
 * @returns {Promise<ChangeOrderRow[]>}
 */
export async function addRow(projectId, rowData) {
  const existing = await getChangeOrderData(projectId);
  const newRow = computeRow({
    ...(rowData || {}),
    id: generateId(),
    rowIndex: existing.length + 1,
    changeOrderNumber: (rowData && rowData.changeOrderNumber) || `CO-${String(existing.length + 1).padStart(3, '0')}`,
  });
  const rows = [...existing, newRow];

  await saveChangeOrderData(projectId, rows);
  return rows;
}

/**
 * Update a cell in change order data.
 * @param {string} projectId
 * @param {number} rowIndex
 * @param {string} field
 * @param {any} value
 * @returns {Promise<ChangeOrderRow[]>}
 */
export async function updateCell(projectId, rowIndex, field, value) {
  const rows = await getChangeOrderData(projectId);
  const idx = rows.findIndex((r) => r.rowIndex === rowIndex);
  if (idx < 0) return rows;

  /** @type {Record<string, any>} */
  const updated = { ...rows[idx] };
  updated[field] = value;
  rows[idx] = computeRow(updated);

  await saveChangeOrderData(projectId, rows);
  return rows;
}

/**
 * Delete a row from change order data.
 * @param {string} projectId
 * @param {number} rowIndex
 * @returns {Promise<ChangeOrderRow[]>}
 */
export async function deleteRow(projectId, rowIndex) {
  let rows = await getChangeOrderData(projectId);
  rows = rows.filter((r) => r.rowIndex !== rowIndex);
  // Re-index
  rows.forEach((r, i) => { r.rowIndex = i + 1; });

  await saveChangeOrderData(projectId, rows);
  return rows;
}

// ─── Public API ─────────────────────────────────────────────────────────────

/**
 * Get change order data for a project.
 * @param {string} projectId
 * @returns {Promise<ChangeOrderRow[]>}
 */
export async function getChangeOrderData(projectId) {
  const record = await getRecord(ESTIMATES_STORE, storeKey(projectId));
  if (!record) return [];
  return /** @type {ChangeOrderRow[]} */ (record.data || []);
}

/**
 * Get change order metadata.
 * @param {string} projectId
 * @returns {Promise<Record<string, any>|undefined>}
 */
export async function getChangeOrderMeta(projectId) {
  return getRecord(ESTIMATES_STORE, storeKey(projectId));
}

/**
 * Get CO Cost Budget data for a project.
 * @param {string} projectId
 * @returns {Promise<COCostBudgetRow[]>}
 */
export async function getCOCostBudgetData(projectId) {
  const record = await getRecord(ESTIMATES_STORE, storeKey(projectId));
  if (!record) return [];
  return /** @type {COCostBudgetRow[]} */ (record.budgetData || []);
}

/**
 * Save change order data directly (for CRUD operations).
 * @param {string} projectId
 * @param {ChangeOrderRow[]} rows
 * @param {string} [author]
 * @returns {Promise<void>}
 */
async function saveChangeOrderData(projectId, rows, author = 'system') {
  const budgetRows = computeCOCostBudget(rows);

  /** @type {Record<string, any>} */
  const record = {
    id: storeKey(projectId),
    projectId,
    type: 'change_orders',
    data: rows,
    budgetData: budgetRows,
    version: generateId(),
    timestamp: new Date().toISOString(),
    rowCount: rows.length,
    budgetRowCount: budgetRows.length,
    author,
    changeSummary: `Change Orders: ${rows.length} rows → ${budgetRows.length} budget rows`,
  };

  await putRecord(ESTIMATES_STORE, record);
}

/**
 * Compute and save change orders for a project.
 * @param {string} projectId
 * @param {Record<string, any>[]} inputRows
 * @param {Record<string, any>[]} baseEstimateRows - Base estimate rows for delta reference
 * @param {string} [author]
 * @returns {Promise<{ coRows: ChangeOrderRow[], budgetRows: COCostBudgetRow[] }>}
 */
export async function computeAndSave(projectId, inputRows, baseEstimateRows, author = 'system') {
  const { coRows, budgetRows } = computeWithGraph(inputRows, baseEstimateRows);

  /** @type {Record<string, any>} */
  const record = {
    id: storeKey(projectId),
    projectId,
    type: 'change_orders',
    data: coRows,
    budgetData: budgetRows,
    version: generateId(),
    timestamp: new Date().toISOString(),
    rowCount: coRows.length,
    budgetRowCount: budgetRows.length,
    author,
    changeSummary: `Change Orders: ${coRows.length} rows → ${budgetRows.length} budget rows`,
  };

  await putRecord(ESTIMATES_STORE, record);
  await logAuditEvent(
    'compute_change_orders',
    'project',
    projectId,
    record.version,
    author,
    { changeSummary: record.changeSummary, rowCount: coRows.length, budgetRowCount: budgetRows.length }
  );

  return { coRows, budgetRows };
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
 * Check if a column is editable.
 * @param {string} col
 * @returns {boolean}
 */
export function isEditable(col) {
  return EDITABLE_COLUMNS.has(col);
}
