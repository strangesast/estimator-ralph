/**
 * Estimate templates and cloning module for ExcelEstimates.
 * Create reusable estimate templates from finalized estimates and clone projects.
 */

import { el, pageHeader, emptyState, formatCurrency } from './ui.js';
import {
  STORES,
  getAllRecords,
  getRecord,
  putRecord,
  deleteRecord,
  logAuditEvent,
  generateId,
} from './db.js';

// ===== Types =====

/**
 * @typedef {Object} EstimateTemplate
 * @property {string} id
 * @property {string} name
 * @property {string} description
 * @property {string[]} tags - Job type tags (e.g., "office", "medical", "renovation")
 * @property {string} sourceProjectId - Project it was created from
 * @property {string} sourceVersionId - Version it was captured from
 * @property {string} author
 * @property {Object} templateData
 * @property {Array<Record<string, any>>} templateData.scopeSelections
 * @property {Array<Record<string, any>>} templateData.activeCalculations
 * @property {Record<string, string>} templateData.pinnedCatalogVersions
 * @property {Array<Record<string, any>>} templateData.calculationTemplates
 * @property {string} createdAt
 * @property {string} updatedAt
 */

// ===== Template Creation =====

/**
 * Create an estimate template from a finalized estimate version.
 * Captures scope structure, calculation template selections + configurations, catalog pins.
 * Does NOT capture line items (they are computed), revenue pricing, or overhead rates (job-specific).
 * @param {string} projectId
 * @param {string} versionId
 * @param {string} name
 * @param {string} description
 * @param {string[]} tags
 * @param {string} author
 * @returns {Promise<EstimateTemplate>}
 */
export async function createEstimateTemplate(projectId, versionId, name, description, tags, author) {
  // Load the version's snapshot
  const version = await getRecord(STORES.estimateVersions, versionId);
  if (!version) throw new Error('Estimate version not found');

  /** @type {Record<string, any>} */
  let snapshotData;

  if (version.snapshotId) {
    const snapshot = await getRecord(STORES.estimateSnapshots, version.snapshotId);
    if (!snapshot) throw new Error('Snapshot not found');
    snapshotData = snapshot.data || {};
  } else {
    // No snapshot — capture live state
    snapshotData = await captureLiveState(projectId);
  }

  // Strip IDs and project-specific data from scope selections
  const scopeSelections = (snapshotData.scopeSelections || [])
    .filter((/** @type {any} */ s) => s.active)
    .map((/** @type {any} */ s) => ({
      scopeDefinitionId: s.scopeDefinitionId,
      active: true,
      activated_template_ids: s.activated_template_ids || [],
    }));

  // Strip IDs from active calculations, keep config values
  const activeCalculations = (snapshotData.activeCalculations || []).map((/** @type {any} */ c) => ({
    templateId: c.templateId,
    scopeDefinitionId: c.scopeDefinitionId || '',
    inputValues: c.inputValues || {},
    takeoffAssignments: {}, // Clear takeoff assignments — job-specific
  }));

  const pinnedCatalogVersions = snapshotData.pinnedCatalogVersions || {};
  const calculationTemplates = snapshotData.calculationTemplates || [];

  const template = /** @type {EstimateTemplate} */ (
    await putRecord(STORES.estimateTemplates, {
      name,
      description,
      tags,
      sourceProjectId: projectId,
      sourceVersionId: versionId,
      author,
      templateData: {
        scopeSelections,
        activeCalculations,
        pinnedCatalogVersions,
        calculationTemplates,
      },
    })
  );

  await logAuditEvent('template_created', 'estimateTemplates', template.id, versionId, author, {
    name,
    tags,
    scopeCount: scopeSelections.length,
    calcCount: activeCalculations.length,
  });

  return template;
}

/**
 * Capture live project state (for versions without a snapshot).
 * @param {string} projectId
 * @returns {Promise<Record<string, any>>}
 */
