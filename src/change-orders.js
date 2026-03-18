/**
 * Change order management module for ExcelEstimates.
 * Create change orders against a base estimate version, track scope/input/line item
 * modifications, and display explained cost deltas.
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
 * @typedef {Object} ChangeOrder
 * @property {string} id
 * @property {string} projectId
 * @property {string} baseVersionId - The estimate version this CO is based on
 * @property {string} name - e.g., "CO #1 — Add Sound Mat"
 * @property {string} number - e.g., "CO-001"
 * @property {'draft'|'submitted'|'approved'|'rejected'} status
 * @property {string} [description]
 * @property {string} [author]
 * @property {ChangeOrderModification[]} modifications
 * @property {string} [parentChangeOrderId] - For version chain
 * @property {string} createdAt
 * @property {string} updatedAt
 */

/**
 * @typedef {Object} ChangeOrderModification
 * @property {string} id
 * @property {'add_scope'|'remove_scope'|'modify_input'|'add_line_item'|'remove_line_item'} type
 * @property {string} description - Human-readable explanation
 * @property {string} [scopeName] - Scope affected
 * @property {string} [scopeDefinitionId]
 * @property {string} [calculationName] - Calculation affected (for modify_input)
 * @property {string} [fieldName] - Input field changed
 * @property {any} [oldValue]
 * @property {any} [newValue]
 * @property {string} [itemName] - Line item name (for add/remove line item)
 * @property {string} [costCode]
 * @property {string} [itemType]
 * @property {number} deltaAmount - Dollar impact of this modification
 * @property {string} explanation - Detailed explanation of the cost delta
 */

// ===== Data Access =====

/**
 * Get all change orders for a project, sorted newest first.
 * @param {string} projectId
 * @returns {Promise<ChangeOrder[]>}
 */
async function getProjectChangeOrders(projectId) {
  const all = /** @type {ChangeOrder[]} */ (await getAllRecords(STORES.changeOrders));
  return all
    .filter((co) => co.projectId === projectId)
    .sort((a, b) => (a.createdAt > b.createdAt ? -1 : 1));
}

/**
 * Get project versions with snapshots.
 * @param {string} projectId
 * @returns {Promise<Array<Record<string, any>>>}
 */
async function getProjectVersionsWithSnapshots(projectId) {
  const allVersions = /** @type {Array<Record<string, any>>} */ (
    await getAllRecords(STORES.estimateVersions)
  );
  return allVersions
    .filter((v) => v.projectId === projectId && v.snapshotId)
    .sort((a, b) => (a.createdAt > b.createdAt ? -1 : 1));
}

/**
 * Compute the next CO number for a project.
 * @param {string} projectId
 * @returns {Promise<string>}
 */
async function nextCONumber(projectId) {
  const existing = await getProjectChangeOrders(projectId);
  const num = existing.length + 1;
  return `CO-${String(num).padStart(3, '0')}`;
}

/**
 * Compute delta summary from modifications.
 * @param {ChangeOrderModification[]} mods
 * @returns {{ added: number, removed: number, net: number }}
 */
function computeDeltaSummary(mods) {
  let added = 0;
  let removed = 0;
  for (const m of mods) {
    if (m.deltaAmount > 0) added += m.deltaAmount;
    else removed += Math.abs(m.deltaAmount);
  }
  return { added, removed, net: added - removed };
}

/**
 * Get the base version's total from its snapshot.
 * @param {string} versionId
 * @returns {Promise<number>}
 */
async function getBaseVersionTotal(versionId) {
  const version = await getRecord(STORES.estimateVersions, versionId);
  if (!version || !version.snapshotId) return 0;
  const snapshot = await getRecord(STORES.estimateSnapshots, version.snapshotId);
  if (!snapshot || !snapshot.data || !snapshot.data.lineItems) return 0;
  let total = 0;
  for (const li of snapshot.data.lineItems) {
    total += li.extended_amount || li.amount || 0;
  }
  // Add overhead/profit
  if (snapshot.data.overheadProfitRates && snapshot.data.overheadProfitRates.length > 0) {
    const rates = snapshot.data.overheadProfitRates[0];
    const overhead = total * ((rates.overhead_rate || 0) / 100);
    const profit = (total + overhead) * ((rates.profit_rate || 0) / 100);
    const contingency = (total + overhead + profit) * ((rates.contingency_rate || 0) / 100);
    total += overhead + profit + contingency;
  }
  return total;
}

// ===== Formatting =====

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
 * Get CSS class for a status chip.
 * @param {string} status
 * @returns {string}
 */
function statusChipClass(status) {
  /** @type {Record<string, string>} */
  const map = {
    draft: 'chip--equipment',
    submitted: 'chip--labor',
    approved: 'chip--material',
    rejected: 'chip--overhead',
  };
  return map[status] || 'chip--other';
}

/**
 * Get CSS class for a modification type chip.
 * @param {string} type
 * @returns {string}
 */
