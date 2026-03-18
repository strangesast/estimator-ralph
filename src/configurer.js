/**
 * Division and scope extensibility — configurer role.
 *
 * Provides data-driven management of:
 *   - Divisions: code, name, description, associated cost code ranges
 *   - Scope Types: user-definable with custom fields, area designation patterns, inclusion/exclusion logic
 *   - Cost Categories: name, aggregation rule, display order
 *
 * All configurer changes are versioned via catalog versioning and audited.
 * Existing estimates are not affected unless explicitly upgraded.
 *
 * Divisions stored as catalog type 'divisions'.
 * Scope types stored as catalog type 'scope_types'.
 * Cost categories stored as catalog type 'cost_categories'.
 */

import {
  generateId,
  createCatalogVersion,
  getLatestCatalogVersion,
  getCatalogVersion,
  logAuditEvent,
} from './db.js';

// ─── Catalog type constants ─────────────────────────────────────────────────

export const DIVISION_CATALOG = 'divisions';
export const SCOPE_TYPE_CATALOG = 'scope_types';
export const COST_CATEGORY_CATALOG = 'cost_categories';

// ─── Default data (seeded on first access if no catalog version exists) ──────

/**
 * @typedef {Object} Division
 * @property {string} id
 * @property {string} code - e.g. '010'
 * @property {string} name
 * @property {string} description
 * @property {string} costCodeRangeStart - start of associated cost code range
 * @property {string} costCodeRangeEnd - end of associated cost code range
 * @property {string} status - 'active' or 'retired'
 */

/**
 * @typedef {Object} ScopeType
 * @property {string} id
 * @property {string} code - e.g. 'LABOR'
 * @property {string} name - display name
 * @property {string} description
 * @property {string} aggregationRule - 'LABOR' | 'MATERIAL' | 'OTHER' — how values flow through calculation
 * @property {string[]} customFields - additional field names for this scope type
 * @property {string} areaDesignationPattern - regex pattern for area designation matching
 * @property {boolean} inclusionDefault - default inclusion/exclusion for new scopes
 * @property {string} status - 'active' or 'retired'
 */

/**
 * @typedef {Object} CostCategory
 * @property {string} id
 * @property {string} code - e.g. 'EQUIPMENT'
 * @property {string} name - display name
 * @property {string} group - 'equipment' | 'travel' | 'other' | 'custom'
 * @property {string} aggregationRule - 'sum' | 'average' | 'max' | 'custom'
 * @property {number} displayOrder - controls sort order in UI
 * @property {string} status - 'active' or 'retired'
 */

/** @type {Division[]} */
const DEFAULT_DIVISIONS = [
  { id: 'div-010', code: '010', name: 'Division 010', description: 'General / Overhead', costCodeRangeStart: '010-000', costCodeRangeEnd: '010-999', status: 'active' },
  { id: 'div-020', code: '020', name: 'Division 020', description: 'Sitework', costCodeRangeStart: '020-000', costCodeRangeEnd: '020-999', status: 'active' },
  { id: 'div-030', code: '030', name: 'Division 030', description: 'Concrete', costCodeRangeStart: '030-000', costCodeRangeEnd: '030-999', status: 'active' },
  { id: 'div-040', code: '040', name: 'Division 040', description: 'Masonry', costCodeRangeStart: '040-000', costCodeRangeEnd: '040-999', status: 'active' },
  { id: 'div-050', code: '050', name: 'Division 050', description: 'Metals', costCodeRangeStart: '050-000', costCodeRangeEnd: '050-999', status: 'active' },
  { id: 'div-060', code: '060', name: 'Division 060', description: 'Wood & Plastics', costCodeRangeStart: '060-000', costCodeRangeEnd: '060-999', status: 'active' },
  { id: 'div-070', code: '070', name: 'Division 070', description: 'Thermal & Moisture Protection', costCodeRangeStart: '070-000', costCodeRangeEnd: '070-999', status: 'active' },
  { id: 'div-080', code: '080', name: 'Division 080', description: 'Doors & Windows', costCodeRangeStart: '080-000', costCodeRangeEnd: '080-999', status: 'active' },
  { id: 'div-090', code: '090', name: 'Division 090', description: 'Finishes', costCodeRangeStart: '090-000', costCodeRangeEnd: '090-999', status: 'active' },
  { id: 'div-100', code: '100', name: 'Division 100', description: 'Specialties', costCodeRangeStart: '100-000', costCodeRangeEnd: '100-999', status: 'active' },
];