async function captureLiveState(projectId) {
  const allScopeSelections = /** @type {Array<Record<string, any>>} */ (
    await getAllRecords(STORES.scopeSelections)
  );
  const scopeSelections = allScopeSelections.filter((s) => s.projectId === projectId);

  const allActiveCalcs = /** @type {Array<Record<string, any>>} */ (
    await getAllRecords(STORES.activeCalculations)
  );
  const scopeIds = new Set(scopeSelections.map((s) => s.id));
  const activeCalculations = allActiveCalcs.filter((c) => scopeIds.has(c.scopeSelectionId));

  const project = await getRecord(STORES.projects, projectId);
  const pinnedCatalogVersions = project ? project.pinned_catalog_versions || {} : {};

  const templateIds = new Set(activeCalculations.map((c) => c.templateId));
  const allTemplates = /** @type {Array<Record<string, any>>} */ (
    await getAllRecords(STORES.calculationTemplates)
  );
  const calculationTemplates = allTemplates.filter((t) => templateIds.has(t.id));

  return { scopeSelections, activeCalculations, pinnedCatalogVersions, calculationTemplates };
}

// ===== Clone Project =====

/**
 * Clone a project from a specific version into a new project.
 * Copies ALL data: scope selections, active calculations, line items, overhead/profit, revenue pricing.
 * @param {string} sourceProjectId
 * @param {string} sourceVersionId
 * @param {string} newName
 * @param {string} estimator
 * @param {string} company
 * @param {string} bidDate
 * @param {string} address
 * @param {string} division
 * @returns {Promise<string>} New project ID
 */
export async function cloneProject(sourceProjectId, sourceVersionId, newName, estimator, company, bidDate, address, division) {
  const sourceProject = /** @type {Record<string, any>|undefined} */ (
    await getRecord(STORES.projects, sourceProjectId)
  );
  if (!sourceProject) throw new Error('Source project not found');

  const version = await getRecord(STORES.estimateVersions, sourceVersionId);
  if (!version) throw new Error('Version not found');

  /** @type {Record<string, any>} */
  let snapshotData;
  if (version.snapshotId) {
    const snapshot = await getRecord(STORES.estimateSnapshots, version.snapshotId);
    if (!snapshot) throw new Error('Snapshot not found');
    snapshotData = snapshot.data || {};
  } else {
    snapshotData = await captureLiveState(sourceProjectId);
  }

  // Create new project
  const newProject = await putRecord(STORES.projects, {
    name: newName,
    company: company || sourceProject.company || '',
    bid_date: bidDate || '',
    estimator: estimator || sourceProject.estimator || '',
    address: address || sourceProject.address || '',
    division: division || sourceProject.division || '',
    status: 'draft',
    pinned_catalog_versions: snapshotData.pinnedCatalogVersions || sourceProject.pinned_catalog_versions || {},
  });

  // Create initial estimate version
  await putRecord(STORES.estimateVersions, {
    projectId: newProject.id,
    version: '0.1',
    status: 'draft',
    isWorking: true,
    name: 'Working Draft',
  });

  // Clone scope selections — build ID mapping for linking calculations
  /** @type {Record<string, string>} */
  const scopeIdMap = {};
  for (const ss of (snapshotData.scopeSelections || [])) {
    const oldId = ss.id;
    const newSs = await putRecord(STORES.scopeSelections, {
      projectId: newProject.id,
      scopeDefinitionId: ss.scopeDefinitionId,
      active: ss.active,
      activated_template_ids: ss.activated_template_ids || [],
    });
    if (oldId) {
      scopeIdMap[oldId] = newSs.id;
    }
  }

  // Clone active calculations
  for (const calc of (snapshotData.activeCalculations || [])) {
    const newScopeId = calc.scopeSelectionId ? (scopeIdMap[calc.scopeSelectionId] || calc.scopeSelectionId) : '';
    await putRecord(STORES.activeCalculations, {
      projectId: newProject.id,
      scopeSelectionId: newScopeId,
      templateId: calc.templateId,
      scopeDefinitionId: calc.scopeDefinitionId || '',
      inputValues: calc.inputValues || {},
      evaluatedValues: calc.evaluatedValues || {},
      explanations: calc.explanations || {},
      takeoffAssignments: calc.takeoffAssignments || {},
    });
  }

  // Clone line items
  for (const li of (snapshotData.lineItems || [])) {
    const newScopeId = li.scopeSelectionId ? (scopeIdMap[li.scopeSelectionId] || li.scopeSelectionId) : '';
    await putRecord(STORES.lineItems, {
      ...li,
      id: undefined,
      hash: undefined,
      scopeSelectionId: newScopeId,
      projectId: newProject.id,
      createdAt: undefined,
      updatedAt: undefined,
    });
  }

  // Clone overhead/profit rates
  for (const rate of (snapshotData.overheadProfitRates || [])) {
    await putRecord(STORES.overheadProfitRates, {
      projectId: newProject.id,
      overhead_rate: rate.overhead_rate || 0,
      profit_rate: rate.profit_rate || 0,
      contingency_rate: rate.contingency_rate || 0,
    });
  }

  // Clone revenue pricing
  for (const rp of (snapshotData.revenuePricing || [])) {
    const newScopeId = rp.scopeSelectionId ? (scopeIdMap[rp.scopeSelectionId] || rp.scopeSelectionId) : '';
    await putRecord(STORES.revenuePricing, {
      projectId: newProject.id,
      scopeSelectionId: newScopeId,
      proposed_price: rp.proposed_price || 0,
    });
  }

  await logAuditEvent('project_cloned', 'projects', newProject.id, null, estimator || 'system', {
    sourceProjectId,
    sourceVersionId,
    newName,
  });

  return newProject.id;
}

