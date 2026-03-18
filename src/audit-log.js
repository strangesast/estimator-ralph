/**
 * Audit Log — append-only event log viewer.
 * Displays all audit events with filtering by date range, user, action type, and entity.
 * Supports scoped views: system-wide, per-estimate, or per-catalog.
 * @module audit-log
 */

import { el, pageHeader, emptyState } from './ui.js';
import { getAllRecords, STORES } from './db.js';

/**
 * @typedef {Object} AuditEvent
 * @property {string} id
 * @property {string} action
 * @property {string} entityType
 * @property {string} entityId
 * @property {string|null} versionId
 * @property {string} userId
 * @property {Record<string, any>|null} diff
 * @property {string} createdAt
 * @property {string} updatedAt
 */

/** Module state */
let currentFilters = {
  dateFrom: '',
  dateTo: '',
  user: '',
  action: '',
  entityType: '',
  scope: 'system', // 'system' | 'estimate' | 'catalog'
  scopeEntityId: '',
};

const PAGE_SIZE = 50;
let currentPage = 0;

/** @type {AuditEvent[]} */
let allEvents = [];

/** @type {AuditEvent[]} */
let filteredEvents = [];

// Entity types that are catalog-related
const CATALOG_ENTITY_TYPES = new Set([
  'costCodes', 'materialCodes', 'wageRates', 'scopeDefinitions',
  'calculationTemplates', 'calculationDependencies', 'catalogVersions',
]);

// Entity types that are estimate/project-related
const ESTIMATE_ENTITY_TYPES = new Set([
  'projects', 'activeCalculations', 'lineItems', 'takeoffFiles',
  'records', 'recordPartitions', 'estimateVersions', 'estimateSnapshots',
  'overheadProfitRates', 'revenuePricing', 'workflowStageCompletions',
  'changeOrders', 'costBudget', 'scopeSelections',
]);

/** @type {Record<string, string>} */
const ACTION_LABELS = {
  created: 'Created',
  updated: 'Updated',
  deleted: 'Deleted',
  imported: 'Imported',
  exported: 'Exported',
  loaded_sample: 'Loaded Sample',
  'loaded-sample': 'Loaded Sample',
  'sample-load': 'Loaded Sample',
  'csv-import': 'CSV Import',
  version_created: 'Version Created',
  version_recomputed: 'Version Recomputed',
  stage_completed: 'Stage Completed',
  status_changed: 'Status Changed',
  catalog_upgrade_applied: 'Catalog Upgrade',
  calculation_added: 'Calculation Added',
  modification_added: 'Modification Added',
};

/** @type {Record<string, string>} */
const ENTITY_TYPE_LABELS = {
  costCodes: 'Cost Codes',
  materialCodes: 'Material Codes',
  wageRates: 'Wage Rates',
  scopeDefinitions: 'Scope Definitions',
  calculationTemplates: 'Calculation Templates',
  calculationDependencies: 'Dependencies',
  catalogVersions: 'Catalog Versions',
  projects: 'Projects',
  activeCalculations: 'Calculations',
  lineItems: 'Line Items',
  takeoffFiles: 'Takeoff Files',
  records: 'Records',
  recordPartitions: 'Record Partitions',
  estimateVersions: 'Estimate Versions',
  estimateSnapshots: 'Estimate Snapshots',
  overheadProfitRates: 'Overhead & Profit',
  revenuePricing: 'Revenue Pricing',
  workflowStageCompletions: 'Workflow Stages',
  changeOrders: 'Change Orders',
  costBudget: 'Cost Budget',
  scopeSelections: 'Scope Selections',
};

/**
 * Get human-readable label for an action.
 * @param {string} action
 * @returns {string}
 */
function actionLabel(action) {
  return ACTION_LABELS[action] || action.replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase());
}

/**
 * Get human-readable label for an entity type.
 * @param {string} entityType
 * @returns {string}
 */
function entityTypeLabel(entityType) {
  return ENTITY_TYPE_LABELS[entityType] || entityType;
}

/**
 * Get CSS modifier class for an action type.
 * @param {string} action
 * @returns {string}
 */
