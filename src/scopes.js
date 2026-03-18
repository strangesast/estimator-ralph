/**
 * Scopes and alternates module — CRUD operations for project scope entries.
 * Scopes are stored per-project in the 'estimates' IndexedDB store as immutable snapshots.
 */

import {
  generateId,
  putRecord,
  getRecord,
  logAuditEvent,
} from './db.js';

/**
 * @typedef {Object} ScopeEntry
 * @property {string} id
 * @property {string} scopeCode
 * @property {string} description
 * @property {string} areaDesignation1
 * @property {string} areaDesignation2
 * @property {string} areaDesignation3
 * @property {string} division
 * @property {string} costType
 * @property {string} accountingCode
 * @property {string} included
 * @property {string} excluded
 * @property {string} bidArea
 * @property {string} subScope
 * @property {string} tradeCategory
 * @property {string} laborCategory
 * @property {string} materialCategory
 * @property {string} equipmentCategory
 * @property {string} subcontractCategory
 * @property {string} unitOfMeasure
 * @property {string} takeoffQuantity
 * @property {string} estimatedQuantity
 * @property {string} quantityFactor
 * @property {string} productionRate
 * @property {string} laborHours
 * @property {string} laborRate
 * @property {string} laborCost
 * @property {string} materialUnitCost
 * @property {string} materialCost
 * @property {string} equipmentUnitCost
 * @property {string} equipmentCost
 * @property {string} subcontractUnitCost
 * @property {string} subcontractCost
 * @property {string} otherUnitCost
 * @property {string} otherCost
 * @property {string} totalDirectCost
 * @property {string} overhead
 * @property {string} profit
 * @property {string} totalCost
 * @property {string} alternateGroup
 * @property {string} alternateCode
 * @property {string} alternateDescription
 * @property {string} alternateIncluded
 * @property {string} baseScope
 * @property {string} phaseCode
 * @property {string} buildingCode
 * @property {string} floorLevel
 * @property {string} gridReference
 * @property {string} specSection
 * @property {string} drawingReference
 * @property {string} revisionNumber
 * @property {string} revisionDate
 * @property {string} approvedBy
 * @property {string} approvedDate
 * @property {string} sortOrder
 * @property {string} notes
 * @property {string} status
 */

const ESTIMATES_STORE = 'estimates';

/**
 * Scope entry column definitions (key columns for default table view).
 * @type {string[]}
 */
export const SCOPE_KEY_COLUMNS = [
  'scopeCode',
  'description',
  'areaDesignation1',
  'areaDesignation2',
  'areaDesignation3',
  'included',
  'excluded',
  'division',
  'costType',
];

/**
 * All scope entry columns (55 columns matching the Scopes Alternates sheet).
 * @type {string[]}
 */
export const SCOPE_COLUMNS = [
  'scopeCode',
  'description',
  'areaDesignation1',
  'areaDesignation2',
  'areaDesignation3',
  'division',
  'costType',
  'accountingCode',
  'included',
  'excluded',
  'bidArea',
  'subScope',
  'tradeCategory',
  'laborCategory',
  'materialCategory',
  'equipmentCategory',
  'subcontractCategory',
  'unitOfMeasure',
  'takeoffQuantity',
  'estimatedQuantity',
  'quantityFactor',
  'productionRate',
  'laborHours',
  'laborRate',
  'laborCost',
  'materialUnitCost',
  'materialCost',
  'equipmentUnitCost',
  'equipmentCost',
  'subcontractUnitCost',
  'subcontractCost',
  'otherUnitCost',
  'otherCost',
  'totalDirectCost',
  'overhead',
  'profit',
  'totalCost',
  'alternateGroup',
  'alternateCode',
  'alternateDescription',
  'alternateIncluded',
  'baseScope',
  'phaseCode',
  'buildingCode',
  'floorLevel',
  'gridReference',
  'specSection',
  'drawingReference',
  'revisionNumber',
  'revisionDate',
  'approvedBy',
  'approvedDate',
  'sortOrder',
  'notes',
  'status',
];