// ===== Apply Template =====

/**
 * Apply an estimate template to a newly created project.
 * Pre-populates scope selections and active calculations with default configs.
 * @param {string} projectId
 * @param {string} templateId
 * @returns {Promise<void>}
 */
export async function applyTemplate(projectId, templateId) {
  const template = /** @type {EstimateTemplate|undefined} */ (
    await getRecord(STORES.estimateTemplates, templateId)
  );
  if (!template) throw new Error('Template not found');

  const td = template.templateData;

  // Update project catalog pins from template
  const project = await getRecord(STORES.projects, projectId);
  if (project) {
    await putRecord(STORES.projects, {
      ...project,
      pinned_catalog_versions: td.pinnedCatalogVersions || project.pinned_catalog_versions || {},
    });
  }

  // Create scope selections
  /** @type {Record<string, string>} */
  const scopeDefToNewSelectionId = {};
  for (const ss of (td.scopeSelections || [])) {
    const newSs = await putRecord(STORES.scopeSelections, {
      projectId,
      scopeDefinitionId: ss.scopeDefinitionId,
      active: ss.active,
      activated_template_ids: ss.activated_template_ids || [],
    });
    scopeDefToNewSelectionId[ss.scopeDefinitionId] = newSs.id;
  }

  // Create active calculations with default configs
  for (const calc of (td.activeCalculations || [])) {
    const scopeDefId = calc.scopeDefinitionId || '';
    const scopeSelId = scopeDefToNewSelectionId[scopeDefId] || '';

    await putRecord(STORES.activeCalculations, {
      projectId,
      scopeSelectionId: scopeSelId,
      templateId: calc.templateId,
      scopeDefinitionId: scopeDefId,
      inputValues: calc.inputValues || {},
      evaluatedValues: {},
      explanations: {},
      takeoffAssignments: {},
    });
  }

  await logAuditEvent('template_applied', 'projects', projectId, templateId, 'system', {
    templateName: template.name,
    scopeCount: (td.scopeSelections || []).length,
    calcCount: (td.activeCalculations || []).length,
  });
}

// ===== Template Listing =====

/**
 * Get all estimate templates.
 * @returns {Promise<EstimateTemplate[]>}
 */
export async function getAllTemplates() {
  return /** @type {EstimateTemplate[]} */ (
    await getAllRecords(STORES.estimateTemplates)
  );
}

// ===== Formatting Helpers =====

/**
 * Format a date for display.
 * @param {string} dateStr
 * @returns {string}
 */
function formatDate(dateStr) {
  if (!dateStr) return '';
  const d = new Date(dateStr);
  if (isNaN(d.getTime())) return dateStr;
  return d.toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' });
}

// ===== UI =====

/**
 * Render the estimate templates page at #/estimate-templates.
 * @param {HTMLElement} container
 */
