/**
 * Cost Categories catalog module for ExcelEstimates.
 * Data-driven cost categories with aggregation rules.
 * Default categories: Material, Labor, Equipment, Subcontractor, Travel, Overhead, Other.
 * Configurers can add custom categories and define how they roll up in budget reports.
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
 * @typedef {'SUM'|'AVERAGE'|'MAX'|'LAST'} AggregationRule
 */

/**
 * @typedef {Object} CostCategoryDef
 * @property {string} id
 * @property {string} code - Uppercase code, e.g. 'MATERIAL'
 * @property {string} name - Display name, e.g. 'Material'
 * @property {string} description
 * @property {AggregationRule} aggregation_rule - How line items in this category roll up
 * @property {number} display_order - Sort order for UI display
 * @property {boolean} is_builtin - True for the 7 standard categories, false for custom
 * @property {string} chip_class - CSS chip class suffix for color coding, e.g. 'material'
 * @property {string} createdAt
 * @property {string} updatedAt
 */

// ===== Default Built-in Categories =====

/** @type {Omit<CostCategoryDef, 'id' | 'createdAt' | 'updatedAt'>[]} */
const DEFAULT_COST_CATEGORIES = [
  { code: 'MATERIAL', name: 'Material', description: 'Physical materials and supplies consumed in the work.', aggregation_rule: 'SUM', display_order: 1, is_builtin: true, chip_class: 'material' },
  { code: 'LABOR', name: 'Labor', description: 'Direct labor costs including base wages.', aggregation_rule: 'SUM', display_order: 2, is_builtin: true, chip_class: 'labor' },
  { code: 'EQUIPMENT', name: 'Equipment', description: 'Equipment rental, ownership costs, and small tools.', aggregation_rule: 'SUM', display_order: 3, is_builtin: true, chip_class: 'equipment' },
  { code: 'SUBCONTRACTOR', name: 'Subcontractor', description: 'Subcontracted work packages.', aggregation_rule: 'SUM', display_order: 4, is_builtin: true, chip_class: 'subcontractor' },
  { code: 'TRAVEL', name: 'Travel', description: 'Travel, mileage, and per diem allowances.', aggregation_rule: 'SUM', display_order: 5, is_builtin: true, chip_class: 'travel' },
  { code: 'OVERHEAD', name: 'Overhead', description: 'Indirect costs, general conditions, and project overhead.', aggregation_rule: 'SUM', display_order: 6, is_builtin: true, chip_class: 'overhead' },
  { code: 'OTHER', name: 'Other', description: 'Miscellaneous costs that do not fit standard categories.', aggregation_rule: 'SUM', display_order: 7, is_builtin: true, chip_class: 'other' },
];

/** @type {AggregationRule[]} */
const AGGREGATION_RULES = ['SUM', 'AVERAGE', 'MAX', 'LAST'];

/**
 * Load default cost categories into the database.
 */
export async function loadDefaultCostCategories() {
  const existing = await getAllRecords(STORES.costCategories);
  for (const rec of existing) {
    await deleteRecord(STORES.costCategories, rec.id);
  }

  for (const cat of DEFAULT_COST_CATEGORIES) {
    await putRecord(STORES.costCategories, { ...cat });
  }

  const all = await getAllRecords(STORES.costCategories);
  await createCatalogVersion('costCategories', all, 'system', `Loaded ${all.length} default cost categories`);
  await logAuditEvent('imported', 'costCategories', '', null, 'system', { count: all.length });
}

/**
 * Get all cost category codes. Falls back to hardcoded defaults if the store is empty.
 * This enables other modules to query categories dynamically.
 * @returns {Promise<string[]>}
 */
export async function getCostCategoryCodes() {
  const all = await getAllRecords(STORES.costCategories);
  if (all.length === 0) {
    return DEFAULT_COST_CATEGORIES.map((c) => c.code);
  }
  const sorted = all.sort((a, b) => (a.display_order || 0) - (b.display_order || 0));
  return sorted.map((c) => c.code);
}