function modTypeChipClass(type) {
  /** @type {Record<string, string>} */
  const map = {
    add_scope: 'chip--material',
    remove_scope: 'chip--overhead',
    modify_input: 'chip--labor',
    add_line_item: 'chip--material',
    remove_line_item: 'chip--overhead',
  };
  return map[type] || 'chip--other';
}

/**
 * Format a modification type for display.
 * @param {string} type
 * @returns {string}
 */
function formatModType(type) {
  /** @type {Record<string, string>} */
  const map = {
    add_scope: 'Add Scope',
    remove_scope: 'Remove Scope',
    modify_input: 'Modify Input',
    add_line_item: 'Add Line Item',
    remove_line_item: 'Remove Line Item',
  };
  return map[type] || type;
}

// ===== UI: Main Page =====

/**
 * Render the change orders page at #/project/{id}/change-orders.
 * @param {HTMLElement} container
 * @param {string} projectId
 */
export async function renderChangeOrders(container, projectId) {
  const project = await getRecord(STORES.projects, projectId);
  if (!project) {
    container.appendChild(emptyState('Project not found', 'The project you are looking for does not exist.'));
    return;
  }

  // Breadcrumb
  container.appendChild(
    el('div', { className: 'proj-breadcrumb' },
      el('a', { href: '#/projects', className: 'proj-breadcrumb__link' }, 'Projects'),
      el('span', { className: 'proj-breadcrumb__sep' }, ' / '),
      el('a', { href: `#/project/${projectId}/overview`, className: 'proj-breadcrumb__link' }, project.name),
      el('span', { className: 'proj-breadcrumb__sep' }, ' / '),
      el('span', { className: 'proj-breadcrumb__current' }, 'Change Orders'),
    ),
  );

  container.appendChild(
    pageHeader(
      'Change Orders',
      'Create change orders against a base estimate version to track scope changes, input modifications, and cost deltas.',
    ),
  );

  // Check for saved versions
  const versions = await getProjectVersionsWithSnapshots(projectId);

  if (versions.length === 0) {
    container.appendChild(
      emptyState(
        'No estimate versions yet',
        'You need at least one saved estimate version to create a change order. Go to Versions to create one.',
        el('a', { className: 'btn btn--primary', href: `#/project/${projectId}/versions` }, 'Go to Versions'),
      ),
    );
    return;
  }

  // Toolbar
  container.appendChild(
    el('div', { className: 'toolbar' },
      el('div', { className: 'toolbar__search' }),
      el('div', { className: 'toolbar__actions' },
        el('button', {
          className: 'btn btn--primary',
          onClick: () => showCreateCOModal(container, projectId, versions),
        }, 'New Change Order'),
      ),
    ),
  );

  // Info banner
  container.appendChild(
    el('div', { className: 'alert alert--info', style: { marginBottom: 'var(--space-lg)' } },
      'Change orders track modifications against a base estimate version. Each change order shows exactly what changed and the cost impact.',
    ),
  );

  // Change order list
  const changeOrders = await getProjectChangeOrders(projectId);

  if (changeOrders.length === 0) {
    container.appendChild(
      emptyState(
        'No change orders yet',
        'Create a change order to track scope additions, input changes, or line item modifications against a saved estimate version.',
      ),
    );
    return;
  }

  // Summary cards
  const allMods = changeOrders.flatMap((co) => co.modifications || []);
  const summary = computeDeltaSummary(allMods);
  const approvedMods = changeOrders
    .filter((co) => co.status === 'approved')
    .flatMap((co) => co.modifications || []);
  const approvedSummary = computeDeltaSummary(approvedMods);

  container.appendChild(
    el('div', { className: 'co-summary-bar' },
      el('div', { className: 'co-summary-card' },
        el('div', { className: 'co-summary-card__label' }, 'Total COs'),
        el('div', { className: 'co-summary-card__value' }, String(changeOrders.length)),
      ),
      el('div', { className: 'co-summary-card' },
        el('div', { className: 'co-summary-card__label' }, 'All Changes Net'),
        el('div', {
          className: `co-summary-card__value ${summary.net >= 0 ? 'co-positive' : 'co-negative'}`,
        }, formatCurrency(summary.net)),
      ),
      el('div', { className: 'co-summary-card' },
        el('div', { className: 'co-summary-card__label' }, 'Approved Net'),
        el('div', {
          className: `co-summary-card__value ${approvedSummary.net >= 0 ? 'co-positive' : 'co-negative'}`,
        }, formatCurrency(approvedSummary.net)),
      ),
    ),
  );

  // Table
  const table = el('table', { className: 'table co-table' },
    el('thead', {},
      el('tr', {},
        el('th', {}, 'Number'),
        el('th', {}, 'Name'),
        el('th', {}, 'Base Version'),
        el('th', {}, 'Status'),
        el('th', {}, 'Modifications'),
        el('th', {}, 'Net Delta'),
        el('th', {}, 'Created'),
        el('th', {}, 'Actions'),
      ),
    ),
    el('tbody', {},
      ...await Promise.all(changeOrders.map((co) => renderCORow(co, container, projectId, versions))),
    ),
  );
  container.appendChild(table);
}