export async function renderEstimateTemplates(container) {
  container.appendChild(
    pageHeader(
      'Estimate Templates',
      'Reusable templates capture scope structure and calculation configurations from finalized estimates. Start new projects faster.',
    ),
  );

  const templates = await getAllTemplates();

  if (templates.length === 0) {
    container.appendChild(
      emptyState(
        'No estimate templates yet',
        'Create a template from a finalized estimate version on the Estimate Versions page of any project, or use the button below.',
        el('button', {
          className: 'btn btn--primary',
          onClick: () => showCreateTemplateModal(container),
        }, 'Create Template'),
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
        placeholder: 'Search templates...',
        onInput: /** @param {Event} e */ (e) => {
          const target = /** @type {HTMLInputElement} */ (e.target);
          filterTemplateTable(target.value.toLowerCase());
        },
      }),
    ),
    el('div', { className: 'toolbar__actions' },
      el('button', {
        className: 'btn btn--primary',
        onClick: () => showCreateTemplateModal(container),
      }, 'Create Template'),
    ),
  );
  container.appendChild(toolbar);

  // Templates table
  const sorted = [...templates].sort((a, b) => (a.createdAt > b.createdAt ? -1 : 1));
  const table = el('table', { className: 'table', id: 'et-table' },
    el('thead', {},
      el('tr', {},
        el('th', {}, 'Name'),
        el('th', {}, 'Description'),
        el('th', {}, 'Tags'),
        el('th', {}, 'Scopes'),
        el('th', {}, 'Author'),
        el('th', {}, 'Created'),
        el('th', {}, 'Actions'),
      ),
    ),
    el('tbody', {}, ...sorted.map((t) => renderTemplateRow(t, container))),
  );
  container.appendChild(table);
}

/**
 * Render a single template row.
 * @param {EstimateTemplate} template
 * @param {HTMLElement} container
 * @returns {HTMLElement}
 */
function renderTemplateRow(template, container) {
  const td = template.templateData;
  const scopeCount = td.scopeSelections ? td.scopeSelections.length : 0;
  const tagChips = (template.tags || []).map((tag) =>
    el('span', { className: 'chip chip--material', style: { marginRight: 'var(--space-xs)' } }, tag),
  );

  return el('tr', { className: 'et-table__row', dataset: { templateId: template.id } },
    el('td', { className: 'et-name-cell' }, template.name),
    el('td', { className: 'et-desc-cell' }, template.description || '\u2014'),
    el('td', {}, ...tagChips),
    el('td', {}, String(scopeCount)),
    el('td', {}, template.author || '\u2014'),
    el('td', {}, formatDate(template.createdAt)),
    el('td', { className: 'actions-cell' },
      el('button', {
        className: 'btn btn--sm btn--secondary',
        onClick: () => showTemplateDetail(container, template),
      }, 'View'),
      el('button', {
        className: 'btn btn--sm btn--danger',
        style: { marginLeft: 'var(--space-xs)' },
        onClick: () => handleDeleteTemplate(container, template),
      }, 'Delete'),
    ),
  );
}

/**
 * Filter the template table by search term.
 * @param {string} term
 */
function filterTemplateTable(term) {
  const table = document.getElementById('et-table');
  if (!table) return;
  const rows = table.querySelectorAll('tbody tr');
  rows.forEach((row) => {
    const text = row.textContent?.toLowerCase() || '';
    /** @type {HTMLElement} */ (row).style.display = text.includes(term) ? '' : 'none';
  });
}

/**
 * Delete a template with confirmation.
 * @param {HTMLElement} container
 * @param {EstimateTemplate} template
 */
async function handleDeleteTemplate(container, template) {
  if (!confirm(`Delete template "${template.name}"? This cannot be undone.`)) return;
  await deleteRecord(STORES.estimateTemplates, template.id);
  await logAuditEvent('template_deleted', 'estimateTemplates', template.id, null, 'system', { name: template.name });
  container.innerHTML = '';
  await renderEstimateTemplates(container);
}

// ===== Template Detail Modal =====

/**
 * Show template details in a modal.
 * @param {HTMLElement} container
 * @param {EstimateTemplate} template
 */
