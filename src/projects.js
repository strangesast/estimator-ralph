/**
 * Projects module for ExcelEstimates.
 * Project creation, listing, overview, and scope selection workflow.
 */

import { el, pageHeader, emptyState, formatCurrency } from './ui.js';
import {
  STORES,
  getAllRecords,
  getRecord,
  putRecord,
  deleteRecord,
  createCatalogVersion,
  logAuditEvent,
  generateId,
} from './db.js';
import { getAllTemplates, applyTemplate, cloneProject } from './estimate-templates.js';

// ===== Types =====

/**
 * @typedef {Object} Project
 * @property {string} id
 * @property {string} name
 * @property {string} company
 * @property {string} bid_date
 * @property {string} estimator
 * @property {string} address
 * @property {string} division
 * @property {'draft'|'in-progress'|'submitted'|'awarded'|'closed'} status
 * @property {Record<string, string>} pinned_catalog_versions
 * @property {string} createdAt
 * @property {string} updatedAt
 */

/**
 * @typedef {Object} EstimateVersion
 * @property {string} id
 * @property {string} projectId
 * @property {string} version
 * @property {'draft'|'final'} status
 * @property {string} [name]
 * @property {string} [author]
 * @property {string} [summary]
 * @property {string} [snapshotId]
 * @property {string} [parentVersionId]
 * @property {boolean} [isWorking]
 * @property {string} createdAt
 * @property {string} updatedAt
 */

/**
 * @typedef {Object} ScopeSelection
 * @property {string} id
 * @property {string} projectId
 * @property {string} scopeDefinitionId
 * @property {boolean} active
 * @property {string[]} activated_template_ids
 * @property {string} createdAt
 * @property {string} updatedAt
 */

// ===== Constants =====

const PROJECT_STATUSES = /** @type {const} */ (['draft', 'in-progress', 'submitted', 'awarded', 'closed']);

/** @type {Record<string, string>} */
const STATUS_LABELS = {
  'draft': 'Draft',
  'in-progress': 'In Progress',
  'submitted': 'Submitted',
  'awarded': 'Awarded',
  'closed': 'Closed',
};

/** @type {Record<string, string>} */
const STATUS_CHIP_CLASS = {
  'draft': 'chip--other',
  'in-progress': 'chip--labor',
  'submitted': 'chip--material',
  'awarded': 'chip--equipment',
  'closed': 'chip--overhead',
};

// ===== Sample Data =====

const SAMPLE_PROJECTS = [
  {
    name: 'Downtown Office Renovation',
    company: 'Acme Construction',
    bid_date: '2026-04-15',
    estimator: 'John Smith',
    address: '123 Main St, Suite 400, Denver CO 80202',
    division: 'Colorado',
    status: /** @type {'in-progress'} */ ('in-progress'),
  },
  {
    name: 'Westside Medical Center',
    company: 'BuildRight Inc',
    bid_date: '2026-05-01',
    estimator: 'Jane Doe',
    address: '456 Health Blvd, Phoenix AZ 85004',
    division: 'Arizona',
    status: /** @type {'draft'} */ ('draft'),
  },
];

// ===== Helpers =====

/**
 * Get the latest catalog version ID for a given type.
 * @param {string} type
 * @returns {Promise<string|null>}
 */
async function getLatestCatalogVersionId(type) {
  const all = /** @type {Array<{id: string, type: string, createdAt: string}>} */ (
    await getAllRecords(STORES.catalogVersions)
  );
  const versions = all
    .filter((v) => v.type === type)
    .sort((a, b) => (a.createdAt > b.createdAt ? -1 : 1));
  return versions.length > 0 ? versions[0].id : null;
}

/**
 * Pin current catalog versions for a project.
 * @returns {Promise<Record<string, string>>}
 */
async function pinCurrentCatalogVersions() {
  /** @type {Record<string, string>} */
  const pinned = {};
  for (const type of ['costCodes', 'materialCodes', 'wageRates']) {
    const versionId = await getLatestCatalogVersionId(type);
    if (versionId) {
      pinned[type] = versionId;
    }
  }
  return pinned;
}

/**
 * Create initial estimate version (v0.1) for a project.
 * @param {string} projectId
 * @returns {Promise<EstimateVersion>}
 */
async function createInitialEstimate(projectId) {
  const estimate = /** @type {EstimateVersion} */ (
    await putRecord(STORES.estimateVersions, {
      projectId,
      version: '0.1',
      status: 'draft',
      isWorking: true,
      name: 'Working Draft',
    })
  );
  return estimate;
}

/**
 * Get scope selections for a project.
 * @param {string} projectId
 * @returns {Promise<ScopeSelection[]>}
 */
async function getProjectScopeSelections(projectId) {
  const all = /** @type {ScopeSelection[]} */ (await getAllRecords(STORES.scopeSelections));
  return all.filter((s) => s.projectId === projectId);
}

