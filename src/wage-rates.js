/**
 * Wage Rate Catalog module for ExcelEstimates.
 * Schema, CSV import, sample data, burden calculation via engine, and UI
 * with expandable per-row burden breakdowns.
 */

import { el, pageHeader, emptyState, formatCurrency } from './ui.js';
import {
  STORES,
  getAllRecords,
  putRecord,
  deleteRecord,
  createCatalogVersion,
  logAuditEvent,
} from './db.js';
import { evaluateAll } from './engine.js';

// ===== Schema / Types =====

/**
 * @typedef {Object} WageRate
 * @property {string} id
 * @property {string} trade - e.g. 'Carpenter', 'Electrician'
 * @property {string} classification - e.g. 'Journeyman', 'Foreman', 'Apprentice'
 * @property {number} base_rate - hourly base rate ($)
 * @property {number} fica_rate - FICA % (e.g. 7.65)
 * @property {number} futa_rate - FUTA % (e.g. 0.6)
 * @property {number} suta_rate - SUTA % (e.g. 3.1)
 * @property {number} workers_comp_rate - Workers' Comp % (e.g. 8.5)
 * @property {number} health_insurance - Health insurance $/hr (flat)
 * @property {number} pension_rate - Pension % (e.g. 5.0)
 * @property {number} training_rate - Training/apprenticeship % (e.g. 0.5)
 * @property {number} burdened_rate - Computed total burdened hourly rate
 * @property {string} [division] - e.g. 'FL', 'TX'
 * @property {string} [union_local] - e.g. 'Local 555'
 * @property {string} createdAt
 * @property {string} updatedAt
 */

// ===== Burden Component Descriptions =====

/** @type {Record<string, string>} */
const BURDEN_INFO = {
  fica_rate: 'FICA: Federal Insurance Contributions Act — employer\'s share of Social Security and Medicare taxes, currently 7.65% of gross wages.',
  futa_rate: 'FUTA: Federal Unemployment Tax Act — federal unemployment insurance tax, typically 0.6% after state credit on first $7,000 of wages.',
  suta_rate: 'SUTA: State Unemployment Tax Act — state unemployment insurance tax, rate varies by state and employer experience rating.',
  workers_comp_rate: 'Workers\' Comp: Workers\' Compensation Insurance — employer-paid insurance for work-related injuries, rate varies by trade risk classification.',
  health_insurance: 'Health Insurance: Employer-contributed health/medical insurance cost per hour worked. Typically a flat dollar amount rather than a percentage.',
  pension_rate: 'Pension: Employer contribution to retirement/pension fund or 401(k) match, expressed as a percentage of base wages.',
  training_rate: 'Training: Apprenticeship and training fund contribution, often mandated by union agreements, expressed as a percentage of base wages.',
};

// ===== Burden Calculation via Engine =====

/**
 * Build FormulaDef array for burden calculation and evaluate using the engine.
 * Returns the full result including per-component explanations.
 * @param {WageRate} wage
 * @returns {import('./engine.js').EvaluateAllResult}
 */
