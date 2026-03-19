/**
 * Estimate versioning module for ExcelEstimates.
 * Creates immutable snapshots of estimate state and provides version management UI.
 */

import { el, pageHeader, emptyState, formatCurrency } from './ui.js';
import {
  STORES,
  getAllRecords,
  getRecord,
  putRecord,
  logAuditEvent,
  generateId,
} from './db.js';
import {
  recomputeVersion,
  diffVersions,
  renderRecomputeResult,
  renderDiffResult,
} from './version-diff.js';
import { hasAvailableUpgrades } from './catalog-upgrade.js';
import { createEstimateTemplate } from './estimate-templates.js';

// ===== Types =====

/**
 * @typedef {Object} EstimateSnapshot
 * @property {string} id
 * @property {string} projectId
 * @property {string} estimateVersionId
 * @property {Object} data - Immutable snapshot of all estimate state
 * @property {Array<Record<string, any>>} data.scopeSelections
 * @property {Array<Record<string, any>>} data.activeCalculations
 * @property {Array<Record<string, any>>} data.lineItems
 * @property {Record<string, string>} data.pinnedCatalogVersions
 * @property {Array<Record<string, any>>} data.calculationTemplates
 * @property {Array<Record<string, any>>} data.overheadProfitRates
 * @property {Array<Record<string, any>>} data.revenuePricing
 * @property {Array<Record<string, any>>} data.workflowCompletions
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

// ===== Snapshot Creation =====

/**
 * Capture a complete snapshot of the current estimate state.
 * @param {string} projectId
 * @returns {Promise<Record<string, any>>} The snapshot data object (not yet persisted)
 */
async function captureEstimateState(projectId) {
  const allScopeSelections = /** @type {Array<Record<string, any>>} */ (
    await getAllRecords(STORES.scopeSelections)
  );
  const scopeSelections = allScopeSelections.filter((s) => s.projectId === projectId);

  const allActiveCalcs = /** @type {Array<Record<string, any>>} */ (
    await getAllRecords(STORES.activeCalculations)
  );
  const scopeIds = new Set(scopeSelections.map((s) => s.id));
  const activeCalculations = allActiveCalcs.filter((c) => scopeIds.has(c.scopeSelectionId));

  const allLineItems = /** @type {Array<Record<string, any>>} */ (
    await getAllRecords(STORES.lineItems)
  );
  const lineItems = allLineItems.filter((li) => scopeIds.has(li.scopeSelectionId));

  const project = await getRecord(STORES.projects, projectId);
  const pinnedCatalogVersions = project ? project.pinned_catalog_versions || {} : {};

  // Snapshot calc templates that are in use
  const templateIds = new Set(activeCalculations.map((c) => c.templateId));
  const allTemplates = /** @type {Array<Record<string, any>>} */ (
    await getAllRecords(STORES.calculationTemplates)
  );
  const calculationTemplates = allTemplates.filter((t) => templateIds.has(t.id));

  const allOPRates = /** @type {Array<Record<string, any>>} */ (
    await getAllRecords(STORES.overheadProfitRates)
  );
  const overheadProfitRates = allOPRates.filter((r) => r.projectId === projectId);

  const allRevenue = /** @type {Array<Record<string, any>>} */ (
    await getAllRecords(STORES.revenuePricing)
  );
  const revenuePricing = allRevenue.filter((r) => r.projectId === projectId);

  const allCompletions = /** @type {Array<Record<string, any>>} */ (
    await getAllRecords(STORES.workflowStageCompletions)
  );
  const workflowCompletions = allCompletions.filter((c) => c.projectId === projectId);

  return {
    scopeSelections,
    activeCalculations,
    lineItems,
    pinnedCatalogVersions,
    calculationTemplates,
    overheadProfitRates,
    revenuePricing,
    workflowCompletions,
  };
}

/**
 * Create a new estimate version with an immutable snapshot.
 * @param {string} projectId
 * @param {string} versionName - e.g., "Original Bid", "Rebid 2-17-2025"
 * @param {string} author
 * @param {string} summary - Change summary
 * @returns {Promise<EstimateVersion>}
 */
