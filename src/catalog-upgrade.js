/**
 * Catalog version pinning and upgrade preview module for ExcelEstimates.
 * Detects newer catalog versions, previews impact of upgrading, and applies selective upgrades.
 */

import { el, formatCurrency } from './ui.js';
import {
  STORES,
  getAllRecords,
  getRecord,
  putRecord,
  logAuditEvent,
} from './db.js';
import { evaluateCalculation } from './line-item-engine.js';
import { createEstimateVersion } from './estimate-versions.js';

// ===== Types =====

/**
 * @typedef {Object} CatalogUpgradeInfo
 * @property {string} type - Catalog type (costCodes, materialCodes, wageRates)
 * @property {string} label - Human-readable label
 * @property {string|null} pinnedVersionId - Currently pinned version ID
 * @property {string|null} latestVersionId - Latest available version ID
 * @property {string} pinnedSummary - Summary of pinned version
 * @property {string} latestSummary - Summary of latest version
 * @property {string} pinnedDate - When pinned version was created
 * @property {string} latestDate - When latest version was created
 * @property {boolean} hasNewer - Whether a newer version is available
 */

/**
 * @typedef {Object} UpgradePreviewResult
 * @property {Array<{item_name: string, cost_code: string, item_type: string, old_amount: number, new_amount: number, delta: number}>} differences
 * @property {number} currentTotal
 * @property {number} upgradedTotal
 * @property {number} totalDollarImpact
 * @property {Record<string, string>} upgradedPins - The new pinned catalog version IDs
 */

/** @type {Record<string, string>} */
const CATALOG_LABELS = {
  costCodes: 'Cost Codes',
  materialCodes: 'Material Codes',
  wageRates: 'Wage Rates',
};

const CATALOG_TYPES = ['costCodes', 'materialCodes', 'wageRates'];

// ===== Core Functions =====

/**
 * Get upgrade info for all catalog types for a project.
 * @param {string} projectId
 * @returns {Promise<CatalogUpgradeInfo[]>}
 */
export async function getCatalogUpgradeInfo(projectId) {
  const project = await getRecord(STORES.projects, projectId);
  if (!project) return [];

  const pinned = project.pinned_catalog_versions || {};
  const allVersions = /** @type {Array<Record<string, any>>} */ (
    await getAllRecords(STORES.catalogVersions)
  );

  /** @type {CatalogUpgradeInfo[]} */
  const infos = [];

  for (const type of CATALOG_TYPES) {
    const pinnedId = pinned[type] || null;
    const typeVersions = allVersions
      .filter((v) => v.type === type)
      .sort((/** @type {any} */ a, /** @type {any} */ b) => (a.createdAt > b.createdAt ? -1 : 1));

    const latestVersion = typeVersions.length > 0 ? typeVersions[0] : null;
    const pinnedVersion = pinnedId ? typeVersions.find((v) => v.id === pinnedId) || null : null;

    infos.push({
      type,
      label: CATALOG_LABELS[type] || type,
      pinnedVersionId: pinnedId,
      latestVersionId: latestVersion ? latestVersion.id : null,
      pinnedSummary: pinnedVersion ? pinnedVersion.summary || '' : 'Not pinned',
      latestSummary: latestVersion ? latestVersion.summary || '' : 'No versions',
      pinnedDate: pinnedVersion ? pinnedVersion.createdAt || '' : '',
      latestDate: latestVersion ? latestVersion.createdAt || '' : '',
      hasNewer: !!(latestVersion && pinnedId && latestVersion.id !== pinnedId),
    });
  }

  return infos;
}

/**
 * Preview the impact of upgrading selected catalog types without committing.
 * Recomputes line items with newer catalog data and diffs against current.
 *
 * @param {string} projectId
 * @param {string[]} typesToUpgrade - Which catalog types to upgrade (e.g., ['wageRates'])
 * @returns {Promise<UpgradePreviewResult>}
 */