/**
 * Format a date string for display.
 * @param {string} dateStr
 * @returns {string}
 */
function formatDate(dateStr) {
  if (!dateStr) return '';
  const d = new Date(dateStr);
  if (isNaN(d.getTime())) return dateStr;
  return d.toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' });
}

// ===== Project List =====

/**
 * Render the project list page at #/projects.
 * @param {HTMLElement} container
 */
export async function renderProjects(container) {
  container.appendChild(
    pageHeader(
      'Projects',
      'Manage your construction estimates. Each project contains scopes of work, calculations, and a cost budget.',
    ),
  );

  const projects = /** @type {Project[]} */ (await getAllRecords(STORES.projects));

  if (projects.length === 0) {
    const actions = el('div', { className: 'empty-state__actions' },
      el('button', {
        className: 'btn btn--primary',
        onClick: () => showCreateProjectModal(container),
      }, 'Create Project'),
      el('button', {
        className: 'btn btn--secondary',
        onClick: () => loadSampleProjects(container),
      }, 'Load Sample Data'),
    );
    container.appendChild(
      emptyState(
        'No projects yet',
        'No projects yet. Create your first project or load sample data to explore a pre-built estimate.',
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
        placeholder: 'Search projects...',
        onInput: /** @param {Event} e */ (e) => {
          const target = /** @type {HTMLInputElement} */ (e.target);
          filterProjectTable(target.value.toLowerCase());
        },
      }),
    ),
    el('div', { className: 'toolbar__actions' },
      el('button', {
        className: 'btn btn--primary',
        onClick: () => showCreateProjectModal(container),
      }, 'Create Project'),
    ),
  );
  container.appendChild(toolbar);

  // Projects table
  const sorted = [...projects].sort((a, b) => (a.createdAt > b.createdAt ? -1 : 1));
  const table = el('table', { className: 'table', id: 'projects-table' },
    el('thead', {},
      el('tr', {},
        el('th', {}, 'Name'),
        el('th', {}, 'Company'),
        el('th', {}, 'Bid Date'),
        el('th', {}, 'Estimator'),
        el('th', {}, 'Division'),
        el('th', {}, 'Status'),
        el('th', {}, 'Actions'),
      ),
    ),
    el('tbody', {}, ...sorted.map((project) => renderProjectRow(project, container))),
  );
  container.appendChild(table);
}

/**
 * Render a single project row.
 * @param {Project} project
 * @param {HTMLElement} container
 * @returns {HTMLElement}
 */
function renderProjectRow(project, container) {
  const chipClass = STATUS_CHIP_CLASS[project.status] || 'chip--other';
  const statusLabel = STATUS_LABELS[project.status] || project.status;

  return el('tr', { className: 'proj-table__row', dataset: { projectId: project.id } },
    el('td', {},
      el('a', {
        href: `#/project/${project.id}/overview`,
        className: 'proj-table__name',
      }, project.name),
    ),
    el('td', {}, project.company || ''),
    el('td', {}, formatDate(project.bid_date)),
    el('td', {}, project.estimator || ''),
    el('td', {}, project.division || ''),
    el('td', {},
      el('span', { className: `chip ${chipClass}` }, statusLabel),
    ),
    el('td', { className: 'actions-cell' },
      el('button', {
        className: 'btn btn--sm btn--secondary',
        onClick: () => { window.location.hash = `#/project/${project.id}/overview`; },
      }, 'Open'),
      el('button', {
        className: 'btn btn--sm btn--danger',
        onClick: () => deleteProject(project, container),
      }, 'Delete'),
    ),
  );
}

/**
 * Filter the project table by search term.
 * @param {string} term
 */
function filterProjectTable(term) {
  const table = document.getElementById('projects-table');
  if (!table) return;
  const rows = table.querySelectorAll('tbody tr');
  rows.forEach((row) => {
    const text = row.textContent?.toLowerCase() || '';
    /** @type {HTMLElement} */ (row).style.display = text.includes(term) ? '' : 'none';
  });
}

/**
 * Delete a project with confirmation.
 * @param {Project} project
 * @param {HTMLElement} container
 */
async function deleteProject(project, container) {
  if (!confirm(`Delete project "${project.name}"? This will remove all associated data.`)) return;

  // Remove scope selections
  const selections = await getProjectScopeSelections(project.id);
  for (const sel of selections) {
    await deleteRecord(STORES.scopeSelections, sel.id);
  }

  // Remove estimate versions
  const allEstimates = /** @type {EstimateVersion[]} */ (await getAllRecords(STORES.estimateVersions));
  for (const est of allEstimates.filter((e) => e.projectId === project.id)) {
    await deleteRecord(STORES.estimateVersions, est.id);
  }

  await deleteRecord(STORES.projects, project.id);
  await logAuditEvent('deleted', 'projects', project.id, null, project.estimator || 'system', { name: project.name });

  container.innerHTML = '';
  await renderProjects(container);
}