export function computeBurden(wage) {
  /** @type {import('./engine.js').FormulaDef[]} */
  const formulas = [
    { name: 'BaseRate', expression: 'BaseRate', classification: 'input', human_description: 'Base Rate', unit_of_measure: '$/hr', default_value: wage.base_rate },
    { name: 'FICARate', expression: 'FICARate', classification: 'input', human_description: 'FICA Rate', unit_of_measure: '%', default_value: wage.fica_rate, is_percent: true },
    { name: 'FUTARate', expression: 'FUTARate', classification: 'input', human_description: 'FUTA Rate', unit_of_measure: '%', default_value: wage.futa_rate, is_percent: true },
    { name: 'SUTARate', expression: 'SUTARate', classification: 'input', human_description: 'SUTA Rate', unit_of_measure: '%', default_value: wage.suta_rate, is_percent: true },
    { name: 'WorkersCompRate', expression: 'WorkersCompRate', classification: 'input', human_description: 'Workers\' Comp Rate', unit_of_measure: '%', default_value: wage.workers_comp_rate, is_percent: true },
    { name: 'HealthInsurance', expression: 'HealthInsurance', classification: 'input', human_description: 'Health Insurance', unit_of_measure: '$/hr', default_value: wage.health_insurance },
    { name: 'PensionRate', expression: 'PensionRate', classification: 'input', human_description: 'Pension Rate', unit_of_measure: '%', default_value: wage.pension_rate, is_percent: true },
    { name: 'TrainingRate', expression: 'TrainingRate', classification: 'input', human_description: 'Training Rate', unit_of_measure: '%', default_value: wage.training_rate, is_percent: true },
    // Intermediate: each burden component dollar amount
    { name: 'FICA', expression: 'BaseRate * FICARate', classification: 'intermediate', human_description: 'FICA', unit_of_measure: '$/hr' },
    { name: 'FUTA', expression: 'BaseRate * FUTARate', classification: 'intermediate', human_description: 'FUTA', unit_of_measure: '$/hr' },
    { name: 'SUTA', expression: 'BaseRate * SUTARate', classification: 'intermediate', human_description: 'SUTA', unit_of_measure: '$/hr' },
    { name: 'WorkersComp', expression: 'BaseRate * WorkersCompRate', classification: 'intermediate', human_description: 'Workers\' Comp', unit_of_measure: '$/hr' },
    { name: 'Pension', expression: 'BaseRate * PensionRate', classification: 'intermediate', human_description: 'Pension', unit_of_measure: '$/hr' },
    { name: 'Training', expression: 'BaseRate * TrainingRate', classification: 'intermediate', human_description: 'Training', unit_of_measure: '$/hr' },
    // Output: total burden and burdened rate
    { name: 'TotalBurden', expression: 'FICA + FUTA + SUTA + WorkersComp + HealthInsurance + Pension + Training', classification: 'intermediate', human_description: 'Total Burden', unit_of_measure: '$/hr' },
    { name: 'BurdenedRate', expression: 'BaseRate + TotalBurden', classification: 'output', human_description: 'Burdened Rate', unit_of_measure: '$/hr' },
  ];

  /** @type {Record<string, number>} */
  const inputValues = {
    BaseRate: wage.base_rate,
    FICARate: wage.fica_rate,
    FUTARate: wage.futa_rate,
    SUTARate: wage.suta_rate,
    WorkersCompRate: wage.workers_comp_rate,
    HealthInsurance: wage.health_insurance,
    PensionRate: wage.pension_rate,
    TrainingRate: wage.training_rate,
  };

  return evaluateAll(formulas, inputValues);
}

/**
 * Compute the burdened rate number for a wage record.
 * @param {WageRate} wage
 * @returns {number}
 */
export function computeBurdenedRate(wage) {
  const result = computeBurden(wage);
  return result.values['BurdenedRate'];
}

// ===== CSV Import =====

/**
 * Parse a CSV string into an array of string arrays.
 * @param {string} csvString
 * @returns {string[][]}
 */
function parseCSV(csvString) {
  /** @type {string[][]} */
  const rows = [];
  let i = 0;
  const len = csvString.length;

  while (i < len) {
    /** @type {string[]} */
    const row = [];
    while (i < len) {
      if (csvString[i] === '"') {
        i++;
        let field = '';
        while (i < len) {
          if (csvString[i] === '"') {
            if (i + 1 < len && csvString[i + 1] === '"') {
              field += '"';
              i += 2;
            } else {
              i++;
              break;
            }
          } else {
            field += csvString[i];
            i++;
          }
        }
        row.push(field);
      } else {
        let field = '';
        while (i < len && csvString[i] !== ',' && csvString[i] !== '\n' && csvString[i] !== '\r') {
          field += csvString[i];
          i++;
        }
        row.push(field.trim());
      }
      if (i < len && csvString[i] === ',') {
        i++;
      } else {
        break;
      }
    }
    if (i < len && csvString[i] === '\r') i++;
    if (i < len && csvString[i] === '\n') i++;
    if (row.length > 0 && !(row.length === 1 && row[0] === '')) {
      rows.push(row);
    }
  }
  return rows;
}

/**
 * Normalize a header string for flexible matching.
 * @param {string} h
 * @returns {string}
 */
function normalizeHeader(h) {
  return h.toLowerCase().replace(/[^a-z0-9]/g, '');
}

/**
 * Parse a numeric value from a CSV cell, stripping $, commas, %.
 * @param {string|undefined} raw
 * @param {number} fallback
 * @returns {number}
 */
function parseNumber(raw, fallback) {
  if (!raw) return fallback;
  const cleaned = raw.replace(/[$,%]/g, '').replace(/,/g, '').trim();
  const n = Number(cleaned);
  return isFinite(n) ? n : fallback;
}

/**
 * Import wage rates from CSV text. Replaces all existing records.
 * @param {string} csvText
 * @returns {Promise<number>} Number of records imported
 */
