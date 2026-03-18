/**
 * Main application entry point.
 * Hash-based router swaps views in the main content area.
 */

import { openDatabase } from './db.js';
import { renderMain, buildTable, escapeHtml, formatDate } from './ui.js';
import {
  getCostCodes,
  getCostCodeVersion,
  createCostCode,
  updateCostCode,
  deleteCostCode,
  importCostCodesFromCSV,
  COST_CODE_COLUMNS,
  COST_CODE_HEADERS,
} from './cost-codes.js';
import {
  getMaterialCodes,
  getMaterialCodeVersion,
  createMaterialCode,
  updateMaterialCode,
  deleteMaterialCode,
  importMaterialCodesFromCSV,
  MATERIAL_CODE_COLUMNS,
  MATERIAL_CODE_KEY_COLUMNS,
  MATERIAL_CODE_HEADERS,
} from './material-codes.js';

/** Route definitions: hash path → render function
 * @type {Record<string, (params?: string[]) => void>}
 */
const routes = {
  '/projects': renderProjects,
  '/cost-codes': renderCostCodesView,
  '/material-codes': renderMaterialCodes,
  '/wage-calculator': renderWageCalculator,
  '/audit-log': renderAuditLog,
};

/**
 * Parse the current hash into a route path and params.
 * @returns {{ path: string, params: string[] }}
 */
function parseHash() {
  const hash = window.location.hash.slice(1) || '/projects';
  const segments = hash.split('/').filter(Boolean);
  const path = '/' + segments[0];
  const params = segments.slice(1);
  return { path, params };
}

/**
 * Update the active nav link.
 * @param {string} path
 */
function updateActiveNav(path) {
  document.querySelectorAll('.nav-link').forEach((link) => {
    const route = link.getAttribute('data-route');
    if (route === path) {
      link.classList.add('active');
    } else {
      link.classList.remove('active');
    }
  });
}

/**
 * Route to the correct view based on current hash.
 */
function handleRoute() {
  const { path, params } = parseHash();
  updateActiveNav(path);

  const renderer = routes[path];
  if (renderer) {
    renderer(params);
  } else {
    renderMain(`<div class="empty-state"><h2>Page not found</h2><p>Navigate using the sidebar.</p></div>`);
  }
}

// --- View renderers ---

function renderProjects() {
  renderMain(`
    <h2 class="view-title">Projects</h2>
    <div class="card">
      <div class="empty-state">
        <p>No projects yet. Create your first estimate project.</p>
        <button class="btn btn-primary" style="margin-top: var(--spacing-md)">New Project</button>
      </div>
    </div>
  `);
}

async function renderCostCodesView() {
  renderMain(`<h2 class="view-title">Cost Codes</h2><div class="card"><p>Loading...</p></div>`);

  const [codes, version] = await Promise.all([getCostCodes(), getCostCodeVersion()]);

  const versionInfo = version
    ? `<span class="version-badge">v${version.parentVersionId ? '...' : '1'} &mdash; ${escapeHtml(formatDate(version.timestamp))}</span>`
    : '<span class="version-badge">No version</span>';

  const tableColumns = ['code', 'description', 'division', 'costType', 'unit', 'laborType'];

  let tableHtml = '';
  if (codes.length === 0) {
    tableHtml = `<div class="empty-state"><p>No cost codes loaded. Import from CSV to get started.</p></div>`;
  } else {
    // Build table with action column
    const headerRow = tableColumns
      .map((col) => `<th>${COST_CODE_HEADERS[col] || col}</th>`)
      .join('') + '<th>Actions</th>';
    const bodyRows = codes
      .map(
        (row) =>
          '<tr>' +
          tableColumns.map((col) => `<td>${escapeHtml(String(/** @type {Record<string, any>} */ (row)[col] ?? ''))}</td>`).join('') +
          `<td class="action-cell">
            <button class="btn btn-secondary btn-sm" data-action="edit" data-id="${escapeHtml(row.id)}">Edit</button>
            <button class="btn btn-danger btn-sm" data-action="delete" data-id="${escapeHtml(row.id)}">Delete</button>
          </td>` +
          '</tr>'
      )
      .join('');
    tableHtml = `<div class="table-scroll"><table class="data-table"><thead><tr>${headerRow}</tr></thead><tbody>${bodyRows}</tbody></table></div>`;
  }

  renderMain(`
    <div class="view-header">
      <h2 class="view-title">Cost Codes</h2>
      ${versionInfo}
    </div>
    <div class="toolbar">
      <button class="btn btn-primary" id="btn-add-cost-code">Add Cost Code</button>
      <button class="btn btn-secondary" id="btn-import-csv">Import CSV</button>
      <input type="file" id="csv-file-input" accept=".csv" style="display:none">
      <span class="record-count">${codes.length} records</span>
    </div>
    <div class="card">
      ${tableHtml}
    </div>
    <div id="cost-code-modal" class="modal" style="display:none">
      <div class="modal-backdrop"></div>
      <div class="modal-content card">
        <h3 id="modal-title">Add Cost Code</h3>
        <form id="cost-code-form">
          <input type="hidden" id="cc-id" value="">
          ${COST_CODE_COLUMNS.map(
            (col) => `
            <div class="form-group">
              <label class="form-label" for="cc-${col}">${COST_CODE_HEADERS[col] || col}</label>
              <input class="form-input" type="text" id="cc-${col}" name="${col}">
            </div>`
          ).join('')}
          <div class="modal-actions">
            <button type="submit" class="btn btn-primary">Save</button>
            <button type="button" class="btn btn-secondary" id="btn-cancel-modal">Cancel</button>
          </div>
        </form>
      </div>
    </div>
  `);

  // Wire up event listeners
  setupCostCodeListeners(codes);
}

