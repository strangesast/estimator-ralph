/**
 * Scope Definitions module for ExcelEstimates.
 * Reusable work type templates that estimators select when setting up a project.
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
 * @typedef {'Interiors'|'Structure'|'Demolition'|'Mechanical'|'Electrical'|'Site Work'|'General'} ScopeCategory
 */

/**
 * @typedef {Object} ScopeCustomField
 * @property {string} field_name - Machine-readable name, e.g. 'floor_count'
 * @property {string} label - Display label, e.g. 'Floor Count'
 * @property {'text'|'number'|'select'|'boolean'} field_type - Input type
 * @property {string} default_value - Default value for the field
 * @property {string} options - Comma-separated options for select fields
 * @property {boolean} required - Whether the field is required
 */

/**
 * @typedef {Object} ScopeDefinition
 * @property {string} id
 * @property {string} code - e.g. 'gypsum-underlayment'
 * @property {string} name - Human-readable name
 * @property {string} description
 * @property {ScopeCategory} category - e.g. 'Interiors', 'Structure'
 * @property {string[]} takeoff_categories - Which takeoff data matches this scope
 * @property {string[]} default_calculation_templates - Auto-activated template codes
 * @property {ScopeCustomField[]} custom_fields - User-defined fields for this scope type
 * @property {string} createdAt
 * @property {string} updatedAt
 */

/** @type {ScopeCategory[]} */
const SCOPE_CATEGORIES = ['Interiors', 'Structure', 'Demolition', 'Mechanical', 'Electrical', 'Site Work', 'General'];

// ===== Sample Data =====

/** @type {Omit<ScopeDefinition, 'id' | 'createdAt' | 'updatedAt'>[]} */
const SAMPLE_SCOPE_DEFINITIONS = [
  {
    code: 'gypsum-underlayment',
    name: 'Gypsum Underlayment',
    description: 'Gypsum-based floor underlayment installation including material, labor, and equipment for mixing and pouring.',
    category: 'Interiors',
    takeoff_categories: ['flooring', 'underlayment', 'gypsum'],
    default_calculation_templates: ['gypsum-material', 'gypsum-labor'],
    custom_fields: [],
  },
  {
    code: 'metal-framing',
    name: 'Metal Framing',
    description: 'Light-gauge metal stud framing for walls and ceilings, including track, studs, headers, and bridging.',
    category: 'Structure',
    takeoff_categories: ['framing', 'metal-stud', 'walls'],
    default_calculation_templates: ['framing-material', 'framing-labor'],
    custom_fields: [],
  },
  {
    code: 'drywall-finishing',
    name: 'Drywall & Finishing',
    description: 'Drywall hanging, taping, mudding, and finishing to specified level. Includes board, joint compound, and tape.',
    category: 'Interiors',
    takeoff_categories: ['drywall', 'gypsum-board', 'finishing'],
    default_calculation_templates: ['drywall-material', 'drywall-labor'],
    custom_fields: [],
  },
  {
    code: 'acoustical-ceilings',
    name: 'Acoustical Ceilings',
    description: 'Suspended acoustical ceiling systems including grid, tiles, and hanging wire. Various tile types and grid patterns.',
    category: 'Interiors',
    takeoff_categories: ['ceilings', 'acoustical', 'suspended'],
    default_calculation_templates: ['ceiling-material', 'ceiling-labor'],
    custom_fields: [],
  },
  {
    code: 'demolition-interior',
    name: 'Interior Demolition',
    description: 'Selective interior demolition including removal of walls, ceilings, flooring, and fixtures. Includes debris disposal.',
    category: 'Demolition',
    takeoff_categories: ['demolition', 'removal', 'disposal'],
    default_calculation_templates: ['demo-labor', 'demo-equipment'],
    custom_fields: [],
  },
  {
    code: 'sound-mat',
    name: 'Sound Mat',
    description: 'Acoustic sound mat installation for floor assemblies. Includes mat material and adhesive for noise isolation between floors.',
    category: 'Interiors',
    takeoff_categories: ['acoustical', 'sound-mat', 'flooring'],
    default_calculation_templates: ['sound-mat-material'],
    custom_fields: [],
  },
  {
    code: 'equipment-travel',
    name: 'Equipment & Travel',
    description: 'Equipment rental, mobilization, and crew travel costs. Covers daily rental rates, vehicle mileage, and per diem allowances.',
    category: 'General',
    takeoff_categories: ['equipment', 'travel', 'mobilization'],
    default_calculation_templates: ['equip-rental', 'travel'],
    custom_fields: [],
  },
  {
    code: 'floor-systems',
    name: 'Floor Systems',
    description: 'Multi-story floor system estimating with per-floor geometric quantity calculations. Computes concrete volumes, slab areas, and cylinder/column quantities using geometric formulas for each floor level.',
    category: 'Structure',
    takeoff_categories: ['floors', 'concrete', 'slab', 'columns', 'floor-systems'],
    default_calculation_templates: ['floor-concrete-cylinders', 'floor-slab-area'],
    custom_fields: [
      { field_name: 'floor_count', label: 'Floor Count', field_type: 'number', default_value: '5', options: '', required: true },
      { field_name: 'typical_floor_height', label: 'Typical Floor Height (ft)', field_type: 'number', default_value: '10', options: '', required: true },
      { field_name: 'building_type', label: 'Building Type', field_type: 'select', default_value: 'residential', options: 'residential,commercial,mixed-use,parking', required: false },
    ],
  },
];

