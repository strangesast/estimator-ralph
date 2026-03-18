/**
 * Cost Code Catalog module for ExcelEstimates.
 * Schema, CSV import, and UI for managing cost codes.
 */

import { el, pageHeader, emptyState } from './ui.js';
import {
  STORES,
  getAllRecords,
  putRecord,
  deleteRecord,
  createCatalogVersion,
  logAuditEvent,
} from './db.js';

// ===== Schema / Types =====

/**
 * @typedef {'MATERIAL'|'LABOR'|'EQUIPMENT'|'SUBCONTRACTOR'|'TRAVEL'|'OVERHEAD'|'OTHER'} CostCategory
 */

/**
 * @typedef {Object} CostCode
 * @property {string} id
 * @property {string} code - e.g. '010-680'
 * @property {string} description
 * @property {string} division
 * @property {string} account_group
 * @property {CostCategory} cost_category
 * @property {string} createdAt
 * @property {string} updatedAt
 */

/** @type {CostCategory[]} */
const COST_CATEGORIES = ['MATERIAL', 'LABOR', 'EQUIPMENT', 'SUBCONTRACTOR', 'TRAVEL', 'OVERHEAD', 'OTHER'];

// ===== CSV Import =====

/**
 * Parse a CSV string into an array of string arrays.
 * Handles quoted fields with commas and newlines inside quotes.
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
      let value = '';
      if (csvString[i] === '"') {
        // Quoted field
        i++; // skip opening quote
        while (i < len) {
          if (csvString[i] === '"') {
            if (i + 1 < len && csvString[i + 1] === '"') {
              value += '"';
              i += 2;
            } else {
              i++; // skip closing quote
              break;
            }
          } else {
            value += csvString[i];
            i++;
          }
        }
        // Skip to delimiter or end of line
        if (i < len && csvString[i] === ',') {
          i++;
          row.push(value);
          continue;
        }
      } else {
        // Unquoted field
        while (i < len && csvString[i] !== ',' && csvString[i] !== '\r' && csvString[i] !== '\n') {
          value += csvString[i];
          i++;
        }
        if (i < len && csvString[i] === ',') {
          i++;
          row.push(value);
          continue;
        }
      }
      row.push(value);
      break;
    }
    // Skip line ending
    if (i < len && csvString[i] === '\r') i++;
    if (i < len && csvString[i] === '\n') i++;
    if (row.length > 0 && !(row.length === 1 && row[0] === '')) {
      rows.push(row);
    }
  }
  return rows;
}

/**
 * Normalize a header string to a canonical column name.
 * @param {string} header
 * @returns {string}
 */
function normalizeHeader(header) {
  return header.trim().toLowerCase().replace(/[\s_-]+/g, '_');
}

/**
 * Validate and coerce a cost category string.
 * @param {string} raw
 * @returns {CostCategory}
 */
function parseCostCategory(raw) {
  const upper = raw.trim().toUpperCase();
  if (COST_CATEGORIES.includes(/** @type {CostCategory} */ (upper))) {
    return /** @type {CostCategory} */ (upper);
  }
  return 'OTHER';
}

/**
 * Import cost codes from a CSV string.
 * Expected columns (flexible header matching): code, description, division, account_group, cost_category.
 * Creates a new catalog version after import.
 * @param {string} csvString
 * @returns {Promise<{imported: number, skipped: number, warnings: string[]}>}
 */