/**
 * Get all cost categories as full objects. Falls back to defaults if store is empty.
 * @returns {Promise<CostCategoryDef[]>}
 */
export async function getAllCostCategories() {
  const all = /** @type {CostCategoryDef[]} */ (await getAllRecords(STORES.costCategories));
  if (all.length === 0) {
    // Return defaults as-is (no id/timestamps, but sufficient for display)
    return /** @type {CostCategoryDef[]} */ (DEFAULT_COST_CATEGORIES.map((c) => ({ ...c, id: c.code, createdAt: '', updatedAt: '' })));
  }
  return all.sort((a, b) => (a.display_order || 0) - (b.display_order || 0));
}

// ===== UI Rendering =====

/**
 * Render the Cost Categories management view.
 * @param {HTMLElement} container
 */
export async function renderCostCategories(container) {
  container.appendChild(
    pageHeader(
      'Cost Categories',
      'Cost categories define how costs are classified and aggregated in budget reports. The 7 standard categories (Material, Labor, Equipment, Subcontractor, Travel, Overhead, Other) are built-in. Add custom categories for specialized reporting.',
    ),
  );

  // Toolbar
  const toolbar = el('div', { className: 'toolbar' },
    el('div', { className: 'toolbar__search' },
      el('input', {
        className: 'form-input',
        type: 'text',
        placeholder: 'Search cost categories...',
        id: 'cost-cat-search',
      }),
    ),
    el('div', { className: 'toolbar__actions' },
      el('button', {
        className: 'btn btn--primary',
        id: 'add-cost-cat-btn',
      }, 'Add Custom Category'),
    ),
  );
  container.appendChild(toolbar);

  // Version bar
  const versionBar = el('div', { className: 'version-bar', id: 'cost-cat-version-bar' });
  container.appendChild(versionBar);

  // Table container
  const tableContainer = el('div', { id: 'cost-cat-table-container' });
  container.appendChild(tableContainer);

  // Modal placeholder
  const modalOverlay = el('div', { className: 'modal-overlay', id: 'modal-overlay', style: { display: 'none' } });
  container.appendChild(modalOverlay);

  await refreshCostCatVersionBar();
  await refreshCostCatTable();

  // Wire events
  const searchInput = document.getElementById('cost-cat-search');
  if (searchInput) {
    searchInput.addEventListener('input', () => refreshCostCatTable());
  }

  const addBtn = document.getElementById('add-cost-cat-btn');
  if (addBtn) {
    addBtn.addEventListener('click', () => showCostCatEditDialog(null));
  }
}

// ===== Version Bar =====

async function refreshCostCatVersionBar() {
  const bar = document.getElementById('cost-cat-version-bar');
  if (!bar) return;

  const versions = await getAllRecords(STORES.catalogVersions);
  const catVersions = versions
    .filter((v) => v.type === 'costCategories')
    .sort((a, b) => (a.createdAt > b.createdAt ? -1 : 1));

  const allCats = await getAllRecords(STORES.costCategories);

  bar.innerHTML = '';
  if (catVersions.length > 0) {
    const latest = catVersions[0];
    const date = new Date(latest.createdAt).toLocaleDateString();
    bar.appendChild(
      el('span', { className: 'version-bar__text' },
        `${allCats.length} cost categories · Version ${catVersions.length} · Last updated ${date}`,
      ),
    );
  } else {
    const count = allCats.length || DEFAULT_COST_CATEGORIES.length;
    bar.appendChild(
      el('span', { className: 'version-bar__text' },
        `${count} cost categories (${allCats.length === 0 ? 'defaults' : 'saved'}) · No versions yet`,
      ),
    );
  }
}

// ===== Table =====

/**
 * Get the current search query.
 * @returns {string}
 */