/**
 * Load sample scope definitions into the database.
 */
export async function loadSampleScopeDefinitions() {
  // Clear existing
  const existing = await getAllRecords(STORES.scopeDefinitions);
  for (const rec of existing) {
    await deleteRecord(STORES.scopeDefinitions, rec.id);
  }

  for (const def of SAMPLE_SCOPE_DEFINITIONS) {
    await putRecord(STORES.scopeDefinitions, { ...def });
  }

  const all = await getAllRecords(STORES.scopeDefinitions);
  await createCatalogVersion('scopeDefinitions', all, 'system', `Loaded ${all.length} sample scope definitions`);
  await logAuditEvent('imported', 'scopeDefinitions', '', null, 'system', { count: all.length });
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
      let value = '';
      if (csvString[i] === '"') {
        i++;
        while (i < len) {
          if (csvString[i] === '"') {
            if (i + 1 < len && csvString[i + 1] === '"') {
              value += '"';
              i += 2;
            } else {
              i++;
              break;
            }
          } else {
            value += csvString[i];
            i++;
          }
        }
        if (i < len && csvString[i] === ',') {
          i++;
          row.push(value);
          continue;
        }
      } else {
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
    if (i < len && csvString[i] === '\r') i++;
    if (i < len && csvString[i] === '\n') i++;
    if (row.length > 0 && !(row.length === 1 && row[0] === '')) {
      rows.push(row);
    }
  }
  return rows;
}

/**
 * Normalize a header string.
 * @param {string} header
 * @returns {string}
 */
function normalizeHeader(header) {
  return header.trim().toLowerCase().replace(/[\s_-]+/g, '_');
}

/**
 * Import scope definitions from CSV.
 * @param {string} csvString
 * @returns {Promise<{imported: number, skipped: number, warnings: string[]}>}
 */