// ===== Create Project Modal =====

/**
 * Show the create project modal with mode selection (blank, template, clone).
 * @param {HTMLElement} container
 */
async function showCreateProjectModal(container) {
  const templates = await getAllTemplates();
  const existingProjects = /** @type {Array<{id: string, name: string}>} */ (
    await getAllRecords(STORES.projects)
  );
  const allVersions = /** @type {Array<{id: string, projectId: string, version: string, name: string, status: string}>} */ (
    await getAllRecords(STORES.estimateVersions)
  );

  const overlay = el('div', { className: 'modal-overlay' });
  const close = () => overlay.remove();

  /** @type {'blank'|'template'|'clone'} */
  let currentMode = 'blank';

  // Mode-specific sections container
  const modeSection = el('div', { id: 'proj-mode-section' });

  /**
   * Build mode tab buttons.
   * @returns {HTMLElement}
   */
  function buildModeTabs() {
    /** @param {'blank'|'template'|'clone'} mode */
    function setMode(mode) {
      currentMode = mode;
      document.querySelectorAll('.proj-mode-tab').forEach((tab) => {
        /** @type {HTMLElement} */ (tab).classList.toggle('proj-mode-tab--active', tab.getAttribute('data-mode') === mode);
      });
      renderModeSection();
    }

    return el('div', { className: 'proj-mode-tabs' },
      el('button', {
        className: 'proj-mode-tab proj-mode-tab--active',
        dataset: { mode: 'blank' },
        onClick: () => setMode('blank'),
      }, 'Blank Project'),
      el('button', {
        className: 'proj-mode-tab',
        dataset: { mode: 'template' },
        onClick: () => setMode('template'),
      }, 'From Template'),
      el('button', {
        className: 'proj-mode-tab',
        dataset: { mode: 'clone' },
        onClick: () => setMode('clone'),
      }, 'Clone Existing'),
    );
  }

  /** Render the mode-specific section */
  function renderModeSection() {
    modeSection.innerHTML = '';
    if (currentMode === 'template') {
      if (templates.length === 0) {
        modeSection.appendChild(
          el('div', { className: 'alert alert--info', style: { marginBottom: 'var(--space-md)' } },
            'No templates available. Create a template from a finalized estimate first.',
          ),
        );
        return;
      }
      const tplSelect = /** @type {HTMLSelectElement} */ (document.createElement('select'));
      tplSelect.className = 'form-input';
      tplSelect.id = 'proj-template';
      for (const t of templates) {
        const opt = /** @type {HTMLOptionElement} */ (document.createElement('option'));
        opt.value = t.id;
        const tags = (t.tags || []).join(', ');
        opt.textContent = `${t.name}${tags ? ' (' + tags + ')' : ''}`;
        tplSelect.appendChild(opt);
      }
      modeSection.appendChild(
        el('div', { className: 'form-group' },
          el('label', { className: 'form-label', for: 'proj-template' }, 'Select Template'),
          tplSelect,
          el('p', { className: 'form-hint' }, 'Template pre-populates scopes and calculation configs. All values remain editable.'),
        ),
      );
    } else if (currentMode === 'clone') {
      if (existingProjects.length === 0) {
        modeSection.appendChild(
          el('div', { className: 'alert alert--info', style: { marginBottom: 'var(--space-md)' } },
            'No existing projects to clone from.',
          ),
        );
        return;
      }
      const cloneProjSelect = /** @type {HTMLSelectElement} */ (document.createElement('select'));
      cloneProjSelect.className = 'form-input';
      cloneProjSelect.id = 'proj-clone-source';
      for (const p of existingProjects) {
        const opt = /** @type {HTMLOptionElement} */ (document.createElement('option'));
        opt.value = p.id;
        opt.textContent = p.name;
        cloneProjSelect.appendChild(opt);
      }

      const cloneVersionSelect = /** @type {HTMLSelectElement} */ (document.createElement('select'));
      cloneVersionSelect.className = 'form-input';
      cloneVersionSelect.id = 'proj-clone-version';

      /** @param {string} projectId */
      function updateCloneVersions(projectId) {
        cloneVersionSelect.innerHTML = '';
        const pVersions = allVersions
          .filter((v) => v.projectId === projectId)
          .sort((a, b) => (a.version > b.version ? -1 : 1));
        for (const v of pVersions) {
          const opt = /** @type {HTMLOptionElement} */ (document.createElement('option'));
          opt.value = v.id;
          opt.textContent = `v${v.version} \u2014 ${v.name || v.status}`;
          cloneVersionSelect.appendChild(opt);
        }
      }

      if (existingProjects.length > 0) {
        updateCloneVersions(existingProjects[0].id);
      }
      cloneProjSelect.addEventListener('change', () => updateCloneVersions(cloneProjSelect.value));

      modeSection.appendChild(
        el('div', { className: 'form-row' },
          el('div', { className: 'form-group' },
            el('label', { className: 'form-label', for: 'proj-clone-source' }, 'Clone From Project'),
            cloneProjSelect,
          ),
          el('div', { className: 'form-group' },
            el('label', { className: 'form-label', for: 'proj-clone-version' }, 'Version'),
            cloneVersionSelect,
          ),
        ),
      );
      modeSection.appendChild(
        el('p', { className: 'form-hint', style: { marginBottom: 'var(--space-md)' } },
          'Clone copies all data (scopes, calculations, line items, rates) into a new project. All values remain editable.',
        ),
      );
    }
  }

  renderModeSection();

  const modal = el('div', { className: 'modal' },
    el('div', { className: 'modal__header' },
      el('h2', { className: 'modal__title' }, 'Create Project'),
      el('button', { className: 'modal__close', onClick: close }, '\u00d7'),
    ),
    el('div', { className: 'modal__body' },
      buildModeTabs(),
      modeSection,
      el('div', { className: 'form-row' },
        el('div', { className: 'form-group' },
          el('label', { className: 'form-label', for: 'proj-name' }, 'Project Name *'),
          el('input', { className: 'form-input', id: 'proj-name', type: 'text', placeholder: 'e.g. Downtown Office Renovation' }),
        ),
        el('div', { className: 'form-group' },
          el('label', { className: 'form-label', for: 'proj-company' }, 'Company'),
          el('input', { className: 'form-input', id: 'proj-company', type: 'text', placeholder: 'e.g. Acme Construction' }),
        ),
      ),
      el('div', { className: 'form-row' },
        el('div', { className: 'form-group' },
          el('label', { className: 'form-label', for: 'proj-bid-date' }, 'Bid Date'),
          el('input', { className: 'form-input', id: 'proj-bid-date', type: 'date' }),
        ),
        el('div', { className: 'form-group' },
          el('label', { className: 'form-label', for: 'proj-estimator' }, 'Estimator Name'),
          el('input', { className: 'form-input', id: 'proj-estimator', type: 'text', placeholder: 'e.g. John Smith' }),
        ),
      ),
      el('div', { className: 'form-group' },
        el('label', { className: 'form-label', for: 'proj-address' }, 'Address'),
        el('input', { className: 'form-input', id: 'proj-address', type: 'text', placeholder: 'e.g. 123 Main St, Denver CO' }),
      ),
      el('div', { className: 'form-group' },
        el('label', { className: 'form-label', for: 'proj-division' }, 'Division'),
        el('input', { className: 'form-input', id: 'proj-division', type: 'text', placeholder: 'e.g. Colorado' }),
      ),
    ),
    el('div', { className: 'modal__footer' },
      el('button', { className: 'btn btn--secondary', onClick: close }, 'Cancel'),
      el('button', {
        className: 'btn btn--primary',
        id: 'proj-create-btn',
        onClick: () => handleCreateProject(container, overlay, currentMode),
      }, 'Create Project'),
    ),
  );

  overlay.appendChild(modal);
  container.appendChild(overlay);

  // Focus name input
  const nameInput = document.getElementById('proj-name');
  if (nameInput) nameInput.focus();
}