export async function createEstimateVersion(projectId, versionName, author, summary) {
  // Capture current state
  const snapshotData = await captureEstimateState(projectId);

  // Create the snapshot record
  const snapshot = await putRecord(STORES.estimateSnapshots, {
    projectId,
    data: snapshotData,
  });

  // Find the current working version to link as parent
  const allVersions = /** @type {EstimateVersion[]} */ (
    await getAllRecords(STORES.estimateVersions)
  );
  const projectVersions = allVersions
    .filter((v) => v.projectId === projectId)
    .sort((a, b) => (a.createdAt > b.createdAt ? -1 : 1));
  const parentVersionId = projectVersions.length > 0 ? projectVersions[0].id : null;

  // Compute next version number
  const versionNumbers = projectVersions.map((v) => parseFloat(v.version) || 0);
  const maxVersion = versionNumbers.length > 0 ? Math.max(...versionNumbers) : 0;
  const nextVersion = (Math.floor(maxVersion) + 1).toFixed(1);

  // Mark all existing versions as not working
  for (const v of projectVersions) {
    if (v.isWorking) {
      await putRecord(STORES.estimateVersions, { ...v, isWorking: false });
    }
  }

  // Create the version record
  const version = /** @type {EstimateVersion} */ (
    await putRecord(STORES.estimateVersions, {
      projectId,
      version: nextVersion,
      status: 'final',
      name: versionName,
      author,
      summary,
      snapshotId: snapshot.id,
      parentVersionId,
      isWorking: false,
    })
  );

  // Ensure there's a working version
  const workingExists = projectVersions.some((v) => v.isWorking && v.id !== version.id);
  if (!workingExists) {
    // The original draft version (v0.1) should be the working version, or create a new one
    const draftVersion = projectVersions.find((v) => v.status === 'draft');
    if (draftVersion) {
      await putRecord(STORES.estimateVersions, { ...draftVersion, isWorking: true });
    }
  }

  // Log audit event
  await logAuditEvent('version_created', 'estimateVersions', version.id, version.id, author, {
    versionName,
    version: nextVersion,
    summary,
    lineItemCount: snapshotData.lineItems.length,
    scopeCount: snapshotData.scopeSelections.filter((/** @type {any} */ s) => s.active).length,
  });

  return version;
}

/**
 * Get all versions for a project, sorted newest first.
 * @param {string} projectId
 * @returns {Promise<EstimateVersion[]>}
 */
async function getProjectVersions(projectId) {
  const all = /** @type {EstimateVersion[]} */ (await getAllRecords(STORES.estimateVersions));
  return all
    .filter((v) => v.projectId === projectId)
    .sort((a, b) => (a.createdAt > b.createdAt ? -1 : 1));
}

/**
 * Get the working version for a project.
 * @param {string} projectId
 * @returns {Promise<EstimateVersion|null>}
 */
async function getWorkingVersion(projectId) {
  const versions = await getProjectVersions(projectId);
  return versions.find((v) => v.isWorking) || versions.find((v) => v.status === 'draft') || null;
}

// ===== Formatting Helpers =====

/**
 * Format a timestamp for display.
 * @param {string} dateStr
 * @returns {string}
 */
function formatTimestamp(dateStr) {
  if (!dateStr) return '';
  const d = new Date(dateStr);
  if (isNaN(d.getTime())) return dateStr;
  return d.toLocaleDateString('en-US', {
    year: 'numeric', month: 'short', day: 'numeric',
    hour: '2-digit', minute: '2-digit',
  });
}

/**
 * Compute a summary string from snapshot data.
 * @param {Record<string, any>} snapshotData
 * @returns {string}
 */
function computeSnapshotSummary(snapshotData) {
  const scopes = snapshotData.scopeSelections
    ? snapshotData.scopeSelections.filter((/** @type {any} */ s) => s.active).length
    : 0;
  const lineItems = snapshotData.lineItems ? snapshotData.lineItems.length : 0;
  const calcs = snapshotData.activeCalculations ? snapshotData.activeCalculations.length : 0;
  return `${scopes} scopes, ${calcs} calculations, ${lineItems} line items`;
}

// ===== UI =====

/**
 * Render the estimate versions page at #/project/{id}/versions.
 * @param {HTMLElement} container
 * @param {string} projectId
 */
