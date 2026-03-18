/**
 * Construct Connect CSV import module — per-project import of construct-connect export data.
 * Stored in the 'estimates' IndexedDB store as immutable snapshots keyed by projectId.
 * Handles both 1-tier and 2-tier bid area structures.
 */

import {
  generateId,
  putRecord,
  getRecord,
  logAuditEvent,
} from './db.js';

/** CSV headers for 1-tier export. */
const CSV_HEADERS_1TIER = ['No.', 'Notes', 'Bid Area Tier 1', 'Takeoff Item', 'Result', 'UOM', 'Bid Total', 'Subtotal'];

/** CSV headers for 2-tier export. */
const CSV_HEADERS_2TIER = ['No.', 'Notes', 'Bid Area Tier 1', 'Bid Area Tier 2', 'Takeoff Item', 'Result', 'UOM', 'Bid Total', 'Subtotal'];

/** Column keys for 1-tier export. */
const CSV_COLUMNS_1TIER = ['no', 'notes', 'bidAreaTier1', 'takeoffItem', 'result', 'uom', 'bidTotal', 'subtotal'];

/** Column keys for 2-tier export. */
const CSV_COLUMNS_2TIER = ['no', 'notes', 'bidAreaTier1', 'bidAreaTier2', 'takeoffItem', 'result', 'uom', 'bidTotal', 'subtotal'];

/**
 * @typedef {Object} ConstructConnectRow
 * @property {string} id
 * @property {string} no
 * @property {string} notes
 * @property {string} bidAreaTier1
 * @property {string} bidAreaTier2
 * @property {string} takeoffItem
 * @property {string} result
 * @property {string} uom
 * @property {string} bidTotal
 * @property {string} subtotal
 */

/**
 * @typedef {Object} CCImportWarning
 * @property {number} row
 * @property {string} field
 * @property {string} message
 */

const ESTIMATES_STORE = 'estimates';

/** All construct connect columns (9 columns — 2-tier superset). */
export const CC_COLUMNS = [
  'no',
  'notes',
  'bidAreaTier1',
  'bidAreaTier2',
  'takeoffItem',
  'result',
  'uom',
  'bidTotal',
  'subtotal',
];

/** Key columns for default table view. */
export const CC_KEY_COLUMNS = [
  'no',
  'notes',
  'bidAreaTier1',
  'takeoffItem',
  'result',
  'uom',
  'bidTotal',
  'subtotal',
];

/** Display headers for construct connect columns. */
export const CC_HEADERS = {
  no: 'No.',
  notes: 'Notes',
  bidAreaTier1: 'Bid Area Tier 1',
  bidAreaTier2: 'Bid Area Tier 2',
  takeoffItem: 'Takeoff Item',
  result: 'Result',
  uom: 'UOM',
  bidTotal: 'Bid Total',
  subtotal: 'Subtotal',
};

/**
 * Get the construct connect record key for a project.
 * @param {string} projectId
 * @returns {string}
 */
function ccKey(projectId) {
  return `constructconnect_${projectId}`;
}

/**
 * Get all construct connect rows for a project.
 * @param {string} projectId
 * @returns {Promise<ConstructConnectRow[]>}
 */
export async function getConstructConnectData(projectId) {
  const record = await getRecord(ESTIMATES_STORE, ccKey(projectId));
  if (!record) return [];
  return /** @type {ConstructConnectRow[]} */ (record.data || []);
}

/**
 * Get the construct connect import metadata for a project.
 * @param {string} projectId
 * @returns {Promise<Record<string, any>|undefined>}
 */
export async function getConstructConnectMeta(projectId) {
  return getRecord(ESTIMATES_STORE, ccKey(projectId));
}

/**
 * Save all construct connect rows for a project (creates an immutable snapshot).
 * @param {string} projectId
 * @param {ConstructConnectRow[]} rows
 * @param {string} author
 * @param {string} changeSummary
 * @param {string} [sourceFilename]
 * @param {CCImportWarning[]} [warnings]
 * @param {boolean} [hasTier2]
 * @returns {Promise<Record<string, any>>}
 */