/** @type {ScopeType[]} */
const DEFAULT_SCOPE_TYPES = [
  { id: 'st-labor', code: 'LABOR', name: 'Labor', description: 'Labor cost items', aggregationRule: 'LABOR', customFields: [], areaDesignationPattern: '.*', inclusionDefault: true, status: 'active' },
  { id: 'st-prodqty', code: 'PRODUCTION QUANTITY', name: 'Production Quantity', description: 'Production quantity items (treated as labor)', aggregationRule: 'LABOR', customFields: [], areaDesignationPattern: '.*', inclusionDefault: true, status: 'active' },
  { id: 'st-material', code: 'MATERIAL', name: 'Material', description: 'Material cost items', aggregationRule: 'MATERIAL', customFields: [], areaDesignationPattern: '.*', inclusionDefault: true, status: 'active' },
  { id: 'st-equipment', code: 'EQUIPMENT', name: 'Equipment', description: 'Equipment cost items', aggregationRule: 'OTHER', customFields: [], areaDesignationPattern: '.*', inclusionDefault: true, status: 'active' },
  { id: 'st-travel', code: 'TRAVEL', name: 'Travel', description: 'Travel cost items', aggregationRule: 'OTHER', customFields: [], areaDesignationPattern: '.*', inclusionDefault: true, status: 'active' },
  { id: 'st-other', code: 'OTHER', name: 'Other', description: 'Other cost items', aggregationRule: 'OTHER', customFields: [], areaDesignationPattern: '.*', inclusionDefault: true, status: 'active' },
];