function actionClass(action) {
  if (action === 'deleted') return 'al-action--danger';
  if (action === 'created' || action === 'version_created' || action === 'calculation_added') return 'al-action--success';
  if (action === 'updated' || action === 'status_changed') return 'al-action--primary';
  if (action.includes('import') || action.includes('sample') || action.includes('loaded')) return 'al-action--info';
  if (action === 'exported') return 'al-action--secondary';
  return 'al-action--default';
}

/**
 * Apply current filters to allEvents.
 */
function applyFilters() {
  filteredEvents = allEvents.filter(ev => {
    // Date range
    if (currentFilters.dateFrom) {
      const from = new Date(currentFilters.dateFrom);
      if (new Date(ev.createdAt) < from) return false;
    }
    if (currentFilters.dateTo) {
      const to = new Date(currentFilters.dateTo);
      to.setHours(23, 59, 59, 999);
      if (new Date(ev.createdAt) > to) return false;
    }
    // User
    if (currentFilters.user && ev.userId !== currentFilters.user) return false;
    // Action
    if (currentFilters.action && ev.action !== currentFilters.action) return false;
    // Entity type
    if (currentFilters.entityType && ev.entityType !== currentFilters.entityType) return false;
    // Scope
    if (currentFilters.scope === 'catalog') {
      if (!CATALOG_ENTITY_TYPES.has(ev.entityType)) return false;
      if (currentFilters.scopeEntityId && ev.entityType !== currentFilters.scopeEntityId) return false;
    } else if (currentFilters.scope === 'estimate') {
      if (!ESTIMATE_ENTITY_TYPES.has(ev.entityType)) return false;
      if (currentFilters.scopeEntityId && ev.entityId !== currentFilters.scopeEntityId) return false;
    }
    return true;
  });
  currentPage = 0;
}

/**
 * Extract unique values for filter dropdowns from allEvents.
 * @returns {{ users: string[], actions: string[], entityTypes: string[] }}
 */
function extractFilterOptions() {
  const users = new Set();
  const actions = new Set();
  const entityTypes = new Set();
  for (const ev of allEvents) {
    if (ev.userId) users.add(ev.userId);
    if (ev.action) actions.add(ev.action);
    if (ev.entityType) entityTypes.add(ev.entityType);
  }
  return {
    users: [...users].sort(),
    actions: [...actions].sort(),
    entityTypes: [...entityTypes].sort(),
  };
}

/**
 * Format a date string for display.
 * @param {string} dateStr
 * @returns {string}
 */
function formatDate(dateStr) {
  const d = new Date(dateStr);
  return d.toLocaleString('en-US', {
    year: 'numeric', month: 'short', day: 'numeric',
    hour: '2-digit', minute: '2-digit', second: '2-digit',
  });
}

/**
 * Render diff details for an audit event.
 * @param {Record<string, any>|null} diff
 * @returns {HTMLElement}
 */
function renderDiff(diff) {
  if (!diff || Object.keys(diff).length === 0) {
    return el('span', { className: 'al-diff--empty' }, '—');
  }
  const items = Object.entries(diff).map(([key, value]) => {
    const valueStr = typeof value === 'object' ? JSON.stringify(value) : String(value);
    return el('div', { className: 'al-diff__item' },
      el('span', { className: 'al-diff__key' }, key + ': '),
      el('span', { className: 'al-diff__value' }, valueStr),
    );
  });
  const container = el('div', { className: 'al-diff' });
  for (const item of items) container.appendChild(item);
  return container;
}

/**
 * Build the filter toolbar.
 * @param {HTMLElement} container - Parent to re-render into
 * @returns {HTMLElement}
 */