function getCostCatSearchQuery() {
  const input = /** @type {HTMLInputElement|null} */ (document.getElementById('cost-cat-search'));
  return input ? input.value.trim().toLowerCase() : '';
}

async function refreshCostCatTable() {
  const tableContainer = document.getElementById('cost-cat-table-container');
  if (!tableContainer) return;
  tableContainer.innerHTML = '';

  const allCats = await getAllCostCategories();
  const query = getCostCatSearchQuery();

  const filtered = query
    ? allCats.filter((c) => {
        const searchable = `${c.code} ${c.name} ${c.description} ${c.aggregation_rule}`.toLowerCase();
        return searchable.includes(query);
      })
    : allCats;

  if (filtered.length === 0 && allCats.length === 0) {
    tableContainer.appendChild(
      emptyState(
        'No cost categories',
        'Load the default cost categories to get started.',
        el('div', { className: 'empty-state__actions' },
          el('button', {
            className: 'btn btn--primary',
            onClick: async () => {
              await loadDefaultCostCategories();
              await refreshCostCatVersionBar();
              await refreshCostCatTable();
            },
          }, 'Load Defaults'),
        ),
      ),
    );
    return;
  }

  if (filtered.length === 0) {
    tableContainer.appendChild(
      el('div', { className: 'card', style: { textAlign: 'center', padding: '2rem' } },
        el('p', { style: { color: 'var(--color-text-secondary)' } }, `No cost categories match "${getCostCatSearchQuery()}".`),
      ),
    );
    return;
  }

  const table = el('table', { className: 'table card' },
    el('thead', {},
      el('tr', {},
        el('th', { style: { width: '60px' } }, 'Order'),
        el('th', {}, 'Code'),
        el('th', {}, 'Name'),
        el('th', {}, 'Description'),
        el('th', {}, 'Aggregation'),
        el('th', { style: { width: '80px' } }, 'Type'),
        el('th', { style: { width: '100px' } }, 'Actions'),
      ),
    ),
  );

  const tbody = el('tbody', {});
  for (const cat of filtered) {
    const chipClass = cat.chip_class || cat.code.toLowerCase();
    const typeLabel = cat.is_builtin ? 'Built-in' : 'Custom';
    const typeChipClass = cat.is_builtin ? 'labor' : 'travel';

    const row = el('tr', {},
      el('td', { style: { textAlign: 'center', color: 'var(--color-text-secondary)' } }, String(cat.display_order || '')),
      el('td', {},
        el('span', { className: `chip chip--${chipClass}` }, cat.code),
      ),
      el('td', { style: { fontWeight: '500' } }, cat.name || ''),
      el('td', { style: { color: 'var(--color-text-secondary)', fontSize: 'var(--font-size-sm)' } }, cat.description || ''),
      el('td', {},
        el('span', { style: { fontFamily: 'var(--font-mono)', fontSize: 'var(--font-size-sm)' } }, cat.aggregation_rule || 'SUM'),
      ),
      el('td', {},
        el('span', { className: `chip chip--${typeChipClass}`, style: { fontSize: 'var(--font-size-xs)' } }, typeLabel),
      ),
      el('td', { className: 'actions-cell' },
        el('button', {
          className: 'btn btn--sm btn--secondary',
          onClick: () => showCostCatEditDialog(cat),
        }, 'Edit'),
        ...(cat.is_builtin
          ? []
          : [el('button', {
              className: 'btn btn--sm btn--danger',
              onClick: () => confirmCostCatDelete(cat),
            }, 'Delete')]
        ),
      ),
    );
    tbody.appendChild(row);
  }
  table.appendChild(tbody);
  tableContainer.appendChild(table);
}

// ===== Add/Edit Dialog =====

/**
 * Show the add/edit cost category dialog.
 * @param {CostCategoryDef|null} costCat
 */
