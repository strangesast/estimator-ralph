/**
 * Wage calculator catalog — data model, CRUD, and burden calculation.
 * Wage entries are stored as catalog versions (immutable snapshots).
 * Schema: 26 columns matching the Excel 'Wage Calculator' sheet.
 */

import {
  generateId,
  createCatalogVersion,
  getLatestCatalogVersion,
  logAuditEvent,
} from './db.js';
import { parseCSV } from './cost-codes.js';

const CATALOG_TYPE = 'wage_data';

/**
 * All 26 columns for the wage calculator schema.
 * @type {string[]}
 */
export const WAGE_COLUMNS = [
  // Identification (1-4)
  'tradeCode',
  'tradeDescription',
  'classification',
  'division',
  // Base rate (5-6)
  'baseRate',
  'rateUnit',
  // Burden components (7-20)
  'fica',
  'futa',
  'suta',
  'workersComp',
  'generalLiability',
  'healthWelfare',
  'pension',
  'training',
  'vacation',
  'annuity',
  'otherBurden1',
  'otherBurden1Label',
  'otherBurden2',
  'otherBurden2Label',
  // Calculated / summary (21-24)
  'totalBurden',
  'burdenedRate',
  'overtimeMultiplier',
  'overtimeRate',
  // Status (25-26)
  'notes',
  'status',
];

/**
 * Key columns shown by default in the table view.
 * @type {string[]}
 */
export const WAGE_KEY_COLUMNS = [
  'tradeCode',
  'tradeDescription',
  'classification',
  'baseRate',
  'totalBurden',
  'burdenedRate',
  'status',
];

/**
 * Burden component column keys (summed to compute totalBurden).
 * @type {string[]}
 */
export const BURDEN_COLUMNS = [
  'fica',
  'futa',
  'suta',
  'workersComp',
  'generalLiability',
  'healthWelfare',
  'pension',
  'training',
  'vacation',
  'annuity',
  'otherBurden1',
  'otherBurden2',
];

/**
 * Display headers for columns.
 * @type {Record<string, string>}
 */
export const WAGE_HEADERS = {
  tradeCode: 'Trade Code',
  tradeDescription: 'Trade Description',
  classification: 'Classification',
  division: 'Division',
  baseRate: 'Base Rate',
  rateUnit: 'Rate Unit',
  fica: 'FICA',
  futa: 'FUTA',
  suta: 'SUTA',
  workersComp: "Workers' Comp",
  generalLiability: 'General Liability',
  healthWelfare: 'Health & Welfare',
  pension: 'Pension',
  training: 'Training',
  vacation: 'Vacation',
  annuity: 'Annuity',
  otherBurden1: 'Other Burden 1',
  otherBurden1Label: 'Other Burden 1 Label',
  otherBurden2: 'Other Burden 2',
  otherBurden2Label: 'Other Burden 2 Label',
  totalBurden: 'Total Burden',
  burdenedRate: 'Burdened Rate',
  overtimeMultiplier: 'OT Multiplier',
  overtimeRate: 'OT Rate',
  notes: 'Notes',
  status: 'Status',
};

/**
 * @typedef {Object} WageEntry
 * @property {string} id
 * @property {string} tradeCode
 * @property {string} tradeDescription
 * @property {string} classification
 * @property {string} division
 * @property {string} baseRate
 * @property {string} rateUnit
 * @property {string} fica
 * @property {string} futa
 * @property {string} suta
 * @property {string} workersComp
 * @property {string} generalLiability
 * @property {string} healthWelfare
 * @property {string} pension
 * @property {string} training
 * @property {string} vacation
 * @property {string} annuity
 * @property {string} otherBurden1
 * @property {string} otherBurden1Label
 * @property {string} otherBurden2
 * @property {string} otherBurden2Label
 * @property {string} totalBurden
 * @property {string} burdenedRate
 * @property {string} overtimeMultiplier
 * @property {string} overtimeRate
 * @property {string} notes
 * @property {string} status
 */

/**
 * Parse a numeric string, returning 0 for non-numeric values.
 * @param {string} val
 * @returns {number}
 */
function num(val) {
  const n = parseFloat(val);
  return isNaN(n) ? 0 : n;
}

/**
 * Compute totalBurden and burdenedRate for a wage entry.
 * burdenedRate = baseRate + sum of all burden components.
 * overtimeRate = burdenedRate * overtimeMultiplier (default 1.5).
 * @param {WageEntry} entry
 * @returns {WageEntry}
 */
