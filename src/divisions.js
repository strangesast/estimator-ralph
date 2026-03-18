/**
 * Divisions catalog module for ExcelEstimates.
 * Data-driven division entries with code, name, description, and associated cost code ranges.
 * Divisions organize cost codes into CSI MasterFormat groups.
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
 * @typedef {Object} Division
 * @property {string} id
 * @property {string} code - e.g. '09'
 * @property {string} name - e.g. 'Finishes'
 * @property {string} description
 * @property {string} cost_code_range_start - Start of associated cost code range (e.g. '090-000')
 * @property {string} cost_code_range_end - End of associated cost code range (e.g. '099-999')
 * @property {number} display_order - Sort order for UI display
 * @property {string} createdAt
 * @property {string} updatedAt
 */

// ===== Sample Data =====

/** @type {Omit<Division, 'id' | 'createdAt' | 'updatedAt'>[]} */
const SAMPLE_DIVISIONS = [
  { code: '01', name: 'General Requirements', description: 'General conditions, overhead, and project-wide requirements.', cost_code_range_start: '010-000', cost_code_range_end: '019-999', display_order: 1 },
  { code: '02', name: 'Existing Conditions', description: 'Site assessment, demolition, and hazardous material remediation.', cost_code_range_start: '020-000', cost_code_range_end: '029-999', display_order: 2 },
  { code: '03', name: 'Concrete', description: 'Concrete formwork, reinforcement, cast-in-place, and precast.', cost_code_range_start: '030-000', cost_code_range_end: '039-999', display_order: 3 },
  { code: '05', name: 'Metals', description: 'Structural steel, metal framing, and miscellaneous metals.', cost_code_range_start: '050-000', cost_code_range_end: '059-999', display_order: 5 },
  { code: '06', name: 'Wood, Plastics, and Composites', description: 'Rough carpentry, finish carpentry, and millwork.', cost_code_range_start: '060-000', cost_code_range_end: '069-999', display_order: 6 },
  { code: '07', name: 'Thermal and Moisture Protection', description: 'Insulation, roofing, waterproofing, and fireproofing.', cost_code_range_start: '070-000', cost_code_range_end: '079-999', display_order: 7 },
  { code: '08', name: 'Openings', description: 'Doors, windows, glazing, and hardware.', cost_code_range_start: '080-000', cost_code_range_end: '089-999', display_order: 8 },
  { code: '09', name: 'Finishes', description: 'Plaster, gypsum board, tiling, ceilings, flooring, and painting.', cost_code_range_start: '090-000', cost_code_range_end: '099-999', display_order: 9 },
  { code: '22', name: 'Plumbing', description: 'Plumbing fixtures, piping, and equipment.', cost_code_range_start: '220-000', cost_code_range_end: '229-999', display_order: 22 },
  { code: '23', name: 'HVAC', description: 'Heating, ventilation, and air conditioning systems.', cost_code_range_start: '230-000', cost_code_range_end: '239-999', display_order: 23 },
  { code: '26', name: 'Electrical', description: 'Electrical distribution, lighting, and communications.', cost_code_range_start: '260-000', cost_code_range_end: '269-999', display_order: 26 },
  { code: '31', name: 'Earthwork', description: 'Site clearing, excavation, grading, and backfill.', cost_code_range_start: '310-000', cost_code_range_end: '319-999', display_order: 31 },
];

/**
 * Load sample divisions into the database.
 */
export async function loadSampleDivisions() {
  const existing = await getAllRecords(STORES.divisions);
  for (const rec of existing) {
    await deleteRecord(STORES.divisions, rec.id);
  }

  for (const div of SAMPLE_DIVISIONS) {
    await putRecord(STORES.divisions, { ...div });
  }

  const all = await getAllRecords(STORES.divisions);
  await createCatalogVersion('divisions', all, 'system', `Loaded ${all.length} sample divisions`);
  await logAuditEvent('imported', 'divisions', '', null, 'system', { count: all.length });
}

// ===== UI Rendering =====