/**
 * Set up event listeners for the cost codes view.
 * @param {Record<string, any>[]} codes
 */
function setupCostCodeListeners(codes) {
  const addBtn = document.getElementById('btn-add-cost-code');
  const importBtn = document.getElementById('btn-import-csv');
  const fileInput = /** @type {HTMLInputElement|null} */ (document.getElementById('csv-file-input'));
  const modal = document.getElementById('cost-code-modal');
  const form = /** @type {HTMLFormElement|null} */ (document.getElementById('cost-code-form'));
  const cancelBtn = document.getElementById('btn-cancel-modal');
  const modalTitle = document.getElementById('modal-title');
  const idField = /** @type {HTMLInputElement|null} */ (document.getElementById('cc-id'));

  if (addBtn && modal && modalTitle && idField) {
    addBtn.addEventListener('click', () => {
      modalTitle.textContent = 'Add Cost Code';
      idField.value = '';
      if (form) form.reset();
      modal.style.display = 'flex';
    });
  }

  if (cancelBtn && modal) {
    cancelBtn.addEventListener('click', () => {
      modal.style.display = 'none';
    });
    const backdrop = modal.querySelector('.modal-backdrop');
    if (backdrop) {
      backdrop.addEventListener('click', () => {
        modal.style.display = 'none';
      });
    }
  }

  if (importBtn && fileInput) {
    importBtn.addEventListener('click', () => fileInput.click());
    fileInput.addEventListener('change', async () => {
      const file = fileInput.files && fileInput.files[0];
      if (!file) return;
      const text = await file.text();
      await importCostCodesFromCSV(text, 'user');
      renderCostCodesView();
    });
  }

  if (form && modal && idField) {
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const formData = new FormData(form);
      /** @type {Record<string, any>} */
      const data = {};
      for (const col of COST_CODE_COLUMNS) {
        data[col] = /** @type {string} */ (formData.get(col)) || '';
      }

      if (idField.value) {
        await updateCostCode(idField.value, data, 'user');
      } else {
        await createCostCode(/** @type {any} */ (data), 'user');
      }
      modal.style.display = 'none';
      renderCostCodesView();
    });
  }

  // Edit and delete buttons
  document.querySelectorAll('[data-action="edit"]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.getAttribute('data-id');
      const code = codes.find((c) => c.id === id);
      if (!code || !modal || !modalTitle || !idField) return;
      modalTitle.textContent = 'Edit Cost Code';
      idField.value = id || '';
      for (const col of COST_CODE_COLUMNS) {
        const input = /** @type {HTMLInputElement|null} */ (document.getElementById(`cc-${col}`));
        if (input) input.value = /** @type {Record<string, any>} */ (code)[col] || '';
      }
      modal.style.display = 'flex';
    });
  });

  document.querySelectorAll('[data-action="delete"]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = btn.getAttribute('data-id');
      if (!id) return;
      const code = codes.find((c) => c.id === id);
      if (code && confirm(`Delete cost code ${code.code}?`)) {
        await deleteCostCode(id, 'user');
        renderCostCodesView();
      }
    });
  });
}