export async function renderEstimateVersions(container, projectId) {
  const project = await getRecord(STORES.projects, projectId);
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
    el('span', { className: 'proj-breadcrumb__current' }, 'Versions'),
  );
  container.appendChild(breadcrumb);

  container.appendChild(
    pageHeader('Estimate Versions', 'Create and manage named versions of your estimate. Each version is an immutable snapshot.'),
  );

  const versions = await getProjectVersions(projectId);
  const workingVersion = versions.find((v) => v.isWorking) || versions.find((v) => v.status === 'draft') || null;

  // Toolbar
  const toolbar = el('div', { className: 'toolbar' },
    el('div', { className: 'toolbar__search' },
      workingVersion
        ? el('span', { className: 'ev-working-label' },
            el('span', { className: 'chip chip--equipment' }, 'Working'),
            ` v${workingVersion.version}${workingVersion.name ? ' \u2014 ' + workingVersion.name : ''}`,
          )
        : el('span', { className: 'ev-working-label' }, 'No working version'),
    ),
    el('div', { className: 'toolbar__actions' },
      el('button', {
        className: 'btn btn--secondary',
        onClick: () => showCompareVersionsModal(container, projectId),
      }, 'Compare Versions'),
      el('button', {
        className: 'btn btn--primary',
        style: { marginLeft: 'var(--space-sm)' },
        onClick: () => showCreateVersionModal(container, projectId),
      }, 'Create Version'),
    ),
  );
  container.appendChild(toolbar);

  // Info banner
  container.appendChild(
    el('div', { className: 'alert alert--info', style: { marginBottom: 'var(--space-lg)' } },
      'The "Working" version is the one being actively edited. Creating a new version captures a snapshot of all current data. Previous versions are read-only.',
    ),
  );

  // Catalog upgrade indicator
  const upgradesAvailable = await hasAvailableUpgrades(projectId);
  if (upgradesAvailable) {
    container.appendChild(
      el('div', { className: 'alert alert--warning cu-upgrade-banner', style: { marginBottom: 'var(--space-lg)' } },
        el('span', {}, 'Newer catalog versions are available. '),
        el('a', {
          href: `#/project/${projectId}/catalog-upgrade`,
          className: 'cu-upgrade-link',
        }, 'Preview & apply catalog upgrades'),
      ),
    );
  }

  // Version list
  const namedVersions = versions.filter((v) => v.snapshotId);
  if (namedVersions.length === 0) {
    container.appendChild(
      emptyState(
        'No saved versions yet',
        'Create a version to capture a snapshot of your current estimate. You can name it (e.g., "Original Bid", "VE Option A") and return to it anytime.',
      ),
    );
    return;
  }

  const table = el('table', { className: 'table ev-table' },
    el('thead', {},
      el('tr', {},
        el('th', {}, 'Version'),
        el('th', {}, 'Name'),
        el('th', {}, 'Author'),
        el('th', {}, 'Created'),
        el('th', {}, 'Summary'),
        el('th', {}, 'Actions'),
      ),
    ),
    el('tbody', { id: 'ev-tbody' },
      ...namedVersions.map((v) => renderVersionRow(v, container, projectId)),
    ),
  );
  container.appendChild(table);
}

/**
 * Render a single version row.
 * @param {EstimateVersion} version
 * @param {HTMLElement} container
 * @param {string} projectId
 * @returns {HTMLElement}
 */
function renderVersionRow(version, container, projectId) {
  const statusChip = version.isWorking
    ? el('span', { className: 'chip chip--equipment' }, 'Working')
    : el('span', { className: 'chip chip--other' }, version.status === 'final' ? 'Final' : 'Draft');

  return el('tr', { className: 'ev-table__row' },
    el('td', {},
      el('span', { className: 'ev-version-number' }, `v${version.version}`),
      statusChip,
    ),
    el('td', { className: 'ev-name-cell' }, version.name || '\u2014'),
    el('td', {}, version.author || '\u2014'),
    el('td', {}, formatTimestamp(version.createdAt)),
    el('td', { className: 'ev-summary-cell' }, version.summary || '\u2014'),
    el('td', { className: 'actions-cell' },
      el('button', {
        className: 'btn btn--sm btn--secondary',
        onClick: () => showVersionDetail(container, projectId, version),
      }, 'View'),
      el('button', {
        className: 'btn btn--sm btn--secondary',
        style: { marginLeft: 'var(--space-xs)' },
        onClick: () => showRecomputeModal(container, projectId, version),
      }, 'Recompute'),
      el('button', {
        className: 'btn btn--sm btn--secondary',
        style: { marginLeft: 'var(--space-xs)' },
        onClick: () => showSaveAsTemplateModal(container, projectId, version),
      }, 'Save as Template'),
    ),
  );
}