/**
 * Render the Divisions catalog view.
 * @param {HTMLElement} container
 */
export async function renderDivisions(container) {
  container.appendChild(
    pageHeader(
      'Divisions',
      'Divisions organize cost codes into CSI MasterFormat groups. Each division defines a code, name, description, and associated cost code ranges.',
    ),
  );

  // Toolbar
  const toolbar = el('div', { className: 'toolbar' },
    el('div', { className: 'toolbar__search' },
      el('input', {
        className: 'form-input',
        type: 'text',
        placeholder: 'Search divisions...',
        id: 'division-search',
      }),
    ),
    el('div', { className: 'toolbar__actions' },
      el('button', {
        className: 'btn btn--primary',
        id: 'add-division-btn',
      }, 'Add Division'),
    ),
  );
  container.appendChild(toolbar);

  // Version bar
  const versionBar = el('div', { className: 'version-bar', id: 'division-version-bar' });
  container.appendChild(versionBar);

  // Table container
  const tableContainer = el('div', { id: 'divisions-table-container' });
  container.appendChild(tableContainer);

  // Modal placeholder
  const modalOverlay = el('div', { className: 'modal-overlay', id: 'modal-overlay', style: { display: 'none' } });
  container.appendChild(modalOverlay);

  await refreshDivisionVersionBar();
  await refreshDivisionTable();

  // Wire events
  const searchInput = document.getElementById('division-search');
  if (searchInput) {
    searchInput.addEventListener('input', () => refreshDivisionTable());
  }

  const addBtn = document.getElementById('add-division-btn');
  if (addBtn) {
    addBtn.addEventListener('click', () => showDivisionEditDialog(null));
  }
}

// ===== Version Bar =====

async function refreshDivisionVersionBar() {
  const bar = document.getElementById('division-version-bar');
  if (!bar) return;

  const versions = await getAllRecords(STORES.catalogVersions);
  const divVersions = versions
    .filter((v) => v.type === 'divisions')
    .sort((a, b) => (a.createdAt > b.createdAt ? -1 : 1));

  const allDivs = await getAllRecords(STORES.divisions);

  bar.innerHTML = '';
  if (divVersions.length > 0) {
    const latest = divVersions[0];
    const date = new Date(latest.createdAt).toLocaleDateString();
    bar.appendChild(
      el('span', { className: 'version-bar__text' },
        `${allDivs.length} divisions · Version ${divVersions.length} · Last updated ${date}`,
      ),
    );
  } else {
    bar.appendChild(
      el('span', { className: 'version-bar__text' }, `${allDivs.length} divisions · No versions yet`),
    );
  }
}

// ===== Table =====

/**
 * Get the current search query.
 * @returns {string}
 */
function getDivisionSearchQuery() {
  const input = /** @type {HTMLInputElement|null} */ (document.getElementById('division-search'));
  return input ? input.value.trim().toLowerCase() : '';
}