/**
 * Handle project creation from the modal form.
 * @param {HTMLElement} container
 * @param {HTMLElement} overlay
 * @param {'blank'|'template'|'clone'} mode
 */
async function handleCreateProject(container, overlay, mode) {
  const name = /** @type {HTMLInputElement|null} */ (document.getElementById('proj-name'))?.value.trim() || '';
  const company = /** @type {HTMLInputElement|null} */ (document.getElementById('proj-company'))?.value.trim() || '';
  const bidDate = /** @type {HTMLInputElement|null} */ (document.getElementById('proj-bid-date'))?.value || '';
  const estimator = /** @type {HTMLInputElement|null} */ (document.getElementById('proj-estimator'))?.value.trim() || '';
  const address = /** @type {HTMLInputElement|null} */ (document.getElementById('proj-address'))?.value.trim() || '';
  const division = /** @type {HTMLInputElement|null} */ (document.getElementById('proj-division'))?.value.trim() || '';

  if (!name) {
    alert('Project name is required.');
    return;
  }

  const btn = document.getElementById('proj-create-btn');
  if (btn) {
    btn.setAttribute('disabled', 'true');
    btn.textContent = 'Creating...';
  }

  try {
    if (mode === 'clone') {
      const sourceProjectId = /** @type {HTMLSelectElement|null} */ (document.getElementById('proj-clone-source'))?.value || '';
      const sourceVersionId = /** @type {HTMLSelectElement|null} */ (document.getElementById('proj-clone-version'))?.value || '';
      if (!sourceProjectId || !sourceVersionId) {
        alert('Please select a source project and version to clone.');
        if (btn) { btn.removeAttribute('disabled'); btn.textContent = 'Create Project'; }
        return;
      }
      const newProjectId = await cloneProject(sourceProjectId, sourceVersionId, name, estimator, company, bidDate, address, division);
      overlay.remove();
      window.location.hash = `#/project/${newProjectId}/overview`;
      return;
    }

    // Blank or template mode — create project first
    const pinnedVersions = await pinCurrentCatalogVersions();
    const project = /** @type {Project} */ (await putRecord(STORES.projects, {
      name,
      company,
      bid_date: bidDate,
      estimator,
      address,
      division,
      status: 'draft',
      pinned_catalog_versions: pinnedVersions,
    }));

    const estimate = await createInitialEstimate(project.id);

    await logAuditEvent('created', 'projects', project.id, estimate.id, estimator || 'system', {
      name,
      version: '0.1',
      pinned_catalog_versions: pinnedVersions,
      mode,
    });

    // Apply template if selected
    if (mode === 'template') {
      const templateId = /** @type {HTMLSelectElement|null} */ (document.getElementById('proj-template'))?.value || '';
      if (templateId) {
        await applyTemplate(project.id, templateId);
      }
    }

    overlay.remove();
    window.location.hash = `#/project/${project.id}/overview`;
  } catch (/** @type {any} */ err) {
    alert(`Error creating project: ${err.message || 'Unknown error'}`);
    if (btn) { btn.removeAttribute('disabled'); btn.textContent = 'Create Project'; }
  }
}