/** Whether to show all 79 columns or just key columns in the material codes view. */
let materialCodesShowAll = false;

async function renderMaterialCodes() {
  renderMain(`<h2 class="view-title">Material Codes</h2><div class="card"><p>Loading...</p></div>`);

  const [codes, version] = await Promise.all([getMaterialCodes(), getMaterialCodeVersion()]);

  const versionInfo = version
    ? `<span class="version-badge">v${version.parentVersionId ? '...' : '1'} &mdash; ${escapeHtml(formatDate(version.timestamp))}</span>`
    : '<span class="version-badge">No version</span>';

  const tableColumns = materialCodesShowAll ? MATERIAL_CODE_COLUMNS : MATERIAL_CODE_KEY_COLUMNS;

  let tableHtml = '';
  if (codes.length === 0) {
    tableHtml = `<div class="empty-state"><p>No material codes loaded. Import from CSV to get started.</p></div>`;
  } else {
    const headerRow = tableColumns
      .map((col) => `<th>${MATERIAL_CODE_HEADERS[col] || col}</th>`)
      .join('') + '<th>Actions</th>';
    const bodyRows = codes
      .map(
        (row) =>
          '<tr>' +
          tableColumns.map((col) => `<td>${escapeHtml(String(/** @type {Record<string, any>} */ (row)[col] ?? ''))}</td>`).join('') +
          `<td class="action-cell">
            <button class="btn btn-secondary btn-sm" data-action="mc-edit" data-id="${escapeHtml(row.id)}">Edit</button>
            <button class="btn btn-danger btn-sm" data-action="mc-delete" data-id="${escapeHtml(row.id)}">Delete</button>
          </td>` +
          '</tr>'
      )
      .join('');
    tableHtml = `<div class="table-scroll"><table class="data-table"><thead><tr>${headerRow}</tr></thead><tbody>${bodyRows}</tbody></table></div>`;
  }

  const toggleLabel = materialCodesShowAll ? 'Show Key Columns' : 'Show All 79 Columns';

  renderMain(`
    <div class="view-header">
      <h2 class="view-title">Material Codes</h2>
      ${versionInfo}
    </div>
    <div class="toolbar">
      <button class="btn btn-primary" id="btn-add-material-code">Add Material Code</button>
      <button class="btn btn-secondary" id="btn-import-mc-csv">Import CSV</button>
      <input type="file" id="mc-csv-file-input" accept=".csv" style="display:none">
      <button class="btn btn-secondary" id="btn-toggle-mc-columns">${toggleLabel}</button>
      <span class="record-count">${codes.length} records</span>
    </div>
    <div class="card">
      ${tableHtml}
    </div>
    <div id="material-code-modal" class="modal" style="display:none">
      <div class="modal-backdrop"></div>
      <div class="modal-content card">
        <h3 id="mc-modal-title">Add Material Code</h3>
        <form id="material-code-form">
          <input type="hidden" id="mc-id" value="">
          ${MATERIAL_CODE_KEY_COLUMNS.filter((c) => c !== 'status').map(
            (col) => `
            <div class="form-group">
              <label class="form-label" for="mc-${col}">${MATERIAL_CODE_HEADERS[col] || col}</label>
              <input class="form-input" type="text" id="mc-${col}" name="${col}">
            </div>`
          ).join('')}
          <details class="form-details">
            <summary class="form-details-summary">Additional Fields</summary>
            ${MATERIAL_CODE_COLUMNS.filter((c) => !MATERIAL_CODE_KEY_COLUMNS.includes(c) && c !== 'status').map(
              (col) => `
              <div class="form-group">
                <label class="form-label" for="mc-${col}">${MATERIAL_CODE_HEADERS[col] || col}</label>
                <input class="form-input" type="text" id="mc-${col}" name="${col}">
              </div>`
            ).join('')}
          </details>
          <div class="form-group">
            <label class="form-label" for="mc-status">Status</label>
            <input class="form-input" type="text" id="mc-status" name="status" value="active">
          </div>
          <div class="modal-actions">
            <button type="submit" class="btn btn-primary">Save</button>
            <button type="button" class="btn btn-secondary" id="btn-cancel-mc-modal">Cancel</button>
          </div>
        </form>
      </div>
    </div>
  `);

  setupMaterialCodeListeners(codes);
}

