/**
 * Item Cost CSV import module — per-project import of item-cost data.
 * Stored in the 'estimates' IndexedDB store as immutable snapshots keyed by projectId.
 */

import {
  generateId,
  putRecord,
  getRecord,
  logAuditEvent,
} from './db.js';

/**
 * @typedef {Object} ItemCostRow
 * @property {string} id
 * @property {string} scope
 * @property {string} areaDesignation1
 * @property {string} areaDesignation2
 * @property {string} areaDesignation3
 * @property {string} accountingCode
 * @property {string} itemName
 * @property {string} costType
 * @property {string} unitCost
 * @property {string} takeoffQuantity
 * @property {string} purchaseUnit
 * @property {string} extendedCost
 * @property {string} measuredQuantity
 * @property {string} takeoffUnit
 * @property {string} planName
 * @property {string} itemDescription
 * @property {string} takeoffName
 */

/**
 * @typedef {Object} ImportWarning
 * @property {number} row
 * @property {string} field
 * @property {string} message
 */

const ESTIMATES_STORE = 'estimates';

/** Valid unit types for purchase/takeoff units. */
const VALID_UNITS = [
  'SF', 'HR', 'EA', 'LF', 'CY', 'ROLL', 'GALLON', 'BUCKET',
  'TN', 'BAG', 'SAUSAGE', 'PCS', 'CASE', 'LS', 'BDFT',
];

/** All item cost columns (16 columns matching CSV). */
export const ITEM_COST_COLUMNS = [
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
  'planName',
  'itemDescription',
  'takeoffName',
];

/** Key columns for default table view. */
export const ITEM_COST_KEY_COLUMNS = [
  'scope',
  'areaDesignation1',
  'accountingCode',
  'itemName',
  'costType',
  'unitCost',
  'takeoffQuantity',
  'purchaseUnit',
  'extendedCost',
];

/** Display headers for item cost columns. */
export const ITEM_COST_HEADERS = {
  scope: 'Scope',
  areaDesignation1: 'Area Designation 1',
  areaDesignation2: 'Area Designation 2',
  areaDesignation3: 'Area Designation 3',
  accountingCode: 'Accounting Code',
  itemName: 'Item Name',
  costType: 'Cost Type',
  unitCost: 'Unit Cost',
  takeoffQuantity: 'Takeoff Quantity',
  purchaseUnit: 'Purchase Unit',
  extendedCost: 'Extended Cost',
  measuredQuantity: 'Measured Quantity',
  takeoffUnit: 'Takeoff Unit',
  planName: 'Plan Name',
  itemDescription: 'Item Description',
  takeoffName: 'Takeoff Name',
};

/**
 * Get the item cost record key for a project.
 * @param {string} projectId
 * @returns {string}
 */
function itemCostKey(projectId) {
  return `itemcost_${projectId}`;
}

/**
 * Get all item cost rows for a project.
 * @param {string} projectId
 * @returns {Promise<ItemCostRow[]>}
 */
export async function getItemCosts(projectId) {
  const record = await getRecord(ESTIMATES_STORE, itemCostKey(projectId));
  if (!record) return [];
  return /** @type {ItemCostRow[]} */ (record.data || []);
}

/**
 * Get the item cost import metadata for a project.
 * @param {string} projectId
 * @returns {Promise<Record<string, any>|undefined>}
 */
export async function getItemCostMeta(projectId) {
  return getRecord(ESTIMATES_STORE, itemCostKey(projectId));
}

/**
 * Save all item cost rows for a project (creates an immutable snapshot).
 * @param {string} projectId
 * @param {ItemCostRow[]} rows
 * @param {string} author
 * @param {string} changeSummary
 * @param {string} [sourceFilename]
 * @param {ImportWarning[]} [warnings]
 * @returns {Promise<Record<string, any>>}
 */
async function saveItemCosts(projectId, rows, author, changeSummary, sourceFilename, warnings) {
  const record = {
    id: itemCostKey(projectId),
    projectId,
    type: 'item_cost',
    data: rows,
    version: generateId(),
    timestamp: new Date().toISOString(),
    author,
    changeSummary,
    sourceFilename: sourceFilename || null,
    warningCount: warnings ? warnings.length : 0,
  };
  const saved = await putRecord(ESTIMATES_STORE, record);
  await logAuditEvent(
    'import_item_cost',
    'project',
    projectId,
    record.version,
    author,
    {
      changeSummary,
      sourceFilename: sourceFilename || null,
      rowCount: rows.length,
      warningCount: warnings ? warnings.length : 0,
    }
  );
  return saved;
}

/**
 * Validate a single item cost row and return warnings.
 * @param {Record<string, string>} row
 * @param {number} rowNum - 1-based row number for reporting
 * @returns {ImportWarning[]}
 */