/** @type {CostCategory[]} */
const DEFAULT_COST_CATEGORIES = [
  // Equipment categories
  { id: 'cc-heavyequip', code: 'Heavy Equipment', name: 'Heavy Equipment', group: 'equipment', aggregationRule: 'sum', displayOrder: 1, status: 'active' },
  { id: 'cc-smallequip', code: 'Small Equipment', name: 'Small Equipment', group: 'equipment', aggregationRule: 'sum', displayOrder: 2, status: 'active' },
  { id: 'cc-tools', code: 'Tools', name: 'Tools', group: 'equipment', aggregationRule: 'sum', displayOrder: 3, status: 'active' },
  { id: 'cc-vehicles', code: 'Vehicles', name: 'Vehicles', group: 'equipment', aggregationRule: 'sum', displayOrder: 4, status: 'active' },
  { id: 'cc-crane', code: 'Crane', name: 'Crane', group: 'equipment', aggregationRule: 'sum', displayOrder: 5, status: 'active' },
  { id: 'cc-forklift', code: 'Forklift', name: 'Forklift', group: 'equipment', aggregationRule: 'sum', displayOrder: 6, status: 'active' },
  { id: 'cc-scaffolding', code: 'Scaffolding', name: 'Scaffolding', group: 'equipment', aggregationRule: 'sum', displayOrder: 7, status: 'active' },
  { id: 'cc-tempfac', code: 'Temporary Facilities', name: 'Temporary Facilities', group: 'equipment', aggregationRule: 'sum', displayOrder: 8, status: 'active' },
  { id: 'cc-safetyequip', code: 'Safety Equipment', name: 'Safety Equipment', group: 'equipment', aggregationRule: 'sum', displayOrder: 9, status: 'active' },
  { id: 'cc-otherequip', code: 'Other Equipment', name: 'Other Equipment', group: 'equipment', aggregationRule: 'sum', displayOrder: 10, status: 'active' },
  // Travel categories
  { id: 'cc-airfare', code: 'Airfare', name: 'Airfare', group: 'travel', aggregationRule: 'sum', displayOrder: 11, status: 'active' },
  { id: 'cc-hotel', code: 'Hotel', name: 'Hotel', group: 'travel', aggregationRule: 'sum', displayOrder: 12, status: 'active' },
  { id: 'cc-meals', code: 'Meals / Per Diem', name: 'Meals / Per Diem', group: 'travel', aggregationRule: 'sum', displayOrder: 13, status: 'active' },
  { id: 'cc-rentalcar', code: 'Rental Car', name: 'Rental Car', group: 'travel', aggregationRule: 'sum', displayOrder: 14, status: 'active' },
  { id: 'cc-fuel', code: 'Fuel', name: 'Fuel', group: 'travel', aggregationRule: 'sum', displayOrder: 15, status: 'active' },
  { id: 'cc-mileage', code: 'Mileage', name: 'Mileage', group: 'travel', aggregationRule: 'sum', displayOrder: 16, status: 'active' },
  { id: 'cc-parking', code: 'Parking', name: 'Parking', group: 'travel', aggregationRule: 'sum', displayOrder: 17, status: 'active' },
  { id: 'cc-othertravel', code: 'Other Travel', name: 'Other Travel', group: 'travel', aggregationRule: 'sum', displayOrder: 18, status: 'active' },
  // Other cost categories
  { id: 'cc-permits', code: 'Permits & Fees', name: 'Permits & Fees', group: 'other', aggregationRule: 'sum', displayOrder: 19, status: 'active' },
  { id: 'cc-bonds', code: 'Bonds', name: 'Bonds', group: 'other', aggregationRule: 'sum', displayOrder: 20, status: 'active' },
  { id: 'cc-insurance', code: 'Insurance', name: 'Insurance', group: 'other', aggregationRule: 'sum', displayOrder: 21, status: 'active' },
  { id: 'cc-gencond', code: 'General Conditions', name: 'General Conditions', group: 'other', aggregationRule: 'sum', displayOrder: 22, status: 'active' },
  { id: 'cc-overhead', code: 'Overhead', name: 'Overhead', group: 'other', aggregationRule: 'sum', displayOrder: 23, status: 'active' },
  { id: 'cc-contingency', code: 'Contingency', name: 'Contingency', group: 'other', aggregationRule: 'sum', displayOrder: 24, status: 'active' },
  { id: 'cc-taxes', code: 'Taxes', name: 'Taxes', group: 'other', aggregationRule: 'sum', displayOrder: 25, status: 'active' },
  { id: 'cc-warranty', code: 'Warranty', name: 'Warranty', group: 'other', aggregationRule: 'sum', displayOrder: 26, status: 'active' },
  { id: 'cc-cleanup', code: 'Cleanup', name: 'Cleanup', group: 'other', aggregationRule: 'sum', displayOrder: 27, status: 'active' },
  { id: 'cc-testing', code: 'Testing & Inspection', name: 'Testing & Inspection', group: 'other', aggregationRule: 'sum', displayOrder: 28, status: 'active' },
  { id: 'cc-temputil', code: 'Temporary Utilities', name: 'Temporary Utilities', group: 'other', aggregationRule: 'sum', displayOrder: 29, status: 'active' },
  { id: 'cc-other', code: 'Other', name: 'Other', group: 'other', aggregationRule: 'sum', displayOrder: 30, status: 'active' },
];

// ─── Generic catalog helpers ────────────────────────────────────────────────

/**
 * Get the current items from a configurer catalog, seeding defaults if empty.
 * @param {string} catalogType
 * @param {Array<Record<string, any>>} defaults
 * @returns {Promise<Array<Record<string, any>>>}
 */
async function getItems(catalogType, defaults) {
  let version = await getLatestCatalogVersion(catalogType);
  if (!version) {
    // Seed defaults
    version = await createCatalogVersion(catalogType, defaults, 'system', 'Initial seed from defaults');
  }
  return version.data || [];
}

/**
 * Save items and create a new catalog version.
 * @param {string} catalogType
 * @param {Array<Record<string, any>>} items
 * @param {string} author
 * @param {string} changeSummary
 * @returns {Promise<Record<string, any>>}
 */