/**
 * Render a single change order row.
 * @param {ChangeOrder} co
 * @param {HTMLElement} container
 * @param {string} projectId
 * @param {Array<Record<string, any>>} versions
 * @returns {Promise<HTMLElement>}
 */
async function renderCORow(co, container, projectId, versions) {
  const baseVersion = versions.find((v) => v.id === co.baseVersionId);
  const baseLabel = baseVersion ? `v${baseVersion.version}` : 'Unknown';
  const mods = co.modifications || [];
  const delta = computeDeltaSummary(mods);

  return el('tr', { className: 'co-table__row' },
    el('td', {},
      el('span', { className: 'co-number' }, co.number),
    ),
    el('td', { className: 'co-name-cell' }, co.name || '\u2014'),
    el('td', {}, baseLabel),
    el('td', {},
      el('span', { className: `chip ${statusChipClass(co.status)}` },
        co.status.charAt(0).toUpperCase() + co.status.slice(1),
      ),
    ),
    el('td', {}, `${mods.length} change${mods.length !== 1 ? 's' : ''}`),
    el('td', {
      className: delta.net >= 0 ? 'co-positive' : 'co-negative',
    }, formatCurrency(delta.net)),
    el('td', {}, formatTimestamp(co.createdAt)),
    el('td', { className: 'actions-cell' },
      el('button', {
        className: 'btn btn--sm btn--secondary',
        onClick: () => showCODetail(container, projectId, co, versions),
      }, 'View'),
      ...(co.status === 'draft' ? [
        el('button', {
          className: 'btn btn--sm btn--secondary',
          style: { marginLeft: 'var(--space-xs)' },
          onClick: () => showAddModificationModal(container, projectId, co, versions),
        }, 'Edit'),
        el('button', {
          className: 'btn btn--sm btn--secondary',
          style: { marginLeft: 'var(--space-xs)' },
          onClick: async () => {
            if (!confirm(`Delete change order ${co.number}?`)) return;
            await deleteRecord(STORES.changeOrders, co.id);
            await logAuditEvent('deleted', 'changeOrders', co.id, null, co.author || '', { name: co.name });
            container.innerHTML = '';
            await renderChangeOrders(container, projectId);
          },
        }, 'Delete'),
      ] : []),
    ),
  );
}

// ===== Create CO Modal =====

/**
 * Show the create change order modal.
 * @param {HTMLElement} container
 * @param {string} projectId
 * @param {Array<Record<string, any>>} versions
 */
async function showCreateCOModal(container, projectId, versions) {
  const project = await getRecord(STORES.projects, projectId);
  const coNumber = await nextCONumber(projectId);

  const overlay = el('div', { className: 'modal-overlay' });
  const close = () => overlay.remove();

  // Version select
  const versionSelect = el('select', { className: 'form-input', id: 'co-base-version' });
  for (const v of versions) {
    const option = /** @type {HTMLOptionElement} */ (document.createElement('option'));
    option.value = v.id;
    option.textContent = `v${v.version} \u2014 ${v.name || 'Unnamed'} (${formatTimestamp(v.createdAt)})`;
    versionSelect.appendChild(option);
  }

  const modal = el('div', { className: 'modal' },
    el('div', { className: 'modal__header' },
      el('h2', { className: 'modal__title' }, 'New Change Order'),
      el('button', { className: 'modal__close', onClick: close }, '\u00d7'),
    ),
    el('div', { className: 'modal__body' },
      el('p', { style: { marginBottom: 'var(--space-md)', color: 'var(--color-text-secondary)' } },
        'Create a change order against a base estimate version. You can then add modifications to track scope changes, input adjustments, and line item additions or removals.',
      ),
      el('div', { className: 'form-group' },
        el('label', { className: 'form-label' }, 'Change Order Number'),
        el('input', {
          className: 'form-input', id: 'co-number', type: 'text',
          value: coNumber, disabled: 'true',
        }),
      ),
      el('div', { className: 'form-group' },
        el('label', { className: 'form-label', for: 'co-name' }, 'Name *'),
        el('input', {
          className: 'form-input', id: 'co-name', type: 'text',
          placeholder: 'e.g., Add Sound Mat Scope, VE — Remove Acoustical Ceilings',
        }),
      ),
      el('div', { className: 'form-group' },
        el('label', { className: 'form-label', for: 'co-base-version' }, 'Base Estimate Version *'),
        versionSelect,
      ),
      el('div', { className: 'form-group' },
        el('label', { className: 'form-label', for: 'co-author' }, 'Author'),
        el('input', {
          className: 'form-input', id: 'co-author', type: 'text',
          value: project ? project.estimator || '' : '',
          placeholder: 'e.g., John Smith',
        }),
      ),
      el('div', { className: 'form-group' },
        el('label', { className: 'form-label', for: 'co-description' }, 'Description'),
        el('textarea', {
          className: 'form-input', id: 'co-description', rows: '3',
          placeholder: 'Brief description of the change order scope...',
        }),
      ),
    ),
    el('div', { className: 'modal__footer' },
      el('button', { className: 'btn btn--secondary', onClick: close }, 'Cancel'),
      el('button', {
        className: 'btn btn--primary',
        id: 'co-create-btn',
        onClick: async () => {
          const nameInput = /** @type {HTMLInputElement|null} */ (document.getElementById('co-name'));
          const authorInput = /** @type {HTMLInputElement|null} */ (document.getElementById('co-author'));
          const descInput = /** @type {HTMLTextAreaElement|null} */ (document.getElementById('co-description'));
          const versionInput = /** @type {HTMLSelectElement|null} */ (document.getElementById('co-base-version'));

          const name = nameInput?.value.trim() || '';
          const author = authorInput?.value.trim() || '';
          const description = descInput?.value.trim() || '';
          const baseVersionId = versionInput?.value || '';

          if (!name) {
            alert('Change order name is required.');
            return;
          }
          if (!baseVersionId) {
            alert('Base estimate version is required.');
            return;
          }

          const btn = document.getElementById('co-create-btn');
          if (btn) {
            btn.setAttribute('disabled', 'true');
            btn.textContent = 'Creating...';
          }

          /** @type {ChangeOrder} */
          const co = /** @type {any} */ (await putRecord(STORES.changeOrders, {
            projectId,
            baseVersionId,
            name,
            number: coNumber,
            status: 'draft',
            description,
            author,
            modifications: [],
          }));

          await logAuditEvent('created', 'changeOrders', co.id, co.baseVersionId, author, {
            name, number: coNumber, baseVersionId,
          });

          close();
          container.innerHTML = '';
          await renderChangeOrders(container, projectId);
        },
      }, 'Create Change Order'),
    ),
  );

  overlay.appendChild(modal);
  container.appendChild(overlay);

  const nameInput = document.getElementById('co-name');
  if (nameInput) nameInput.focus();
}