export async function importFromCSV(csvText) {
  const rows = parseCSV(csvText);
  if (rows.length < 2) throw new Error('CSV must have a header row and at least one data row.');

  const headers = rows[0].map(normalizeHeader);

  /** @type {Record<string, number>} */
  const colMap = {};
  const mapping = [
    { keys: ['trade'], col: 'trade' },
    { keys: ['classification', 'class'], col: 'classification' },
    { keys: ['baserate', 'base', 'hourlyrate', 'rate'], col: 'base_rate' },
    { keys: ['fica', 'ficarate'], col: 'fica_rate' },
    { keys: ['futa', 'futarate'], col: 'futa_rate' },
    { keys: ['suta', 'sutarate'], col: 'suta_rate' },
    { keys: ['workerscomp', 'workerscomprate', 'wc', 'wcrate'], col: 'workers_comp_rate' },
    { keys: ['healthinsurance', 'health', 'medical'], col: 'health_insurance' },
    { keys: ['pension', 'pensionrate', '401k'], col: 'pension_rate' },
    { keys: ['training', 'trainingrate', 'apprenticeship'], col: 'training_rate' },
    { keys: ['division', 'div', 'state'], col: 'division' },
    { keys: ['unionlocal', 'union', 'local'], col: 'union_local' },
  ];

  for (const m of mapping) {
    for (let ci = 0; ci < headers.length; ci++) {
      if (m.keys.includes(headers[ci])) {
        colMap[m.col] = ci;
        break;
      }
    }
  }

  if (!('trade' in colMap) || !('base_rate' in colMap)) {
    throw new Error('CSV must have at least "trade" and "base_rate" (or "rate") columns.');
  }

  // Clear existing
  const existing = await getAllRecords(STORES.wageRates);
  for (const rec of existing) {
    await deleteRecord(STORES.wageRates, rec.id);
  }

  let count = 0;
  for (let r = 1; r < rows.length; r++) {
    const row = rows[r];
    const trade = (row[colMap['trade']] || '').trim();
    if (!trade) continue;

    /** @type {Record<string, any>} */
    const wage = {
      trade,
      classification: colMap['classification'] !== undefined ? (row[colMap['classification']] || '').trim() : '',
      base_rate: parseNumber(row[colMap['base_rate']], 0),
      fica_rate: colMap['fica_rate'] !== undefined ? parseNumber(row[colMap['fica_rate']], 7.65) : 7.65,
      futa_rate: colMap['futa_rate'] !== undefined ? parseNumber(row[colMap['futa_rate']], 0.6) : 0.6,
      suta_rate: colMap['suta_rate'] !== undefined ? parseNumber(row[colMap['suta_rate']], 3.1) : 3.1,
      workers_comp_rate: colMap['workers_comp_rate'] !== undefined ? parseNumber(row[colMap['workers_comp_rate']], 8.0) : 8.0,
      health_insurance: colMap['health_insurance'] !== undefined ? parseNumber(row[colMap['health_insurance']], 6.5) : 6.5,
      pension_rate: colMap['pension_rate'] !== undefined ? parseNumber(row[colMap['pension_rate']], 5.0) : 5.0,
      training_rate: colMap['training_rate'] !== undefined ? parseNumber(row[colMap['training_rate']], 0.5) : 0.5,
    };
    if (colMap['division'] !== undefined) wage.division = (row[colMap['division']] || '').trim();
    if (colMap['union_local'] !== undefined) wage.union_local = (row[colMap['union_local']] || '').trim();

    wage.burdened_rate = computeBurdenedRate(/** @type {WageRate} */ (wage));
    await putRecord(STORES.wageRates, wage);
    count++;
  }

  const all = await getAllRecords(STORES.wageRates);
  await createCatalogVersion('wageRates', all, 'csv-import', `Imported ${count} wage rates from CSV`);
  await logAuditEvent('imported', 'wageRates', '', null, 'system', { count });
  return count;
}

// ===== Sample Data =====

/**
 * @typedef {Object} SampleWageEntry
 * @property {string} trade
 * @property {string} classification
 * @property {number} base_rate
 * @property {number} fica_rate
 * @property {number} futa_rate
 * @property {number} suta_rate
 * @property {number} workers_comp_rate
 * @property {number} health_insurance
 * @property {number} pension_rate
 * @property {number} training_rate
 * @property {string} [division]
 * @property {string} [union_local]
 */

/** @type {SampleWageEntry[]} */
const SAMPLE_WAGE_RATES = buildSampleWageRates();