async function showTemplateDetail(container, template) {
  const overlay = el('div', { className: 'modal-overlay' });
  const close = () => overlay.remove();

  const td = template.templateData;
  const scopeCount = td.scopeSelections ? td.scopeSelections.length : 0;
  const calcCount = td.activeCalculations ? td.activeCalculations.length : 0;

  // Get scope definition names
  const scopeDefs = /** @type {Array<{id: string, name: string}>} */ (
    await getAllRecords(STORES.scopeDefinitions)
  );
  /** @type {Record<string, string>} */
  const scopeDefNames = {};
  for (const d of scopeDefs) {
    scopeDefNames[d.id] = d.name;
  }

  const scopeChips = (td.scopeSelections || []).map((/** @type {any} */ s) => {
    const name = scopeDefNames[s.scopeDefinitionId] || 'Unknown Scope';
    return el('span', { className: 'chip chip--material', style: { marginRight: 'var(--space-xs)' } }, name);
  });

  const tagChips = (template.tags || []).map((tag) =>
    el('span', { className: 'chip chip--equipment', style: { marginRight: 'var(--space-xs)' } }, tag),
  );

  const modal = el('div', { className: 'modal ev-detail-modal' },
    el('div', { className: 'modal__header' },
      el('h2', { className: 'modal__title' }, template.name),
      el('button', { className: 'modal__close', onClick: close }, '\u00d7'),
    ),
    el('div', { className: 'modal__body' },
      el('dl', { className: 'ev-detail-dl' },
        el('dt', {}, 'Description'),
        el('dd', {}, template.description || 'No description'),
        el('dt', {}, 'Author'),
        el('dd', {}, template.author || '\u2014'),
        el('dt', {}, 'Created'),
        el('dd', {}, formatDate(template.createdAt)),
        el('dt', {}, 'Tags'),
        el('dd', {}, tagChips.length > 0
          ? el('div', {}, ...tagChips)
          : 'No tags',
        ),
      ),
      el('h3', { className: 'ev-detail-section' }, 'Template Contents'),
      el('div', { className: 'ev-detail-stats' },
        el('div', { className: 'ev-stat-card' },
          el('div', { className: 'ev-stat-card__value' }, String(scopeCount)),
          el('div', { className: 'ev-stat-card__label' }, 'Scopes'),
        ),
        el('div', { className: 'ev-stat-card' },
          el('div', { className: 'ev-stat-card__value' }, String(calcCount)),
          el('div', { className: 'ev-stat-card__label' }, 'Calculations'),
        ),
      ),
      el('h3', { className: 'ev-detail-section' }, 'Scopes Included'),
      scopeChips.length > 0
        ? el('div', { className: 'ev-detail-scopes' }, ...scopeChips)
        : el('p', {}, 'No scopes'),
    ),
    el('div', { className: 'modal__footer' },
      el('button', { className: 'btn btn--secondary', onClick: close }, 'Close'),
    ),
  );

  overlay.appendChild(modal);
  container.appendChild(overlay);
}

// ===== Create Template Modal =====

/**
 * Show the create template modal. User picks a project and version.
 * @param {HTMLElement} container
 */