// ===== CO Detail / Delta View =====

/**
 * Show change order detail with delta view.
 * @param {HTMLElement} container
 * @param {string} projectId
 * @param {ChangeOrder} co
 * @param {Array<Record<string, any>>} versions
 */
async function showCODetail(container, projectId, co, versions) {
  const overlay = el('div', { className: 'modal-overlay' });
  const close = () => overlay.remove();

  const baseVersion = versions.find((v) => v.id === co.baseVersionId);
  const baseLabel = baseVersion ? `v${baseVersion.version} \u2014 ${baseVersion.name || 'Unnamed'}` : 'Unknown';
  const mods = co.modifications || [];
  const delta = computeDeltaSummary(mods);
  const baseTotal = await getBaseVersionTotal(co.baseVersionId);
  const revisedTotal = baseTotal + delta.net;

  // Build modification rows
  const modRows = mods.map((mod) => renderModificationRow(mod));

  // Version history: find related COs
  const allCOs = await getProjectChangeOrders(projectId);
  const relatedCOs = allCOs.filter((c) => c.baseVersionId === co.baseVersionId && c.id !== co.id);

  const modal = el('div', { className: 'modal co-detail-modal' },
    el('div', { className: 'modal__header' },
      el('h2', { className: 'modal__title' },
        `${co.number} \u2014 ${co.name}`,
      ),
      el('button', { className: 'modal__close', onClick: close }, '\u00d7'),
    ),
    el('div', { className: 'modal__body' },
      // Info section
      el('div', { className: 'co-detail-info' },
        el('dl', { className: 'co-detail-dl' },
          el('dt', {}, 'Status'),
          el('dd', {},
            el('span', { className: `chip ${statusChipClass(co.status)}` },
              co.status.charAt(0).toUpperCase() + co.status.slice(1),
            ),
            ...(co.status === 'draft' ? [
              el('button', {
                className: 'btn btn--sm btn--secondary',
                style: { marginLeft: 'var(--space-sm)' },
                onClick: async () => {
                  await putRecord(STORES.changeOrders, { ...co, status: 'submitted' });
                  await logAuditEvent('status_changed', 'changeOrders', co.id, null, co.author || '', { from: 'draft', to: 'submitted' });
                  close();
                  container.innerHTML = '';
                  await renderChangeOrders(container, projectId);
                },
              }, 'Submit'),
            ] : []),
            ...(co.status === 'submitted' ? [
              el('button', {
                className: 'btn btn--sm btn--primary',
                style: { marginLeft: 'var(--space-sm)' },
                onClick: async () => {
                  await putRecord(STORES.changeOrders, { ...co, status: 'approved' });
                  await logAuditEvent('status_changed', 'changeOrders', co.id, null, co.author || '', { from: 'submitted', to: 'approved' });
                  close();
                  container.innerHTML = '';
                  await renderChangeOrders(container, projectId);
                },
              }, 'Approve'),
              el('button', {
                className: 'btn btn--sm btn--secondary',
                style: { marginLeft: 'var(--space-xs)' },
                onClick: async () => {
                  await putRecord(STORES.changeOrders, { ...co, status: 'rejected' });
                  await logAuditEvent('status_changed', 'changeOrders', co.id, null, co.author || '', { from: 'submitted', to: 'rejected' });
                  close();
                  container.innerHTML = '';
                  await renderChangeOrders(container, projectId);
                },
              }, 'Reject'),
            ] : []),
          ),
          el('dt', {}, 'Base Version'),
          el('dd', {}, baseLabel),
          el('dt', {}, 'Author'),
          el('dd', {}, co.author || '\u2014'),
          el('dt', {}, 'Created'),
          el('dd', {}, formatTimestamp(co.createdAt)),
          ...(co.description ? [
            el('dt', {}, 'Description'),
            el('dd', {}, co.description),
          ] : []),
        ),
      ),

      // Delta summary
      el('h3', { className: 'co-detail-section' }, 'Cost Impact'),
      el('div', { className: 'co-delta-bar' },
        el('div', { className: 'co-delta-card' },
          el('div', { className: 'co-delta-card__label' }, 'Base Total'),
          el('div', { className: 'co-delta-card__value' }, formatCurrency(baseTotal)),
        ),
        el('div', { className: 'co-delta-card' },
          el('div', { className: 'co-delta-card__label' }, 'Added Costs'),
          el('div', { className: 'co-delta-card__value co-positive' }, `+${formatCurrency(delta.added)}`),
        ),
        el('div', { className: 'co-delta-card' },
          el('div', { className: 'co-delta-card__label' }, 'Removed Costs'),
          el('div', { className: 'co-delta-card__value co-negative' }, `-${formatCurrency(delta.removed)}`),
        ),
        el('div', { className: 'co-delta-card co-delta-card--highlight' },
          el('div', { className: 'co-delta-card__label' }, 'Net Change'),
          el('div', {
            className: `co-delta-card__value ${delta.net >= 0 ? 'co-positive' : 'co-negative'}`,
          }, `${delta.net >= 0 ? '+' : ''}${formatCurrency(delta.net)}`),
        ),
        el('div', { className: 'co-delta-card co-delta-card--highlight' },
          el('div', { className: 'co-delta-card__label' }, 'Revised Total'),
          el('div', { className: 'co-delta-card__value' }, formatCurrency(revisedTotal)),
        ),
      ),

      // Modifications list
      el('h3', { className: 'co-detail-section' },
        `Modifications (${mods.length})`,
        ...(co.status === 'draft' ? [
          el('button', {
            className: 'btn btn--sm btn--primary',
            style: { marginLeft: 'var(--space-md)' },
            onClick: () => {
              close();
              showAddModificationModal(container, projectId, co, versions);
            },
          }, 'Add Modification'),
        ] : []),
      ),
      mods.length > 0
        ? el('div', { className: 'co-mod-list' }, ...modRows)
        : el('p', { className: 'co-detail-empty' }, 'No modifications yet. Add modifications to track cost changes.'),

      // Related change orders (version history)
      ...(relatedCOs.length > 0 ? [
        el('h3', { className: 'co-detail-section' }, 'Related Change Orders'),
        el('div', { className: 'co-related-list' },
          ...relatedCOs.map((rco) => {
            const rDelta = computeDeltaSummary(rco.modifications || []);
            return el('div', { className: 'co-related-item' },
              el('span', { className: 'co-number' }, rco.number),
              el('span', {}, ` ${rco.name} `),
              el('span', { className: `chip ${statusChipClass(rco.status)}` },
                rco.status.charAt(0).toUpperCase() + rco.status.slice(1),
              ),
              el('span', {
                className: rDelta.net >= 0 ? 'co-positive' : 'co-negative',
                style: { marginLeft: 'var(--space-sm)' },
              }, `${rDelta.net >= 0 ? '+' : ''}${formatCurrency(rDelta.net)}`),
            );
          }),
        ),
      ] : []),
    ),
    el('div', { className: 'modal__footer' },
      el('button', { className: 'btn btn--secondary', onClick: close }, 'Close'),
    ),
  );

  overlay.appendChild(modal);
  container.appendChild(overlay);
}