/** @returns {SampleWageEntry[]} */
function buildSampleWageRates() {
  /** @type {SampleWageEntry[]} */
  const entries = [];

  // Trade definitions with base rates and typical burden profiles
  const trades = [
    { trade: 'Carpenter', rates: [34.25, 30.50, 22.75, 38.00, 42.50], wc: 10.2 },
    { trade: 'Electrician', rates: [38.50, 34.00, 26.00, 42.00, 46.75], wc: 5.8 },
    { trade: 'Plumber', rates: [37.00, 33.00, 24.50, 40.50, 45.00], wc: 6.2 },
    { trade: 'Ironworker', rates: [39.75, 35.25, 27.00, 43.50, 48.25], wc: 18.5 },
    { trade: 'Laborer', rates: [24.50, 21.00, 16.75, 28.00, 31.50], wc: 12.0 },
    { trade: 'Operating Engineer', rates: [41.00, 36.50, 28.50, 45.00, 50.00], wc: 9.5 },
    { trade: 'Painter', rates: [30.00, 26.50, 20.00, 33.50, 37.25], wc: 7.8 },
    { trade: 'Sheet Metal Worker', rates: [37.50, 33.25, 25.50, 41.00, 45.50], wc: 8.4 },
    { trade: 'Tile Setter', rates: [33.00, 29.25, 21.50, 36.50, 40.50], wc: 8.0 },
    { trade: 'Drywall Finisher', rates: [32.50, 28.75, 21.00, 36.00, 40.00], wc: 7.5 },
    { trade: 'Insulation Worker', rates: [31.00, 27.50, 20.50, 34.25, 38.00], wc: 9.0 },
    { trade: 'Roofer', rates: [33.50, 29.75, 22.00, 37.00, 41.00], wc: 22.0 },
    { trade: 'Concrete Finisher', rates: [32.00, 28.50, 21.25, 35.50, 39.50], wc: 11.5 },
    { trade: 'Glazier', rates: [35.00, 31.00, 23.50, 38.50, 43.00], wc: 9.8 },
    { trade: 'HVAC Technician', rates: [36.50, 32.50, 24.75, 40.00, 44.50], wc: 6.0 },
    { trade: 'Sprinkler Fitter', rates: [38.00, 33.75, 25.75, 41.50, 46.00], wc: 7.2 },
    { trade: 'Boilermaker', rates: [40.50, 36.00, 27.50, 44.25, 49.00], wc: 14.0 },
    { trade: 'Millwright', rates: [39.00, 34.50, 26.50, 42.75, 47.50], wc: 10.8 },
    { trade: 'Elevator Constructor', rates: [44.00, 39.00, 30.00, 48.00, 53.50], wc: 8.5 },
    { trade: 'Pipefitter', rates: [37.75, 33.50, 25.25, 41.25, 45.75], wc: 6.5 },
    { trade: 'Cement Mason', rates: [31.50, 28.00, 20.75, 35.00, 38.75], wc: 11.0 },
    { trade: 'Waterproofer', rates: [30.50, 27.00, 20.25, 33.75, 37.50], wc: 9.5 },
  ];

  const classifications = ['Journeyman', 'Mechanic', 'Apprentice', 'Foreman', 'General Foreman'];
  const divisions = ['FL', 'TX', 'CA', 'NY'];
  const locals = ['Local 555', 'Local 234', 'Local 891', 'Local 112'];

  // SUTA rates vary by state
  const sutaByDiv = { FL: 2.7, TX: 3.4, CA: 3.8, NY: 4.1 };

  // Each trade/classification gets 2 divisions → 22 × 5 × 2 = 220 entries
  const divPairs = [['FL', 'TX'], ['CA', 'NY']];
  let idx = 0;
  for (const t of trades) {
    for (let c = 0; c < classifications.length; c++) {
      const pair = divPairs[idx % divPairs.length];
      for (const div of pair) {
        const divIdx = divisions.indexOf(div);
        // Slight rate variation by division (±$1-2 from base)
        const divAdjust = div === 'CA' || div === 'NY' ? 1.50 : 0;
        entries.push({
          trade: t.trade,
          classification: classifications[c],
          base_rate: Math.round((t.rates[c] + divAdjust) * 100) / 100,
          fica_rate: 7.65,
          futa_rate: 0.6,
          suta_rate: sutaByDiv[/** @type {keyof typeof sutaByDiv} */ (div)],
          workers_comp_rate: t.wc,
          health_insurance: 6.50 + (c === 3 || c === 4 ? 1.50 : 0),
          pension_rate: 5.0 + (c >= 3 ? 1.0 : 0),
          training_rate: c === 2 ? 1.0 : 0.5,
          division: div,
          union_local: locals[divIdx],
        });
      }
      idx++;
    }
  }

  return entries;
}

/**
 * Load sample wage rates into IndexedDB.
 * @returns {Promise<number>}
 */