async function saveConstructConnectData(projectId, rows, author, changeSummary, sourceFilename, warnings, hasTier2) {
  const record = {
    id: ccKey(projectId),
    projectId,
    type: 'construct_connect',
    data: rows,
    version: generateId(),
    timestamp: new Date().toISOString(),
    author,
    changeSummary,
    sourceFilename: sourceFilename || null,
    warningCount: warnings ? warnings.length : 0,
    hasTier2: !!hasTier2,
  };
  const saved = await putRecord(ESTIMATES_STORE, record);
  await logAuditEvent(
    'import_construct_connect',
    'project',
    projectId,
    record.version,
    author,
    {
      changeSummary,
      sourceFilename: sourceFilename || null,
      rowCount: rows.length,
      warningCount: warnings ? warnings.length : 0,
      hasTier2: !!hasTier2,
    }
  );
  return saved;
}

/**
 * Detect whether the CSV has a Bid Area Tier 2 column.
 * @param {string[]} headers - normalized header names
 * @returns {boolean}
 */
function detectTier2(headers) {
  return headers.some((h) => h === 'bidareatier2');
}

/**
 * Validate a single construct connect row and return warnings.
 * @param {Record<string, string>} row
 * @param {number} rowNum - 1-based row number for reporting
 * @returns {CCImportWarning[]}
 */
function validateRow(row, rowNum) {
  /** @type {CCImportWarning[]} */
  const warnings = [];

  if (!row.no && row.no !== '0') {
    warnings.push({ row: rowNum, field: 'no', message: 'Missing required field: No.' });
  }
  if (!row.takeoffItem) {
    warnings.push({ row: rowNum, field: 'takeoffItem', message: 'Missing required field: Takeoff Item' });
  }
  if (!row.uom) {
    warnings.push({ row: rowNum, field: 'uom', message: 'Missing required field: UOM' });
  }

  // Numeric validation
  const numericFields = ['bidTotal', 'subtotal'];
  for (const field of numericFields) {
    const val = row[field];
    if (val && val !== '0' && isNaN(Number(val))) {
      warnings.push({ row: rowNum, field, message: `Non-numeric value for ${field}: "${val}"` });
    }
  }

  return warnings;
}

/**
 * Import construct connect data from a CSV string.
 * Auto-detects 1-tier vs 2-tier bid area structure.
 * @param {string} projectId
 * @param {string} csvString
 * @param {string} sourceFilename
 * @param {string} [author]
 * @returns {Promise<{ imported: number, warnings: CCImportWarning[], rows: ConstructConnectRow[], hasTier2: boolean }>}
 */