// ===== Project Overview =====

/**
 * Render the project overview page at #/project/{id}/overview.
 * @param {HTMLElement} container
 * @param {string} projectId
 */
export async function renderProjectOverview(container, projectId) {
  const project = /** @type {Project|undefined} */ (await getRecord(STORES.projects, projectId));
  if (!project) {
    container.appendChild(emptyState('Project not found', 'The project you are looking for does not exist.'));
    return;
  }

  // Header with breadcrumb
  const breadcrumb = el('div', { className: 'proj-breadcrumb' },
    el('a', { href: '#/projects', className: 'proj-breadcrumb__link' }, 'Projects'),
    el('span', { className: 'proj-breadcrumb__sep' }, ' / '),
    el('span', { className: 'proj-breadcrumb__current' }, project.name),
  );
  container.appendChild(breadcrumb);

  container.appendChild(
    pageHeader(project.name, `${project.company || 'No company'} \u2014 ${project.division || 'No division'}`),
  );

  // Project navigation tabs
  const tabs = el('div', { className: 'proj-tabs' },
    el('a', { className: 'proj-tabs__tab proj-tabs__tab--active', href: `#/project/${projectId}/overview` }, 'Overview'),
    el('a', { className: 'proj-tabs__tab', href: `#/project/${projectId}/scope-definition` }, 'Scope Selection'),
  );
  container.appendChild(tabs);

  // Project summary cards
  const statusChip = STATUS_CHIP_CLASS[project.status] || 'chip--other';
  const statusLabel = STATUS_LABELS[project.status] || project.status;

  // Get estimate versions
  const allEstimates = /** @type {EstimateVersion[]} */ (await getAllRecords(STORES.estimateVersions));
  const estimates = allEstimates.filter((e) => e.projectId === projectId)
    .sort((a, b) => (a.createdAt > b.createdAt ? -1 : 1));
  const currentEstimate = estimates.length > 0 ? estimates[0] : null;

  // Get scope selections
  const selections = await getProjectScopeSelections(projectId);
  const activeSelections = selections.filter((s) => s.active);

  // Get scope definitions for names
  const scopeDefs = /** @type {Array<{id: string, name: string, code: string, category: string}>} */ (
    await getAllRecords(STORES.scopeDefinitions)
  );

  const grid = el('div', { className: 'proj-overview-grid' },
    // Details card
    el('div', { className: 'card proj-overview-card' },
      el('h3', { className: 'proj-overview-card__title' }, 'Project Details'),
      el('dl', { className: 'proj-detail-list' },
        el('dt', {}, 'Status'),
        el('dd', {}, el('span', { className: `chip ${statusChip}` }, statusLabel)),
        el('dt', {}, 'Bid Date'),
        el('dd', {}, formatDate(project.bid_date) || 'Not set'),
        el('dt', {}, 'Estimator'),
        el('dd', {}, project.estimator || 'Not assigned'),
        el('dt', {}, 'Address'),
        el('dd', {}, project.address || 'Not set'),
        el('dt', {}, 'Division'),
        el('dd', {}, project.division || 'Not set'),
        el('dt', {}, 'Estimate Version'),
        el('dd', {},
          currentEstimate ? `v${currentEstimate.version}` : 'None',
          el('a', {
            href: `#/project/${projectId}/versions`,
            className: 'btn btn--sm btn--secondary',
            style: { marginLeft: 'var(--space-sm)' },
          }, 'Manage Versions'),
          el('a', {
            href: `#/project/${projectId}/change-orders`,
            className: 'btn btn--sm btn--secondary',
            style: { marginLeft: 'var(--space-xs)' },
          }, 'Change Orders'),
        ),
      ),
    ),
    // Pinned catalogs card
    el('div', { className: 'card proj-overview-card' },
      el('h3', { className: 'proj-overview-card__title' }, 'Pinned Catalog Versions'),
      ...renderPinnedCatalogs(project.pinned_catalog_versions),
      el('a', {
        href: `#/project/${projectId}/catalog-upgrade`,
        className: 'btn btn--sm btn--secondary',
        style: { marginTop: 'var(--space-sm)' },
      }, 'Manage Upgrades'),
    ),
  );
  container.appendChild(grid);

  // Scope selection summary
  const scopeSection = el('div', { className: 'proj-scope-summary' },
    el('div', { className: 'proj-scope-summary__header' },
      el('h3', { className: 'proj-scope-summary__title' },
        `Selected Scopes (${activeSelections.length})`,
      ),
      el('a', {
        className: 'btn btn--sm btn--primary',
        href: `#/project/${projectId}/scope-definition`,
      }, 'Edit Scopes'),
    ),
  );

  if (activeSelections.length === 0) {
    scopeSection.appendChild(
      el('p', { className: 'proj-scope-summary__empty' },
        'No scopes selected yet. Go to Scope Selection to choose which types of work are included in this project.',
      ),
    );
  } else {
    const scopeList = el('div', { className: 'proj-scope-chips' });
    for (const sel of activeSelections) {
      const def = scopeDefs.find((d) => d.id === sel.scopeDefinitionId);
      if (def) {
        scopeList.appendChild(
          el('span', { className: 'chip chip--material' }, def.name),
        );
      }
    }
    scopeSection.appendChild(scopeList);
  }
  container.appendChild(scopeSection);
}