function showCostCatEditDialog(costCat) {
  const overlay = document.getElementById('modal-overlay');
  if (!overlay) return;

  overlay.innerHTML = '';
  overlay.style.display = 'flex';

  const isEdit = costCat !== null;
  const title = isEdit ? 'Edit Cost Category' : 'Add Custom Cost Category';

  const modal = el('div', { className: 'modal' },
    el('div', { className: 'modal__header' },
      el('h2', { className: 'modal__title' }, title),
      el('button', { className: 'modal__close', onClick: closeCostCatModal }, '\u00d7'),
    ),
    el('div', { className: 'modal__body' },
      el('div', { className: 'form-row' },
        el('div', { className: 'form-group' },
          el('label', { className: 'form-label' }, 'Code'),
          el('span', { className: 'form-hint' }, 'Uppercase identifier, e.g., PERMITS'),
          el('input', {
            className: 'form-input',
            id: 'edit-cc-code',
            type: 'text',
            placeholder: 'PERMITS',
            value: isEdit ? costCat.code : '',
            ...(isEdit && costCat.is_builtin ? { disabled: 'disabled' } : {}),
          }),
        ),
        el('div', { className: 'form-group' },
          el('label', { className: 'form-label' }, 'Display Order'),
          el('span', { className: 'form-hint' }, 'Numeric sort position'),
          el('input', {
            className: 'form-input',
            id: 'edit-cc-order',
            type: 'number',
            placeholder: '8',
            value: isEdit ? String(costCat.display_order || 0) : '',
          }),
        ),
      ),
      el('div', { className: 'form-group' },
        el('label', { className: 'form-label' }, 'Name'),
        el('input', {
          className: 'form-input',
          id: 'edit-cc-name',
          type: 'text',
          placeholder: 'Permits & Fees',
          value: isEdit ? costCat.name : '',
        }),
      ),
      el('div', { className: 'form-group' },
        el('label', { className: 'form-label' }, 'Description'),
        el('textarea', {
          className: 'form-input',
          id: 'edit-cc-description',
          rows: '2',
          placeholder: 'Describe how this cost category is used...',
          value: isEdit ? costCat.description : '',
        }),
      ),
      el('div', { className: 'form-row' },
        el('div', { className: 'form-group' },
          el('label', { className: 'form-label' }, 'Aggregation Rule'),
          el('span', { className: 'form-hint' }, 'How line items in this category roll up in budget reports'),
          el('select', { className: 'form-input', id: 'edit-cc-aggregation' },
            ...AGGREGATION_RULES.map((rule) =>
              el('option', {
                value: rule,
                ...(isEdit && costCat.aggregation_rule === rule ? { selected: 'selected' } : {}),
              }, `${rule} — ${aggregationDescription(rule)}`),
            ),
          ),
        ),
        el('div', { className: 'form-group' },
          el('label', { className: 'form-label' }, 'Chip Color Class'),
          el('span', { className: 'form-hint' }, 'CSS class suffix for color coding'),
          el('input', {
            className: 'form-input',
            id: 'edit-cc-chip',
            type: 'text',
            placeholder: 'material',
            value: isEdit ? (costCat.chip_class || '') : '',
          }),
        ),
      ),
      el('div', { id: 'cc-edit-status', style: { display: 'none' } }),
    ),
    el('div', { className: 'modal__footer' },
      el('button', { className: 'btn btn--secondary', onClick: closeCostCatModal }, 'Cancel'),
      el('button', {
        className: 'btn btn--primary',
        onClick: () => saveCostCatEditDialog(isEdit ? costCat.id : null, isEdit ? costCat.is_builtin : false),
      }, isEdit ? 'Save Changes' : 'Add Cost Category'),
    ),
  );

  overlay.appendChild(modal);
}

/**
 * Human-readable description of an aggregation rule.
 * @param {string} rule
 * @returns {string}
 */