export async function previewCatalogUpgrade(projectId, typesToUpgrade) {
  const project = await getRecord(STORES.projects, projectId);
  if (!project) throw new Error('Project not found');

  const currentPins = project.pinned_catalog_versions || {};
  const allCatalogVersions = /** @type {Array<Record<string, any>>} */ (
    await getAllRecords(STORES.catalogVersions)
  );

  // Build upgraded pins: only upgrade selected types
  /** @type {Record<string, string>} */
  const upgradedPins = { ...currentPins };
  for (const type of typesToUpgrade) {
    const typeVersions = allCatalogVersions
      .filter((v) => v.type === type)
      .sort((/** @type {any} */ a, /** @type {any} */ b) => (a.createdAt > b.createdAt ? -1 : 1));
    if (typeVersions.length > 0) {
      upgradedPins[type] = typeVersions[0].id;
    }
  }

  // Load current line items
  const allLineItems = /** @type {Array<Record<string, any>>} */ (
    await getAllRecords(STORES.lineItems)
  );
  const allScopeSelections = /** @type {Array<Record<string, any>>} */ (
    await getAllRecords(STORES.scopeSelections)
  );
  const scopeIds = new Set(
    allScopeSelections.filter((s) => s.projectId === projectId).map((s) => s.id),
  );
  const currentLineItems = allLineItems.filter((li) => scopeIds.has(li.scopeSelectionId));

  // Load active calculations and templates
  const allCalcs = /** @type {Array<Record<string, any>>} */ (
    await getAllRecords(STORES.activeCalculations)
  );
  const activeCalcs = allCalcs.filter((c) => scopeIds.has(c.scopeSelectionId));

  const allTemplates = /** @type {Array<Record<string, any>>} */ (
    await getAllRecords(STORES.calculationTemplates)
  );
  /** @type {Map<string, Record<string, any>>} */
  const templateMap = new Map(allTemplates.map((t) => [t.id, t]));

  // Load dependencies for ordering
  const allDeps = /** @type {Array<Record<string, any>>} */ (
    await getAllRecords(STORES.calculationDependencies)
  );

  // Build upgraded catalogs object for LOOKUP evaluation
  /** @type {Record<string, Record<string, any>[]>} */
  const upgradedCatalogs = {};
  for (const type of CATALOG_TYPES) {
    const versionId = upgradedPins[type];
    if (versionId) {
      const version = allCatalogVersions.find((v) => v.id === versionId);
      if (version && version.data) {
        upgradedCatalogs[type] = Array.isArray(version.data) ? version.data : [];
      }
    }
  }

  // Recompute with upgraded catalogs
  const calcTemplateIds = [...new Set(activeCalcs.map((c) => c.calculationTemplateId || c.templateId))];
  const orderedIds = simpleTopoSort(calcTemplateIds, allDeps);

  /** @type {Map<string, Record<string, number>>} */
  const templateOutputs = new Map();
  /** @type {Array<Record<string, any>>} */
  const recomputedItems = [];

  for (const templateId of orderedIds) {
    const calc = activeCalcs.find((c) =>
      (c.calculationTemplateId || c.templateId) === templateId,
    );
    if (!calc) continue;

    const template = templateMap.get(templateId);
    if (!template) continue;

    /** @type {Record<string, number>} */
    const upstreamOutputs = {};
    for (const dep of allDeps) {
      if (dep.downstreamTemplateId === templateId) {
        const upOut = templateOutputs.get(dep.upstreamTemplateId);
        if (upOut && dep.upstreamOutputFormula && dep.downstreamInputFormula) {
          upstreamOutputs[dep.downstreamInputFormula] = upOut[dep.upstreamOutputFormula] || 0;
        }
      }
    }

    const result = evaluateCalculation(
      /** @type {any} */ (calc),
      /** @type {any} */ (template),
      [],
      upgradedCatalogs,
      upstreamOutputs,
    );

    templateOutputs.set(templateId, result.calculatedOutputs);
    recomputedItems.push(...result.lineItems);
  }

  // Compare current vs recomputed
  const differences = compareItems(currentLineItems, recomputedItems);

  const currentTotal = currentLineItems.reduce(
    (/** @type {number} */ s, /** @type {any} */ li) => s + (li.extended_amount || li.amount || 0), 0,
  );
  const upgradedTotal = recomputedItems.reduce(
    (/** @type {number} */ s, /** @type {any} */ li) => s + (li.extended_amount || 0), 0,
  );
  const totalDollarImpact = differences.reduce((s, d) => s + Math.abs(d.delta), 0);

  return {
    differences,
    currentTotal,
    upgradedTotal,
    totalDollarImpact,
    upgradedPins,
  };
}