export async function importConstructConnectFromCSV(projectId, csvString, sourceFilename, author = 'system') {
  const { parseCSV } = await import('./cost-codes.js');
  const parsed = parseCSV(csvString);
  if (parsed.length < 2) {
    return { imported: 0, warnings: [], rows: [], hasTier2: false };
  }

  const headers = parsed[0].map((h) => h.toLowerCase().replace(/[\s_.-]+/g, ''));
  const hasTier2 = detectTier2(headers);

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

  // Column positions differ based on tier2 presence
  const tier2Offset = hasTier2 ? 1 : 0;

  /** @type {ConstructConnectRow[]} */
  const rows = [];
  /** @type {CCImportWarning[]} */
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
      no: getValue(record, ['no', 'no'], 0, csvRow),
      notes: getValue(record, ['notes'], 1, csvRow),
      bidAreaTier1: getValue(record, ['bidareatier1'], 2, csvRow),
      bidAreaTier2: hasTier2 ? getValue(record, ['bidareatier2'], 3, csvRow) : '',
      takeoffItem: getValue(record, ['takeoffitem'], 3 + tier2Offset, csvRow),
      result: getValue(record, ['result'], 4 + tier2Offset, csvRow),
      uom: getValue(record, ['uom'], 5 + tier2Offset, csvRow),
      bidTotal: getValue(record, ['bidtotal'], 6 + tier2Offset, csvRow),
      subtotal: getValue(record, ['subtotal'], 7 + tier2Offset, csvRow),
    };

    const rowWarnings = validateRow(mapped, r + 1);
    allWarnings.push(...rowWarnings);

    /** @type {ConstructConnectRow} */
    const ccRow = {
      id: generateId(),
      no: mapped.no,
      notes: mapped.notes,
      bidAreaTier1: mapped.bidAreaTier1,
      bidAreaTier2: mapped.bidAreaTier2,
      takeoffItem: mapped.takeoffItem,
      result: mapped.result,
      uom: mapped.uom,
      bidTotal: mapped.bidTotal,
      subtotal: mapped.subtotal,
    };

    rows.push(ccRow);
  }

  if (rows.length > 0) {
    await saveConstructConnectData(
      projectId,
      rows,
      author,
      `CSV import: ${rows.length} rows from ${sourceFilename}`,
      sourceFilename,
      allWarnings,
      hasTier2
    );
  }

  return { imported: rows.length, warnings: allWarnings, rows, hasTier2 };
}

/**
 * Escape a CSV field value per RFC 4180.
 * @param {string} value
 * @returns {string}
 */
function escapeCSVField(value) {
  if (value.includes('"') || value.includes(',') || value.includes('\n') || value.includes('\r')) {
    return '"' + value.replace(/"/g, '""') + '"';
  }
  return value;
}

/**
 * Export construct connect rows to a deterministic CSV string.
 * Handles both 1-tier and 2-tier structures based on the hasTier2 flag.
 * @param {ConstructConnectRow[]} rows
 * @param {boolean} hasTier2
 * @returns {string}
 */
export function constructConnectToCSV(rows, hasTier2) {
  const headers = hasTier2 ? CSV_HEADERS_2TIER : CSV_HEADERS_1TIER;
  const columns = hasTier2 ? CSV_COLUMNS_2TIER : CSV_COLUMNS_1TIER;
  const headerLine = headers.map(escapeCSVField).join(',');
  const dataLines = rows.map((row) => {
    const values = columns.map((col) => {
      const val = /** @type {Record<string, any>} */ (row)[col];
      return escapeCSVField(String(val ?? ''));
    });
    return values.join(',');
  });
  return headerLine + '\r\n' + dataLines.join('\r\n') + '\r\n';
}

/**
 * Compute a simple hash of a string for audit logging (deterministic).
 * @param {string} str
 * @returns {string}
 */
function simpleHash(str) {
  let hash = 0;
  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i);
    hash = ((hash << 5) - hash) + ch;
    hash |= 0;
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

/**
 * Export construct connect data as CSV file download and log an audit event.
 * @param {string} projectId
 * @param {string} [author]
 * @returns {Promise<{ rowCount: number, contentHash: string }>}
 */
export async function exportConstructConnectCSV(projectId, author = 'user') {
  const [rows, meta] = await Promise.all([
    getConstructConnectData(projectId),
    getConstructConnectMeta(projectId),
  ]);

  const hasTier2 = meta ? !!meta.hasTier2 : false;
  const csvString = constructConnectToCSV(rows, hasTier2);
  const contentHash = simpleHash(csvString);

  await logAuditEvent(
    'export_construct_connect',
    'project',
    projectId,
    meta ? meta.version : '',
    author,
    {
      format: 'construct_connect_csv',
      rowCount: rows.length,
      columnCount: hasTier2 ? CSV_COLUMNS_2TIER.length : CSV_COLUMNS_1TIER.length,
      contentHash,
      hasTier2,
    }
  );

  // Trigger browser download
  const blob = new Blob([csvString], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `construct-connect-export-${projectId.slice(0, 8)}.csv`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);

  return { rowCount: rows.length, contentHash };
}