function aggregationDescription(rule) {
  switch (rule) {
    case 'SUM': return 'sum all line item amounts';
    case 'AVERAGE': return 'average of line item amounts';
    case 'MAX': return 'maximum line item amount';
    case 'LAST': return 'use latest line item amount';
    default: return '';
  }
}

/**
 * Save from the edit dialog.
 * @param {string|null} existingId
 * @param {boolean} isBuiltin
 */
async function saveCostCatEditDialog(existingId, isBuiltin) {
  const code = /** @type {HTMLInputElement|null} */ (document.getElementById('edit-cc-code'));
  const name = /** @type {HTMLInputElement|null} */ (document.getElementById('edit-cc-name'));
  const desc = /** @type {HTMLTextAreaElement|null} */ (document.getElementById('edit-cc-description'));
  const order = /** @type {HTMLInputElement|null} */ (document.getElementById('edit-cc-order'));
  const agg = /** @type {HTMLSelectElement|null} */ (document.getElementById('edit-cc-aggregation'));
  const chip = /** @type {HTMLInputElement|null} */ (document.getElementById('edit-cc-chip'));
  const statusDiv = document.getElementById('cc-edit-status');

  if (!code || !name || !desc || !order || !agg || !chip || !statusDiv) return;

  const codeVal = code.value.trim().toUpperCase();
  const nameVal = name.value.trim();

  if (!codeVal) {
    statusDiv.style.display = 'block';
    statusDiv.className = 'alert alert--warning';
    statusDiv.textContent = 'Code is required.';
    return;
  }

  if (!nameVal) {
    statusDiv.style.display = 'block';
    statusDiv.className = 'alert alert--warning';
    statusDiv.textContent = 'Name is required.';
    return;
  }

  // Ensure the store has been seeded if this is the first edit
  const currentCats = await getAllRecords(STORES.costCategories);
  if (currentCats.length === 0) {
    // Seed defaults before adding/editing
    for (const cat of DEFAULT_COST_CATEGORIES) {
      await putRecord(STORES.costCategories, { ...cat });
    }
  }

  /** @type {Record<string, any>} */
  const record = {
    code: codeVal,
    name: nameVal,
    description: desc.value.trim(),
    display_order: parseInt(order.value, 10) || 0,
    aggregation_rule: agg.value || 'SUM',
    is_builtin: isBuiltin,
    chip_class: chip.value.trim() || codeVal.toLowerCase(),
  };

  if (existingId) {
    record.id = existingId;
  }

  const action = existingId ? 'updated' : 'created';

  await putRecord(STORES.costCategories, record);

  const allCats = await getAllRecords(STORES.costCategories);
  await createCatalogVersion('costCategories', allCats, 'user', `${action} cost category ${codeVal}`);
  await logAuditEvent(action, 'costCategories', record.id || '', null, 'user', { code: codeVal });

  closeCostCatModal();
  await refreshCostCatVersionBar();
  await refreshCostCatTable();
}

// ===== Delete =====

/**
 * Confirm and delete a custom cost category.
 * @param {CostCategoryDef} costCat
 */
async function confirmCostCatDelete(costCat) {
  if (costCat.is_builtin) {
    alert('Built-in cost categories cannot be deleted.');
    return;
  }

  if (!confirm(`Delete cost category "${costCat.code} — ${costCat.name}"?`)) {
    return;
  }

  await deleteRecord(STORES.costCategories, costCat.id);

  const allCats = await getAllRecords(STORES.costCategories);
  await createCatalogVersion('costCategories', allCats, 'user', `Deleted cost category ${costCat.code}`);
  await logAuditEvent('deleted', 'costCategories', costCat.id, null, 'user', { code: costCat.code });

  await refreshCostCatVersionBar();
  await refreshCostCatTable();
}

// ===== Modal Helpers =====

function closeCostCatModal() {
  const overlay = document.getElementById('modal-overlay');
  if (overlay) {
    overlay.style.display = 'none';
    overlay.innerHTML = '';
  }
}
