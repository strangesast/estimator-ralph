/**
 * Equipment & Travel cost module.
 * Implements 'Equip & Travel' sheet: 273 rows × 294 columns, 546 formulas, 451 cross-refs.
 *
 * Pulls configuration from Selection Sheet (scopes) and Project Summary.
 * Feeds into overall cost accumulation (Cost Budget).
 *
 * Stored in the 'estimates' IndexedDB store keyed by `equiptravel_{projectId}`.
 */

import {
  generateId,
  putRecord,
  getRecord,
  logAuditEvent,
} from './db.js';
import { excelRound } from './engine.js';

// ─── Types ──────────────────────────────────────────────────────────────────

/**
 * @typedef {Object} EquipTravelRow
 * @property {string} id
 * @property {number} rowIndex
 * @property {string} accountingCode
 * @property {string} description
 * @property {string} costType
 * @property {string} division
 * @property {string} category
 * @property {string} subcategory
 * @property {number} quantity
 * @property {string} unit
 * @property {number} unitCost
 * @property {number} extendedCost
 * @property {number} days
 * @property {number} trips
 * @property {number} people
 * @property {number} perDiem
 * @property {number} travelCost
 * @property {number} fuelCost
 * @property {number} rentalCost
 * @property {number} mobilizationCost
 * @property {number} demobilizationCost
 * @property {number} maintenanceCost
 * @property {number} insuranceCost
 * @property {number} totalEquipCost
 * @property {number} totalTravelCost
 * @property {number} totalCost
 * @property {string} notes
 * @property {string} scope
 * @property {string} areaDesignation
 * @property {string} vendor
 */

// ─── Constants ──────────────────────────────────────────────────────────────

const ESTIMATES_STORE = 'estimates';

/** All columns. */
export const ET_COLUMNS = [
  'rowIndex',
  'accountingCode',
  'description',
  'costType',
  'division',
  'category',
  'subcategory',
  'quantity',
  'unit',
  'unitCost',
  'extendedCost',
  'days',
  'trips',
  'people',
  'perDiem',
  'travelCost',
  'fuelCost',
  'rentalCost',
  'mobilizationCost',
  'demobilizationCost',
  'maintenanceCost',
  'insuranceCost',
  'totalEquipCost',
  'totalTravelCost',
  'totalCost',
  'notes',
  'scope',
  'areaDesignation',
  'vendor',
];

/** Key columns shown by default. */
export const ET_KEY_COLUMNS = [
  'rowIndex',
  'accountingCode',
  'description',
  'category',
  'quantity',
  'unitCost',
  'totalEquipCost',
  'totalTravelCost',
  'totalCost',
];

/** Display headers. */
export const ET_HEADERS = {
  rowIndex: '#',
  accountingCode: 'Acct Code',
  description: 'Description',
  costType: 'Cost Type',
  division: 'Division',
  category: 'Category',
  subcategory: 'Subcategory',
  quantity: 'Qty',
  unit: 'Unit',
  unitCost: 'Unit Cost',
  extendedCost: 'Extended Cost',
  days: 'Days',
  trips: 'Trips',
  people: 'People',
  perDiem: 'Per Diem',
  travelCost: 'Travel Cost',
  fuelCost: 'Fuel Cost',
  rentalCost: 'Rental Cost',
  mobilizationCost: 'Mobilization',
  demobilizationCost: 'Demobilization',
  maintenanceCost: 'Maintenance',
  insuranceCost: 'Insurance',
  totalEquipCost: 'Total Equip $',
  totalTravelCost: 'Total Travel $',
  totalCost: 'Total Cost',
  notes: 'Notes',
  scope: 'Scope',
  areaDesignation: 'Area',
  vendor: 'Vendor',
};

/** Numeric columns. */
const NUMERIC_COLUMNS = new Set([
  'quantity',
  'unitCost',
  'extendedCost',
  'days',
  'trips',
  'people',
  'perDiem',
  'travelCost',
  'fuelCost',
  'rentalCost',
  'mobilizationCost',
  'demobilizationCost',
  'maintenanceCost',
  'insuranceCost',
  'totalEquipCost',
  'totalTravelCost',
  'totalCost',
]);