export async function importScopeDefinitionsFromCSV(csvString) {
  const rows = parseCSV(csvString);
  if (rows.length < 2) {
    return { imported: 0, skipped: 0, warnings: ['CSV has no data rows.'] };
  }

  const headers = rows[0].map(normalizeHeader);

  const codeIdx = headers.findIndex((h) => h === 'code' || h === 'scope_code');
  const nameIdx = headers.findIndex((h) => h === 'name' || h === 'scope_name');
  const descIdx = headers.findIndex((h) => h === 'description' || h === 'desc');
  const catIdx = headers.findIndex((h) => h === 'category' || h === 'scope_category');
  const takeoffIdx = headers.findIndex((h) => h === 'takeoff_categories' || h === 'takeoff');
  const templatesIdx = headers.findIndex((h) => h === 'default_calculation_templates' || h === 'templates' || h === 'default_templates');

  if (codeIdx === -1) {
    return { imported: 0, skipped: 0, warnings: ['CSV missing required "code" column.'] };
  }

  /** @type {string[]} */
  const warnings = [];
  let imported = 0;
  let skipped = 0;

  const existing = await getAllRecords(STORES.scopeDefinitions);
  for (const rec of existing) {
    await deleteRecord(STORES.scopeDefinitions, rec.id);
  }

  for (let r = 1; r < rows.length; r++) {
    const row = rows[r];
    const code = (row[codeIdx] || '').trim();
    if (!code) {
      skipped++;
      warnings.push(`Row ${r + 1}: missing code, skipped.`);
      continue;
    }

    const name = nameIdx >= 0 ? (row[nameIdx] || '').trim() : code;
    const description = descIdx >= 0 ? (row[descIdx] || '').trim() : '';
    const category = catIdx >= 0 ? parseScopeCategory((row[catIdx] || '').trim()) : 'General';
    const takeoff_categories = takeoffIdx >= 0 ? parsePipeList((row[takeoffIdx] || '').trim()) : [];
    const default_calculation_templates = templatesIdx >= 0 ? parsePipeList((row[templatesIdx] || '').trim()) : [];

    await putRecord(STORES.scopeDefinitions, {
      code,
      name,
      description,
      category,
      takeoff_categories,
      default_calculation_templates,
    });
    imported++;
  }

  const all = await getAllRecords(STORES.scopeDefinitions);
  await createCatalogVersion('scopeDefinitions', all, 'system', `Imported ${imported} scope definitions from CSV`);
  await logAuditEvent('imported', 'scopeDefinitions', '', null, 'system', { imported, skipped, warningCount: warnings.length });

  return { imported, skipped, warnings };
}

/**
 * Parse a pipe-delimited list string into an array.
 * @param {string} raw
 * @returns {string[]}
 */
function parsePipeList(raw) {
  if (!raw) return [];
  return raw.split('|').map((s) => s.trim()).filter(Boolean);
}

/**
 * Validate a scope category string.
 * @param {string} raw
 * @returns {ScopeCategory}
 */
function parseScopeCategory(raw) {
  const match = SCOPE_CATEGORIES.find((c) => c.toLowerCase() === raw.toLowerCase());
  return /** @type {ScopeCategory} */ (match || 'General');
}

// ===== UI Rendering =====

/** @type {Set<string>} */
let expandedCategories = new Set();

/**
 * Render the Scope Definitions view.
 * @param {HTMLElement} container
 */
export async function renderScopeDefinitions(container) {
  container.appendChild(
    pageHeader(
      'Scope Definitions',
      'Scope definitions are reusable templates for types of work. Each scope you create here becomes available to all estimators when they set up a project.',
    ),
  );

  // Toolbar
  const toolbar = el('div', { className: 'toolbar' },
    el('div', { className: 'toolbar__search' },
      el('input', {
        className: 'form-input',
        type: 'text',
        placeholder: 'Search scope definitions...',
        id: 'scope-def-search',
      }),
    ),
    el('div', { className: 'toolbar__actions' },
      el('button', {
        className: 'btn btn--secondary',
        id: 'import-scope-csv-btn',
      }, 'Import CSV'),
      el('button', {
        className: 'btn btn--primary',
        id: 'add-scope-def-btn',
      }, 'Add Scope Definition'),
    ),
  );
  container.appendChild(toolbar);

  // Version indicator
  const versionBar = el('div', { className: 'version-bar', id: 'scope-version-bar' });
  container.appendChild(versionBar);

  // Content container (category groups)
  const contentContainer = el('div', { id: 'scope-defs-container' });
  container.appendChild(contentContainer);

  // Modal placeholder
  const modalOverlay = el('div', { className: 'modal-overlay', id: 'modal-overlay', style: { display: 'none' } });
  container.appendChild(modalOverlay);

  await refreshScopeVersionBar();
  await refreshScopeList();

  // Wire events
  const searchInput = document.getElementById('scope-def-search');
  if (searchInput) {
    searchInput.addEventListener('input', () => refreshScopeList());
  }

  const importBtn = document.getElementById('import-scope-csv-btn');
  if (importBtn) {
    importBtn.addEventListener('click', showScopeImportDialog);
  }

  const addBtn = document.getElementById('add-scope-def-btn');
  if (addBtn) {
    addBtn.addEventListener('click', () => showScopeEditDialog(null));
  }
}

// ===== Version Bar =====