export async function importCostCodesFromCSV(csvString) {
  const rows = parseCSV(csvString);
  if (rows.length < 2) {
    return { imported: 0, skipped: 0, warnings: ['CSV has no data rows.'] };
  }

  const headers = rows[0].map(normalizeHeader);

  // Map column names
  const codeIdx = headers.findIndex((h) => h === 'code' || h === 'cost_code' || h === 'accounting_code');
  const descIdx = headers.findIndex((h) => h === 'description' || h === 'desc' || h === 'name');
  const divIdx = headers.findIndex((h) => h === 'division' || h === 'div');
  const agIdx = headers.findIndex((h) => h === 'account_group' || h === 'account' || h === 'group');
  const catIdx = headers.findIndex((h) => h === 'cost_category' || h === 'category' || h === 'type' || h === 'cost_type');

  if (codeIdx === -1) {
    return { imported: 0, skipped: 0, warnings: ['CSV missing required "code" column.'] };
  }

  /** @type {string[]} */
  const warnings = [];
  let imported = 0;
  let skipped = 0;

  // Clear existing cost codes before import
  const existing = await getAllRecords(STORES.costCodes);
  for (const rec of existing) {
    await deleteRecord(STORES.costCodes, rec.id);
  }

  for (let r = 1; r < rows.length; r++) {
    const row = rows[r];
    const code = (row[codeIdx] || '').trim();
    if (!code) {
      skipped++;
      warnings.push(`Row ${r + 1}: missing code, skipped.`);
      continue;
    }

    const description = descIdx >= 0 ? (row[descIdx] || '').trim() : '';
    const division = divIdx >= 0 ? (row[divIdx] || '').trim() : '';
    const account_group = agIdx >= 0 ? (row[agIdx] || '').trim() : '';
    const cost_category = catIdx >= 0 ? parseCostCategory(row[catIdx] || '') : /** @type {CostCategory} */ ('OTHER');

    await putRecord(STORES.costCodes, {
      code,
      description,
      division,
      account_group,
      cost_category,
    });
    imported++;
  }

  // Create catalog version snapshot
  const allCodes = await getAllRecords(STORES.costCodes);
  await createCatalogVersion('costCodes', allCodes, 'system', `Imported ${imported} cost codes from CSV`);

  await logAuditEvent('imported', 'costCodes', '', null, 'system', {
    imported,
    skipped,
    warningCount: warnings.length,
  });

  return { imported, skipped, warnings };
}

// ===== UI Rendering =====

/**
 * Render the Cost Codes catalog view.
 * @param {HTMLElement} container
 */
export async function renderCostCodes(container) {
  container.appendChild(
    pageHeader(
      'Cost Codes',
      'Cost codes define the accounting structure for your estimates. Each code maps to a division, account group, and cost category.',
    ),
  );

  // Toolbar
  const toolbar = el('div', { className: 'toolbar' },
    el('div', { className: 'toolbar__search' },
      el('input', {
        className: 'form-input',
        type: 'text',
        placeholder: 'Search cost codes...',
        id: 'cost-code-search',
      }),
    ),
    el('div', { className: 'toolbar__actions' },
      el('button', {
        className: 'btn btn--secondary',
        id: 'import-csv-btn',
      }, 'Import CSV'),
      el('button', {
        className: 'btn btn--primary',
        id: 'add-cost-code-btn',
      }, 'Add Cost Code'),
    ),
  );
  container.appendChild(toolbar);

  // Version indicator
  const versionBar = el('div', { className: 'version-bar', id: 'version-bar' });
  container.appendChild(versionBar);

  // Table container
  const tableContainer = el('div', { id: 'cost-codes-table-container' });
  container.appendChild(tableContainer);

  // Modal placeholder
  const modalOverlay = el('div', { className: 'modal-overlay', id: 'modal-overlay', style: { display: 'none' } });
  container.appendChild(modalOverlay);

  // Load and render
  await refreshVersionBar();
  await refreshTable();

  // Wire up events
  const searchInput = document.getElementById('cost-code-search');
  if (searchInput) {
    searchInput.addEventListener('input', () => {
      refreshTable();
    });
  }

  const importBtn = document.getElementById('import-csv-btn');
  if (importBtn) {
    importBtn.addEventListener('click', showImportDialog);
  }

  const addBtn = document.getElementById('add-cost-code-btn');
  if (addBtn) {
    addBtn.addEventListener('click', () => showEditDialog(null));
  }
}

/**
 * Refresh the version indicator bar.
 */