export function computeBurdenedRate(entry) {
  const base = num(entry.baseRate);
  let totalBurden = 0;
  for (const col of BURDEN_COLUMNS) {
    totalBurden += num(/** @type {Record<string, any>} */ (entry)[col]);
  }
  const burdened = base + totalBurden;
  const otMult = num(entry.overtimeMultiplier) || 1.5;
  const otRate = burdened * otMult;
  return {
    ...entry,
    totalBurden: totalBurden.toFixed(2),
    burdenedRate: burdened.toFixed(2),
    overtimeMultiplier: otMult.toString(),
    overtimeRate: otRate.toFixed(2),
  };
}

/**
 * Get all wage entries from the latest catalog version.
 * @returns {Promise<WageEntry[]>}
 */
export async function getWageEntries() {
  const version = await getLatestCatalogVersion(CATALOG_TYPE);
  if (!version) return [];
  return /** @type {WageEntry[]} */ (version.data || []);
}

/**
 * Get a wage entry by its trade code.
 * @param {string} tradeCode
 * @returns {Promise<WageEntry|undefined>}
 */
export async function getWageEntryByCode(tradeCode) {
  const entries = await getWageEntries();
  return entries.find((e) => e.tradeCode === tradeCode);
}

/**
 * Get the current catalog version info.
 * @returns {Promise<Record<string, any>|undefined>}
 */
export async function getWageVersion() {
  return getLatestCatalogVersion(CATALOG_TYPE);
}

/**
 * Save a full set of wage entries as a new catalog version.
 * @param {WageEntry[]} entries
 * @param {string} author
 * @param {string} changeSummary
 * @returns {Promise<Record<string, any>>}
 */
async function saveWageEntries(entries, author, changeSummary) {
  const version = await createCatalogVersion(CATALOG_TYPE, entries, author, changeSummary);
  await logAuditEvent('update_catalog', CATALOG_TYPE, version.id, version.versionId, author, { changeSummary });
  return version;
}

/**
 * Create a new wage entry.
 * @param {Omit<WageEntry, 'id'>} data
 * @param {string} [author]
 * @returns {Promise<WageEntry>}
 */
export async function createWageEntry(data, author = 'system') {
  const entries = await getWageEntries();
  /** @type {WageEntry} */
  const newEntry = computeBurdenedRate({ ...data, id: generateId() });
  entries.push(newEntry);
  await saveWageEntries(entries, author, `Added wage entry ${data.tradeCode}`);
  return newEntry;
}

/**
 * Update an existing wage entry by id.
 * @param {string} id
 * @param {Partial<WageEntry>} updates
 * @param {string} [author]
 * @returns {Promise<WageEntry|undefined>}
 */
export async function updateWageEntry(id, updates, author = 'system') {
  const entries = await getWageEntries();
  const idx = entries.findIndex((e) => e.id === id);
  if (idx === -1) return undefined;
  entries[idx] = computeBurdenedRate({ ...entries[idx], ...updates });
  await saveWageEntries(entries, author, `Updated wage entry ${entries[idx].tradeCode}`);
  return entries[idx];
}

/**
 * Delete a wage entry by id.
 * @param {string} id
 * @param {string} [author]
 * @returns {Promise<boolean>}
 */
export async function deleteWageEntry(id, author = 'system') {
  const entries = await getWageEntries();
  const idx = entries.findIndex((e) => e.id === id);
  if (idx === -1) return false;
  const removed = entries.splice(idx, 1)[0];
  await saveWageEntries(entries, author, `Deleted wage entry ${removed.tradeCode}`);
  return true;
}

/**
 * Import wage data from a CSV string.
 * First row is treated as headers. Columns are mapped by header name or position.
 * Computed fields (totalBurden, burdenedRate, overtimeRate) are recalculated on import.
 * @param {string} csvString
 * @param {string} [author]
 * @returns {Promise<{ imported: number, entries: WageEntry[] }>}
 */