export async function loadSampleWageRates() {
  // Clear existing
  const existing = await getAllRecords(STORES.wageRates);
  for (const rec of existing) {
    await deleteRecord(STORES.wageRates, rec.id);
  }

  let count = 0;
  for (const sample of SAMPLE_WAGE_RATES) {
    /** @type {Record<string, any>} */
    const wage = { ...sample };
    wage.burdened_rate = computeBurdenedRate(/** @type {WageRate} */ (wage));
    await putRecord(STORES.wageRates, wage);
    count++;
  }

  const all = await getAllRecords(STORES.wageRates);
  await createCatalogVersion('wageRates', all, 'sample-data', `Loaded ${count} sample wage rates`);
  await logAuditEvent('loaded-sample', 'wageRates', '', null, 'system', { count });
  return count;
}

// ===== UI =====

/** @type {string} */
let searchQuery = '';

/** @type {Set<string>} */
let expandedRows = new Set();

/**
 * Render the wage rates catalog page.
 * @param {HTMLElement} container
 */
export async function renderWageRates(container) {
  container.innerHTML = '';
  searchQuery = '';
  expandedRows = new Set();

  container.appendChild(
    pageHeader(
      'Wage Calculator',
      'Configure wage rates and burden calculations for each trade and classification. Every burden component is computed by the calculation engine and shows a full explanation. Click any row to expand the burden breakdown.',
    ),
  );

  const allRecords = await getAllRecords(STORES.wageRates);
  const versions = await getAllRecords(STORES.catalogVersions);
  const wageVersions = versions
    .filter((/** @type {any} */ v) => v.type === 'wageRates')
    .sort((/** @type {any} */ a, /** @type {any} */ b) => (a.createdAt > b.createdAt ? -1 : 1));
  const latestVersion = wageVersions[0] || null;

  if (latestVersion) {
    const vBar = el('div', { className: 'version-bar' },
      `Catalog version: ${latestVersion.id.slice(0, 8)} — ${latestVersion.summary} (${new Date(latestVersion.createdAt).toLocaleString()})`,
    );
    container.appendChild(vBar);
  }

  if (allRecords.length === 0) {
    const actions = el('div', { className: 'empty-state__actions' },
      el('button', {
        className: 'btn btn--primary',
        onClick: () => handleCSVImport(container),
      }, 'Import CSV'),
      el('button', {
        className: 'btn btn--secondary',
        onClick: async () => {
          const count = await loadSampleWageRates();
          alert(`Loaded ${count} sample wage rates.`);
          renderWageRates(container);
        },
      }, 'Load Sample Data'),
    );
    container.appendChild(
      emptyState(
        'No wage rates yet',
        'Import wage rates from a CSV file or load sample data to get started. Each wage rate includes burden components that are calculated and explained by the engine.',
        actions,
      ),
    );
    return;
  }

  // Toolbar
  const toolbar = el('div', { className: 'toolbar' },
    el('div', { className: 'toolbar__search' },
      el('input', {
        className: 'form-input',
        type: 'text',
        placeholder: 'Search by trade, classification, division...',
        onInput: (/** @type {Event} */ e) => {
          const target = /** @type {HTMLInputElement} */ (e.target);
          searchQuery = target.value.toLowerCase();
          renderTable(container, allRecords);
        },
      }),
    ),
    el('div', { className: 'toolbar__actions' },
      el('button', {
        className: 'btn btn--primary',
        onClick: () => showWageModal(container, null),
      }, 'Add Wage Rate'),
      el('button', {
        className: 'btn btn--secondary',
        onClick: () => handleCSVImport(container),
      }, 'Import CSV'),
    ),
  );
  container.appendChild(toolbar);

  // Table container
  const tableContainer = el('div', { id: 'wage-table-container' });
  container.appendChild(tableContainer);

  renderTable(container, allRecords);
}

/**
 * Render the wage rates table (called on search/refresh).
 * @param {HTMLElement} container - Page container for re-render
 * @param {Record<string, any>[]} allRecords
 */