/**
 * Display headers for scope columns.
 * @type {Record<string, string>}
 */
export const SCOPE_HEADERS = {
  scopeCode: 'Scope Code',
  description: 'Description',
  areaDesignation1: 'Area Designation 1',
  areaDesignation2: 'Area Designation 2',
  areaDesignation3: 'Area Designation 3',
  division: 'Division',
  costType: 'Cost Type',
  accountingCode: 'Accounting Code',
  included: 'Included',
  excluded: 'Excluded',
  bidArea: 'Bid Area',
  subScope: 'Sub-Scope',
  tradeCategory: 'Trade Category',
  laborCategory: 'Labor Category',
  materialCategory: 'Material Category',
  equipmentCategory: 'Equipment Category',
  subcontractCategory: 'Subcontract Category',
  unitOfMeasure: 'UOM',
  takeoffQuantity: 'Takeoff Qty',
  estimatedQuantity: 'Est. Qty',
  quantityFactor: 'Qty Factor',
  productionRate: 'Production Rate',
  laborHours: 'Labor Hours',
  laborRate: 'Labor Rate',
  laborCost: 'Labor Cost',
  materialUnitCost: 'Material Unit Cost',
  materialCost: 'Material Cost',
  equipmentUnitCost: 'Equip Unit Cost',
  equipmentCost: 'Equipment Cost',
  subcontractUnitCost: 'Sub Unit Cost',
  subcontractCost: 'Subcontract Cost',
  otherUnitCost: 'Other Unit Cost',
  otherCost: 'Other Cost',
  totalDirectCost: 'Total Direct Cost',
  overhead: 'Overhead',
  profit: 'Profit',
  totalCost: 'Total Cost',
  alternateGroup: 'Alternate Group',
  alternateCode: 'Alternate Code',
  alternateDescription: 'Alternate Desc',
  alternateIncluded: 'Alt. Included',
  baseScope: 'Base Scope',
  phaseCode: 'Phase Code',
  buildingCode: 'Building Code',
  floorLevel: 'Floor Level',
  gridReference: 'Grid Reference',
  specSection: 'Spec Section',
  drawingReference: 'Drawing Ref',
  revisionNumber: 'Revision #',
  revisionDate: 'Revision Date',
  approvedBy: 'Approved By',
  approvedDate: 'Approved Date',
  sortOrder: 'Sort Order',
  notes: 'Notes',
  status: 'Status',
};

/**
 * Get the scopes record key for a project.
 * @param {string} projectId
 * @returns {string}
 */
function scopesKey(projectId) {
  return `scopes_${projectId}`;
}

/**
 * Get all scope entries for a project.
 * @param {string} projectId
 * @returns {Promise<ScopeEntry[]>}
 */
export async function getScopes(projectId) {
  const record = await getRecord(ESTIMATES_STORE, scopesKey(projectId));
  if (!record) return [];
  return /** @type {ScopeEntry[]} */ (record.data || []);
}

/**
 * Save all scope entries for a project (creates an immutable snapshot).
 * @param {string} projectId
 * @param {ScopeEntry[]} scopes
 * @param {string} author
 * @param {string} changeSummary
 * @returns {Promise<Record<string, any>>}
 */
async function saveScopes(projectId, scopes, author, changeSummary) {
  const record = {
    id: scopesKey(projectId),
    projectId,
    type: 'scopes',
    data: scopes,
    version: generateId(),
    timestamp: new Date().toISOString(),
    author,
    changeSummary,
  };
  const saved = await putRecord(ESTIMATES_STORE, record);
  await logAuditEvent('update_scopes', 'project', projectId, record.version, author, { changeSummary });
  return saved;
}

/**
 * Create a new scope entry for a project.
 * @param {string} projectId
 * @param {Omit<ScopeEntry, 'id'>} data
 * @param {string} [author]
 * @returns {Promise<ScopeEntry>}
 */