export async function importWageDataFromCSV(csvString, author = 'system') {
  const rows = parseCSV(csvString);
  if (rows.length < 2) {
    return { imported: 0, entries: [] };
  }

  const headers = rows[0].map((h) => h.toLowerCase().replace(/[\s_-]+/g, ''));

  /** @type {Record<string, number>} */
  const headerIndex = {};
  for (let i = 0; i < headers.length; i++) {
    headerIndex[headers[i]] = i;
  }

  /**
   * @param {string[]} row
   * @param {string[]} aliases
   * @param {number} fallbackIdx
   * @returns {string}
   */
  function getValue(row, aliases, fallbackIdx) {
    for (const alias of aliases) {
      const idx = headerIndex[alias];
      if (idx !== undefined && idx < row.length) {
        return row[idx];
      }
    }
    if (fallbackIdx < row.length) {
      return row[fallbackIdx];
    }
    return '';
  }

  /** @type {WageEntry[]} */
  const entries = [];

  for (let r = 1; r < rows.length; r++) {
    const row = rows[r];

    /** @type {WageEntry} */
    const entry = computeBurdenedRate({
      id: generateId(),
      tradeCode: getValue(row, ['tradecode', 'code', 'trade'], 0),
      tradeDescription: getValue(row, ['tradedescription', 'description', 'desc', 'trade'], 1),
      classification: getValue(row, ['classification', 'class'], 2),
      division: getValue(row, ['division', 'div'], 3),
      baseRate: getValue(row, ['baserate', 'base', 'rate', 'wagerate', 'basewage'], 4),
      rateUnit: getValue(row, ['rateunit', 'unit', 'uom'], 5),
      fica: getValue(row, ['fica', 'socialsecurity'], 6),
      futa: getValue(row, ['futa', 'federalunemployment'], 7),
      suta: getValue(row, ['suta', 'stateunemployment'], 8),
      workersComp: getValue(row, ['workerscomp', 'wc', 'workerscompensation'], 9),
      generalLiability: getValue(row, ['generalliability', 'gl', 'liability'], 10),
      healthWelfare: getValue(row, ['healthwelfare', 'hw', 'health', 'healthandwelfare'], 11),
      pension: getValue(row, ['pension', 'retirement'], 12),
      training: getValue(row, ['training'], 13),
      vacation: getValue(row, ['vacation', 'pto'], 14),
      annuity: getValue(row, ['annuity'], 15),
      otherBurden1: getValue(row, ['otherburden1', 'other1'], 16),
      otherBurden1Label: getValue(row, ['otherburden1label', 'other1label'], 17),
      otherBurden2: getValue(row, ['otherburden2', 'other2'], 18),
      otherBurden2Label: getValue(row, ['otherburden2label', 'other2label'], 19),
      totalBurden: '0',
      burdenedRate: '0',
      overtimeMultiplier: getValue(row, ['overtimemultiplier', 'otmultiplier', 'otmult'], 22) || '1.5',
      overtimeRate: '0',
      notes: getValue(row, ['notes'], 24),
      status: getValue(row, ['status'], 25) || 'active',
    });

    if (entry.tradeCode) {
      entries.push(entry);
    }
  }

  if (entries.length > 0) {
    await saveWageEntries(entries, author, `CSV import: ${entries.length} wage entries`);
  }

  return { imported: entries.length, entries };
}

/**
 * Get a breakdown of how a burdened rate is computed for a given wage entry.
 * @param {WageEntry} entry
 * @returns {{ label: string, value: number }[]}
 */
export function getBurdenBreakdown(entry) {
  /** @type {{ label: string, value: number }[]} */
  const breakdown = [{ label: 'Base Rate', value: num(entry.baseRate) }];

  const burdenItems = [
    { col: 'fica', label: 'FICA' },
    { col: 'futa', label: 'FUTA' },
    { col: 'suta', label: 'SUTA' },
    { col: 'workersComp', label: "Workers' Comp" },
    { col: 'generalLiability', label: 'General Liability' },
    { col: 'healthWelfare', label: 'Health & Welfare' },
    { col: 'pension', label: 'Pension' },
    { col: 'training', label: 'Training' },
    { col: 'vacation', label: 'Vacation' },
    { col: 'annuity', label: 'Annuity' },
    { col: 'otherBurden1', label: entry.otherBurden1Label || 'Other Burden 1' },
    { col: 'otherBurden2', label: entry.otherBurden2Label || 'Other Burden 2' },
  ];

  for (const item of burdenItems) {
    const val = num(/** @type {Record<string, any>} */ (entry)[item.col]);
    if (val !== 0) {
      breakdown.push({ label: item.label, value: val });
    }
  }

  return breakdown;
}