async function showCreateTemplateModal(container) {
  const projects = /** @type {Array<{id: string, name: string}>} */ (
    await getAllRecords(STORES.projects)
  );
  const allVersions = /** @type {Array<{id: string, projectId: string, version: string, name: string, snapshotId: string, status: string}>} */ (
    await getAllRecords(STORES.estimateVersions)
  );

  if (projects.length === 0) {
    alert('No projects available. Create a project first.');
    return;
  }

  const overlay = el('div', { className: 'modal-overlay' });
  const close = () => overlay.remove();

  // Build project select
  const projSelect = /** @type {HTMLSelectElement} */ (document.createElement('select'));
  projSelect.className = 'form-input';
  projSelect.id = 'et-project';
  for (const p of projects) {
    const opt = /** @type {HTMLOptionElement} */ (document.createElement('option'));
    opt.value = p.id;
    opt.textContent = p.name;
    projSelect.appendChild(opt);
  }

  // Build version select (updated on project change)
  const versionSelect = /** @type {HTMLSelectElement} */ (document.createElement('select'));
  versionSelect.className = 'form-input';
  versionSelect.id = 'et-version';

  /**
   * Update version options for selected project.
   * @param {string} projectId
   */
  function updateVersionOptions(projectId) {
    versionSelect.innerHTML = '';
    const projVersions = allVersions
      .filter((v) => v.projectId === projectId)
      .sort((a, b) => (a.version > b.version ? -1 : 1));
    for (const v of projVersions) {
      const opt = /** @type {HTMLOptionElement} */ (document.createElement('option'));
      opt.value = v.id;
      opt.textContent = `v${v.version} \u2014 ${v.name || v.status}`;
      versionSelect.appendChild(opt);
    }
  }

  // Init version options
  if (projects.length > 0) {
    updateVersionOptions(projects[0].id);
  }
  projSelect.addEventListener('change', () => updateVersionOptions(projSelect.value));

  const modal = el('div', { className: 'modal' },
    el('div', { className: 'modal__header' },
      el('h2', { className: 'modal__title' }, 'Create Estimate Template'),
      el('button', { className: 'modal__close', onClick: close }, '\u00d7'),
    ),
    el('div', { className: 'modal__body' },
      el('p', { style: { marginBottom: 'var(--space-md)', color: 'var(--color-text-secondary)' } },
        'Create a reusable template from an existing estimate. The template captures scope structure, calculation configurations, and catalog version pins.',
      ),
      el('div', { className: 'form-group' },
        el('label', { className: 'form-label', for: 'et-name' }, 'Template Name *'),
        el('input', {
          className: 'form-input', id: 'et-name', type: 'text',
          placeholder: 'e.g. Office Renovation Standard, Medical Facility Base',
        }),
      ),
      el('div', { className: 'form-group' },
        el('label', { className: 'form-label', for: 'et-desc' }, 'Description'),
        el('textarea', {
          className: 'form-input', id: 'et-desc', rows: '2',
          placeholder: 'Brief description of when to use this template...',
        }),
      ),
      el('div', { className: 'form-group' },
        el('label', { className: 'form-label', for: 'et-tags' }, 'Tags (comma-separated)'),
        el('input', {
          className: 'form-input', id: 'et-tags', type: 'text',
          placeholder: 'e.g. office, renovation, interior',
        }),
      ),
      el('div', { className: 'form-row' },
        el('div', { className: 'form-group' },
          el('label', { className: 'form-label', for: 'et-project' }, 'Source Project *'),
          projSelect,
        ),
        el('div', { className: 'form-group' },
          el('label', { className: 'form-label', for: 'et-version' }, 'Source Version *'),
          versionSelect,
        ),
      ),
      el('div', { className: 'form-group' },
        el('label', { className: 'form-label', for: 'et-author' }, 'Author'),
        el('input', {
          className: 'form-input', id: 'et-author', type: 'text',
          placeholder: 'e.g. John Smith',
        }),
      ),
    ),
    el('div', { className: 'modal__footer' },
      el('button', { className: 'btn btn--secondary', onClick: close }, 'Cancel'),
      el('button', {
        className: 'btn btn--primary',
        id: 'et-create-btn',
        onClick: async () => {
          const nameVal = /** @type {HTMLInputElement|null} */ (document.getElementById('et-name'))?.value.trim() || '';
          const descVal = /** @type {HTMLTextAreaElement|null} */ (document.getElementById('et-desc'))?.value.trim() || '';
          const tagsVal = /** @type {HTMLInputElement|null} */ (document.getElementById('et-tags'))?.value.trim() || '';
          const authorVal = /** @type {HTMLInputElement|null} */ (document.getElementById('et-author'))?.value.trim() || '';

          if (!nameVal) {
            alert('Template name is required.');
            return;
          }

          const projId = projSelect.value;
          const verId = versionSelect.value;
          if (!projId || !verId) {
            alert('Please select a source project and version.');
            return;
          }

          const tags = tagsVal ? tagsVal.split(',').map((t) => t.trim()).filter(Boolean) : [];

          const btn = document.getElementById('et-create-btn');
          if (btn) {
            btn.setAttribute('disabled', 'true');
            btn.textContent = 'Creating...';
          }

          try {
            await createEstimateTemplate(projId, verId, nameVal, descVal, tags, authorVal);
            close();
            container.innerHTML = '';
            await renderEstimateTemplates(container);
          } catch (/** @type {any} */ err) {
            alert(`Error creating template: ${err.message || 'Unknown error'}`);
            if (btn) {
              btn.removeAttribute('disabled');
              btn.textContent = 'Create Template';
            }
          }
        },
      }, 'Create Template'),
    ),
  );

  overlay.appendChild(modal);
  container.appendChild(overlay);

  const nameInput = document.getElementById('et-name');
  if (nameInput) nameInput.focus();
}