async function refreshScopeVersionBar() {
  const bar = document.getElementById('scope-version-bar');
  if (!bar) return;

  const versions = await getAllRecords(STORES.catalogVersions);
  const scopeVersions = versions
    .filter((v) => v.type === 'scopeDefinitions')
    .sort((a, b) => (a.createdAt > b.createdAt ? -1 : 1));

  const allDefs = await getAllRecords(STORES.scopeDefinitions);

  bar.innerHTML = '';
  if (scopeVersions.length > 0) {
    const latest = scopeVersions[0];
    const date = new Date(latest.createdAt).toLocaleDateString();
    bar.appendChild(
      el('span', { className: 'version-bar__text' },
        `${allDefs.length} scope definitions · Version ${scopeVersions.length} · Last updated ${date}`,
      ),
    );
  } else {
    bar.appendChild(
      el('span', { className: 'version-bar__text' }, `${allDefs.length} scope definitions · No versions yet`),
    );
  }
}

// ===== Scope List (Category-grouped Accordion) =====

/**
 * Get the current search query.
 * @returns {string}
 */
function getScopeSearchQuery() {
  const input = /** @type {HTMLInputElement|null} */ (document.getElementById('scope-def-search'));
  return input ? input.value.trim().toLowerCase() : '';
}

async function refreshScopeList() {
  const container = document.getElementById('scope-defs-container');
  if (!container) return;
  container.innerHTML = '';

  const allDefs = await getAllRecords(STORES.scopeDefinitions);
  const query = getScopeSearchQuery();

  /** @type {Record<string, any>[]} */
  const filtered = query
    ? allDefs.filter((sd) => {
        const searchable = `${sd.code} ${sd.name} ${sd.description} ${sd.category} ${(sd.takeoff_categories || []).join(' ')}`.toLowerCase();
        return searchable.includes(query);
      })
    : allDefs;

  if (filtered.length === 0 && allDefs.length === 0) {
    container.appendChild(
      emptyState(
        'No scope definitions yet',
        'Create scope definitions to define reusable types of work for your projects. Import from CSV or load sample data to get started.',
        el('div', { className: 'empty-state__actions' },
          el('button', {
            className: 'btn btn--primary',
            onClick: () => showScopeImportDialog(),
          }, 'Import CSV'),
          el('button', {
            className: 'btn btn--secondary',
            onClick: async () => {
              await loadSampleScopeDefinitions();
              await refreshScopeVersionBar();
              await refreshScopeList();
            },
          }, 'Load Sample Data'),
        ),
      ),
    );
    return;
  }

  if (filtered.length === 0) {
    container.appendChild(
      el('div', { className: 'card', style: { textAlign: 'center', padding: '2rem' } },
        el('p', { style: { color: 'var(--color-text-secondary)' } }, `No scope definitions match "${getScopeSearchQuery()}".`),
      ),
    );
    return;
  }

  // Group by category
  /** @type {Record<string, Record<string, any>[]>} */
  const groups = {};
  for (const sd of filtered) {
    const cat = sd.category || 'General';
    if (!groups[cat]) groups[cat] = [];
    groups[cat].push(sd);
  }

  // Sort categories to match SCOPE_CATEGORIES order
  const sortedCategories = Object.keys(groups).sort((a, b) => {
    const ai = SCOPE_CATEGORIES.indexOf(/** @type {ScopeCategory} */ (a));
    const bi = SCOPE_CATEGORIES.indexOf(/** @type {ScopeCategory} */ (b));
    return (ai === -1 ? 999 : ai) - (bi === -1 ? 999 : bi);
  });

  // If first load, expand all categories
  if (expandedCategories.size === 0) {
    for (const cat of sortedCategories) {
      expandedCategories.add(cat);
    }
  }

  for (const category of sortedCategories) {
    const defs = groups[category];
    defs.sort((a, b) => (a.code || '').localeCompare(b.code || ''));

    const isExpanded = expandedCategories.has(category);

    const categoryChip = el('span', {
      className: `chip chip--${categoryChipClass(category)}`,
      style: { marginLeft: 'var(--space-sm)' },
    }, `${defs.length}`);

    const header = el('div', { className: 'scope-accordion__header' },
      el('span', { className: 'scope-accordion__icon' }, isExpanded ? '▾' : '▸'),
      el('span', { className: 'scope-accordion__title' }, category),
      categoryChip,
    );

    header.addEventListener('click', () => {
      if (expandedCategories.has(category)) {
        expandedCategories.delete(category);
      } else {
        expandedCategories.add(category);
      }
      refreshScopeList();
    });

    const section = el('div', { className: 'scope-accordion' });
    section.appendChild(header);

    if (isExpanded) {
      const body = el('div', { className: 'scope-accordion__body' });
      for (const sd of defs) {
        body.appendChild(renderScopeCard(sd));
      }
      section.appendChild(body);
    }

    container.appendChild(section);
  }
}