function renderTable(container, allRecords) {
  const tableContainer = container.querySelector('#wage-table-container');
  if (!tableContainer) return;
  tableContainer.innerHTML = '';

  let filtered = allRecords;
  if (searchQuery) {
    filtered = allRecords.filter((w) => {
      const hay = `${w.trade} ${w.classification} ${w.division || ''} ${w.union_local || ''}`.toLowerCase();
      return hay.includes(searchQuery);
    });
  }

  if (filtered.length === 0) {
    tableContainer.appendChild(el('p', { className: 'alert alert--info' }, `No wage rates match "${searchQuery}".`));
    return;
  }

  const table = el('table', { className: 'table wage-table' });
  const thead = el('thead', {},
    el('tr', {},
      el('th', {}, 'Trade'),
      el('th', {}, 'Classification'),
      el('th', {}, 'Division'),
      el('th', {}, 'Base Rate'),
      el('th', {}, 'Burden'),
      el('th', {}, 'Burdened Rate'),
      el('th', {}, 'Actions'),
    ),
  );
  table.appendChild(thead);

  const tbody = el('tbody', {});
  for (const wage of filtered) {
    const isExpanded = expandedRows.has(wage.id);
    const burdenAmount = wage.burdened_rate - wage.base_rate;

    const mainRow = el('tr', {
      className: `wage-table__row${isExpanded ? ' wage-table__row--expanded' : ''}`,
      onClick: (/** @type {Event} */ e) => {
        // Don't toggle if clicking buttons
        const target = /** @type {HTMLElement} */ (e.target);
        if (target.closest('.actions-cell')) return;
        if (expandedRows.has(wage.id)) {
          expandedRows.delete(wage.id);
        } else {
          expandedRows.add(wage.id);
        }
        renderTable(container, allRecords);
      },
    },
      el('td', { className: 'wage-table__trade' },
        el('span', { className: 'wage-table__expand-icon' }, isExpanded ? '\u25BC' : '\u25B6'),
        el('span', {}, ` ${wage.trade}`),
      ),
      el('td', {}, wage.classification || '—'),
      el('td', {}, wage.division || '—'),
      el('td', { className: 'wage-table__currency' }, formatCurrency(wage.base_rate)),
      el('td', { className: 'wage-table__currency' }, formatCurrency(burdenAmount)),
      el('td', { className: 'wage-table__currency wage-table__burdened' }, formatCurrency(wage.burdened_rate)),
      el('td', { className: 'actions-cell' },
        el('button', {
          className: 'btn btn--sm btn--secondary',
          onClick: (/** @type {Event} */ e) => {
            e.stopPropagation();
            showWageModal(container, wage);
          },
        }, 'Edit'),
        el('button', {
          className: 'btn btn--sm btn--danger',
          onClick: async (/** @type {Event} */ e) => {
            e.stopPropagation();
            if (!confirm(`Delete wage rate for ${wage.trade} — ${wage.classification}?`)) return;
            await deleteRecord(STORES.wageRates, wage.id);
            const all = await getAllRecords(STORES.wageRates);
            await createCatalogVersion('wageRates', all, 'user', `Deleted ${wage.trade} ${wage.classification}`);
            await logAuditEvent('deleted', 'wageRates', wage.id, null, 'user', null);
            renderWageRates(container);
          },
        }, 'Delete'),
      ),
    );
    tbody.appendChild(mainRow);

    // Expandable burden breakdown row
    if (isExpanded) {
      const burdenResult = computeBurden(/** @type {WageRate} */ (wage));
      const breakdownRow = el('tr', { className: 'wage-table__breakdown-row' },
        el('td', { colspan: '7' },
          buildBurdenBreakdown(wage, burdenResult),
        ),
      );
      tbody.appendChild(breakdownRow);
    }
  }
  table.appendChild(tbody);

  // Summary
  const summary = el('div', { className: 'alert alert--info', style: { marginTop: 'var(--space-md)' } },
    `Showing ${filtered.length} of ${allRecords.length} wage rates.`,
  );

  tableContainer.appendChild(table);
  tableContainer.appendChild(summary);
}

/**
 * Build the burden breakdown panel for an expanded row.
 * @param {Record<string, any>} wage
 * @param {import('./engine.js').EvaluateAllResult} burdenResult
 * @returns {HTMLElement}
 */