async function refreshVersionBar() {
  const bar = document.getElementById('version-bar');
  if (!bar) return;

  const versions = await getAllRecords(STORES.catalogVersions);
  const costCodeVersions = versions
    .filter((v) => v.type === 'costCodes')
    .sort((a, b) => (a.createdAt > b.createdAt ? -1 : 1));

  const allCodes = await getAllRecords(STORES.costCodes);

  if (costCodeVersions.length > 0) {
    const latest = costCodeVersions[0];
    const date = new Date(latest.createdAt).toLocaleDateString();
    bar.innerHTML = '';
    bar.appendChild(
      el('span', { className: 'version-bar__text' },
        `${allCodes.length} cost codes \u00b7 Version ${costCodeVersions.length} \u00b7 Last updated ${date}`,
      ),
    );
  } else {
    bar.innerHTML = '';
    bar.appendChild(
      el('span', { className: 'version-bar__text' }, `${allCodes.length} cost codes \u00b7 No versions yet`),
    );
  }
}

/**
 * Get the current search query.
 * @returns {string}
 */
function getSearchQuery() {
  const input = /** @type {HTMLInputElement|null} */ (document.getElementById('cost-code-search'));
  return input ? input.value.trim().toLowerCase() : '';
}

/**
 * Refresh the cost codes table.
 */
async function refreshTable() {
  const tableContainer = document.getElementById('cost-codes-table-container');
  if (!tableContainer) return;
  tableContainer.innerHTML = '';

  const allCodes = await getAllRecords(STORES.costCodes);
  const query = getSearchQuery();

  /** @type {Record<string, any>[]} */
  const filtered = query
    ? allCodes.filter((cc) => {
        const searchable = `${cc.code} ${cc.description} ${cc.division} ${cc.account_group} ${cc.cost_category}`.toLowerCase();
        return searchable.includes(query);
      })
    : allCodes;

  // Sort by code
  filtered.sort((a, b) => (a.code || '').localeCompare(b.code || ''));

  if (filtered.length === 0 && allCodes.length === 0) {
    tableContainer.appendChild(
      emptyState(
        'No cost codes loaded',
        'Import from CSV or load sample data to get started.',
        el('div', { className: 'empty-state__actions' },
          el('button', {
            className: 'btn btn--primary',
            onClick: () => showImportDialog(),
          }, 'Import CSV'),
          el('button', {
            className: 'btn btn--secondary',
            onClick: () => {
              window.location.hash = '#/';
            },
          }, 'Load Sample Data'),
        ),
      ),
    );
    return;
  }

  if (filtered.length === 0) {
    tableContainer.appendChild(
      el('div', { className: 'card', style: { textAlign: 'center', padding: '2rem' } },
        el('p', { style: { color: 'var(--color-text-secondary)' } }, `No cost codes match "${getSearchQuery()}".`),
      ),
    );
    return;
  }

  const table = el('table', { className: 'table card' },
    el('thead', {},
      el('tr', {},
        el('th', {}, 'Code'),
        el('th', {}, 'Description'),
        el('th', {}, 'Division'),
        el('th', {}, 'Account Group'),
        el('th', {}, 'Category'),
        el('th', { style: { width: '100px' } }, 'Actions'),
      ),
    ),
  );

  const tbody = el('tbody', {});
  for (const cc of filtered) {
    const row = el('tr', {},
      el('td', { className: 'cost-code__code' }, cc.code || ''),
      el('td', {}, cc.description || ''),
      el('td', {}, cc.division || ''),
      el('td', {}, cc.account_group || ''),
      el('td', {},
        el('span', { className: `chip chip--${(cc.cost_category || 'other').toLowerCase()}` }, cc.cost_category || ''),
      ),
      el('td', { className: 'actions-cell' },
        el('button', {
          className: 'btn btn--sm btn--secondary',
          onClick: () => showEditDialog(cc),
        }, 'Edit'),
        el('button', {
          className: 'btn btn--sm btn--danger',
          onClick: () => confirmDelete(cc),
        }, 'Delete'),
      ),
    );
    tbody.appendChild(row);
  }
  table.appendChild(tbody);
  tableContainer.appendChild(table);
}

// ===== Import Dialog =====