async function refreshDivisionTable() {
  const tableContainer = document.getElementById('divisions-table-container');
  if (!tableContainer) return;
  tableContainer.innerHTML = '';

  const allDivs = await getAllRecords(STORES.divisions);
  const query = getDivisionSearchQuery();

  /** @type {Record<string, any>[]} */
  const filtered = query
    ? allDivs.filter((d) => {
        const searchable = `${d.code} ${d.name} ${d.description}`.toLowerCase();
        return searchable.includes(query);
      })
    : allDivs;

  filtered.sort((a, b) => (a.display_order || 0) - (b.display_order || 0));

  if (filtered.length === 0 && allDivs.length === 0) {
    tableContainer.appendChild(
      emptyState(
        'No divisions defined',
        'Divisions organize cost codes into CSI MasterFormat groups. Add divisions manually or load sample data.',
        el('div', { className: 'empty-state__actions' },
          el('button', {
            className: 'btn btn--primary',
            onClick: () => showDivisionEditDialog(null),
          }, 'Add Division'),
          el('button', {
            className: 'btn btn--secondary',
            onClick: async () => {
              await loadSampleDivisions();
              await refreshDivisionVersionBar();
              await refreshDivisionTable();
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
        el('p', { style: { color: 'var(--color-text-secondary)' } }, `No divisions match "${getDivisionSearchQuery()}".`),
      ),
    );
    return;
  }

  const table = el('table', { className: 'table card' },
    el('thead', {},
      el('tr', {},
        el('th', { style: { width: '60px' } }, 'Code'),
        el('th', {}, 'Name'),
        el('th', {}, 'Description'),
        el('th', {}, 'Cost Code Range'),
        el('th', { style: { width: '100px' } }, 'Actions'),
      ),
    ),
  );

  const tbody = el('tbody', {});
  for (const div of filtered) {
    const rangeText = div.cost_code_range_start && div.cost_code_range_end
      ? `${div.cost_code_range_start} – ${div.cost_code_range_end}`
      : '—';

    const row = el('tr', {},
      el('td', {},
        el('span', { className: 'chip chip--labor', style: { fontWeight: '600' } }, div.code || ''),
      ),
      el('td', { style: { fontWeight: '500' } }, div.name || ''),
      el('td', { style: { color: 'var(--color-text-secondary)', fontSize: 'var(--font-size-sm)' } }, div.description || ''),
      el('td', { style: { fontFamily: 'var(--font-mono)', fontSize: 'var(--font-size-sm)' } }, rangeText),
      el('td', { className: 'actions-cell' },
        el('button', {
          className: 'btn btn--sm btn--secondary',
          onClick: () => showDivisionEditDialog(div),
        }, 'Edit'),
        el('button', {
          className: 'btn btn--sm btn--danger',
          onClick: () => confirmDivisionDelete(div),
        }, 'Delete'),
      ),
    );
    tbody.appendChild(row);
  }
  table.appendChild(tbody);
  tableContainer.appendChild(table);
}

// ===== Add/Edit Dialog =====

/**
 * Show the add/edit division dialog.
 * @param {Record<string, any>|null} division
 */
function showDivisionEditDialog(division) {
  const overlay = document.getElementById('modal-overlay');
  if (!overlay) return;

  overlay.innerHTML = '';
  overlay.style.display = 'flex';

  const isEdit = division !== null;
  const title = isEdit ? 'Edit Division' : 'Add Division';

  const modal = el('div', { className: 'modal' },
    el('div', { className: 'modal__header' },
      el('h2', { className: 'modal__title' }, title),
      el('button', { className: 'modal__close', onClick: closeDivisionModal }, '\u00d7'),
    ),
    el('div', { className: 'modal__body' },
      el('div', { className: 'form-row' },
        el('div', { className: 'form-group' },
          el('label', { className: 'form-label' }, 'Code'),
          el('span', { className: 'form-hint' }, 'CSI division number, e.g., 09'),
          el('input', {
            className: 'form-input',
            id: 'edit-div-code',
            type: 'text',
            placeholder: '09',
            value: isEdit ? division.code : '',
          }),
        ),
        el('div', { className: 'form-group' },
          el('label', { className: 'form-label' }, 'Display Order'),
          el('span', { className: 'form-hint' }, 'Numeric sort order'),
          el('input', {
            className: 'form-input',
            id: 'edit-div-order',
            type: 'number',
            placeholder: '9',
            value: isEdit ? String(division.display_order || 0) : '',
          }),
        ),
      ),
      el('div', { className: 'form-group' },
        el('label', { className: 'form-label' }, 'Name'),
        el('input', {
          className: 'form-input',
          id: 'edit-div-name',
          type: 'text',
          placeholder: 'Finishes',
          value: isEdit ? division.name : '',
        }),
      ),
      el('div', { className: 'form-group' },
        el('label', { className: 'form-label' }, 'Description'),
        el('textarea', {
          className: 'form-input',
          id: 'edit-div-description',
          rows: '2',
          placeholder: 'Plaster, gypsum board, tiling, ceilings, flooring, and painting.',
          value: isEdit ? division.description : '',
        }),
      ),
      el('div', { className: 'form-section-label' }, 'Associated Cost Code Range'),
      el('div', { className: 'form-row' },
        el('div', { className: 'form-group' },
          el('label', { className: 'form-label' }, 'Range Start'),
          el('span', { className: 'form-hint' }, 'e.g., 090-000'),
          el('input', {
            className: 'form-input',
            id: 'edit-div-range-start',
            type: 'text',
            placeholder: '090-000',
            value: isEdit ? division.cost_code_range_start : '',
          }),
        ),
        el('div', { className: 'form-group' },
          el('label', { className: 'form-label' }, 'Range End'),
          el('span', { className: 'form-hint' }, 'e.g., 099-999'),
          el('input', {
            className: 'form-input',
            id: 'edit-div-range-end',
            type: 'text',
            placeholder: '099-999',
            value: isEdit ? division.cost_code_range_end : '',
          }),
        ),
      ),
      el('div', { id: 'div-edit-status', style: { display: 'none' } }),
    ),
    el('div', { className: 'modal__footer' },
      el('button', { className: 'btn btn--secondary', onClick: closeDivisionModal }, 'Cancel'),
      el('button', {
        className: 'btn btn--primary',
        onClick: () => saveDivisionEditDialog(isEdit ? division.id : null),
      }, isEdit ? 'Save Changes' : 'Add Division'),
    ),
  );

  overlay.appendChild(modal);
}

/**
 * Save from the edit dialog.
 * @param {string|null} existingId
 */
async function saveDivisionEditDialog(existingId) {
  const code = /** @type {HTMLInputElement|null} */ (document.getElementById('edit-div-code'));
  const name = /** @type {HTMLInputElement|null} */ (document.getElementById('edit-div-name'));
  const desc = /** @type {HTMLTextAreaElement|null} */ (document.getElementById('edit-div-description'));
  const order = /** @type {HTMLInputElement|null} */ (document.getElementById('edit-div-order'));
  const rangeStart = /** @type {HTMLInputElement|null} */ (document.getElementById('edit-div-range-start'));
  const rangeEnd = /** @type {HTMLInputElement|null} */ (document.getElementById('edit-div-range-end'));
  const statusDiv = document.getElementById('div-edit-status');

  if (!code || !name || !desc || !order || !rangeStart || !rangeEnd || !statusDiv) return;

  const codeVal = code.value.trim();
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

  /** @type {Record<string, any>} */
  const record = {
    code: codeVal,
    name: nameVal,
    description: desc.value.trim(),
    display_order: parseInt(order.value, 10) || 0,
    cost_code_range_start: rangeStart.value.trim(),
    cost_code_range_end: rangeEnd.value.trim(),
  };

  if (existingId) {
    record.id = existingId;
  }

  const action = existingId ? 'updated' : 'created';

  await putRecord(STORES.divisions, record);

  const allDivs = await getAllRecords(STORES.divisions);
  await createCatalogVersion('divisions', allDivs, 'user', `${action} division ${codeVal}`);
  await logAuditEvent(action, 'divisions', record.id || '', null, 'user', { code: codeVal });

  closeDivisionModal();
  await refreshDivisionVersionBar();
  await refreshDivisionTable();
}

// ===== Delete =====

/**
 * Confirm and delete a division.
 * @param {Record<string, any>} division
 */
async function confirmDivisionDelete(division) {
  if (!confirm(`Delete division "${division.code} — ${division.name}"?`)) {
    return;
  }

  await deleteRecord(STORES.divisions, division.id);

  const allDivs = await getAllRecords(STORES.divisions);
  await createCatalogVersion('divisions', allDivs, 'user', `Deleted division ${division.code}`);
  await logAuditEvent('deleted', 'divisions', division.id, null, 'user', { code: division.code });

  await refreshDivisionVersionBar();
  await refreshDivisionTable();
}

// ===== Modal Helpers =====

function closeDivisionModal() {
  const overlay = document.getElementById('modal-overlay');
  if (overlay) {
    overlay.style.display = 'none';
    overlay.innerHTML = '';
  }
}