/**
 * Render pinned catalog version info.
 * @param {Record<string, string>} pinned
 * @returns {HTMLElement[]}
 */
function renderPinnedCatalogs(pinned) {
  /** @type {Record<string, string>} */
  const labels = {
    costCodes: 'Cost Codes',
    materialCodes: 'Material Codes',
    wageRates: 'Wage Rates',
  };

  /** @type {HTMLElement[]} */
  const items = [];
  for (const [type, versionId] of Object.entries(pinned)) {
    const label = labels[type] || type;
    items.push(
      el('div', { className: 'proj-pinned-item' },
        el('span', { className: 'proj-pinned-item__label' }, label),
        el('span', { className: 'proj-pinned-item__version' }, versionId ? `Pinned` : 'Not available'),
      ),
    );
  }

  if (items.length === 0) {
    items.push(
      el('p', { className: 'proj-pinned-empty' }, 'No catalog versions were available at project creation time.'),
    );
  }

  return items;
}

// ===== Scope Selection =====

/**
 * Render the scope selection page at #/project/{id}/scope-definition.
 * @param {HTMLElement} container
 * @param {string} projectId
 */
export async function renderScopeSelection(container, projectId) {
  const project = /** @type {Project|undefined} */ (await getRecord(STORES.projects, projectId));
  if (!project) {
    container.appendChild(emptyState('Project not found', 'The project you are looking for does not exist.'));
    return;
  }

  // Breadcrumb
  const breadcrumb = el('div', { className: 'proj-breadcrumb' },
    el('a', { href: '#/projects', className: 'proj-breadcrumb__link' }, 'Projects'),
    el('span', { className: 'proj-breadcrumb__sep' }, ' / '),
    el('a', { href: `#/project/${projectId}/overview`, className: 'proj-breadcrumb__link' }, project.name),
    el('span', { className: 'proj-breadcrumb__sep' }, ' / '),
    el('span', { className: 'proj-breadcrumb__current' }, 'Scope Selection'),
  );
  container.appendChild(breadcrumb);

  container.appendChild(
    pageHeader('Scope Selection', project.name),
  );

  // Project navigation tabs
  const tabs = el('div', { className: 'proj-tabs' },
    el('a', { className: 'proj-tabs__tab', href: `#/project/${projectId}/overview` }, 'Overview'),
    el('a', { className: 'proj-tabs__tab proj-tabs__tab--active', href: `#/project/${projectId}/scope-definition` }, 'Scope Selection'),
  );
  container.appendChild(tabs);

  // Explanation
  container.appendChild(
    el('div', { className: 'alert alert--info', style: { marginBottom: 'var(--space-lg)' } },
      'Select the types of work included in this project. Each scope generates its own workflow steps, calculations, and budget section. You can add or remove scopes later.',
    ),
  );

  // Load data
  const scopeDefs = /** @type {Array<{id: string, name: string, code: string, description: string, category: string, default_calculation_templates: string[], takeoff_categories: string[]}>} */ (
    await getAllRecords(STORES.scopeDefinitions)
  );

  const templates = /** @type {Array<{id: string, name: string}>} */ (
    await getAllRecords(STORES.calculationTemplates)
  );

  const selections = await getProjectScopeSelections(projectId);

  if (scopeDefs.length === 0) {
    container.appendChild(
      emptyState(
        'No scope definitions available',
        'You need to create scope definitions before you can select scopes for a project. Go to Scope Definitions to add some.',
        el('a', { className: 'btn btn--primary', href: '#/scope-definitions' }, 'Go to Scope Definitions'),
      ),
    );
    return;
  }

  // Build selection lookup
  /** @type {Record<string, ScopeSelection>} */
  const selectionMap = {};
  for (const sel of selections) {
    selectionMap[sel.scopeDefinitionId] = sel;
  }

  // Group by category
  /** @type {Record<string, Array<{id: string, name: string, code: string, description: string, category: string, default_calculation_templates: string[], takeoff_categories: string[]}>>} */
  const categories = {};
  for (const def of scopeDefs) {
    const cat = def.category || 'General';
    if (!categories[cat]) categories[cat] = [];
    categories[cat].push(def);
  }

  // Render scope cards grouped by category
  const scopeContainer = el('div', { className: 'proj-scope-container' });

  for (const [category, defs] of Object.entries(categories)) {
    const catSection = el('div', { className: 'scope-accordion' },
      el('div', { className: 'scope-accordion__header' },
        el('span', { className: 'scope-accordion__icon' }, '\u25bc'),
        el('span', { className: 'scope-accordion__title' }, category),
        el('span', { className: 'chip chip--other' }, `${defs.length}`),
      ),
    );

    const body = el('div', { className: 'scope-accordion__body' });

    for (const def of defs) {
      const isActive = selectionMap[def.id]?.active === true;
      const templateCount = def.default_calculation_templates ? def.default_calculation_templates.length : 0;

      const toggleCard = el('div', {
        className: `card proj-scope-toggle ${isActive ? 'proj-scope-toggle--active' : ''}`,
        dataset: { scopeId: def.id },
      },
        el('div', { className: 'proj-scope-toggle__header' },
          el('div', { className: 'proj-scope-toggle__info' },
            el('div', { className: 'proj-scope-toggle__title-row' },
              el('span', { className: 'proj-scope-toggle__name' }, def.name),
              el('span', { className: 'proj-scope-toggle__code' }, def.code),
            ),
            el('p', { className: 'proj-scope-toggle__desc' }, def.description),
            el('div', { className: 'proj-scope-toggle__meta' },
              el('span', {}, `${templateCount} default calculation${templateCount !== 1 ? 's' : ''}`),
            ),
          ),
          el('label', { className: 'proj-scope-toggle__switch' },
            el('input', {
              type: 'checkbox',
              checked: isActive ? 'checked' : undefined,
              onChange: /** @param {Event} e */ async (e) => {
                const target = /** @type {HTMLInputElement} */ (e.target);
                await handleScopeToggle(projectId, def, target.checked, selectionMap, templates, container);
              },
            }),
            el('span', { className: 'proj-scope-toggle__slider' }),
          ),
        ),
      );

      body.appendChild(toggleCard);
    }

    catSection.appendChild(body);
    scopeContainer.appendChild(catSection);
  }

  container.appendChild(scopeContainer);

  // Active scope count
  const activeCount = selections.filter((s) => s.active).length;
  container.appendChild(
    el('div', { className: 'proj-scope-footer' },
      el('span', {}, `${activeCount} scope${activeCount !== 1 ? 's' : ''} selected`),
      el('a', {
        className: 'btn btn--primary',
        href: `#/project/${projectId}/overview`,
      }, 'Continue to Overview'),
    ),
  );
}