/**
 * Apply a catalog upgrade: update project pins and create a new estimate version.
 *
 * @param {string} projectId
 * @param {Record<string, string>} upgradedPins
 * @param {string} author
 * @param {string[]} upgradedTypes - Which catalog types were upgraded (for summary)
 * @returns {Promise<void>}
 */
export async function applyCatalogUpgrade(projectId, upgradedPins, author, upgradedTypes) {
  const project = await getRecord(STORES.projects, projectId);
  if (!project) throw new Error('Project not found');

  // Update project's pinned catalog versions
  await putRecord(STORES.projects, {
    ...project,
    pinned_catalog_versions: upgradedPins,
  });

  // Create a new estimate version capturing the state with new pins
  const typeLabels = upgradedTypes.map((t) => CATALOG_LABELS[t] || t).join(', ');
  const summary = `Catalog upgrade: ${typeLabels}`;

  await createEstimateVersion(projectId, `Catalog Upgrade`, author, summary);

  await logAuditEvent('catalog_upgrade_applied', 'projects', projectId, '', author, {
    upgradedTypes,
    upgradedPins,
  });
}

// ===== Helpers =====

/**
 * Compare two sets of line items and return differences.
 * @param {Record<string, any>[]} itemsA
 * @param {Record<string, any>[]} itemsB
 * @returns {Array<{item_name: string, cost_code: string, item_type: string, old_amount: number, new_amount: number, delta: number}>}
 */
function compareItems(itemsA, itemsB) {
  /** @type {Map<string, {amount: number, ref: Record<string, any>}>} */
  const mapA = new Map();
  for (const li of itemsA) {
    const key = `${li.item_name || li.description || ''}|${li.cost_code || ''}|${li.item_type || li.category || ''}`;
    const existing = mapA.get(key);
    if (existing) {
      existing.amount += li.extended_amount || li.amount || 0;
    } else {
      mapA.set(key, { amount: li.extended_amount || li.amount || 0, ref: li });
    }
  }

  /** @type {Map<string, {amount: number, ref: Record<string, any>}>} */
  const mapB = new Map();
  for (const li of itemsB) {
    const key = `${li.item_name || li.description || ''}|${li.cost_code || ''}|${li.item_type || li.category || ''}`;
    const existing = mapB.get(key);
    if (existing) {
      existing.amount += li.extended_amount || li.amount || 0;
    } else {
      mapB.set(key, { amount: li.extended_amount || li.amount || 0, ref: li });
    }
  }

  /** @type {Array<{item_name: string, cost_code: string, item_type: string, old_amount: number, new_amount: number, delta: number}>} */
  const diffs = [];
  const allKeys = new Set([...mapA.keys(), ...mapB.keys()]);

  for (const key of allKeys) {
    const a = mapA.get(key);
    const b = mapB.get(key);
    const oldAmt = Math.round((a ? a.amount : 0) * 100) / 100;
    const newAmt = Math.round((b ? b.amount : 0) * 100) / 100;

    if (oldAmt !== newAmt) {
      const ref = (b ? b.ref : a ? a.ref : {}) || {};
      diffs.push({
        item_name: ref.item_name || ref.description || '',
        cost_code: ref.cost_code || '',
        item_type: ref.item_type || ref.category || '',
        old_amount: oldAmt,
        new_amount: newAmt,
        delta: newAmt - oldAmt,
      });
    }
  }

  diffs.sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta));
  return diffs;
}

/**
 * Simple topological sort for template IDs.
 * @param {string[]} ids
 * @param {Record<string, any>[]} deps
 * @returns {string[]}
 */