function validateRow(row, rowNum) {
  /** @type {ImportWarning[]} */
  const warnings = [];

  // Required fields
  if (!row.scope) {
    warnings.push({ row: rowNum, field: 'scope', message: 'Missing required field: Scope' });
  }
  if (!row.accountingCode) {
    warnings.push({ row: rowNum, field: 'accountingCode', message: 'Missing required field: Accounting Code' });
  }
  if (!row.itemName) {
    warnings.push({ row: rowNum, field: 'itemName', message: 'Missing required field: Item Name' });
  }
  if (!row.costType) {
    warnings.push({ row: rowNum, field: 'costType', message: 'Missing required field: Cost Type' });
  }

  // Numeric validation
  const numericFields = ['unitCost', 'takeoffQuantity', 'extendedCost', 'measuredQuantity'];
  for (const field of numericFields) {
    const val = row[field];
    if (val && val !== '0' && isNaN(Number(val))) {
      warnings.push({ row: rowNum, field, message: `Non-numeric value for ${field}: "${val}"` });
    }
  }

  // Unit validation
  const purchaseUnit = (row.purchaseUnit || '').toUpperCase().trim();
  if (purchaseUnit && !VALID_UNITS.includes(purchaseUnit)) {
    warnings.push({ row: rowNum, field: 'purchaseUnit', message: `Invalid purchase unit: "${row.purchaseUnit}"` });
  }
  const takeoffUnit = (row.takeoffUnit || '').toUpperCase().trim();
  if (takeoffUnit && takeoffUnit !== '0' && !VALID_UNITS.includes(takeoffUnit)) {
    warnings.push({ row: rowNum, field: 'takeoffUnit', message: `Invalid takeoff unit: "${row.takeoffUnit}"` });
  }

  return warnings;
}

/**
 * Import item cost data from a CSV string.
 * @param {string} projectId
 * @param {string} csvString
 * @param {string} sourceFilename
 * @param {string} [author]
 * @returns {Promise<{ imported: number, warnings: ImportWarning[], rows: ItemCostRow[] }>}
 */
export async function importItemCostsFromCSV(projectId, csvString, sourceFilename, author = 'system') {
  const { parseCSV } = await import('./cost-codes.js');
  const parsed = parseCSV(csvString);
  if (parsed.length < 2) {
    return { imported: 0, warnings: [], rows: [] };
  }

  const headers = parsed[0].map((h) => h.toLowerCase().replace(/[\s_-]+/g, ''));

  /**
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

  /** @type {ItemCostRow[]} */
  const rows = [];
  /** @type {ImportWarning[]} */
  const allWarnings = [];

  for (let r = 1; r < parsed.length; r++) {
    const csvRow = parsed[r];
    // Skip empty rows
    if (csvRow.length === 0 || (csvRow.length === 1 && csvRow[0].trim() === '')) continue;

    /** @type {Record<string, string>} */
    const record = {};
    for (let c = 0; c < csvRow.length && c < headers.length; c++) {
      record[headers[c]] = csvRow[c];
    }

    /** @type {Record<string, string>} */
    const mapped = {
      scope: getValue(record, ['scope'], 0, csvRow),
      areaDesignation1: getValue(record, ['areadesignation1', 'area1'], 1, csvRow),
      areaDesignation2: getValue(record, ['areadesignation2', 'area2'], 2, csvRow),
      areaDesignation3: getValue(record, ['areadesignation3', 'area3'], 3, csvRow),
      accountingCode: getValue(record, ['accountingcode', 'acctcode'], 4, csvRow),
      itemName: getValue(record, ['itemname', 'item'], 5, csvRow),
      costType: getValue(record, ['costtype', 'type'], 6, csvRow),
      unitCost: getValue(record, ['unitcost'], 7, csvRow),
      takeoffQuantity: getValue(record, ['takeoffquantity', 'takeoffqty'], 8, csvRow),
      purchaseUnit: getValue(record, ['purchaseunit'], 9, csvRow),
      extendedCost: getValue(record, ['extendedcost', 'extcost'], 10, csvRow),
      measuredQuantity: getValue(record, ['measuredquantity', 'measuredqty'], 11, csvRow),
      takeoffUnit: getValue(record, ['takeoffunit'], 12, csvRow),
      planName: getValue(record, ['planname', 'plan'], 13, csvRow),
      itemDescription: getValue(record, ['itemdescription', 'description', 'desc'], 14, csvRow),
      takeoffName: getValue(record, ['takeoffname', 'takeoff'], 15, csvRow),
    };

    const rowWarnings = validateRow(mapped, r + 1);
    allWarnings.push(...rowWarnings);

    /** @type {ItemCostRow} */
    const itemCostRow = {
      id: generateId(),
      scope: mapped.scope,
      areaDesignation1: mapped.areaDesignation1,
      areaDesignation2: mapped.areaDesignation2,
      areaDesignation3: mapped.areaDesignation3,
      accountingCode: mapped.accountingCode,
      itemName: mapped.itemName,
      costType: mapped.costType,
      unitCost: mapped.unitCost,
      takeoffQuantity: mapped.takeoffQuantity,
      purchaseUnit: mapped.purchaseUnit,
      extendedCost: mapped.extendedCost,
      measuredQuantity: mapped.measuredQuantity,
      takeoffUnit: mapped.takeoffUnit,
      planName: mapped.planName,
      itemDescription: mapped.itemDescription,
      takeoffName: mapped.takeoffName,
    };

    rows.push(itemCostRow);
  }

  if (rows.length > 0) {
    await saveItemCosts(
      projectId,
      rows,
      author,
      `CSV import: ${rows.length} rows from ${sourceFilename}`,
      sourceFilename,
      allWarnings
    );
  }

  return { imported: rows.length, warnings: allWarnings, rows };
}