/**
 * Handle toggling a scope on/off.
 * @param {string} projectId
 * @param {{id: string, name: string, code: string, default_calculation_templates: string[]}} scopeDef
 * @param {boolean} active
 * @param {Record<string, ScopeSelection>} selectionMap
 * @param {Array<{id: string, name: string}>} templates
 * @param {HTMLElement} container
 */
async function handleScopeToggle(projectId, scopeDef, active, selectionMap, templates, container) {
  const existing = selectionMap[scopeDef.id];

  if (!active && existing && existing.active) {
    // Check if deselecting — confirm if data might exist
    if (existing.activated_template_ids && existing.activated_template_ids.length > 0) {
      if (!confirm(`Deselecting "${scopeDef.name}" will remove its associated calculations. Continue?`)) {
        // Re-render to reset checkbox
        container.innerHTML = '';
        await renderScopeSelection(container, projectId);
        return;
      }
    }
  }

  // Find matching template IDs from the default_calculation_templates codes
  const allTemplates = /** @type {Array<{id: string, name: string}>} */ (
    await getAllRecords(STORES.calculationTemplates)
  );
  /** @type {string[]} */
  const activatedTemplateIds = [];
  if (active && scopeDef.default_calculation_templates) {
    for (const tplCode of scopeDef.default_calculation_templates) {
      // Match by name (case-insensitive partial match on the code)
      const match = allTemplates.find((t) =>
        t.name.toLowerCase().includes(tplCode.replace(/-/g, ' ').toLowerCase()) ||
        t.name.toLowerCase().replace(/\s+/g, '-').includes(tplCode.toLowerCase())
      );
      if (match) {
        activatedTemplateIds.push(match.id);
      }
    }
  }

  if (existing) {
    // Update existing selection
    await putRecord(STORES.scopeSelections, {
      ...existing,
      active,
      activated_template_ids: active ? activatedTemplateIds : [],
    });
  } else {
    // Create new selection
    const sel = await putRecord(STORES.scopeSelections, {
      projectId,
      scopeDefinitionId: scopeDef.id,
      active,
      activated_template_ids: active ? activatedTemplateIds : [],
    });
    selectionMap[scopeDef.id] = /** @type {ScopeSelection} */ (sel);
  }

  await logAuditEvent(
    active ? 'scope_selected' : 'scope_deselected',
    'scopeSelections',
    scopeDef.id,
    null,
    'estimator',
    { scopeName: scopeDef.name, projectId, activatedTemplateIds },
  );

  // Re-render
  container.innerHTML = '';
  await renderScopeSelection(container, projectId);
}