function buildBurdenBreakdown(wage, burdenResult) {
  const panel = el('div', { className: 'burden-breakdown' });

  const title = el('div', { className: 'burden-breakdown__title' }, 'Burden Calculation Breakdown');
  panel.appendChild(title);

  /** @type {Array<{key: string, label: string, rateField: string, isFlat: boolean}>} */
  const components = [
    { key: 'FICA', label: 'FICA', rateField: 'fica_rate', isFlat: false },
    { key: 'FUTA', label: 'FUTA', rateField: 'futa_rate', isFlat: false },
    { key: 'SUTA', label: 'SUTA', rateField: 'suta_rate', isFlat: false },
    { key: 'WorkersComp', label: 'Workers\' Comp', rateField: 'workers_comp_rate', isFlat: false },
    { key: 'HealthInsurance', label: 'Health Insurance', rateField: 'health_insurance', isFlat: true },
    { key: 'Pension', label: 'Pension', rateField: 'pension_rate', isFlat: false },
    { key: 'Training', label: 'Training', rateField: 'training_rate', isFlat: false },
  ];

  const table = el('table', { className: 'table burden-breakdown__table' });
  const thead = el('thead', {},
    el('tr', {},
      el('th', {}, 'Component'),
      el('th', {}, 'Rate/Amount'),
      el('th', {}, 'Value'),
      el('th', {}, 'Explanation'),
    ),
  );
  table.appendChild(thead);

  const tbody = el('tbody', {});
  for (const comp of components) {
    const val = burdenResult.values[comp.key];
    const explanation = burdenResult.explanations[comp.key] || '';
    const infoKey = comp.rateField;

    const rateDisplay = comp.isFlat
      ? formatCurrency(wage[comp.rateField]) + '/hr'
      : wage[comp.rateField] + '%';

    const row = el('tr', {},
      el('td', {},
        el('span', { className: 'burden-breakdown__label' }, comp.label),
        el('span', {
          className: 'burden-breakdown__info',
          title: BURDEN_INFO[infoKey] || '',
        }, '\u24D8'),
      ),
      el('td', {}, rateDisplay),
      el('td', { className: 'wage-table__currency' }, formatCurrency(val)),
      el('td', { className: 'burden-breakdown__explanation' }, explanation),
    );
    tbody.appendChild(row);
  }

  // Total burden row
  const totalVal = burdenResult.values['TotalBurden'];
  tbody.appendChild(
    el('tr', { className: 'burden-breakdown__total' },
      el('td', {}, el('strong', {}, 'Total Burden')),
      el('td', {}, ''),
      el('td', { className: 'wage-table__currency' }, el('strong', {}, formatCurrency(totalVal))),
      el('td', { className: 'burden-breakdown__explanation' }, burdenResult.explanations['TotalBurden'] || ''),
    ),
  );

  // Burdened rate row
  const burdenedVal = burdenResult.values['BurdenedRate'];
  tbody.appendChild(
    el('tr', { className: 'burden-breakdown__burdened' },
      el('td', {}, el('strong', {}, 'Burdened Rate')),
      el('td', {}, ''),
      el('td', { className: 'wage-table__currency' }, el('strong', {}, formatCurrency(burdenedVal))),
      el('td', { className: 'burden-breakdown__explanation' }, burdenResult.explanations['BurdenedRate'] || ''),
    ),
  );

  table.appendChild(tbody);
  panel.appendChild(table);

  return panel;
}

// ===== Modal (Add / Edit) =====

/**
 * Show the add/edit wage rate modal.
 * @param {HTMLElement} container
 * @param {Record<string, any>|null} existingWage - null for add, object for edit
 */