/**
 * Map a scope category to a chip CSS class suffix.
 * @param {string} category
 * @returns {string}
 */
function categoryChipClass(category) {
  /** @type {Record<string, string>} */
  const map = {
    'Interiors': 'material',
    'Structure': 'labor',
    'Demolition': 'equipment',
    'Mechanical': 'subcontractor',
    'Electrical': 'travel',
    'Site Work': 'overhead',
    'General': 'other',
  };
  return map[category] || 'other';
}

/**
 * Render a single scope definition card.
 * @param {Record<string, any>} sd
 * @returns {HTMLElement}
 */
function renderScopeCard(sd) {
  const takeoffTags = (sd.takeoff_categories || []).map((/** @type {string} */ t) =>
    el('span', { className: 'scope-card__tag' }, t),
  );

  const templateTags = (sd.default_calculation_templates || []).map((/** @type {string} */ t) =>
    el('span', { className: 'scope-card__tag scope-card__tag--template' }, t),
  );

  const card = el('div', { className: 'scope-card card' },
    el('div', { className: 'scope-card__header' },
      el('div', { className: 'scope-card__title-row' },
        el('span', { className: 'scope-card__code' }, sd.code),
        el('span', { className: 'scope-card__name' }, sd.name),
      ),
      el('div', { className: 'scope-card__actions' },
        el('button', {
          className: 'btn btn--sm btn--secondary',
          onClick: () => showScopeEditDialog(sd),
        }, 'Edit'),
        el('button', {
          className: 'btn btn--sm btn--danger',
          onClick: () => confirmScopeDelete(sd),
        }, 'Delete'),
      ),
    ),
    sd.description
      ? el('p', { className: 'scope-card__description' }, sd.description)
      : el('span'),
    (takeoffTags.length > 0)
      ? el('div', { className: 'scope-card__tags' },
          el('span', { className: 'scope-card__tags-label' }, 'Takeoff categories:'),
          ...takeoffTags,
        )
      : el('span'),
    (templateTags.length > 0)
      ? el('div', { className: 'scope-card__tags' },
          el('span', { className: 'scope-card__tags-label' }, 'Default templates:'),
          ...templateTags,
        )
      : el('span'),
    (sd.custom_fields && sd.custom_fields.length > 0)
      ? el('div', { className: 'scope-card__tags' },
          el('span', { className: 'scope-card__tags-label' }, 'Custom fields:'),
          ...sd.custom_fields.map((/** @type {Record<string, any>} */ f) =>
            el('span', { className: 'scope-card__tag' }, `${f.label || f.field_name} (${f.field_type})`),
          ),
        )
      : el('span'),
  );

  return card;
}

// ===== Import Dialog =====

function showScopeImportDialog() {
  const overlay = document.getElementById('modal-overlay');
  if (!overlay) return;

  overlay.innerHTML = '';
  overlay.style.display = 'flex';

  const modal = el('div', { className: 'modal' },
    el('div', { className: 'modal__header' },
      el('h2', { className: 'modal__title' }, 'Import Scope Definitions from CSV'),
      el('button', { className: 'modal__close', onClick: closeScopeModal }, '×'),
    ),
    el('div', { className: 'modal__body' },
      el('p', { className: 'modal__hint' },
        'Upload a CSV with columns: code, name, description, category, takeoff_categories (pipe-separated), default_calculation_templates (pipe-separated). Existing scope definitions will be replaced.',
      ),
      el('div', { className: 'form-group' },
        el('label', { className: 'form-label', for: 'scope-csv-file-input' }, 'CSV File'),
        el('input', { type: 'file', className: 'form-input', id: 'scope-csv-file-input', accept: '.csv,text/csv' }),
      ),
      el('div', { id: 'scope-import-status', style: { display: 'none' } }),
    ),
    el('div', { className: 'modal__footer' },
      el('button', { className: 'btn btn--secondary', onClick: closeScopeModal }, 'Cancel'),
      el('button', {
        className: 'btn btn--primary',
        id: 'do-scope-import-btn',
        onClick: doScopeImport,
      }, 'Import'),
    ),
  );

  overlay.appendChild(modal);
}