function showImportDialog() {
  const overlay = document.getElementById('modal-overlay');
  if (!overlay) return;

  overlay.innerHTML = '';
  overlay.style.display = 'flex';

  const modal = el('div', { className: 'modal' },
    el('div', { className: 'modal__header' },
      el('h2', { className: 'modal__title' }, 'Import Cost Codes from CSV'),
      el('button', { className: 'modal__close', onClick: closeModal }, '\u00d7'),
    ),
    el('div', { className: 'modal__body' },
      el('p', { className: 'modal__hint' },
        'Upload a CSV file with columns: code, description, division, account_group, cost_category. Existing cost codes will be replaced.',
      ),
      el('div', { className: 'form-group' },
        el('label', { className: 'form-label', for: 'csv-file-input' }, 'CSV File'),
        el('input', { type: 'file', className: 'form-input', id: 'csv-file-input', accept: '.csv,text/csv' }),
      ),
      el('div', { id: 'import-status', style: { display: 'none' } }),
    ),
    el('div', { className: 'modal__footer' },
      el('button', { className: 'btn btn--secondary', onClick: closeModal }, 'Cancel'),
      el('button', {
        className: 'btn btn--primary',
        id: 'do-import-btn',
        onClick: doImport,
      }, 'Import'),
    ),
  );

  overlay.appendChild(modal);
}

async function doImport() {
  const fileInput = /** @type {HTMLInputElement|null} */ (document.getElementById('csv-file-input'));
  const statusDiv = document.getElementById('import-status');
  if (!fileInput || !statusDiv) return;

  const file = fileInput.files && fileInput.files[0];
  if (!file) {
    statusDiv.style.display = 'block';
    statusDiv.className = 'alert alert--warning';
    statusDiv.textContent = 'Please select a CSV file.';
    return;
  }

  statusDiv.style.display = 'block';
  statusDiv.className = 'alert alert--info';
  statusDiv.textContent = 'Importing...';

  try {
    const text = await file.text();
    const result = await importCostCodesFromCSV(text);

    statusDiv.className = 'alert alert--success';
    let msg = `Imported ${result.imported} cost codes.`;
    if (result.skipped > 0) {
      msg += ` Skipped ${result.skipped} rows.`;
    }
    if (result.warnings.length > 0) {
      msg += ` ${result.warnings.length} warnings.`;
    }
    statusDiv.textContent = msg;

    // Refresh after short delay so user can read the message
    setTimeout(() => {
      closeModal();
      refreshVersionBar();
      refreshTable();
    }, 1200);
  } catch (err) {
    statusDiv.className = 'alert alert--danger';
    statusDiv.textContent = `Import failed: ${err instanceof Error ? err.message : String(err)}`;
  }
}

// ===== Add/Edit Dialog =====

/**
 * Show the add/edit cost code dialog.
 * @param {Record<string, any>|null} costCode - null for add, object for edit
 */