// ===== Create Version Modal =====

/**
 * Show the create version modal.
 * @param {HTMLElement} container
 * @param {string} projectId
 */
async function showCreateVersionModal(container, projectId) {
  const project = await getRecord(STORES.projects, projectId);
  const overlay = el('div', { className: 'modal-overlay' });
  const close = () => overlay.remove();

  const modal = el('div', { className: 'modal' },
    el('div', { className: 'modal__header' },
      el('h2', { className: 'modal__title' }, 'Create Estimate Version'),
      el('button', { className: 'modal__close', onClick: close }, '\u00d7'),
    ),
    el('div', { className: 'modal__body' },
      el('p', { style: { marginBottom: 'var(--space-md)', color: 'var(--color-text-secondary)' } },
        'This will capture a snapshot of all current estimate data: scope selections, calculation inputs and outputs, line items, catalog pins, and overhead/profit rates.',
      ),
      el('div', { className: 'form-group' },
        el('label', { className: 'form-label', for: 'ev-name' }, 'Version Name *'),
        el('input', {
          className: 'form-input', id: 'ev-name', type: 'text',
          placeholder: 'e.g. Original Bid, Rebid 2-17-2025, VE Option A',
        }),
      ),
      el('div', { className: 'form-group' },
        el('label', { className: 'form-label', for: 'ev-author' }, 'Author'),
        el('input', {
          className: 'form-input', id: 'ev-author', type: 'text',
          value: project ? project.estimator || '' : '',
          placeholder: 'e.g. John Smith',
        }),
      ),
      el('div', { className: 'form-group' },
        el('label', { className: 'form-label', for: 'ev-summary' }, 'Change Summary'),
        el('textarea', {
          className: 'form-input', id: 'ev-summary', rows: '3',
          placeholder: 'Brief description of what changed since the last version...',
        }),
      ),
    ),
    el('div', { className: 'modal__footer' },
      el('button', { className: 'btn btn--secondary', onClick: close }, 'Cancel'),
      el('button', {
        className: 'btn btn--primary',
        id: 'ev-create-btn',
        onClick: async () => {
          const nameInput = /** @type {HTMLInputElement|null} */ (document.getElementById('ev-name'));
          const authorInput = /** @type {HTMLInputElement|null} */ (document.getElementById('ev-author'));
          const summaryInput = /** @type {HTMLTextAreaElement|null} */ (document.getElementById('ev-summary'));

          const name = nameInput?.value.trim() || '';
          const author = authorInput?.value.trim() || '';
          const summary = summaryInput?.value.trim() || '';

          if (!name) {
            alert('Version name is required.');
            return;
          }

          // Disable button during save
          const btn = document.getElementById('ev-create-btn');
          if (btn) {
            btn.setAttribute('disabled', 'true');
            btn.textContent = 'Saving...';
          }

          await createEstimateVersion(projectId, name, author, summary);
          close();

          // Re-render
          container.innerHTML = '';
          await renderEstimateVersions(container, projectId);
        },
      }, 'Create Version'),
    ),
  );

  overlay.appendChild(modal);
  container.appendChild(overlay);

  const nameInput = document.getElementById('ev-name');
  if (nameInput) nameInput.focus();
}

// ===== Version Detail / Read-Only View =====

/**
 * Show a version's snapshot data in read-only mode.
 * @param {HTMLElement} container
 * @param {string} projectId
 * @param {EstimateVersion} version
 */