async function doScopeImport() {
  const fileInput = /** @type {HTMLInputElement|null} */ (document.getElementById('scope-csv-file-input'));
  const statusDiv = document.getElementById('scope-import-status');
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
    const result = await importScopeDefinitionsFromCSV(text);

    statusDiv.className = 'alert alert--success';
    let msg = `Imported ${result.imported} scope definitions.`;
    if (result.skipped > 0) msg += ` Skipped ${result.skipped} rows.`;
    if (result.warnings.length > 0) msg += ` ${result.warnings.length} warnings.`;
    statusDiv.textContent = msg;

    setTimeout(() => {
      closeScopeModal();
      refreshScopeVersionBar();
      refreshScopeList();
    }, 1200);
  } catch (err) {
    statusDiv.className = 'alert alert--danger';
    statusDiv.textContent = `Import failed: ${err instanceof Error ? err.message : String(err)}`;
  }
}

// ===== Add/Edit Dialog =====

/**
 * Show the add/edit scope definition dialog.
 * @param {Record<string, any>|null} scopeDef
 */
function showScopeEditDialog(scopeDef) {
  const overlay = document.getElementById('modal-overlay');
  if (!overlay) return;

  overlay.innerHTML = '';
  overlay.style.display = 'flex';

  const isEdit = scopeDef !== null;
  const title = isEdit ? 'Edit Scope Definition' : 'Add Scope Definition';

  const modal = el('div', { className: 'modal' },
    el('div', { className: 'modal__header' },
      el('h2', { className: 'modal__title' }, title),
      el('button', { className: 'modal__close', onClick: closeScopeModal }, '×'),
    ),
    el('div', { className: 'modal__body' },
      el('div', { className: 'form-row' },
        el('div', { className: 'form-group' },
          el('label', { className: 'form-label' }, 'Code'),
          el('span', { className: 'form-hint' }, 'e.g., gypsum-underlayment'),
          el('input', {
            className: 'form-input',
            id: 'edit-scope-code',
            type: 'text',
            placeholder: 'gypsum-underlayment',
            value: isEdit ? scopeDef.code : '',
          }),
        ),
        el('div', { className: 'form-group' },
          el('label', { className: 'form-label' }, 'Category'),
          el('select', { className: 'form-input', id: 'edit-scope-category' },
            ...SCOPE_CATEGORIES.map((cat) =>
              el('option', {
                value: cat,
                ...(isEdit && scopeDef.category === cat ? { selected: 'selected' } : {}),
              }, cat),
            ),
          ),
        ),
      ),
      el('div', { className: 'form-group' },
        el('label', { className: 'form-label' }, 'Name'),
        el('input', {
          className: 'form-input',
          id: 'edit-scope-name',
          type: 'text',
          placeholder: 'Gypsum Underlayment',
          value: isEdit ? scopeDef.name : '',
        }),
      ),
      el('div', { className: 'form-group' },
        el('label', { className: 'form-label' }, 'Description'),
        el('textarea', {
          className: 'form-input',
          id: 'edit-scope-description',
          rows: '3',
          placeholder: 'Describe this scope of work...',
          value: isEdit ? scopeDef.description : '',
        }),
      ),
      el('div', { className: 'form-section-label' }, 'Takeoff & Templates'),
      el('div', { className: 'form-group' },
        el('label', { className: 'form-label' }, 'Takeoff Categories'),
        el('span', { className: 'form-hint' }, 'Comma-separated list of takeoff data categories that match this scope'),
        el('input', {
          className: 'form-input',
          id: 'edit-scope-takeoff',
          type: 'text',
          placeholder: 'flooring, underlayment, gypsum',
          value: isEdit ? (scopeDef.takeoff_categories || []).join(', ') : '',
        }),
      ),
      el('div', { className: 'form-group' },
        el('label', { className: 'form-label' }, 'Default Calculation Templates'),
        el('span', { className: 'form-hint' }, 'Comma-separated template codes auto-activated when this scope is selected'),
        el('input', {
          className: 'form-input',
          id: 'edit-scope-templates',
          type: 'text',
          placeholder: 'gypsum-material, gypsum-labor',
          value: isEdit ? (scopeDef.default_calculation_templates || []).join(', ') : '',
        }),
      ),
      el('div', { className: 'form-section-label' }, 'Custom Fields'),
      el('p', { className: 'form-hint', style: { marginBottom: 'var(--space-sm)' } },
        'Define custom data fields that estimators fill in when using this scope. These fields appear in the scope configuration form.',
      ),
      el('div', { id: 'custom-fields-list' }),
      el('button', {
        className: 'btn btn--sm btn--secondary',
        style: { marginTop: 'var(--space-xs)' },
        onClick: (/** @type {Event} */ e) => { e.preventDefault(); addCustomFieldRow(null); },
      }, '+ Add Custom Field'),
      el('div', { id: 'scope-edit-status', style: { display: 'none' } }),
    ),
    el('div', { className: 'modal__footer' },
      el('button', { className: 'btn btn--secondary', onClick: closeScopeModal }, 'Cancel'),
      el('button', {
        className: 'btn btn--primary',
        onClick: () => saveScopeEditDialog(isEdit ? scopeDef.id : null),
      }, isEdit ? 'Save Changes' : 'Add Scope Definition'),
    ),
  );

  overlay.appendChild(modal);

  // Populate existing custom fields
  if (isEdit && scopeDef.custom_fields && scopeDef.custom_fields.length > 0) {
    for (const cf of scopeDef.custom_fields) {
      addCustomFieldRow(cf);
    }
  }
}