function buildFilterBar(container) {
  const opts = extractFilterOptions();

  const toolbar = el('div', { className: 'toolbar al-toolbar' });

  // Scope selector
  const scopeSelect = el('select', { className: 'al-filter__select', id: 'al-scope' },
    el('option', { value: 'system' }, 'All Events (System)'),
    el('option', { value: 'estimate' }, 'Estimate / Project'),
    el('option', { value: 'catalog' }, 'Catalog'),
  );
  /** @type {HTMLSelectElement} */ (scopeSelect).value = currentFilters.scope;
  scopeSelect.addEventListener('change', () => {
    currentFilters.scope = /** @type {HTMLSelectElement} */ (scopeSelect).value;
    currentFilters.scopeEntityId = '';
    applyFilters();
    renderContent(container);
  });

  // Date from
  const dateFrom = el('input', { type: 'date', className: 'al-filter__input', id: 'al-date-from', value: currentFilters.dateFrom });
  dateFrom.addEventListener('change', () => {
    currentFilters.dateFrom = /** @type {HTMLInputElement} */ (dateFrom).value;
    applyFilters();
    renderContent(container);
  });

  // Date to
  const dateTo = el('input', { type: 'date', className: 'al-filter__input', id: 'al-date-to', value: currentFilters.dateTo });
  dateTo.addEventListener('change', () => {
    currentFilters.dateTo = /** @type {HTMLInputElement} */ (dateTo).value;
    applyFilters();
    renderContent(container);
  });

  // User filter
  const userSelect = el('select', { className: 'al-filter__select', id: 'al-user' },
    el('option', { value: '' }, 'All Users'),
  );
  for (const u of opts.users) {
    userSelect.appendChild(el('option', { value: u }, u));
  }
  /** @type {HTMLSelectElement} */ (userSelect).value = currentFilters.user;
  userSelect.addEventListener('change', () => {
    currentFilters.user = /** @type {HTMLSelectElement} */ (userSelect).value;
    applyFilters();
    renderContent(container);
  });

  // Action filter
  const actionSelect = el('select', { className: 'al-filter__select', id: 'al-action' },
    el('option', { value: '' }, 'All Actions'),
  );
  for (const a of opts.actions) {
    actionSelect.appendChild(el('option', { value: a }, actionLabel(a)));
  }
  /** @type {HTMLSelectElement} */ (actionSelect).value = currentFilters.action;
  actionSelect.addEventListener('change', () => {
    currentFilters.action = /** @type {HTMLSelectElement} */ (actionSelect).value;
    applyFilters();
    renderContent(container);
  });

  // Entity type filter
  const entitySelect = el('select', { className: 'al-filter__select', id: 'al-entity-type' },
    el('option', { value: '' }, 'All Entities'),
  );
  for (const et of opts.entityTypes) {
    entitySelect.appendChild(el('option', { value: et }, entityTypeLabel(et)));
  }
  /** @type {HTMLSelectElement} */ (entitySelect).value = currentFilters.entityType;
  entitySelect.addEventListener('change', () => {
    currentFilters.entityType = /** @type {HTMLSelectElement} */ (entitySelect).value;
    applyFilters();
    renderContent(container);
  });

  // Clear filters button
  const clearBtn = el('button', { className: 'btn btn--secondary al-filter__clear' }, 'Clear Filters');
  clearBtn.addEventListener('click', () => {
    currentFilters = { dateFrom: '', dateTo: '', user: '', action: '', entityType: '', scope: 'system', scopeEntityId: '' };
    applyFilters();
    renderContent(container);
  });

  // Layout: scope on its own row, then filters row
  const scopeRow = el('div', { className: 'al-filter-row' },
    el('label', { className: 'al-filter__label' }, 'View:'),
    scopeSelect,
  );

  const filterRow = el('div', { className: 'al-filter-row' },
    el('label', { className: 'al-filter__label' }, 'From:'),
    dateFrom,
    el('label', { className: 'al-filter__label' }, 'To:'),
    dateTo,
    userSelect,
    actionSelect,
    entitySelect,
    clearBtn,
  );

  toolbar.appendChild(scopeRow);
  toolbar.appendChild(filterRow);
  return toolbar;
}

/**
 * Build the event table with pagination.
 * @param {HTMLElement} container
 * @returns {HTMLElement}
 */