/**
 * Render a modification row in the detail view.
 * @param {ChangeOrderModification} mod
 * @returns {HTMLElement}
 */
function renderModificationRow(mod) {
  const deltaClass = mod.deltaAmount >= 0 ? 'co-positive' : 'co-negative';
  const deltaSign = mod.deltaAmount >= 0 ? '+' : '';

  /** @type {Set<string>} */
  const expandedExplanations = new Set();

  const explanationPanel = el('div', {
    className: 'co-mod-explanation',
    style: { display: 'none' },
  },
    el('div', { className: 'co-mod-explanation__content' }, mod.explanation),
  );

  const row = el('div', { className: 'co-mod-row' },
    el('div', { className: 'co-mod-row__header' },
      el('span', { className: `chip ${modTypeChipClass(mod.type)}` }, formatModType(mod.type)),
      el('span', { className: 'co-mod-row__desc' }, mod.description),
      el('span', { className: `co-mod-row__delta ${deltaClass}` }, `${deltaSign}${formatCurrency(mod.deltaAmount)}`),
      el('button', {
        className: 'btn btn--sm btn--link co-mod-row__explain-btn',
        onClick: () => {
          const isVisible = explanationPanel.style.display !== 'none';
          explanationPanel.style.display = isVisible ? 'none' : 'block';
        },
      }, 'Explain'),
    ),
    explanationPanel,
  );

  return row;
}