/** @type {number} */
let customFieldCounter = 0;

/**
 * Add a custom field row to the edit dialog.
 * @param {Record<string, any>|null} field - Existing field data, or null for a new blank row
 */
function addCustomFieldRow(field) {
  const list = document.getElementById('custom-fields-list');
  if (!list) return;

  const idx = customFieldCounter++;
  const row = el('div', {
    className: 'form-row',
    style: { alignItems: 'flex-end', gap: 'var(--space-xs)', marginBottom: 'var(--space-xs)' },
    'data-cf-idx': String(idx),
  },
    el('div', { className: 'form-group', style: { flex: '1' } },
      el('input', {
        className: 'form-input',
        'data-cf-field': 'field_name',
        'data-cf-row': String(idx),
        type: 'text',
        placeholder: 'field_name',
        value: field ? field.field_name || '' : '',
      }),
    ),
    el('div', { className: 'form-group', style: { flex: '1' } },
      el('input', {
        className: 'form-input',
        'data-cf-field': 'label',
        'data-cf-row': String(idx),
        type: 'text',
        placeholder: 'Display Label',
        value: field ? field.label || '' : '',
      }),
    ),
    el('div', { className: 'form-group', style: { flex: '0 0 100px' } },
      el('select', {
        className: 'form-input',
        'data-cf-field': 'field_type',
        'data-cf-row': String(idx),
      },
        ...['text', 'number', 'select', 'boolean'].map((t) =>
          el('option', {
            value: t,
            ...(field && field.field_type === t ? { selected: 'selected' } : {}),
          }, t),
        ),
      ),
    ),
    el('div', { className: 'form-group', style: { flex: '0 0 80px' } },
      el('input', {
        className: 'form-input',
        'data-cf-field': 'default_value',
        'data-cf-row': String(idx),
        type: 'text',
        placeholder: 'Default',
        value: field ? field.default_value || '' : '',
      }),
    ),
    el('button', {
      className: 'btn btn--sm btn--danger',
      style: { marginBottom: 'var(--space-xs)' },
      onClick: (/** @type {Event} */ e) => {
        e.preventDefault();
        const target = /** @type {HTMLElement} */ (e.currentTarget);
        const parent = target.parentElement;
        if (parent) parent.remove();
      },
    }, '\u00d7'),
  );
  list.appendChild(row);
}

/**
 * Read all custom field rows from the dialog DOM.
 * @returns {ScopeCustomField[]}
 */