async function showVersionDetail(container, projectId, version) {
  if (!version.snapshotId) {
    alert('This version does not have a snapshot.');
    return;
  }

  const snapshot = await getRecord(STORES.estimateSnapshots, version.snapshotId);
  if (!snapshot) {
    alert('Snapshot data not found.');
    return;
  }

  const snapshotData = snapshot.data || {};

  const overlay = el('div', { className: 'modal-overlay' });
  const close = () => overlay.remove();

  const activeScopes = snapshotData.scopeSelections
    ? snapshotData.scopeSelections.filter((/** @type {any} */ s) => s.active)
    : [];
  const lineItemCount = snapshotData.lineItems ? snapshotData.lineItems.length : 0;
  const calcCount = snapshotData.activeCalculations ? snapshotData.activeCalculations.length : 0;
  const templateCount = snapshotData.calculationTemplates ? snapshotData.calculationTemplates.length : 0;

  // Compute total from line items
  let totalAmount = 0;
  if (snapshotData.lineItems) {
    for (const li of snapshotData.lineItems) {
      totalAmount += li.extended_amount || li.amount || 0;
    }
  }

  // Overhead / profit amounts
  let overheadAmount = 0;
  let profitAmount = 0;
  let contingencyAmount = 0;
  if (snapshotData.overheadProfitRates && snapshotData.overheadProfitRates.length > 0) {
    const rates = snapshotData.overheadProfitRates[0];
    overheadAmount = totalAmount * ((rates.overhead_rate || 0) / 100);
    profitAmount = (totalAmount + overheadAmount) * ((rates.profit_rate || 0) / 100);
    contingencyAmount = (totalAmount + overheadAmount + profitAmount) * ((rates.contingency_rate || 0) / 100);
  }
  const grandTotal = totalAmount + overheadAmount + profitAmount + contingencyAmount;

  // Get scope definitions for names
  const scopeDefs = /** @type {Array<{id: string, name: string}>} */ (
    await getAllRecords(STORES.scopeDefinitions)
  );
  /** @type {Record<string, string>} */
  const scopeDefNames = {};
  for (const d of scopeDefs) {
    scopeDefNames[d.id] = d.name;
  }

  // Build scope summary elements
  const scopeElements = activeScopes.map((/** @type {any} */ s) => {
    const scopeName = scopeDefNames[s.scopeDefinitionId] || 'Unknown Scope';
    return el('span', { className: 'chip chip--material' }, scopeName);
  });

  // Line items by category
  /** @type {Record<string, number>} */
  const categoryTotals = {};
  if (snapshotData.lineItems) {
    for (const li of snapshotData.lineItems) {
      const cat = li.item_type || li.category || 'Other';
      categoryTotals[cat] = (categoryTotals[cat] || 0) + (li.extended_amount || li.amount || 0);
    }
  }

  const categoryRows = Object.entries(categoryTotals).map(([cat, total]) =>
    el('tr', {},
      el('td', {}, cat.charAt(0).toUpperCase() + cat.slice(1)),
      el('td', { className: 'ev-detail-amount' }, formatCurrency(total)),
    ),
  );

  const modal = el('div', { className: 'modal ev-detail-modal' },
    el('div', { className: 'modal__header' },
      el('h2', { className: 'modal__title' },
        `v${version.version} \u2014 ${version.name || 'Unnamed'}`,
      ),
      el('button', { className: 'modal__close', onClick: close }, '\u00d7'),
    ),
    el('div', { className: 'modal__body' },
      // Version info
      el('div', { className: 'ev-detail-info' },
        el('dl', { className: 'ev-detail-dl' },
          el('dt', {}, 'Status'),
          el('dd', {},
            el('span', { className: `chip ${version.status === 'final' ? 'chip--other' : 'chip--equipment'}` },
              version.status === 'final' ? 'Final (Read-Only)' : 'Draft'),
          ),
          el('dt', {}, 'Author'),
          el('dd', {}, version.author || '\u2014'),
          el('dt', {}, 'Created'),
          el('dd', {}, formatTimestamp(version.createdAt)),
          el('dt', {}, 'Change Summary'),
          el('dd', {}, version.summary || 'No summary provided'),
        ),
      ),

      // Snapshot summary
      el('h3', { className: 'ev-detail-section' }, 'Snapshot Summary'),
      el('div', { className: 'ev-detail-stats' },
        el('div', { className: 'ev-stat-card' },
          el('div', { className: 'ev-stat-card__value' }, String(activeScopes.length)),
          el('div', { className: 'ev-stat-card__label' }, 'Active Scopes'),
        ),
        el('div', { className: 'ev-stat-card' },
          el('div', { className: 'ev-stat-card__value' }, String(calcCount)),
          el('div', { className: 'ev-stat-card__label' }, 'Calculations'),
        ),
        el('div', { className: 'ev-stat-card' },
          el('div', { className: 'ev-stat-card__value' }, String(lineItemCount)),
          el('div', { className: 'ev-stat-card__label' }, 'Line Items'),
        ),
        el('div', { className: 'ev-stat-card' },
          el('div', { className: 'ev-stat-card__value' }, String(templateCount)),
          el('div', { className: 'ev-stat-card__label' }, 'Templates'),
        ),
      ),

      // Scopes
      el('h3', { className: 'ev-detail-section' }, 'Scopes'),
      el('div', { className: 'ev-detail-scopes' }, ...scopeElements),

      // Cost breakdown
      el('h3', { className: 'ev-detail-section' }, 'Cost Breakdown'),
      categoryRows.length > 0
        ? el('table', { className: 'table ev-detail-table' },
            el('thead', {},
              el('tr', {},
                el('th', {}, 'Category'),
                el('th', {}, 'Amount'),
              ),
            ),
            el('tbody', {},
              ...categoryRows,
              el('tr', { className: 'ev-detail-subtotal' },
                el('td', {}, 'Direct Cost Subtotal'),
                el('td', { className: 'ev-detail-amount' }, formatCurrency(totalAmount)),
              ),
              ...(overheadAmount > 0 ? [
                el('tr', {},
                  el('td', {}, 'Overhead'),
                  el('td', { className: 'ev-detail-amount' }, formatCurrency(overheadAmount)),
                ),
              ] : []),
              ...(profitAmount > 0 ? [
                el('tr', {},
                  el('td', {}, 'Profit'),
                  el('td', { className: 'ev-detail-amount' }, formatCurrency(profitAmount)),
                ),
              ] : []),
              ...(contingencyAmount > 0 ? [
                el('tr', {},
                  el('td', {}, 'Contingency'),
                  el('td', { className: 'ev-detail-amount' }, formatCurrency(contingencyAmount)),
                ),
              ] : []),
              el('tr', { className: 'ev-detail-grand-total' },
                el('td', {}, 'Grand Total'),
                el('td', { className: 'ev-detail-amount' }, formatCurrency(grandTotal)),
              ),
            ),
          )
        : el('p', { className: 'ev-detail-empty' }, 'No line items in this snapshot.'),

      // Pinned catalog versions
      el('h3', { className: 'ev-detail-section' }, 'Pinned Catalog Versions'),
      renderPinnedCatalogInfo(snapshotData.pinnedCatalogVersions || {}),
    ),
    el('div', { className: 'modal__footer' },
      el('button', { className: 'btn btn--secondary', onClick: close }, 'Close'),
    ),
  );

  overlay.appendChild(modal);
  container.appendChild(overlay);
}