async function saveItems(catalogType, items, author, changeSummary) {
  const version = await createCatalogVersion(catalogType, items, author, changeSummary);
  await logAuditEvent('update', catalogType, catalogType, version.versionId, author, { changeSummary });
  return version;
}

// ─── Divisions CRUD ─────────────────────────────────────────────────────────

/**
 * Get all divisions.
 * @returns {Promise<Division[]>}
 */
export async function getDivisions() {
  return /** @type {Division[]} */ (await getItems(DIVISION_CATALOG, DEFAULT_DIVISIONS));
}

/**
 * Get active divisions only.
 * @returns {Promise<Division[]>}
 */
export async function getActiveDivisions() {
  const all = await getDivisions();
  return all.filter((d) => d.status === 'active');
}

/**
 * Get the current division catalog version info.
 * @returns {Promise<Record<string, any>|undefined>}
 */
export async function getDivisionVersion() {
  return getLatestCatalogVersion(DIVISION_CATALOG);
}

/**
 * Create a new division.
 * @param {Omit<Division, 'id'>} data
 * @param {string} [author]
 * @returns {Promise<Division>}
 */
export async function createDivision(data, author = 'user') {
  const items = await getDivisions();
  /** @type {Division} */
  const newItem = { ...data, id: generateId() };
  items.push(newItem);
  await saveItems(DIVISION_CATALOG, items, author, `Created division: ${data.code} - ${data.name}`);
  return newItem;
}

/**
 * Update a division.
 * @param {string} id
 * @param {Partial<Division>} updates
 * @param {string} [author]
 * @returns {Promise<Division|undefined>}
 */
export async function updateDivision(id, updates, author = 'user') {
  const items = await getDivisions();
  const idx = items.findIndex((d) => d.id === id);
  if (idx < 0) return undefined;
  items[idx] = { ...items[idx], ...updates };
  await saveItems(DIVISION_CATALOG, items, author, `Updated division: ${items[idx].code}`);
  return items[idx];
}

/**
 * Delete a division (marks as retired).
 * @param {string} id
 * @param {string} [author]
 * @returns {Promise<boolean>}
 */
export async function deleteDivision(id, author = 'user') {
  const items = await getDivisions();
  const idx = items.findIndex((d) => d.id === id);
  if (idx < 0) return false;
  items[idx].status = 'retired';
  await saveItems(DIVISION_CATALOG, items, author, `Retired division: ${items[idx].code}`);
  return true;
}

// ─── Scope Types CRUD ───────────────────────────────────────────────────────

/**
 * Get all scope types.
 * @returns {Promise<ScopeType[]>}
 */
export async function getScopeTypes() {
  return /** @type {ScopeType[]} */ (await getItems(SCOPE_TYPE_CATALOG, DEFAULT_SCOPE_TYPES));
}

/**
 * Get active scope types only.
 * @returns {Promise<ScopeType[]>}
 */
export async function getActiveScopeTypes() {
  const all = await getScopeTypes();
  return all.filter((s) => s.status === 'active');
}

/**
 * Get the current scope type catalog version info.
 * @returns {Promise<Record<string, any>|undefined>}
 */
export async function getScopeTypeVersion() {
  return getLatestCatalogVersion(SCOPE_TYPE_CATALOG);
}

/**
 * Create a new scope type.
 * @param {Omit<ScopeType, 'id'>} data
 * @param {string} [author]
 * @returns {Promise<ScopeType>}
 */
export async function createScopeType(data, author = 'user') {
  const items = await getScopeTypes();
  /** @type {ScopeType} */
  const newItem = { ...data, id: generateId() };
  items.push(newItem);
  await saveItems(SCOPE_TYPE_CATALOG, items, author, `Created scope type: ${data.code} - ${data.name}`);
  return newItem;
}

/**
 * Update a scope type.
 * @param {string} id
 * @param {Partial<ScopeType>} updates
 * @param {string} [author]
 * @returns {Promise<ScopeType|undefined>}
 */