function simpleTopoSort(ids, deps) {
  const idSet = new Set(ids);
  /** @type {Record<string, string[]>} */
  const graph = {};
  for (const id of ids) graph[id] = [];

  for (const dep of deps) {
    if (idSet.has(dep.downstreamTemplateId) && idSet.has(dep.upstreamTemplateId)) {
      graph[dep.downstreamTemplateId].push(dep.upstreamTemplateId);
    }
  }

  /** @type {string[]} */
  const order = [];
  /** @type {Set<string>} */
  const visited = new Set();
  /** @type {Set<string>} */
  const visiting = new Set();

  /** @param {string} id */
  function visit(id) {
    if (visited.has(id)) return;
    if (visiting.has(id)) return;
    visiting.add(id);
    for (const dep of (graph[id] || [])) visit(dep);
    visiting.delete(id);
    visited.add(id);
    order.push(id);
  }

  for (const id of ids) visit(id);
  return order;
}

// ===== UI Components =====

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
 * Render the pinned catalog versions panel with upgrade indicators.
 * @param {CatalogUpgradeInfo[]} infos
 * @returns {HTMLElement}
 */
export function renderCatalogPinStatus(infos) {
  const items = infos.map((info) => {
    const statusChip = info.hasNewer
      ? el('span', { className: 'chip chip--warning cu-chip--upgrade' }, 'Upgrade Available')
      : el('span', { className: 'chip chip--other' }, 'Current');

    const details = el('div', { className: 'cu-pin-details' },
      el('span', { className: 'cu-pin-summary' }, info.pinnedSummary || 'No details'),
      info.pinnedDate
        ? el('span', { className: 'cu-pin-date' }, formatTimestamp(info.pinnedDate))
        : el('span', {}),
    );

    return el('div', { className: `cu-pin-item ${info.hasNewer ? 'cu-pin-item--upgradable' : ''}` },
      el('div', { className: 'cu-pin-header' },
        el('span', { className: 'cu-pin-label' }, info.label),
        statusChip,
      ),
      details,
    );
  });

  return el('div', { className: 'cu-pin-list' }, ...items);
}

/**
 * Render the upgrade preview modal content.
 * @param {UpgradePreviewResult} preview
 * @param {string[]} upgradedTypes
 * @returns {HTMLElement}
 */
export function renderUpgradePreview(preview, upgradedTypes) {
  const container = el('div', { className: 'cu-preview' });

  const typeLabels = upgradedTypes.map((t) => CATALOG_LABELS[t] || t).join(', ');

  if (preview.differences.length === 0) {
    container.appendChild(
      el('div', { className: 'alert alert--success' },
        `Upgrading ${typeLabels} would produce no changes in line item amounts.`,
      ),
    );
    return container;
  }

  const netImpact = preview.upgradedTotal - preview.currentTotal;
  const impactSign = netImpact >= 0 ? '+' : '';

  container.appendChild(
    el('div', { className: 'alert alert--info' },
      `Upgrading ${typeLabels} would change ${preview.differences.length} line item(s). ` +
      `Net impact: ${impactSign}${formatCurrency(netImpact)}`,
    ),
  );

  // Summary cards
  container.appendChild(
    el('div', { className: 'vd-summary-cards' },
      el('div', { className: 'ev-stat-card' },
        el('div', { className: 'ev-stat-card__value' }, formatCurrency(preview.currentTotal)),
        el('div', { className: 'ev-stat-card__label' }, 'Current Total'),
      ),
      el('div', { className: 'ev-stat-card' },
        el('div', { className: 'ev-stat-card__value' }, formatCurrency(preview.upgradedTotal)),
        el('div', { className: 'ev-stat-card__label' }, 'Upgraded Total'),
      ),
      el('div', { className: 'ev-stat-card' },
        el('div', { className: `ev-stat-card__value ${netImpact > 0 ? 'cu-impact--increase' : netImpact < 0 ? 'cu-impact--decrease' : ''}` },
          `${impactSign}${formatCurrency(netImpact)}`,
        ),
        el('div', { className: 'ev-stat-card__label' }, 'Net Impact'),
      ),
    ),
  );

  // Difference table
  const rows = preview.differences.map((d) => {
    const deltaClass = d.delta > 0 ? 'vd-delta--positive' : d.delta < 0 ? 'vd-delta--negative' : '';
    return el('tr', {},
      el('td', {}, d.item_name),
      el('td', {}, d.cost_code),
      el('td', {}, d.item_type),
      el('td', { className: 'vd-amount' }, formatCurrency(d.old_amount)),
      el('td', { className: 'vd-amount' }, formatCurrency(d.new_amount)),
      el('td', { className: `vd-amount ${deltaClass}` },
        `${d.delta >= 0 ? '+' : ''}${formatCurrency(d.delta)}`,
      ),
    );
  });

  container.appendChild(
    el('table', { className: 'table vd-table' },
      el('thead', {},
        el('tr', {},
          el('th', {}, 'Item'),
          el('th', {}, 'Cost Code'),
          el('th', {}, 'Type'),
          el('th', { className: 'vd-amount' }, 'Current'),
          el('th', { className: 'vd-amount' }, 'Upgraded'),
          el('th', { className: 'vd-amount' }, 'Delta'),
        ),
      ),
      el('tbody', {}, ...rows),
    ),
  );

  return container;
}