/**
 * Render pinned catalog version info in detail view.
 * @param {Record<string, string>} pinned
 * @returns {HTMLElement}
 */
function renderPinnedCatalogInfo(pinned) {
  /** @type {Record<string, string>} */
  const labels = {
    costCodes: 'Cost Codes',
    materialCodes: 'Material Codes',
    wageRates: 'Wage Rates',
  };

  const items = Object.entries(pinned).map(([type, versionId]) => {
    const label = labels[type] || type;
    return el('div', { className: 'ev-pinned-item' },
      el('span', { className: 'ev-pinned-label' }, label),
      el('span', { className: 'chip chip--other' }, versionId ? 'Pinned' : 'N/A'),
    );
  });

  if (items.length === 0) {
    return el('p', { className: 'ev-detail-empty' }, 'No catalog versions pinned.');
  }

  return el('div', { className: 'ev-pinned-list' }, ...items);
}

// ===== Recompute Modal =====

/**
 * Show recompute results for a version.
 * @param {HTMLElement} container
 * @param {string} projectId
 * @param {EstimateVersion} version
 */
async function showRecomputeModal(container, projectId, version) {
  if (!version.snapshotId) {
    alert('This version does not have a snapshot to recompute.');
    return;
  }

  const overlay = el('div', { className: 'modal-overlay' });
  const close = () => overlay.remove();

  const bodyContent = el('div', {},
    el('div', { className: 'alert alert--info' }, 'Recomputing... This may take a moment.'),
  );

  const modal = el('div', { className: 'modal ev-detail-modal' },
    el('div', { className: 'modal__header' },
      el('h2', { className: 'modal__title' },
        `Recompute v${version.version} \u2014 ${version.name || 'Unnamed'}`,
      ),
      el('button', { className: 'modal__close', onClick: close }, '\u00d7'),
    ),
    el('div', { className: 'modal__body' }, bodyContent),
    el('div', { className: 'modal__footer' },
      el('button', { className: 'btn btn--secondary', onClick: close }, 'Close'),
    ),
  );

  overlay.appendChild(modal);
  container.appendChild(overlay);

  try {
    const result = await recomputeVersion(version.id);
    bodyContent.innerHTML = '';
    bodyContent.appendChild(renderRecomputeResult(result, `v${version.version}`));
  } catch (/** @type {any} */ err) {
    bodyContent.innerHTML = '';
    bodyContent.appendChild(
      el('div', { className: 'alert alert--error' },
        `Recomputation failed: ${err.message || 'Unknown error'}`,
      ),
    );
  }
}