function showWageModal(container, existingWage) {
  const isEdit = !!existingWage;
  const w = existingWage || {
    trade: '', classification: '', base_rate: 0,
    fica_rate: 7.65, futa_rate: 0.6, suta_rate: 3.1,
    workers_comp_rate: 8.0, health_insurance: 6.50,
    pension_rate: 5.0, training_rate: 0.5,
    division: '', union_local: '',
  };

  const overlay = el('div', { className: 'modal-overlay' });
  const modal = el('div', { className: 'modal', style: { maxWidth: '600px' } });

  const closeModal = () => {
    overlay.remove();
  };

  modal.appendChild(
    el('div', { className: 'modal__header' },
      el('span', { className: 'modal__title' }, isEdit ? 'Edit Wage Rate' : 'Add Wage Rate'),
      el('button', { className: 'modal__close', onClick: closeModal }, '\u00D7'),
    ),
  );

  const body = el('div', { className: 'modal__body' });

  // Basic info
  body.appendChild(el('div', { className: 'form-row' },
    formGroup('Trade', 'text', 'trade', w.trade, 'e.g. Carpenter'),
    formGroup('Classification', 'text', 'classification', w.classification, 'e.g. Journeyman'),
  ));
  body.appendChild(el('div', { className: 'form-row' },
    formGroup('Base Rate ($/hr)', 'number', 'base_rate', w.base_rate, 'e.g. 34.25'),
    formGroup('Division', 'text', 'division', w.division || '', 'e.g. FL'),
  ));
  body.appendChild(el('div', { className: 'form-row' },
    formGroup('Union Local', 'text', 'union_local', w.union_local || '', 'e.g. Local 555'),
    el('div', { className: 'form-group' }), // spacer
  ));

  // Burden section
  body.appendChild(el('div', { className: 'form-section-label' }, 'Burden Components'));
  body.appendChild(el('div', { className: 'modal__hint' },
    'Percentage-based components are applied to the base rate. Health insurance is a flat $/hr amount.',
  ));

  body.appendChild(el('div', { className: 'form-row' },
    formGroup('FICA %', 'number', 'fica_rate', w.fica_rate, '7.65'),
    formGroup('FUTA %', 'number', 'futa_rate', w.futa_rate, '0.6'),
  ));
  body.appendChild(el('div', { className: 'form-row' },
    formGroup('SUTA %', 'number', 'suta_rate', w.suta_rate, '3.1'),
    formGroup('Workers\' Comp %', 'number', 'workers_comp_rate', w.workers_comp_rate, '8.0'),
  ));
  body.appendChild(el('div', { className: 'form-row' },
    formGroup('Health Insurance ($/hr)', 'number', 'health_insurance', w.health_insurance, '6.50'),
    formGroup('Pension %', 'number', 'pension_rate', w.pension_rate, '5.0'),
  ));
  body.appendChild(el('div', { className: 'form-row' },
    formGroup('Training %', 'number', 'training_rate', w.training_rate, '0.5'),
    el('div', { className: 'form-group' }), // spacer
  ));

  modal.appendChild(body);

  // Footer
  modal.appendChild(
    el('div', { className: 'modal__footer' },
      el('button', { className: 'btn btn--secondary', onClick: closeModal }, 'Cancel'),
      el('button', {
        className: 'btn btn--primary',
        onClick: async () => {
          const getValue = (/** @type {string} */ name) => {
            const input = /** @type {HTMLInputElement|null} */ (overlay.querySelector(`[name="${name}"]`));
            return input ? input.value : '';
          };
          const getNum = (/** @type {string} */ name, /** @type {number} */ fallback) => {
            const v = Number(getValue(name));
            return isFinite(v) ? v : fallback;
          };

          const trade = getValue('trade').trim();
          if (!trade) { alert('Trade is required.'); return; }

          /** @type {Record<string, any>} */
          const record = {
            trade,
            classification: getValue('classification').trim(),
            base_rate: getNum('base_rate', 0),
            fica_rate: getNum('fica_rate', 7.65),
            futa_rate: getNum('futa_rate', 0.6),
            suta_rate: getNum('suta_rate', 3.1),
            workers_comp_rate: getNum('workers_comp_rate', 8.0),
            health_insurance: getNum('health_insurance', 6.50),
            pension_rate: getNum('pension_rate', 5.0),
            training_rate: getNum('training_rate', 0.5),
            division: getValue('division').trim(),
            union_local: getValue('union_local').trim(),
          };

          record.burdened_rate = computeBurdenedRate(/** @type {WageRate} */ (record));

          if (isEdit && existingWage) {
            record.id = existingWage.id;
            record.createdAt = existingWage.createdAt;
          }

          await putRecord(STORES.wageRates, record);
          const all = await getAllRecords(STORES.wageRates);
          const action = isEdit ? 'Updated' : 'Added';
          await createCatalogVersion('wageRates', all, 'user', `${action} ${trade} ${record.classification}`);
          await logAuditEvent(isEdit ? 'updated' : 'created', 'wageRates', record.id || '', null, 'user', null);

          closeModal();
          renderWageRates(container);
        },
      }, isEdit ? 'Save Changes' : 'Add Wage Rate'),
    ),
  );

  overlay.appendChild(modal);
  overlay.addEventListener('click', (e) => {
    if (e.target === overlay) closeModal();
  });
  container.appendChild(overlay);
}

/**
 * Create a form group element.
 * @param {string} label
 * @param {string} type
 * @param {string} name
 * @param {string|number} value
 * @param {string} placeholder
 * @returns {HTMLElement}
 */
function formGroup(label, type, name, value, placeholder) {
  const input = el('input', {
    className: 'form-input',
    type,
    name,
    value: String(value),
    placeholder,
  });
  if (type === 'number') {
    input.setAttribute('step', 'any');
  }
  return el('div', { className: 'form-group' },
    el('label', { className: 'form-label' }, label),
    input,
  );
}

// ===== CSV Import Handler =====

/**
 * Handle CSV import via file picker.
 * @param {HTMLElement} container
 */
function handleCSVImport(container) {
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = '.csv,text/csv';
  input.onchange = async () => {
    const file = input.files && input.files[0];
    if (!file) return;
    try {
      const text = await file.text();
      const count = await importFromCSV(text);
      alert(`Imported ${count} wage rates.`);
      renderWageRates(container);
    } catch (err) {
      alert(`Import failed: ${/** @type {Error} */ (err).message}`);
    }
  };
  input.click();
}