export async function createScope(projectId, data, author = 'system') {
  const scopes = await getScopes(projectId);
  /** @type {ScopeEntry} */
  const newScope = { ...data, id: generateId() };
  scopes.push(newScope);
  await saveScopes(projectId, scopes, author, `Added scope ${data.scopeCode}`);
  return newScope;
}

/**
 * Update an existing scope entry.
 * @param {string} projectId
 * @param {string} scopeId
 * @param {Partial<ScopeEntry>} updates
 * @param {string} [author]
 * @returns {Promise<ScopeEntry|undefined>}
 */
export async function updateScope(projectId, scopeId, updates, author = 'system') {
  const scopes = await getScopes(projectId);
  const idx = scopes.findIndex((s) => s.id === scopeId);
  if (idx === -1) return undefined;
  scopes[idx] = { ...scopes[idx], ...updates };
  await saveScopes(projectId, scopes, author, `Updated scope ${scopes[idx].scopeCode}`);
  return scopes[idx];
}

/**
 * Delete a scope entry.
 * @param {string} projectId
 * @param {string} scopeId
 * @param {string} [author]
 * @returns {Promise<boolean>}
 */
export async function deleteScope(projectId, scopeId, author = 'system') {
  const scopes = await getScopes(projectId);
  const idx = scopes.findIndex((s) => s.id === scopeId);
  if (idx === -1) return false;
  const removed = scopes.splice(idx, 1)[0];
  await saveScopes(projectId, scopes, author, `Deleted scope ${removed.scopeCode}`);
  return true;
}

/**
 * Import scope entries from a CSV string.
 * @param {string} projectId
 * @param {string} csvString
 * @param {string} [author]
 * @returns {Promise<{ imported: number, scopes: ScopeEntry[] }>}
 */