// ===== Save as Template Modal =====

/**
 * Show a modal to save a version as a reusable estimate template.
 * @param {HTMLElement} container
 * @param {string} projectId
 * @param {EstimateVersion} version
 */
async function showSaveAsTemplateModal(container, projectId, version) {
  const project = await getRecord(STORES.projects, projectId);
  const overlay = el('div', { className: 'modal-overlay' });
  const close = () => overlay.remove();

  const modal = el('div', { className: 'modal' },
    el('div', { className: 'modal__header' },
      el('h2', { className: 'modal__title' }, 'Save as Estimate Template'),
      el('button', { className: 'modal__close', onClick: close }, '\u00d7'),
    ),
    el('div', { className: 'modal__body' },
      el('p', { style: { marginBottom: 'var(--space-md)', color: 'var(--color-text-secondary)' } },
        `Create a reusable template from v${version.version}${version.name ? ' \u2014 ' + version.name : ''}. The template captures scope structure, calculation configurations, and catalog pins.`,
      ),
      el('div', { className: 'form-group' },
        el('label', { className: 'form-label', for: 'sat-name' }, 'Template Name *'),
        el('input', {
          className: 'form-input', id: 'sat-name', type: 'text',
          placeholder: 'e.g. Office Renovation Standard',
          value: project ? `${project.name} Template` : '',
        }),
      ),
      el('div', { className: 'form-group' },
        el('label', { className: 'form-label', for: 'sat-desc' }, 'Description'),
        el('textarea', {
          className: 'form-input', id: 'sat-desc', rows: '2',
          placeholder: 'Brief description of when to use this template...',
        }),
      ),
      el('div', { className: 'form-group' },
        el('label', { className: 'form-label', for: 'sat-tags' }, 'Tags (comma-separated)'),
        el('input', {
          className: 'form-input', id: 'sat-tags', type: 'text',
          placeholder: 'e.g. office, renovation, interior',
        }),
      ),
    ),
    el('div', { className: 'modal__footer' },
      el('button', { className: 'btn btn--secondary', onClick: close }, 'Cancel'),
      el('button', {
        className: 'btn btn--primary',
        id: 'sat-save-btn',
        onClick: async () => {
          const nameVal = /** @type {HTMLInputElement|null} */ (document.getElementById('sat-name'))?.value.trim() || '';
          const descVal = /** @type {HTMLTextAreaElement|null} */ (document.getElementById('sat-desc'))?.value.trim() || '';
          const tagsVal = /** @type {HTMLInputElement|null} */ (document.getElementById('sat-tags'))?.value.trim() || '';

          if (!nameVal) { alert('Template name is required.'); return; }

          const tags = tagsVal ? tagsVal.split(',').map((t) => t.trim()).filter(Boolean) : [];
          const author = project ? project.estimator || '' : '';

          const btn = document.getElementById('sat-save-btn');
          if (btn) { btn.setAttribute('disabled', 'true'); btn.textContent = 'Saving...'; }

          try {
            await createEstimateTemplate(projectId, version.id, nameVal, descVal, tags, author);
            close();
            alert('Template saved successfully! Find it under Tools > Estimate Templates.');
          } catch (/** @type {any} */ err) {
            alert(`Error saving template: ${err.message || 'Unknown error'}`);
            if (btn) { btn.removeAttribute('disabled'); btn.textContent = 'Save Template'; }
          }
        },
      }, 'Save Template'),
    ),
  );

  overlay.appendChild(modal);
  container.appendChild(overlay);

  const nameInput = document.getElementById('sat-name');
  if (nameInput) nameInput.focus();
}