function buildEventTable(container) {
  if (filteredEvents.length === 0) {
    return emptyState('No audit events found', 'Adjust your filters or perform some actions to generate audit log entries.');
  }

  const totalPages = Math.ceil(filteredEvents.length / PAGE_SIZE);
  const start = currentPage * PAGE_SIZE;
  const pageEvents = filteredEvents.slice(start, start + PAGE_SIZE);

  // Summary
  const summary = el('div', { className: 'al-summary' },
    el('span', {}, `Showing ${start + 1}–${Math.min(start + PAGE_SIZE, filteredEvents.length)} of ${filteredEvents.length} events`),
  );

  // Table
  const thead = el('thead', {},
    el('tr', {},
      el('th', {}, 'Timestamp'),
      el('th', {}, 'User'),
      el('th', {}, 'Action'),
      el('th', {}, 'Entity Type'),
      el('th', {}, 'Entity ID'),
      el('th', {}, 'Version'),
      el('th', {}, 'Details'),
    ),
  );

  const tbody = el('tbody', {});
  for (const ev of pageEvents) {
    const row = el('tr', { className: 'al-row' },
      el('td', { className: 'al-cell al-cell--date' }, formatDate(ev.createdAt)),
      el('td', { className: 'al-cell al-cell--user' }, ev.userId || '—'),
      el('td', { className: 'al-cell al-cell--action' },
        el('span', { className: `al-action ${actionClass(ev.action)}` }, actionLabel(ev.action)),
      ),
      el('td', { className: 'al-cell al-cell--entity' }, entityTypeLabel(ev.entityType)),
      el('td', { className: 'al-cell al-cell--id' },
        el('code', { className: 'al-id' }, ev.entityId ? ev.entityId.slice(0, 8) + '…' : '—'),
      ),
      el('td', { className: 'al-cell al-cell--version' },
        ev.versionId ? el('code', { className: 'al-id' }, ev.versionId.slice(0, 8) + '…') : el('span', {}, '—'),
      ),
      el('td', { className: 'al-cell al-cell--diff' }, renderDiff(ev.diff)),
    );
    // Add full ID as title for hover
    if (ev.entityId) {
      const idCell = row.querySelector('.al-cell--id code');
      if (idCell) idCell.setAttribute('title', ev.entityId);
    }
    if (ev.versionId) {
      const verCell = row.querySelector('.al-cell--version code');
      if (verCell) verCell.setAttribute('title', ev.versionId);
    }
    tbody.appendChild(row);
  }

  const table = el('table', { className: 'al-table' });
  table.appendChild(thead);
  table.appendChild(tbody);

  const tableWrapper = el('div', { className: 'al-table-wrapper card' });
  tableWrapper.appendChild(summary);
  tableWrapper.appendChild(table);

  // Pagination
  if (totalPages > 1) {
    const prevBtn = el('button', {
      className: 'btn btn--secondary',
      disabled: currentPage === 0 ? 'disabled' : undefined,
    }, '← Previous');
    if (currentPage > 0) {
      prevBtn.addEventListener('click', () => {
        currentPage--;
        renderContent(container);
      });
    }

    const nextBtn = el('button', {
      className: 'btn btn--secondary',
      disabled: currentPage >= totalPages - 1 ? 'disabled' : undefined,
    }, 'Next →');
    if (currentPage < totalPages - 1) {
      nextBtn.addEventListener('click', () => {
        currentPage++;
        renderContent(container);
      });
    }

    const pageInfo = el('span', { className: 'al-page-info' },
      `Page ${currentPage + 1} of ${totalPages}`,
    );

    const pagination = el('div', { className: 'al-pagination' }, prevBtn, pageInfo, nextBtn);
    tableWrapper.appendChild(pagination);
  }

  return tableWrapper;
}

/**
 * Render the main content area (filters + table). Called on filter changes.
 * @param {HTMLElement} container
 */
function renderContent(container) {
  container.innerHTML = '';
  container.appendChild(
    pageHeader('Audit Log', 'Complete, append-only record of all system events. Filter by date, user, action, or entity type.'),
  );
  container.appendChild(buildFilterBar(container));
  container.appendChild(buildEventTable(container));
}

/**
 * Render the audit log page.
 * @param {HTMLElement} container
 */
export async function renderAuditLog(container) {
  container.innerHTML = '';
  container.appendChild(pageHeader('Audit Log', 'Loading events…'));

  // Load all audit events, sorted newest first
  /** @type {AuditEvent[]} */
  const events = /** @type {AuditEvent[]} */ (await getAllRecords(STORES.auditLog));
  allEvents = events.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

  // Reset filters on page load
  currentFilters = { dateFrom: '', dateTo: '', user: '', action: '', entityType: '', scope: 'system', scopeEntityId: '' };
  currentPage = 0;
  applyFilters();

  renderContent(container);
}