/**
 * Set up event listeners for the material codes view.
 * @param {Record<string, any>[]} codes
 */
function setupMaterialCodeListeners(codes) {
  const addBtn = document.getElementById('btn-add-material-code');
  const importBtn = document.getElementById('btn-import-mc-csv');
  const fileInput = /** @type {HTMLInputElement|null} */ (document.getElementById('mc-csv-file-input'));
  const toggleBtn = document.getElementById('btn-toggle-mc-columns');
  const modal = document.getElementById('material-code-modal');
  const form = /** @type {HTMLFormElement|null} */ (document.getElementById('material-code-form'));
  const cancelBtn = document.getElementById('btn-cancel-mc-modal');
  const modalTitle = document.getElementById('mc-modal-title');
  const idField = /** @type {HTMLInputElement|null} */ (document.getElementById('mc-id'));

  if (addBtn && modal && modalTitle && idField) {
    addBtn.addEventListener('click', () => {
      modalTitle.textContent = 'Add Material Code';
      idField.value = '';
      if (form) form.reset();
      // Restore default status value after reset
      const statusInput = /** @type {HTMLInputElement|null} */ (document.getElementById('mc-status'));
      if (statusInput) statusInput.value = 'active';
      modal.style.display = 'flex';
    });
  }

  if (cancelBtn && modal) {
    cancelBtn.addEventListener('click', () => {
      modal.style.display = 'none';
    });
    const backdrop = modal.querySelector('.modal-backdrop');
    if (backdrop) {
      backdrop.addEventListener('click', () => {
        modal.style.display = 'none';
      });
    }
  }

  if (toggleBtn) {
    toggleBtn.addEventListener('click', () => {
      materialCodesShowAll = !materialCodesShowAll;
      renderMaterialCodes();
    });
  }

  if (importBtn && fileInput) {
    importBtn.addEventListener('click', () => fileInput.click());
    fileInput.addEventListener('change', async () => {
      const file = fileInput.files && fileInput.files[0];
      if (!file) return;
      const text = await file.text();
      await importMaterialCodesFromCSV(text, 'user');
      renderMaterialCodes();
    });
  }

  if (form && modal && idField) {
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const formData = new FormData(form);
      /** @type {Record<string, any>} */
      const data = {};
      for (const col of MATERIAL_CODE_COLUMNS) {
        data[col] = /** @type {string} */ (formData.get(col)) || '';
      }

      if (idField.value) {
        await updateMaterialCode(idField.value, data, 'user');
      } else {
        await createMaterialCode(/** @type {any} */ (data), 'user');
      }
      modal.style.display = 'none';
      renderMaterialCodes();
    });
  }

  // Edit and delete buttons
  document.querySelectorAll('[data-action="mc-edit"]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.getAttribute('data-id');
      const code = codes.find((c) => c.id === id);
      if (!code || !modal || !modalTitle || !idField) return;
      modalTitle.textContent = 'Edit Material Code';
      idField.value = id || '';
      for (const col of MATERIAL_CODE_COLUMNS) {
        const input = /** @type {HTMLInputElement|null} */ (document.getElementById(`mc-${col}`));
        if (input) input.value = /** @type {Record<string, any>} */ (code)[col] || '';
      }
      modal.style.display = 'flex';
    });
  });

  document.querySelectorAll('[data-action="mc-delete"]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = btn.getAttribute('data-id');
      if (!id) return;
      const code = codes.find((c) => c.id === id);
      if (code && confirm(`Delete material code ${code.code}?`)) {
        await deleteMaterialCode(id, 'user');
        renderMaterialCodes();
      }
    });
  });
}

function renderWageCalculator() {
  renderMain(`
    <h2 class="view-title">Wage Calculator</h2>
    <div class="card">
      <div class="empty-state">
        <p>No wage data loaded. Import from CSV to get started.</p>
        <button class="btn btn-primary" style="margin-top: var(--spacing-md)">Import CSV</button>
      </div>
    </div>
  `);
}

function renderAuditLog() {
  renderMain(`
    <h2 class="view-title">Audit Log</h2>
    <div class="card">
      <div class="empty-state">
        <p>No audit events recorded yet.</p>
      </div>
    </div>
  `);
}

// --- Init ---

async function init() {
  await openDatabase();
  window.addEventListener('hashchange', handleRoute);
  handleRoute();
}

init();