// ===== Compare Versions Modal =====

/**
 * Show a modal to select two versions and compare them.
 * @param {HTMLElement} container
 * @param {string} projectId
 */
async function showCompareVersionsModal(container, projectId) {
  const versions = await getProjectVersions(projectId);
  const namedVersions = versions.filter((v) => v.snapshotId);

  if (namedVersions.length < 2) {
    alert('You need at least 2 saved versions to compare.');
    return;
  }

  const overlay = el('div', { className: 'modal-overlay' });
  const close = () => overlay.remove();

  /**
   * @param {string} id
   * @param {string} label
   * @returns {HTMLElement}
   */
  function buildVersionSelect(id, label) {
    const select = el('select', { className: 'form-input', id });
    for (const v of namedVersions) {
      const option = /** @type {HTMLOptionElement} */ (document.createElement('option'));
      option.value = v.id;
      option.textContent = `v${v.version} \u2014 ${v.name || 'Unnamed'} (${formatTimestamp(v.createdAt)})`;
      select.appendChild(option);
    }
    return el('div', { className: 'form-group' },
      el('label', { className: 'form-label', for: id }, label),
      select,
    );
  }

  const resultContainer = el('div', { id: 'vd-compare-result' });

  const modal = el('div', { className: 'modal ev-detail-modal' },
    el('div', { className: 'modal__header' },
      el('h2', { className: 'modal__title' }, 'Compare Versions'),
      el('button', { className: 'modal__close', onClick: close }, '\u00d7'),
    ),
    el('div', { className: 'modal__body' },
      el('div', { className: 'form-row' },
        buildVersionSelect('vd-version-a', 'Version A (Old)'),
        buildVersionSelect('vd-version-b', 'Version B (New)'),
      ),
      el('div', { style: { marginTop: 'var(--space-md)', marginBottom: 'var(--space-md)' } },
        el('button', {
          className: 'btn btn--primary',
          id: 'vd-compare-btn',
          onClick: async () => {
            const selectA = /** @type {HTMLSelectElement|null} */ (document.getElementById('vd-version-a'));
            const selectB = /** @type {HTMLSelectElement|null} */ (document.getElementById('vd-version-b'));
            if (!selectA || !selectB) return;

            const idA = selectA.value;
            const idB = selectB.value;
            if (idA === idB) {
              alert('Please select two different versions to compare.');
              return;
            }

            const btn = document.getElementById('vd-compare-btn');
            if (btn) {
              btn.setAttribute('disabled', 'true');
              btn.textContent = 'Comparing...';
            }

            resultContainer.innerHTML = '';
            resultContainer.appendChild(
              el('div', { className: 'alert alert--info' }, 'Computing diff...'),
            );

            try {
              const vA = namedVersions.find(v => v.id === idA);
              const vB = namedVersions.find(v => v.id === idB);
              const labelA = vA ? `v${vA.version}` : 'Version A';
              const labelB = vB ? `v${vB.version}` : 'Version B';

              const diff = await diffVersions(idA, idB);
              resultContainer.innerHTML = '';
              resultContainer.appendChild(renderDiffResult(diff, labelA, labelB));
            } catch (/** @type {any} */ err) {
              resultContainer.innerHTML = '';
              resultContainer.appendChild(
                el('div', { className: 'alert alert--error' },
                  `Diff failed: ${err.message || 'Unknown error'}`,
                ),
              );
            }

            if (btn) {
              btn.removeAttribute('disabled');
              btn.textContent = 'Compare';
            }
          },
        }, 'Compare'),
      ),
      resultContainer,
    ),
    el('div', { className: 'modal__footer' },
      el('button', { className: 'btn btn--secondary', onClick: close }, 'Close'),
    ),
  );

  // Default version B to second entry if available
  overlay.appendChild(modal);
  container.appendChild(overlay);

  const selectB = /** @type {HTMLSelectElement|null} */ (document.getElementById('vd-version-b'));
  if (selectB && namedVersions.length >= 2) {
    selectB.selectedIndex = 1;
  }
}

// ===== Exports for testing =====
export {
  captureEstimateState,
  getProjectVersions,
  getWorkingVersion,
  computeSnapshotSummary,
  formatTimestamp,
};