function showEditDialog(costCode) {
  const overlay = document.getElementById('modal-overlay');
  if (!overlay) return;

  overlay.innerHTML = '';
  overlay.style.display = 'flex';

  const isEdit = costCode !== null;
  const title = isEdit ? 'Edit Cost Code' : 'Add Cost Code';

  const modal = el('div', { className: 'modal' },
    el('div', { className: 'modal__header' },
      el('h2', { className: 'modal__title' }, title),
      el('button', { className: 'modal__close', onClick: closeModal }, '\u00d7'),
    ),
    el('div', { className: 'modal__body' },
      el('div', { className: 'form-group' },
        el('label', { className: 'form-label' }, 'Code'),
        el('span', { className: 'form-hint' }, 'e.g., 010-680'),
        el('input', {
          className: 'form-input',
          id: 'edit-code',
          type: 'text',
          placeholder: '010-680',
          value: isEdit ? costCode.code : '',
        }),
      ),
      el('div', { className: 'form-group' },
        el('label', { className: 'form-label' }, 'Description'),
        el('input', {
          className: 'form-input',
          id: 'edit-description',
          type: 'text',
          placeholder: 'Gypsum Board - 5/8" Type X',
          value: isEdit ? costCode.description : '',
        }),
      ),
      el('div', { className: 'form-group' },
        el('label', { className: 'form-label' }, 'Division'),
        el('input', {
          className: 'form-input',
          id: 'edit-division',
          type: 'text',
          placeholder: 'e.g., 09 - Finishes',
          value: isEdit ? costCode.division : '',
        }),
      ),
      el('div', { className: 'form-group' },
        el('label', { className: 'form-label' }, 'Account Group'),
        el('input', {
          className: 'form-input',
          id: 'edit-account-group',
          type: 'text',
          placeholder: 'e.g., Materials',
          value: isEdit ? costCode.account_group : '',
        }),
      ),
      el('div', { className: 'form-group' },
        el('label', { className: 'form-label' }, 'Cost Category'),
        el('select', { className: 'form-input', id: 'edit-cost-category' },
          ...COST_CATEGORIES.map((cat) =>
            el('option', {
              value: cat,
              ...(isEdit && costCode.cost_category === cat ? { selected: 'selected' } : {}),
            }, cat),
          ),
        ),
      ),
      el('div', { id: 'edit-status', style: { display: 'none' } }),
    ),
    el('div', { className: 'modal__footer' },
      el('button', { className: 'btn btn--secondary', onClick: closeModal }, 'Cancel'),
      el('button', {
        className: 'btn btn--primary',
        onClick: () => saveEditDialog(isEdit ? costCode.id : null),
      }, isEdit ? 'Save Changes' : 'Add Cost Code'),
    ),
  );

  overlay.appendChild(modal);
}

/**
 * Save from the edit dialog.
 * @param {string|null} existingId
 */
async function saveEditDialog(existingId) {
  const code = /** @type {HTMLInputElement|null} */ (document.getElementById('edit-code'));
  const desc = /** @type {HTMLInputElement|null} */ (document.getElementById('edit-description'));
  const div = /** @type {HTMLInputElement|null} */ (document.getElementById('edit-division'));
  const ag = /** @type {HTMLInputElement|null} */ (document.getElementById('edit-account-group'));
  const cat = /** @type {HTMLSelectElement|null} */ (document.getElementById('edit-cost-category'));
  const statusDiv = document.getElementById('edit-status');

  if (!code || !desc || !div || !ag || !cat || !statusDiv) return;

  const codeVal = code.value.trim();
  if (!codeVal) {
    statusDiv.style.display = 'block';
    statusDiv.className = 'alert alert--warning';
    statusDiv.textContent = 'Code is required.';
    return;
  }

  /** @type {Record<string, any>} */
  const record = {
    code: codeVal,
    description: desc.value.trim(),
    division: div.value.trim(),
    account_group: ag.value.trim(),
    cost_category: parseCostCategory(cat.value),
  };

  if (existingId) {
    record.id = existingId;
  }

  const action = existingId ? 'updated' : 'created';

  await putRecord(STORES.costCodes, record);

  // Create a new catalog version
  const allCodes = await getAllRecords(STORES.costCodes);
  await createCatalogVersion('costCodes', allCodes, 'user', `${action} cost code ${codeVal}`);
  await logAuditEvent(action, 'costCodes', record.id || '', null, 'user', { code: codeVal });

  closeModal();
  await refreshVersionBar();
  await refreshTable();
}

// ===== Delete =====

/**
 * Confirm and delete a cost code.
 * @param {Record<string, any>} costCode
 */
async function confirmDelete(costCode) {
  if (!confirm(`Delete cost code "${costCode.code} - ${costCode.description}"?`)) {
    return;
  }

  await deleteRecord(STORES.costCodes, costCode.id);

  const allCodes = await getAllRecords(STORES.costCodes);
  await createCatalogVersion('costCodes', allCodes, 'user', `Deleted cost code ${costCode.code}`);
  await logAuditEvent('deleted', 'costCodes', costCode.id, null, 'user', { code: costCode.code });

  await refreshVersionBar();
  await refreshTable();
}

// ===== Modal Helpers =====

function closeModal() {
  const overlay = document.getElementById('modal-overlay');
  if (overlay) {
    overlay.style.display = 'none';
    overlay.innerHTML = '';
  }
}