// ===== Load Sample Projects =====

/**
 * Load sample project data.
 * @param {HTMLElement} container
 */
async function loadSampleProjects(container) {
  // Clear existing projects
  const existing = /** @type {Project[]} */ (await getAllRecords(STORES.projects));
  for (const p of existing) {
    await deleteRecord(STORES.projects, p.id);
  }

  for (const data of SAMPLE_PROJECTS) {
    const pinned = await pinCurrentCatalogVersions();
    const project = /** @type {Project} */ (await putRecord(STORES.projects, {
      ...data,
      pinned_catalog_versions: pinned,
    }));
    await createInitialEstimate(project.id);
    await logAuditEvent('created', 'projects', project.id, null, data.estimator, { name: data.name, sample: true });
  }

  container.innerHTML = '';
  await renderProjects(container);
}

// ===== Stage Placeholder =====

/**
 * Render a placeholder for workflow stages not yet implemented.
 * @param {HTMLElement} container
 * @param {string} projectId
 * @param {string} subpage
 * @param {string|null} scopeParam
 */
export function renderStagePlaceholder(container, projectId, subpage, scopeParam) {
  /** @type {Record<string, string>} */
  const LABELS = {
    'scope-configuration': 'Scope Configuration',
    'material-takeoff': 'Material Takeoff',
    'labor': 'Labor',
    'equipment-travel': 'Equipment & Travel',
    'overhead-profit': 'Overhead & Profit',
    'review': 'Review',
  };
  const title = LABELS[subpage] || subpage;

  const breadcrumb = el('div', { className: 'proj-breadcrumb' },
    el('a', { href: '#/projects', className: 'proj-breadcrumb__link' }, 'Projects'),
    el('span', { className: 'proj-breadcrumb__sep' }, ' / '),
    el('a', { href: `#/project/${projectId}/overview`, className: 'proj-breadcrumb__link' }, 'Project'),
    el('span', { className: 'proj-breadcrumb__sep' }, ' / '),
    el('span', { className: 'proj-breadcrumb__current' }, title),
  );
  container.appendChild(breadcrumb);

  container.appendChild(
    el('div', { className: 'page-header' },
      el('h1', { className: 'page-header__title' }, title),
      el('p', { className: 'page-header__description' },
        `This workflow stage will be implemented in an upcoming iteration.${scopeParam ? ' Scope context will be pre-loaded.' : ''}`,
      ),
    ),
  );

  container.appendChild(
    el('div', { className: 'card empty-state' },
      el('h2', { className: 'empty-state__title' }, `${title} coming soon`),
      el('p', { className: 'empty-state__description' },
        `The ${title.toLowerCase()} stage will let you ${getStageDescription(subpage)}.`,
      ),
    ),
  );
}

/**
 * Get a human-readable description for a stage.
 * @param {string} subpage
 * @returns {string}
 */
function getStageDescription(subpage) {
  /** @type {Record<string, string>} */
  const descriptions = {
    'scope-configuration': 'configure calculation inputs and parameters for this scope',
    'material-takeoff': 'import takeoff data and assign material quantities',
    'labor': 'configure labor rates and crew assignments',
    'equipment-travel': 'add equipment costs and travel expenses',
    'overhead-profit': 'apply overhead and profit markups to the estimate',
    'review': 'review the complete estimate before submission',
  };
  return descriptions[subpage] || 'complete this workflow step';
}

// ===== Exports for testing =====
export {
  createInitialEstimate,
  pinCurrentCatalogVersions,
  getProjectScopeSelections,
  handleScopeToggle,
  loadSampleProjects,
  SAMPLE_PROJECTS,
};