export async function updateScopeType(id, updates, author = 'user') {
  const items = await getScopeTypes();
  const idx = items.findIndex((s) => s.id === id);
  if (idx < 0) return undefined;
  items[idx] = { ...items[idx], ...updates };
  await saveItems(SCOPE_TYPE_CATALOG, items, author, `Updated scope type: ${items[idx].code}`);
  return items[idx];
}

/**
 * Delete a scope type (marks as retired).
 * @param {string} id
 * @param {string} [author]
 * @returns {Promise<boolean>}
 */
export async function deleteScopeType(id, author = 'user') {
  const items = await getScopeTypes();
  const idx = items.findIndex((s) => s.id === id);
  if (idx < 0) return false;
  items[idx].status = 'retired';
  await saveItems(SCOPE_TYPE_CATALOG, items, author, `Retired scope type: ${items[idx].code}`);
  return true;
}

// ─── Cost Categories CRUD ───────────────────────────────────────────────────

/**
 * Get all cost categories.
 * @returns {Promise<CostCategory[]>}
 */
export async function getCostCategories() {
  return /** @type {CostCategory[]} */ (await getItems(COST_CATEGORY_CATALOG, DEFAULT_COST_CATEGORIES));
}

/**
 * Get active cost categories only.
 * @returns {Promise<CostCategory[]>}
 */
export async function getActiveCostCategories() {
  const all = await getCostCategories();
  return all.filter((c) => c.status === 'active');
}

/**
 * Get active categories by group.
 * @param {string} group - 'equipment' | 'travel' | 'other' | 'custom'
 * @returns {Promise<CostCategory[]>}
 */
export async function getCategoriesByGroup(group) {
  const all = await getActiveCostCategories();
  return all.filter((c) => c.group === group).sort((a, b) => a.displayOrder - b.displayOrder);
}

/**
 * Get the current cost category catalog version info.
 * @returns {Promise<Record<string, any>|undefined>}
 */
export async function getCostCategoryVersion() {
  return getLatestCatalogVersion(COST_CATEGORY_CATALOG);
}

/**
 * Create a new cost category.
 * @param {Omit<CostCategory, 'id'>} data
 * @param {string} [author]
 * @returns {Promise<CostCategory>}
 */
export async function createCostCategory(data, author = 'user') {
  const items = await getCostCategories();
  /** @type {CostCategory} */
  const newItem = { ...data, id: generateId() };
  items.push(newItem);
  await saveItems(COST_CATEGORY_CATALOG, items, author, `Created cost category: ${data.code} - ${data.name}`);
  return newItem;
}

/**
 * Update a cost category.
 * @param {string} id
 * @param {Partial<CostCategory>} updates
 * @param {string} [author]
 * @returns {Promise<CostCategory|undefined>}
 */
export async function updateCostCategory(id, updates, author = 'user') {
  const items = await getCostCategories();
  const idx = items.findIndex((c) => c.id === id);
  if (idx < 0) return undefined;
  items[idx] = { ...items[idx], ...updates };
  await saveItems(COST_CATEGORY_CATALOG, items, author, `Updated cost category: ${items[idx].code}`);
  return items[idx];
}

/**
 * Delete a cost category (marks as retired).
 * @param {string} id
 * @param {string} [author]
 * @returns {Promise<boolean>}
 */
export async function deleteCostCategory(id, author = 'user') {
  const items = await getCostCategories();
  const idx = items.findIndex((c) => c.id === id);
  if (idx < 0) return false;
  items[idx].status = 'retired';
  await saveItems(COST_CATEGORY_CATALOG, items, author, `Retired cost category: ${items[idx].code}`);
  return true;
}

// ─── Calculation engine support ─────────────────────────────────────────────

/**
 * Resolve the aggregation rule for a given cost type code.
 * Returns 'LABOR', 'MATERIAL', or 'OTHER'.
 * Falls back to hardcoded logic if no scope type catalog is available.
 * @param {string} costTypeCode
 * @param {ScopeType[]|null} [scopeTypes]
 * @returns {string}
 */