export async function importScopesFromCSV(projectId, csvString, author = 'system') {
  // Use parseCSV from cost-codes module
  const { parseCSV } = await import('./cost-codes.js');
  const rows = parseCSV(csvString);
  if (rows.length < 2) {
    return { imported: 0, scopes: [] };
  }

  const headers = rows[0].map((h) => h.toLowerCase().replace(/[\s_-]+/g, ''));

  /**
   * Get a value from a parsed CSV row by trying multiple header aliases, then fallback index.
   * @param {Record<string, string>} record
   * @param {string[]} aliases
   * @param {number} fallbackIdx
   * @param {string[]} row
   * @returns {string}
   */
  function getValue(record, aliases, fallbackIdx, row) {
    for (const alias of aliases) {
      if (record[alias] !== undefined && record[alias] !== '') return record[alias];
    }
    return row[fallbackIdx] || '';
  }

  /** @type {ScopeEntry[]} */
  const scopes = [];

  for (let r = 1; r < rows.length; r++) {
    const row = rows[r];
    /** @type {Record<string, string>} */
    const record = {};
    for (let c = 0; c < row.length && c < headers.length; c++) {
      record[headers[c]] = row[c];
    }

    /** @type {ScopeEntry} */
    const scope = {
      id: generateId(),
      scopeCode: getValue(record, ['scopecode', 'scope', 'code'], 0, row),
      description: getValue(record, ['description', 'desc', 'scopedescription'], 1, row),
      areaDesignation1: getValue(record, ['areadesignation1', 'area1', 'bidareater1'], 2, row),
      areaDesignation2: getValue(record, ['areadesignation2', 'area2', 'bidareater2'], 3, row),
      areaDesignation3: getValue(record, ['areadesignation3', 'area3', 'bidareater3'], 4, row),
      division: getValue(record, ['division', 'div'], 5, row),
      costType: getValue(record, ['costtype', 'type'], 6, row),
      accountingCode: getValue(record, ['accountingcode', 'acctcode'], 7, row),
      included: getValue(record, ['included', 'include', 'incl'], 8, row),
      excluded: getValue(record, ['excluded', 'exclude', 'excl'], 9, row),
      bidArea: getValue(record, ['bidarea'], 10, row),
      subScope: getValue(record, ['subscope', 'sub'], 11, row),
      tradeCategory: getValue(record, ['tradecategory', 'trade'], 12, row),
      laborCategory: getValue(record, ['laborcategory'], 13, row),
      materialCategory: getValue(record, ['materialcategory'], 14, row),
      equipmentCategory: getValue(record, ['equipmentcategory'], 15, row),
      subcontractCategory: getValue(record, ['subcontractcategory'], 16, row),
      unitOfMeasure: getValue(record, ['unitofmeasure', 'uom', 'unit'], 17, row),
      takeoffQuantity: getValue(record, ['takeoffquantity', 'takeoffqty'], 18, row),
      estimatedQuantity: getValue(record, ['estimatedquantity', 'estqty'], 19, row),
      quantityFactor: getValue(record, ['quantityfactor', 'qtyfactor'], 20, row),
      productionRate: getValue(record, ['productionrate', 'prodrate'], 21, row),
      laborHours: getValue(record, ['laborhours', 'labhours'], 22, row),
      laborRate: getValue(record, ['laborrate', 'labrate'], 23, row),
      laborCost: getValue(record, ['laborcost', 'labcost'], 24, row),
      materialUnitCost: getValue(record, ['materialunitcost', 'matunitcost'], 25, row),
      materialCost: getValue(record, ['materialcost', 'matcost'], 26, row),
      equipmentUnitCost: getValue(record, ['equipmentunitcost', 'equipunitcost'], 27, row),
      equipmentCost: getValue(record, ['equipmentcost', 'equipcost'], 28, row),
      subcontractUnitCost: getValue(record, ['subcontractunitcost', 'subunitcost'], 29, row),
      subcontractCost: getValue(record, ['subcontractcost', 'subcost'], 30, row),
      otherUnitCost: getValue(record, ['otherunitcost'], 31, row),
      otherCost: getValue(record, ['othercost'], 32, row),
      totalDirectCost: getValue(record, ['totaldirectcost', 'directcost'], 33, row),
      overhead: getValue(record, ['overhead', 'oh'], 34, row),
      profit: getValue(record, ['profit'], 35, row),
      totalCost: getValue(record, ['totalcost', 'total'], 36, row),
      alternateGroup: getValue(record, ['alternategroup', 'altgroup'], 37, row),
      alternateCode: getValue(record, ['alternatecode', 'altcode'], 38, row),
      alternateDescription: getValue(record, ['alternatedescription', 'altdesc'], 39, row),
      alternateIncluded: getValue(record, ['alternateincluded', 'altincluded'], 40, row),
      baseScope: getValue(record, ['basescope'], 41, row),
      phaseCode: getValue(record, ['phasecode', 'phase'], 42, row),
      buildingCode: getValue(record, ['buildingcode', 'building'], 43, row),
      floorLevel: getValue(record, ['floorlevel', 'floor'], 44, row),
      gridReference: getValue(record, ['gridreference', 'grid'], 45, row),
      specSection: getValue(record, ['specsection', 'spec'], 46, row),
      drawingReference: getValue(record, ['drawingreference', 'drawing'], 47, row),
      revisionNumber: getValue(record, ['revisionnumber', 'revno'], 48, row),
      revisionDate: getValue(record, ['revisiondate', 'revdate'], 49, row),
      approvedBy: getValue(record, ['approvedby'], 50, row),
      approvedDate: getValue(record, ['approveddate'], 51, row),
      sortOrder: getValue(record, ['sortorder', 'sort'], 52, row),
      notes: getValue(record, ['notes'], 53, row),
      status: getValue(record, ['status'], 54, row) || 'active',
    };

    if (scope.scopeCode) {
      scopes.push(scope);
    }
  }

  if (scopes.length > 0) {
    await saveScopes(projectId, scopes, author, `CSV import: ${scopes.length} scope entries`);
  }

  return { imported: scopes.length, scopes };
}