// ===== Full Page Render =====

/**
 * Render the catalog upgrade page at #/project/{id}/catalog-upgrade.
 * @param {HTMLElement} container
 * @param {string} projectId
 */
export async function renderCatalogUpgrade(container, projectId) {
  const project = await getRecord(STORES.projects, projectId);
  if (!project) {
    container.appendChild(
      el('p', { className: 'alert alert--error' }, 'Project not found.'),
    );
    return;
  }

  // Breadcrumb
  container.appendChild(
    el('div', { className: 'proj-breadcrumb' },
      el('a', { href: '#/projects', className: 'proj-breadcrumb__link' }, 'Projects'),
      el('span', { className: 'proj-breadcrumb__sep' }, ' / '),
      el('a', { href: `#/project/${projectId}/overview`, className: 'proj-breadcrumb__link' }, project.name),
      el('span', { className: 'proj-breadcrumb__sep' }, ' / '),
      el('span', { className: 'proj-breadcrumb__current' }, 'Catalog Upgrades'),
    ),
  );

  container.appendChild(
    el('h2', { className: 'page-header__title' }, 'Catalog Version Pinning & Upgrades'),
  );
  container.appendChild(
    el('p', { className: 'page-header__desc', style: { marginBottom: 'var(--space-lg)' } },
      'Review which catalog versions your estimate uses. Preview the impact of upgrading before committing changes.',
    ),
  );

  const infos = await getCatalogUpgradeInfo(projectId);
  const hasAnyUpgrade = infos.some((i) => i.hasNewer);

  // Current pins section
  container.appendChild(el('h3', { className: 'ev-detail-section' }, 'Pinned Catalog Versions'));
  container.appendChild(renderCatalogPinStatus(infos));

  if (!hasAnyUpgrade) {
    container.appendChild(
      el('div', { className: 'alert alert--success', style: { marginTop: 'var(--space-lg)' } },
        'All catalog versions are up to date. No upgrades available.',
      ),
    );
    return;
  }

  // Upgrade selection section
  container.appendChild(
    el('h3', { className: 'ev-detail-section', style: { marginTop: 'var(--space-xl)' } },
      'Available Upgrades',
    ),
  );

  container.appendChild(
    el('p', { style: { color: 'var(--color-text-secondary)', marginBottom: 'var(--space-md)' } },
      'Select which catalog types to upgrade. You can update wages but keep material codes, or vice versa.',
    ),
  );

  const upgradableInfos = infos.filter((i) => i.hasNewer);
  const checkboxContainer = el('div', { className: 'cu-checkbox-list' });

  for (const info of upgradableInfos) {
    const cbId = `cu-cb-${info.type}`;
    const cb = /** @type {HTMLInputElement} */ (
      el('input', { type: 'checkbox', id: cbId, checked: true, className: 'cu-checkbox' })
    );
    const label = el('label', { className: 'cu-checkbox-label', htmlFor: cbId },
      cb,
      el('span', { className: 'cu-checkbox-text' },
        el('strong', {}, info.label),
        el('span', { className: 'cu-checkbox-detail' },
          ` \u2014 pinned: ${formatTimestamp(info.pinnedDate) || 'unknown'}`,
          ` \u2192 latest: ${formatTimestamp(info.latestDate) || 'unknown'}`,
        ),
      ),
    );
    label.dataset.type = info.type;
    checkboxContainer.appendChild(label);
  }
  container.appendChild(checkboxContainer);

  // Preview + Apply buttons
  const previewResultContainer = el('div', { className: 'cu-preview-result' });
  /** @type {UpgradePreviewResult|null} */
  let lastPreview = null;
  /** @type {string[]} */
  let lastSelectedTypes = [];

  const applyBtn = el('button', {
    className: 'btn btn--primary',
    style: { marginLeft: 'var(--space-sm)', display: 'none' },
    onClick: async () => {
      if (!lastPreview) return;
      const author = project.estimator || 'System';
      applyBtn.setAttribute('disabled', 'true');
      applyBtn.textContent = 'Applying...';
      try {
        await applyCatalogUpgrade(projectId, lastPreview.upgradedPins, author, lastSelectedTypes);
        previewResultContainer.innerHTML = '';
        previewResultContainer.appendChild(
          el('div', { className: 'alert alert--success' },
            'Catalog upgrade applied successfully. A new estimate version has been created.',
          ),
        );
        applyBtn.style.display = 'none';
        // Re-render the pin status
        const updatedInfos = await getCatalogUpgradeInfo(projectId);
        const pinList = container.querySelector('.cu-pin-list');
        if (pinList && pinList.parentNode) {
          const newPinList = renderCatalogPinStatus(updatedInfos);
          pinList.parentNode.replaceChild(newPinList, pinList);
        }
      } catch (/** @type {any} */ err) {
        previewResultContainer.innerHTML = '';
        previewResultContainer.appendChild(
          el('div', { className: 'alert alert--error' }, `Apply failed: ${err.message || 'Unknown error'}`),
        );
      }
      applyBtn.removeAttribute('disabled');
      applyBtn.textContent = 'Apply Upgrade';
    },
  }, 'Apply Upgrade');

  const previewBtn = el('button', {
    className: 'btn btn--secondary',
    onClick: async () => {
      const selected = getSelectedTypes(checkboxContainer, upgradableInfos);
      if (selected.length === 0) {
        alert('Please select at least one catalog type to preview.');
        return;
      }
      previewBtn.setAttribute('disabled', 'true');
      previewBtn.textContent = 'Computing preview...';
      previewResultContainer.innerHTML = '';
      previewResultContainer.appendChild(
        el('div', { className: 'alert alert--info' }, 'Recomputing with upgraded catalogs...'),
      );
      applyBtn.style.display = 'none';

      try {
        const preview = await previewCatalogUpgrade(projectId, selected);
        lastPreview = preview;
        lastSelectedTypes = selected;
        previewResultContainer.innerHTML = '';
        previewResultContainer.appendChild(renderUpgradePreview(preview, selected));
        // Show apply button
        applyBtn.style.display = '';
      } catch (/** @type {any} */ err) {
        previewResultContainer.innerHTML = '';
        previewResultContainer.appendChild(
          el('div', { className: 'alert alert--error' }, `Preview failed: ${err.message || 'Unknown error'}`),
        );
      }
      previewBtn.removeAttribute('disabled');
      previewBtn.textContent = 'Preview Upgrade';
    },
  }, 'Preview Upgrade');

  container.appendChild(
    el('div', { className: 'cu-actions', style: { marginTop: 'var(--space-md)' } },
      previewBtn,
      applyBtn,
    ),
  );

  container.appendChild(previewResultContainer);
}

/**
 * Get the selected catalog types from checkboxes.
 * @param {HTMLElement} checkboxContainer
 * @param {CatalogUpgradeInfo[]} upgradableInfos
 * @returns {string[]}
 */
function getSelectedTypes(checkboxContainer, upgradableInfos) {
  /** @type {string[]} */
  const selected = [];
  for (const info of upgradableInfos) {
    const cb = /** @type {HTMLInputElement|null} */ (
      document.getElementById(`cu-cb-${info.type}`)
    );
    if (cb && cb.checked) {
      selected.push(info.type);
    }
  }
  return selected;
}

/**
 * Check if any catalog upgrades are available for a project.
 * Returns true if at least one catalog type has a newer version.
 * @param {string} projectId
 * @returns {Promise<boolean>}
 */
export async function hasAvailableUpgrades(projectId) {
  const infos = await getCatalogUpgradeInfo(projectId);
  return infos.some((i) => i.hasNewer);
}