export function resolveAggregationRule(costTypeCode, scopeTypes) {
  const codeUpper = (costTypeCode || '').toUpperCase().trim();
  if (scopeTypes && scopeTypes.length > 0) {
    const match = scopeTypes.find((s) => s.code.toUpperCase() === codeUpper);
    if (match) return match.aggregationRule;
  }
  // Fallback for backward compatibility
  if (codeUpper === 'LABOR' || codeUpper === 'PRODUCTION QUANTITY') return 'LABOR';
  if (codeUpper === 'MATERIAL') return 'MATERIAL';
  return 'OTHER';
}

/**
 * Classify a cost type for proposal/reporting sections.
 * Uses scope types catalog if available, falls back to hardcoded logic.
 * @param {string} costTypeCode
 * @param {string} [division]
 * @param {ScopeType[]|null} [scopeTypes]
 * @returns {string}
 */
export function classifyCostType(costTypeCode, division, scopeTypes) {
  const codeUpper = (costTypeCode || '').toUpperCase().trim();
  if (scopeTypes && scopeTypes.length > 0) {
    const match = scopeTypes.find((s) => s.code.toUpperCase() === codeUpper);
    if (match) return match.name;
  }
  // Fallback
  if (codeUpper === 'LABOR' || codeUpper === 'PRODUCTION QUANTITY') return 'Labor';
  if (codeUpper === 'MATERIAL') return 'Materials';
  if (codeUpper === 'EQUIPMENT') return 'Equipment';
  if (codeUpper === 'TRAVEL') return 'Travel';
  if (division) return division;
  return 'Other';
}

/**
 * Check if a division code falls within a division's cost code range.
 * @param {string} costCode - full cost code e.g. '030-680'
 * @param {Division} division
 * @returns {boolean}
 */
export function costCodeInDivision(costCode, division) {
  const code = (costCode || '').trim();
  return code >= division.costCodeRangeStart && code <= division.costCodeRangeEnd;
}

/**
 * Get the division for a cost code by checking ranges.
 * @param {string} costCode - full cost code e.g. '030-680'
 * @param {Division[]} divisions
 * @returns {Division|undefined}
 */
export function getDivisionForCostCode(costCode, divisions) {
  const prefix = (costCode || '').split('-')[0] || '';
  return divisions.find((d) => d.code === prefix);
}

/**
 * Validate that a user-defined formula/rule for a custom scope type is syntactically valid.
 * Supports basic arithmetic expressions referencing field names.
 * @param {string} formulaExpr
 * @param {string[]} allowedFields
 * @returns {{ valid: boolean, error?: string }}
 */
export function validateCustomFormula(formulaExpr, allowedFields) {
  if (!formulaExpr || !formulaExpr.trim()) {
    return { valid: true };
  }
  // Allow field references, numbers, arithmetic ops, parentheses
  const cleaned = formulaExpr.trim();
  // Check for obviously dangerous patterns
  const dangerousPatterns = /[;{}[\]`\\]/;
  if (dangerousPatterns.test(cleaned)) {
    return { valid: false, error: 'Formula contains invalid characters' };
  }
  // Check that all word tokens are either numbers or known field names
  const tokens = cleaned.match(/[A-Za-z_]\w*/g) || [];
  const mathFunctions = new Set(['Math', 'abs', 'round', 'floor', 'ceil', 'min', 'max', 'PI', 'pow', 'sqrt']);
  for (const token of tokens) {
    if (!allowedFields.includes(token) && !mathFunctions.has(token)) {
      return { valid: false, error: `Unknown field or function: ${token}` };
    }
  }
  return { valid: true };
}

/**
 * Evaluate a custom formula for a scope type row.
 * @param {string} formulaExpr
 * @param {Record<string, number>} fieldValues
 * @returns {number}
 */
export function evaluateCustomFormula(formulaExpr, fieldValues) {
  if (!formulaExpr || !formulaExpr.trim()) return 0;
  // Build a safe evaluation context with field values
  const keys = Object.keys(fieldValues);
  const values = keys.map((k) => fieldValues[k]);
  try {
    // eslint-disable-next-line no-new-func
    const fn = new Function(...keys, `"use strict"; return (${formulaExpr});`);
    const result = fn(...values);
    return typeof result === 'number' && isFinite(result) ? result : 0;
  } catch (_e) {
    return 0;
  }
}