// ===== Add Modification Modal =====

/**
 * Show the add modification modal.
 * @param {HTMLElement} container
 * @param {string} projectId
 * @param {ChangeOrder} co
 * @param {Array<Record<string, any>>} versions
 */
async function showAddModificationModal(container, projectId, co, versions) {
  const overlay = el('div', { className: 'modal-overlay' });
  const close = () => overlay.remove();

  // Load scope definitions for add/remove scope options
  const scopeDefs = /** @type {Array<Record<string, any>>} */ (
    await getAllRecords(STORES.scopeDefinitions)
  );

  // Load base version snapshot for context
  const baseVersion = versions.find((v) => v.id === co.baseVersionId);
  let baseSnapshot = null;
  if (baseVersion && baseVersion.snapshotId) {
    const snap = await getRecord(STORES.estimateSnapshots, baseVersion.snapshotId);
    if (snap) baseSnapshot = snap.data;
  }

  // Existing scope names in the base version
  const baseScopeDefIds = new Set(
    baseSnapshot && baseSnapshot.scopeSelections
      ? baseSnapshot.scopeSelections.filter((/** @type {any} */ s) => s.active).map((/** @type {any} */ s) => s.scopeDefinitionId)
      : [],
  );

  // Dynamic form content container
  const formContent = el('div', { id: 'co-mod-form-content' });

  // Type select
  const typeSelect = el('select', { className: 'form-input', id: 'co-mod-type' });
  const modTypes = [
    { value: 'add_scope', label: 'Add Scope' },
    { value: 'remove_scope', label: 'Remove Scope' },
    { value: 'modify_input', label: 'Modify Calculation Input' },
    { value: 'add_line_item', label: 'Add Line Item' },
    { value: 'remove_line_item', label: 'Remove Line Item' },
  ];
  for (const mt of modTypes) {
    const opt = /** @type {HTMLOptionElement} */ (document.createElement('option'));
    opt.value = mt.value;
    opt.textContent = mt.label;
    typeSelect.appendChild(opt);
  }

  /**
   * Render type-specific form fields.
   * @param {string} modType
   */
  function renderModFields(modType) {
    formContent.innerHTML = '';

    if (modType === 'add_scope') {
      const scopeSelect = el('select', { className: 'form-input', id: 'co-mod-scope' });
      const availableScopes = scopeDefs.filter((s) => !baseScopeDefIds.has(s.id));
      if (availableScopes.length === 0) {
        formContent.appendChild(
          el('p', { style: { color: 'var(--color-text-secondary)' } }, 'All available scopes are already in the base version.'),
        );
        return;
      }
      for (const s of availableScopes) {
        const opt = /** @type {HTMLOptionElement} */ (document.createElement('option'));
        opt.value = s.id;
        opt.textContent = s.name;
        scopeSelect.appendChild(opt);
      }
      formContent.appendChild(
        el('div', { className: 'form-group' },
          el('label', { className: 'form-label', for: 'co-mod-scope' }, 'Scope to Add'),
          scopeSelect,
        ),
      );
      formContent.appendChild(
        el('div', { className: 'form-group' },
          el('label', { className: 'form-label', for: 'co-mod-delta' }, 'Estimated Cost Impact ($)'),
          el('input', {
            className: 'form-input', id: 'co-mod-delta', type: 'number', step: '0.01',
            placeholder: 'e.g., 12500',
          }),
        ),
      );
    } else if (modType === 'remove_scope') {
      const scopeSelect = el('select', { className: 'form-input', id: 'co-mod-scope' });
      const activeScopes = scopeDefs.filter((s) => baseScopeDefIds.has(s.id));
      for (const s of activeScopes) {
        const opt = /** @type {HTMLOptionElement} */ (document.createElement('option'));
        opt.value = s.id;
        opt.textContent = s.name;
        scopeSelect.appendChild(opt);
      }
      formContent.appendChild(
        el('div', { className: 'form-group' },
          el('label', { className: 'form-label', for: 'co-mod-scope' }, 'Scope to Remove'),
          scopeSelect,
        ),
      );
      formContent.appendChild(
        el('div', { className: 'form-group' },
          el('label', { className: 'form-label', for: 'co-mod-delta' }, 'Cost Removed ($, enter as negative)'),
          el('input', {
            className: 'form-input', id: 'co-mod-delta', type: 'number', step: '0.01',
            placeholder: 'e.g., -8500',
          }),
        ),
      );
    } else if (modType === 'modify_input') {
      formContent.appendChild(
        el('div', { className: 'form-group' },
          el('label', { className: 'form-label', for: 'co-mod-calc-name' }, 'Calculation Name'),
          el('input', {
            className: 'form-input', id: 'co-mod-calc-name', type: 'text',
            placeholder: 'e.g., Gypsum Cladding',
          }),
        ),
      );
      formContent.appendChild(
        el('div', { className: 'form-row' },
          el('div', { className: 'form-group' },
            el('label', { className: 'form-label', for: 'co-mod-field' }, 'Input Field'),
            el('input', {
              className: 'form-input', id: 'co-mod-field', type: 'text',
              placeholder: 'e.g., WastePercent',
            }),
          ),
          el('div', { className: 'form-group' },
            el('label', { className: 'form-label', for: 'co-mod-old-val' }, 'Old Value'),
            el('input', {
              className: 'form-input', id: 'co-mod-old-val', type: 'text',
              placeholder: 'e.g., 5',
            }),
          ),
          el('div', { className: 'form-group' },
            el('label', { className: 'form-label', for: 'co-mod-new-val' }, 'New Value'),
            el('input', {
              className: 'form-input', id: 'co-mod-new-val', type: 'text',
              placeholder: 'e.g., 8',
            }),
          ),
        ),
      );
      formContent.appendChild(
        el('div', { className: 'form-group' },
          el('label', { className: 'form-label', for: 'co-mod-delta' }, 'Cost Impact ($)'),
          el('input', {
            className: 'form-input', id: 'co-mod-delta', type: 'number', step: '0.01',
            placeholder: 'e.g., 1250.50',
          }),
        ),
      );
    } else if (modType === 'add_line_item' || modType === 'remove_line_item') {
      formContent.appendChild(
        el('div', { className: 'form-row' },
          el('div', { className: 'form-group' },
            el('label', { className: 'form-label', for: 'co-mod-item-name' }, 'Item Name'),
            el('input', {
              className: 'form-input', id: 'co-mod-item-name', type: 'text',
              placeholder: 'e.g., 5/8" Type X Gypsum Board',
            }),
          ),
          el('div', { className: 'form-group' },
            el('label', { className: 'form-label', for: 'co-mod-cost-code' }, 'Cost Code'),
            el('input', {
              className: 'form-input', id: 'co-mod-cost-code', type: 'text',
              placeholder: 'e.g., 092116',
            }),
          ),
        ),
      );
      const typeSelect2 = el('select', { className: 'form-input', id: 'co-mod-item-type' });
      for (const t of ['material', 'labor', 'equipment', 'subcontractor', 'travel', 'overhead']) {
        const opt = /** @type {HTMLOptionElement} */ (document.createElement('option'));
        opt.value = t;
        opt.textContent = t.charAt(0).toUpperCase() + t.slice(1);
        typeSelect2.appendChild(opt);
      }
      formContent.appendChild(
        el('div', { className: 'form-group' },
          el('label', { className: 'form-label', for: 'co-mod-item-type' }, 'Item Type'),
          typeSelect2,
        ),
      );
      formContent.appendChild(
        el('div', { className: 'form-group' },
          el('label', { className: 'form-label', for: 'co-mod-delta' },
            modType === 'add_line_item' ? 'Amount ($)' : 'Amount Removed ($, enter as negative)',
          ),
          el('input', {
            className: 'form-input', id: 'co-mod-delta', type: 'number', step: '0.01',
            placeholder: modType === 'add_line_item' ? 'e.g., 2500' : 'e.g., -2500',
          }),
        ),
      );
    }

    // Description field (always shown)
    formContent.appendChild(
      el('div', { className: 'form-group' },
        el('label', { className: 'form-label', for: 'co-mod-desc' }, 'Description *'),
        el('input', {
          className: 'form-input', id: 'co-mod-desc', type: 'text',
          placeholder: 'e.g., Added Sound Mat scope per owner request',
        }),
      ),
    );
  }

  // Initial render
  renderModFields('add_scope');
  typeSelect.addEventListener('change', () => {
    renderModFields(/** @type {HTMLSelectElement} */ (typeSelect).value);
  });

  // Existing modifications list
  const existingMods = co.modifications || [];
  const existingModsList = existingMods.length > 0
    ? el('div', { className: 'co-existing-mods' },
        el('h4', {}, `Existing Modifications (${existingMods.length})`),
        ...existingMods.map((mod, idx) =>
          el('div', { className: 'co-mod-row co-mod-row--compact' },
            el('span', { className: `chip ${modTypeChipClass(mod.type)}` }, formatModType(mod.type)),
            el('span', { className: 'co-mod-row__desc' }, mod.description),
            el('span', {
              className: mod.deltaAmount >= 0 ? 'co-positive' : 'co-negative',
            }, `${mod.deltaAmount >= 0 ? '+' : ''}${formatCurrency(mod.deltaAmount)}`),
            el('button', {
              className: 'btn btn--sm btn--link',
              style: { color: 'var(--color-danger)' },
              onClick: async () => {
                const updatedMods = [...existingMods];
                updatedMods.splice(idx, 1);
                await putRecord(STORES.changeOrders, { ...co, modifications: updatedMods });
                close();
                // Reload co data
                const refreshedCO = /** @type {ChangeOrder} */ (await getRecord(STORES.changeOrders, co.id));
                if (refreshedCO) {
                  showAddModificationModal(container, projectId, refreshedCO, versions);
                }
              },
            }, 'Remove'),
          ),
        ),
      )
    : el('div', {});

  const modal = el('div', { className: 'modal co-detail-modal' },
    el('div', { className: 'modal__header' },
      el('h2', { className: 'modal__title' }, `Edit ${co.number} \u2014 ${co.name}`),
      el('button', { className: 'modal__close', onClick: close }, '\u00d7'),
    ),
    el('div', { className: 'modal__body' },
      existingModsList,
      el('h4', { style: { marginTop: 'var(--space-lg)' } }, 'Add New Modification'),
      el('div', { className: 'form-group' },
        el('label', { className: 'form-label', for: 'co-mod-type' }, 'Modification Type'),
        typeSelect,
      ),
      formContent,
    ),
    el('div', { className: 'modal__footer' },
      el('button', { className: 'btn btn--secondary', onClick: () => {
        close();
        container.innerHTML = '';
        renderChangeOrders(container, projectId);
      }}, 'Done'),
      el('button', {
        className: 'btn btn--primary',
        onClick: async () => {
          const modType = /** @type {HTMLSelectElement} */ (typeSelect).value;
          const descInput = /** @type {HTMLInputElement|null} */ (document.getElementById('co-mod-desc'));
          const deltaInput = /** @type {HTMLInputElement|null} */ (document.getElementById('co-mod-delta'));

          const description = descInput?.value.trim() || '';
          const deltaAmount = parseFloat(deltaInput?.value || '0') || 0;

          if (!description) {
            alert('Description is required.');
            return;
          }

          /** @type {ChangeOrderModification} */
          const mod = {
            id: generateId(),
            type: /** @type {any} */ (modType),
            description,
            deltaAmount,
            explanation: '',
          };

          // Populate type-specific fields
          if (modType === 'add_scope' || modType === 'remove_scope') {
            const scopeSelect = /** @type {HTMLSelectElement|null} */ (document.getElementById('co-mod-scope'));
            const scopeDefId = scopeSelect?.value || '';
            const scopeDef = scopeDefs.find((s) => s.id === scopeDefId);
            mod.scopeName = scopeDef ? scopeDef.name : '';
            mod.scopeDefinitionId = scopeDefId;
            const action = modType === 'add_scope' ? 'Added' : 'Removed';
            const itemCount = Math.abs(Math.round(deltaAmount / 50)) || 0;
            mod.explanation = `${action} ${mod.scopeName} scope: ${deltaAmount >= 0 ? '+' : ''}${formatCurrency(deltaAmount)} (estimated ${itemCount} line items)`;
          } else if (modType === 'modify_input') {
            const calcName = /** @type {HTMLInputElement|null} */ (document.getElementById('co-mod-calc-name'))?.value.trim() || '';
            const fieldName = /** @type {HTMLInputElement|null} */ (document.getElementById('co-mod-field'))?.value.trim() || '';
            const oldVal = /** @type {HTMLInputElement|null} */ (document.getElementById('co-mod-old-val'))?.value.trim() || '';
            const newVal = /** @type {HTMLInputElement|null} */ (document.getElementById('co-mod-new-val'))?.value.trim() || '';
            mod.calculationName = calcName;
            mod.fieldName = fieldName;
            mod.oldValue = oldVal;
            mod.newValue = newVal;
            mod.explanation = `Changed ${fieldName} in ${calcName}: ${oldVal} \u2192 ${newVal}, cost impact ${deltaAmount >= 0 ? '+' : ''}${formatCurrency(deltaAmount)}`;
          } else if (modType === 'add_line_item' || modType === 'remove_line_item') {
            mod.itemName = /** @type {HTMLInputElement|null} */ (document.getElementById('co-mod-item-name'))?.value.trim() || '';
            mod.costCode = /** @type {HTMLInputElement|null} */ (document.getElementById('co-mod-cost-code'))?.value.trim() || '';
            mod.itemType = /** @type {HTMLSelectElement|null} */ (document.getElementById('co-mod-item-type'))?.value || '';
            const action = modType === 'add_line_item' ? 'Added' : 'Removed';
            mod.explanation = `${action} line item "${mod.itemName}" (${mod.costCode}, ${mod.itemType}): ${deltaAmount >= 0 ? '+' : ''}${formatCurrency(deltaAmount)}`;
          }

          // Save
          const updatedMods = [...(co.modifications || []), mod];
          await putRecord(STORES.changeOrders, { ...co, modifications: updatedMods });

          await logAuditEvent('modification_added', 'changeOrders', co.id, null, co.author || '', {
            modType, description, deltaAmount,
          });

          close();
          // Refresh modal with updated CO
          const refreshedCO = /** @type {ChangeOrder} */ (await getRecord(STORES.changeOrders, co.id));
          if (refreshedCO) {
            showAddModificationModal(container, projectId, refreshedCO, versions);
          }
        },
      }, 'Add Modification'),
    ),
  );

  overlay.appendChild(modal);
  container.appendChild(overlay);
}
