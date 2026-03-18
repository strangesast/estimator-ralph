/**
 * Cost code catalog — data model and CRUD.
 * Cost codes are stored as catalog versions (immutable snapshots).
 */

import {
  generateId,
  createCatalogVersion,
  getLatestCatalogVersion,
  logAuditEvent,
} from './db.js';

const CATALOG_TYPE = 'cost_codes';

/**
 * @typedef {Object} CostCode
 * @property {string} id
 * @property {string} code - e.g. '010-680'
 * @property {string} description
 * @property {string} division
 * @property {string} costType
 * @property {string} unit
 * @property {string} laborType
 * @property {string} equipmentType
 * @property {string} subcontractType
 * @property {string} materialType
 * @property {string} otherType
 * @property {string} notes
 * @property {string} status
 */

/**
 * Default column mapping for cost code CSV import.
 * @type {string[]}
 */
export const COST_CODE_COLUMNS = [
  'code',
  'description',
  'division',
  'costType',
  'unit',
  'laborType',
  'equipmentType',
  'subcontractType',
  'materialType',
  'otherType',
  'notes',
  'status',
];

/** Display headers for the columns.
 * @type {Record<string, string>}
 */
export const COST_CODE_HEADERS = {
  code: 'Code',
  description: 'Description',
  division: 'Division',
  costType: 'Cost Type',
  unit: 'Unit',
  laborType: 'Labor Type',
  equipmentType: 'Equipment Type',
  subcontractType: 'Subcontract Type',
  materialType: 'Material Type',
  otherType: 'Other Type',
  notes: 'Notes',
  status: 'Status',
};

/**
 * Get all cost codes from the latest catalog version.
 * @returns {Promise<CostCode[]>}
 */
export async function getCostCodes() {
  const version = await getLatestCatalogVersion(CATALOG_TYPE);
  if (!version) return [];
  return /** @type {CostCode[]} */ (version.data || []);
}

/**
 * Get a cost code by its code field.
 * @param {string} code
 * @returns {Promise<CostCode|undefined>}
 */
export async function getCostCodeByCode(code) {
  const codes = await getCostCodes();
  return codes.find((c) => c.code === code);
}

/**
 * Get the current catalog version info.
 * @returns {Promise<Record<string, any>|undefined>}
 */
export async function getCostCodeVersion() {
  return getLatestCatalogVersion(CATALOG_TYPE);
}

/**
 * Save a full set of cost codes as a new catalog version.
 * @param {CostCode[]} costCodes
 * @param {string} author
 * @param {string} changeSummary
 * @returns {Promise<Record<string, any>>}
 */
async function saveCostCodes(costCodes, author, changeSummary) {
  const version = await createCatalogVersion(CATALOG_TYPE, costCodes, author, changeSummary);
  await logAuditEvent('update_catalog', CATALOG_TYPE, version.id, version.versionId, author, { changeSummary });
  return version;
}

/**
 * Create a new cost code.
 * @param {Omit<CostCode, 'id'>} data
 * @param {string} [author]
 * @returns {Promise<CostCode>}
 */
export async function createCostCode(data, author = 'system') {
  const codes = await getCostCodes();
  /** @type {CostCode} */
  const newCode = { ...data, id: generateId() };
  codes.push(newCode);
  await saveCostCodes(codes, author, `Added cost code ${data.code}`);
  return newCode;
}

/**
 * Update an existing cost code by id.
 * @param {string} id
 * @param {Partial<CostCode>} updates
 * @param {string} [author]
 * @returns {Promise<CostCode|undefined>}
 */
export async function updateCostCode(id, updates, author = 'system') {
  const codes = await getCostCodes();
  const idx = codes.findIndex((c) => c.id === id);
  if (idx === -1) return undefined;
  codes[idx] = { ...codes[idx], ...updates };
  await saveCostCodes(codes, author, `Updated cost code ${codes[idx].code}`);
  return codes[idx];
}

/**
 * Delete a cost code by id.
 * @param {string} id
 * @param {string} [author]
 * @returns {Promise<boolean>}
 */
export async function deleteCostCode(id, author = 'system') {
  const codes = await getCostCodes();
  const idx = codes.findIndex((c) => c.id === id);
  if (idx === -1) return false;
  const removed = codes.splice(idx, 1)[0];
  await saveCostCodes(codes, author, `Deleted cost code ${removed.code}`);
  return true;
}

/**
 * Parse a CSV string handling quoted fields and commas within values.
 * @param {string} csvString
 * @returns {string[][]}
 */
export function parseCSV(csvString) {
  /** @type {string[][]} */
  const rows = [];
  const text = csvString.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  let i = 0;
  const len = text.length;

  while (i < len) {
    /** @type {string[]} */
    const row = [];
    while (i < len) {
      let value = '';
      if (text[i] === '"') {
        // Quoted field
        i++;
        while (i < len) {
          if (text[i] === '"') {
            if (i + 1 < len && text[i + 1] === '"') {
              value += '"';
              i += 2;
            } else {
              i++;
              break;
            }
          } else {
            value += text[i];
            i++;
          }
        }
      } else {
        // Unquoted field
        while (i < len && text[i] !== ',' && text[i] !== '\n') {
          value += text[i];
          i++;
        }
      }
      row.push(value.trim());
      if (i < len && text[i] === ',') {
        i++;
      } else {
        break;
      }
    }
    if (i < len && text[i] === '\n') {
      i++;
    }
    if (row.length > 0 && !(row.length === 1 && row[0] === '')) {
      rows.push(row);
    }
  }
  return rows;
}

/**
 * Import cost codes from a CSV string.
 * First row is treated as headers. Columns are mapped by position or header name.
 * @param {string} csvString
 * @param {string} [author]
 * @returns {Promise<{ imported: number, codes: CostCode[] }>}
 */
export async function importCostCodesFromCSV(csvString, author = 'system') {
  const rows = parseCSV(csvString);
  if (rows.length < 2) {
    return { imported: 0, codes: [] };
  }

  const headers = rows[0].map((h) => h.toLowerCase().replace(/[\s_-]+/g, ''));
  /** @type {CostCode[]} */
  const codes = [];

  for (let r = 1; r < rows.length; r++) {
    const row = rows[r];
    /** @type {Record<string, string>} */
    const record = {};
    for (let c = 0; c < row.length && c < headers.length; c++) {
      record[headers[c]] = row[c];
    }

    /** @type {CostCode} */
    const costCode = {
      id: generateId(),
      code: record['code'] || record['accountingcode'] || record['costcode'] || row[0] || '',
      description: record['description'] || record['desc'] || row[1] || '',
      division: record['division'] || record['div'] || row[2] || '',
      costType: record['costtype'] || record['type'] || row[3] || '',
      unit: record['unit'] || record['uom'] || row[4] || '',
      laborType: record['labortype'] || record['labor'] || row[5] || '',
      equipmentType: record['equipmenttype'] || record['equipment'] || row[6] || '',
      subcontractType: record['subcontracttype'] || record['subcontract'] || row[7] || '',
      materialType: record['materialtype'] || record['material'] || row[8] || '',
      otherType: record['othertype'] || record['other'] || row[9] || '',
      notes: record['notes'] || row[10] || '',
      status: record['status'] || row[11] || 'active',
    };

    if (costCode.code) {
      codes.push(costCode);
    }
  }

  if (codes.length > 0) {
    await saveCostCodes(codes, author, `CSV import: ${codes.length} cost codes`);
  }

  return { imported: codes.length, codes };
}