function readCustomFieldRows() {
  const list = document.getElementById('custom-fields-list');
  if (!list) return [];

  /** @type {ScopeCustomField[]} */
  const fields = [];
  const rows = list.querySelectorAll('[data-cf-idx]');

  rows.forEach((row) => {
    const idx = row.getAttribute('data-cf-idx') || '';
    const fieldName = /** @type {HTMLInputElement|null} */ (row.querySelector(`[data-cf-field="field_name"][data-cf-row="${idx}"]`));
    const label = /** @type {HTMLInputElement|null} */ (row.querySelector(`[data-cf-field="label"][data-cf-row="${idx}"]`));
    const fieldType = /** @type {HTMLSelectElement|null} */ (row.querySelector(`[data-cf-field="field_type"][data-cf-row="${idx}"]`));
    const defaultVal = /** @type {HTMLInputElement|null} */ (row.querySelector(`[data-cf-field="default_value"][data-cf-row="${idx}"]`));

    const nameVal = fieldName ? fieldName.value.trim() : '';
    if (!nameVal) return; // Skip empty rows

    fields.push({
      field_name: nameVal,
      label: label ? label.value.trim() : nameVal,
      field_type: /** @type {'text'|'number'|'select'|'boolean'} */ (fieldType ? fieldType.value : 'text'),
      default_value: defaultVal ? defaultVal.value.trim() : '',
      options: '',
      required: false,
    });
  });

  return fields;
}

/**
 * Save from the edit dialog.
 * @param {string|null} existingId
 */
async function saveScopeEditDialog(existingId) {
  const code = /** @type {HTMLInputElement|null} */ (document.getElementById('edit-scope-code'));
  const name = /** @type {HTMLInputElement|null} */ (document.getElementById('edit-scope-name'));
  const desc = /** @type {HTMLTextAreaElement|null} */ (document.getElementById('edit-scope-description'));
  const cat = /** @type {HTMLSelectElement|null} */ (document.getElementById('edit-scope-category'));
  const takeoff = /** @type {HTMLInputElement|null} */ (document.getElementById('edit-scope-takeoff'));
  const templates = /** @type {HTMLInputElement|null} */ (document.getElementById('edit-scope-templates'));
  const statusDiv = document.getElementById('scope-edit-status');

  if (!code || !name || !desc || !cat || !takeoff || !templates || !statusDiv) return;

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
    category: parseScopeCategory(cat.value),
    takeoff_categories: parseCommaList(takeoff.value),
    default_calculation_templates: parseCommaList(templates.value),
    custom_fields: readCustomFieldRows(),
  };

  if (existingId) {
    record.id = existingId;
  }

  const action = existingId ? 'updated' : 'created';

  await putRecord(STORES.scopeDefinitions, record);

  const allDefs = await getAllRecords(STORES.scopeDefinitions);
  await createCatalogVersion('scopeDefinitions', allDefs, 'user', `${action} scope definition ${codeVal}`);
  await logAuditEvent(action, 'scopeDefinitions', record.id || '', null, 'user', { code: codeVal });

  closeScopeModal();
  await refreshScopeVersionBar();
  await refreshScopeList();
}

/**
 * Parse a comma-separated list into a trimmed array.
 * @param {string} raw
 * @returns {string[]}
 */
function parseCommaList(raw) {
  if (!raw) return [];
  return raw.split(',').map((s) => s.trim()).filter(Boolean);
}

// ===== Delete =====

/**
 * Confirm and delete a scope definition.
 * @param {Record<string, any>} scopeDef
 */
async function confirmScopeDelete(scopeDef) {
  if (!confirm(`Delete scope definition "${scopeDef.code} — ${scopeDef.name}"?`)) {
    return;
  }

  await deleteRecord(STORES.scopeDefinitions, scopeDef.id);

  const allDefs = await getAllRecords(STORES.scopeDefinitions);
  await createCatalogVersion('scopeDefinitions', allDefs, 'user', `Deleted scope definition ${scopeDef.code}`);
  await logAuditEvent('deleted', 'scopeDefinitions', scopeDef.id, null, 'user', { code: scopeDef.code });

  await refreshScopeVersionBar();
  await refreshScopeList();
}

// ===== Modal Helpers =====

function closeScopeModal() {
  const overlay = document.getElementById('modal-overlay');
  if (overlay) {
    overlay.style.display = 'none';
    overlay.innerHTML = '';
  }
}