/** Editable columns. */
const EDITABLE_COLUMNS = new Set([
  'accountingCode',
  'description',
  'costType',
  'division',
  'category',
  'subcategory',
  'quantity',
  'unit',
  'unitCost',
  'days',
  'trips',
  'people',
  'perDiem',
  'fuelCost',
  'rentalCost',
  'mobilizationCost',
  'demobilizationCost',
  'maintenanceCost',
  'insuranceCost',
  'notes',
  'scope',
  'areaDesignation',
  'vendor',
]);

/** Equipment categories (defaults — use getEquipmentCategories() for data-driven list). */
export const EQUIPMENT_CATEGORIES = [
  'Heavy Equipment',
  'Small Equipment',
  'Tools',
  'Vehicles',
  'Crane',
  'Forklift',
  'Scaffolding',
  'Temporary Facilities',
  'Safety Equipment',
  'Other Equipment',
];

/** Travel categories (defaults — use getTravelCategories() for data-driven list). */
export const TRAVEL_CATEGORIES = [
  'Airfare',
  'Hotel',
  'Meals / Per Diem',
  'Rental Car',
  'Fuel',
  'Mileage',
  'Parking',
  'Other Travel',
];

/**
 * Get equipment categories from the configurer catalog with fallback to defaults.
 * @returns {Promise<string[]>}
 */
export async function getEquipmentCategories() {
  try {
    const { getCategoriesByGroup } = await import('./configurer.js');
    const cats = await getCategoriesByGroup('equipment');
    if (cats.length > 0) return cats.map((c) => c.name);
  } catch (_e) { /* fallback */ }
  return EQUIPMENT_CATEGORIES;
}

/**
 * Get travel categories from the configurer catalog with fallback to defaults.
 * @returns {Promise<string[]>}
 */
export async function getTravelCategories() {
  try {
    const { getCategoriesByGroup } = await import('./configurer.js');
    const cats = await getCategoriesByGroup('travel');
    if (cats.length > 0) return cats.map((c) => c.name);
  } catch (_e) { /* fallback */ }
  return TRAVEL_CATEGORIES;
}

// ─── Helpers ────────────────────────────────────────────────────────────────

/**
 * @param {string} projectId
 * @returns {string}
 */
function storeKey(projectId) {
  return `equiptravel_${projectId}`;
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
 * Compute derived fields for a single row.
 * @param {Record<string, any>} row
 * @returns {Record<string, any>}
 */
export function computeRow(row) {
  const quantity = num(row.quantity);
  const unitCost = num(row.unitCost);
  const days = num(row.days);
  const trips = num(row.trips);
  const people = num(row.people);
  const perDiem = num(row.perDiem);

  // Extended cost = quantity * unitCost
  const extendedCost = round2(quantity * unitCost);

  // Travel cost = days * people * perDiem (per trip) * trips
  const travelCost = round2(days * people * perDiem * (trips || 1));

  // Equipment subtotals
  const fuelCost = num(row.fuelCost);
  const rentalCost = num(row.rentalCost);
  const mobilizationCost = num(row.mobilizationCost);
  const demobilizationCost = num(row.demobilizationCost);
  const maintenanceCost = num(row.maintenanceCost);
  const insuranceCost = num(row.insuranceCost);

  // Total equipment cost = extendedCost + fuel + rental + mob + demob + maintenance + insurance
  const totalEquipCost = round2(
    extendedCost + fuelCost + rentalCost + mobilizationCost +
    demobilizationCost + maintenanceCost + insuranceCost
  );

  // Total travel cost
  const totalTravelCost = round2(travelCost);

  // Total cost = equipment + travel
  const totalCost = round2(totalEquipCost + totalTravelCost);

  return {
    ...row,
    extendedCost,
    travelCost,
    totalEquipCost,
    totalTravelCost,
    totalCost,
  };
}

/**
 * Compute equipment & travel rows from scopes and project data.
 * Generates initial rows from scopes that have equipment/travel categories.
 *
 * @param {Record<string, any>[]} scopeRows - Scopes data
 * @param {Record<string, any>[]} costCodes - Cost code catalog
 * @param {Record<string, any>[]} existingRows - Previously saved rows (for edit preservation)
 * @returns {EquipTravelRow[]}
 */
export function computeEquipTravel(scopeRows, costCodes, existingRows) {
  // If we have existing rows, just recompute derived fields
  if (existingRows.length > 0) {
    return existingRows.map((row, i) => {
      const computed = computeRow(row);
      return /** @type {EquipTravelRow} */ ({
        ...computed,
        id: row.id || generateId(),
        rowIndex: i + 1,
      });
    });
  }

  // Build cost code lookup
  /** @type {Map<string, Record<string, any>>} */
  const costCodeMap = new Map();
  for (const cc of costCodes) {
    if (cc.code) costCodeMap.set(String(cc.code).trim(), cc);
  }

  // Generate initial rows from scopes that have equipment-related entries
  /** @type {EquipTravelRow[]} */
  const rows = [];
  let idx = 0;

  for (const scope of scopeRows) {
    const acctCode = String(scope.accountingCode || '').trim();
    const costType = String(scope.costType || '').trim().toUpperCase();
    const cc = acctCode ? costCodeMap.get(acctCode) : undefined;

    // Check if this scope entry relates to equipment or travel
    const isEquip = costType === 'EQUIPMENT' ||
      String(scope.equipmentCategory || '').trim() !== '' ||
      String(scope.category || '').toLowerCase().includes('equip');
    const isTravel = costType === 'TRAVEL' ||
      String(scope.category || '').toLowerCase().includes('travel');

    if (!isEquip && !isTravel) continue;

    idx++;
    const baseRow = {
      id: generateId(),
      rowIndex: idx,
      accountingCode: acctCode,
      description: cc ? String(cc.description || '') : String(scope.description || ''),
      costType: costType || (isEquip ? 'EQUIPMENT' : 'TRAVEL'),
      division: cc ? String(cc.division || '') : String(scope.division || ''),
      category: isEquip ? 'Heavy Equipment' : 'Meals / Per Diem',
      subcategory: '',
      quantity: num(scope.takeoffQuantity || scope.estimatedQuantity),
      unit: String(scope.unitOfMeasure || 'EA'),
      unitCost: num(scope.equipmentUnitCost || 0),
      days: 0,
      trips: 0,
      people: 0,
      perDiem: 0,
      fuelCost: 0,
      rentalCost: 0,
      mobilizationCost: 0,
      demobilizationCost: 0,
      maintenanceCost: 0,
      insuranceCost: 0,
      notes: '',
      scope: String(scope.scopeCode || ''),
      areaDesignation: String(scope.areaDesignation1 || ''),
      vendor: '',
      extendedCost: 0,
      travelCost: 0,
      totalEquipCost: 0,
      totalTravelCost: 0,
      totalCost: 0,
    };

    const computed = computeRow(baseRow);
    rows.push(/** @type {EquipTravelRow} */ (computed));
  }

  return rows;
}

// ─── Summary ────────────────────────────────────────────────────────────────

/**
 * Get summary totals.
 * @param {EquipTravelRow[]} rows
 * @returns {{ totalEquipCost: number, totalTravelCost: number, grandTotal: number, equipRows: number, travelRows: number, totalRows: number }}
 */
export function getSummary(rows) {
  let totalEquipCost = 0;
  let totalTravelCost = 0;
  let equipRows = 0;
  let travelRows = 0;

  for (const row of rows) {
    totalEquipCost += row.totalEquipCost;
    totalTravelCost += row.totalTravelCost;
    if (row.totalEquipCost > 0) equipRows++;
    if (row.totalTravelCost > 0) travelRows++;
  }

  return {
    totalEquipCost: round2(totalEquipCost),
    totalTravelCost: round2(totalTravelCost),
    grandTotal: round2(totalEquipCost + totalTravelCost),
    equipRows,
    travelRows,
    totalRows: rows.length,
  };
}

// ─── CRUD ───────────────────────────────────────────────────────────────────

/**
 * Get equipment & travel data for a project.
 * @param {string} projectId
 * @returns {Promise<EquipTravelRow[]>}
 */
export async function getEquipTravelData(projectId) {
  const record = await getRecord(ESTIMATES_STORE, storeKey(projectId));
  if (!record) return [];
  return /** @type {EquipTravelRow[]} */ (record.data || []);
}

/**
 * Get metadata.
 * @param {string} projectId
 * @returns {Promise<Record<string, any>|undefined>}
 */
export async function getEquipTravelMeta(projectId) {
  return getRecord(ESTIMATES_STORE, storeKey(projectId));
}

/**
 * Add a new row.
 * @param {string} projectId
 * @returns {Promise<EquipTravelRow[]>}
 */
export async function addRow(projectId) {
  const rows = await getEquipTravelData(projectId);
  const newRow = computeRow({
    id: generateId(),
    rowIndex: rows.length + 1,
    accountingCode: '',
    description: '',
    costType: 'EQUIPMENT',
    division: '',
    category: 'Heavy Equipment',
    subcategory: '',
    quantity: 0,
    unit: 'EA',
    unitCost: 0,
    days: 0,
    trips: 0,
    people: 0,
    perDiem: 0,
    fuelCost: 0,
    rentalCost: 0,
    mobilizationCost: 0,
    demobilizationCost: 0,
    maintenanceCost: 0,
    insuranceCost: 0,
    notes: '',
    scope: '',
    areaDesignation: '',
    vendor: '',
  });
  rows.push(/** @type {EquipTravelRow} */ (newRow));
  await saveData(projectId, rows);
  return rows;
}

/**
 * Update a cell value.
 * @param {string} projectId
 * @param {string} rowId
 * @param {string} field
 * @param {any} value
 * @returns {Promise<EquipTravelRow[]>}
 */
export async function updateCell(projectId, rowId, field, value) {
  const rows = await getEquipTravelData(projectId);
  const row = rows.find((r) => r.id === rowId);
  if (!row) return rows;
  /** @type {Record<string, any>} */
  const r = row;
  r[field] = NUMERIC_COLUMNS.has(field) ? num(value) : value;
  const computed = computeRow(r);
  Object.assign(row, computed);
  await saveData(projectId, rows);
  return rows;
}

/**
 * Delete a row.
 * @param {string} projectId
 * @param {string} rowId
 * @returns {Promise<EquipTravelRow[]>}
 */
export async function deleteRow(projectId, rowId) {
  let rows = await getEquipTravelData(projectId);
  rows = rows.filter((r) => r.id !== rowId);
  rows.forEach((r, i) => { r.rowIndex = i + 1; });
  await saveData(projectId, rows);
  return rows;
}

/**
 * Save data to store.
 * @param {string} projectId
 * @param {EquipTravelRow[]} rows
 * @param {string} [author]
 * @returns {Promise<void>}
 */
async function saveData(projectId, rows, author = 'user') {
  /** @type {Record<string, any>} */
  const record = {
    id: storeKey(projectId),
    projectId,
    type: 'equip_travel',
    data: rows,
    version: generateId(),
    timestamp: new Date().toISOString(),
    rowCount: rows.length,
    author,
  };
  await putRecord(ESTIMATES_STORE, record);
}

/**
 * Compute and save equipment & travel data.
 * @param {string} projectId
 * @param {Record<string, any>[]} scopeRows
 * @param {Record<string, any>[]} costCodes
 * @param {string} [author]
 * @returns {Promise<EquipTravelRow[]>}
 */
export async function computeAndSave(projectId, scopeRows, costCodes, author = 'system') {
  const existingRows = await getEquipTravelData(projectId);
  const rows = computeEquipTravel(scopeRows, costCodes, existingRows);

  /** @type {Record<string, any>} */
  const record = {
    id: storeKey(projectId),
    projectId,
    type: 'equip_travel',
    data: rows,
    version: generateId(),
    timestamp: new Date().toISOString(),
    rowCount: rows.length,
    author,
    changeSummary: `Equip & Travel: ${rows.length} rows`,
  };

  await putRecord(ESTIMATES_STORE, record);
  await logAuditEvent(
    'compute_equip_travel',
    'project',
    projectId,
    record.version,
    author,
    { changeSummary: record.changeSummary, rowCount: rows.length }
  );

  return rows;
}

/**
 * Check if a column is numeric.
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
