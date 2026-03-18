/**
 * Version Diff & Recomputation module for ExcelEstimates.
 * Provides deterministic recomputation from snapshots and 3-level version comparison.
 */

import { el, formatCurrency } from './ui.js';
import {
  STORES,
  getAllRecords,
  getRecord,
  logAuditEvent,
} from './db.js';
import { evaluateAll } from './engine.js';
import { evaluateCalculation } from './line-item-engine.js';

// ===== Types =====

/**
 * @typedef {Object} LineItemDiff
 * @property {string} item_name
 * @property {string} cost_code
 * @property {string} item_type
 * @property {number} old_amount
 * @property {number} new_amount
 * @property {number} delta
 * @property {string} [cause] - Traced cause of the change
 */

/**
 * @typedef {Object} InputChange
 * @property {string} category - 'scope_selection' | 'calculation_config' | 'takeoff_data'
 * @property {string} description
 * @property {string} [scopeName]
 * @property {string} [field]
 * @property {any} [oldValue]
 * @property {any} [newValue]
 */

/**
 * @typedef {Object} CatalogTemplateChange
 * @property {string} category - 'catalog' | 'template'
 * @property {string} description
 * @property {string} [entityName]
 * @property {string} [field]
 * @property {any} [oldValue]
 * @property {any} [newValue]
 */

/**
 * @typedef {Object} VersionDiffResult
 * @property {InputChange[]} inputChanges
 * @property {CatalogTemplateChange[]} catalogTemplateChanges
 * @property {LineItemDiff[]} outputChanges
 * @property {{ added: number, removed: number, modified: number, totalDollarImpact: number, byCategory: Record<string, number> }} summary
 */

/**
 * @typedef {Object} RecomputeResult
 * @property {boolean} identical
 * @property {LineItemDiff[]} differences
 * @property {number} totalDollarImpact
 * @property {number} recomputedTotal
 * @property {number} storedTotal
 */

// ===== Recomputation =====

/**
 * Recompute a version's line items from its snapshot data deterministically.
 * Compares recomputed output against stored line items.
 *
 * @param {string} versionId
 * @returns {Promise<RecomputeResult>}
 */
export async function recomputeVersion(versionId) {
  const version = await getRecord(STORES.estimateVersions, versionId);
  if (!version || !version.snapshotId) {
    throw new Error('Version or snapshot not found');
  }

  const snapshot = await getRecord(STORES.estimateSnapshots, version.snapshotId);
  if (!snapshot || !snapshot.data) {
    throw new Error('Snapshot data not found');
  }

  const data = snapshot.data;
  const storedLineItems = data.lineItems || [];
  const activeCalcs = data.activeCalculations || [];
  const templates = data.calculationTemplates || [];

  /** @type {Map<string, Record<string, any>>} */
  const templateMap = new Map(templates.map((/** @type {any} */ t) => [t.id, t]));

  // Load dependencies for ordering
  const allDeps = await getAllRecords(STORES.calculationDependencies);

  // Build template outputs map for upstream wiring
  /** @type {Map<string, Record<string, number>>} */
  const templateOutputs = new Map();

  // Sort calcs by template dependency order
  const calcTemplateIds = [...new Set(activeCalcs.map((/** @type {any} */ c) => c.calculationTemplateId || c.templateId))];
  const orderedIds = simpleTopoSort(calcTemplateIds, allDeps);

  /** @type {import('./line-item-engine.js').GeneratedLineItem[]} */
  const recomputedItems = [];

  for (const templateId of orderedIds) {
    const calc = activeCalcs.find((/** @type {any} */ c) =>
      (c.calculationTemplateId || c.templateId) === templateId,
    );
    if (!calc) continue;

    const template = templateMap.get(templateId);
    if (!template) continue;

    // Gather upstream outputs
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

    // No takeoff records in snapshot — use empty array (records are reflected in inputValues)
    const result = evaluateCalculation(
      calc,
      /** @type {any} */ (template),
      [],
      {},
      upstreamOutputs,
    );

    templateOutputs.set(templateId, result.calculatedOutputs);
    recomputedItems.push(...result.lineItems);
  }

  // Compare recomputed vs stored
  const differences = compareLineItemSets(storedLineItems, recomputedItems);

  const storedTotal = storedLineItems.reduce(
    (/** @type {number} */ s, /** @type {any} */ li) => s + (li.extended_amount || li.amount || 0), 0,
  );
  const recomputedTotal = recomputedItems.reduce((s, li) => s + li.extended_amount, 0);
  const totalDollarImpact = differences.reduce((s, d) => s + Math.abs(d.delta), 0);

  await logAuditEvent('version_recomputed', 'estimateVersions', versionId, versionId, '', {
    identical: differences.length === 0,
    differenceCount: differences.length,
    totalDollarImpact,
  });

  return {
    identical: differences.length === 0,
    differences,
    totalDollarImpact,
    recomputedTotal,
    storedTotal,
  };
}

// ===== Version Diffing =====

/**
 * Compare two versions at three levels:
 * 1. Input changes (scope selections, calc configs, takeoff data)
 * 2. Catalog/template changes
 * 3. Output changes (line item deltas) with cause tracing
 *
 * @param {string} versionIdA - "Old" version
 * @param {string} versionIdB - "New" version
 * @returns {Promise<VersionDiffResult>}
 */
export async function diffVersions(versionIdA, versionIdB) {
  const [snapA, snapB] = await Promise.all([
    loadSnapshotData(versionIdA),
    loadSnapshotData(versionIdB),
  ]);

  const inputChanges = diffInputs(snapA, snapB);
  const catalogTemplateChanges = diffCatalogTemplates(snapA, snapB);
  const outputChanges = diffOutputs(snapA, snapB, inputChanges, catalogTemplateChanges);

  // Summary
  let added = 0;
  let removed = 0;
  let modified = 0;
  let totalDollarImpact = 0;
  /** @type {Record<string, number>} */
  const byCategory = {};

  for (const d of outputChanges) {
    if (d.old_amount === 0 && d.new_amount !== 0) added++;
    else if (d.old_amount !== 0 && d.new_amount === 0) removed++;
    else modified++;

    totalDollarImpact += d.delta;
    const cat = d.item_type || 'other';
    byCategory[cat] = (byCategory[cat] || 0) + d.delta;
  }

  return {
    inputChanges,
    catalogTemplateChanges,
    outputChanges,
    summary: { added, removed, modified, totalDollarImpact, byCategory },
  };
}

/**
 * Load snapshot data for a version.
 * @param {string} versionId
 * @returns {Promise<Record<string, any>>}
 */
async function loadSnapshotData(versionId) {
  const version = await getRecord(STORES.estimateVersions, versionId);
  if (!version || !version.snapshotId) throw new Error(`Version ${versionId} has no snapshot`);
  const snapshot = await getRecord(STORES.estimateSnapshots, version.snapshotId);
  if (!snapshot || !snapshot.data) throw new Error(`Snapshot not found for version ${versionId}`);
  return snapshot.data;
}

// ===== Level 1: Input Changes =====

/**
 * Diff scope selections, calculation configs, and takeoff data.
 * @param {Record<string, any>} snapA
 * @param {Record<string, any>} snapB
 * @returns {InputChange[]}
 */
function diffInputs(snapA, snapB) {
  /** @type {InputChange[]} */
  const changes = [];

  // Scope selection changes
  const scopesA = buildScopeMap(snapA.scopeSelections || []);
  const scopesB = buildScopeMap(snapB.scopeSelections || []);

  const allScopeKeys = new Set([...scopesA.keys(), ...scopesB.keys()]);
  for (const key of allScopeKeys) {
    const a = scopesA.get(key);
    const b = scopesB.get(key);
    if (!a && b) {
      changes.push({
        category: 'scope_selection',
        description: `Scope added: ${b.scopeDefinitionId || key}`,
        scopeName: b.scopeDefinitionId || key,
        field: 'active',
        oldValue: false,
        newValue: b.active,
      });
    } else if (a && !b) {
      changes.push({
        category: 'scope_selection',
        description: `Scope removed: ${a.scopeDefinitionId || key}`,
        scopeName: a.scopeDefinitionId || key,
        field: 'active',
        oldValue: a.active,
        newValue: false,
      });
    } else if (a && b && a.active !== b.active) {
      changes.push({
        category: 'scope_selection',
        description: `Scope ${b.active ? 'activated' : 'deactivated'}: ${a.scopeDefinitionId || key}`,
        scopeName: a.scopeDefinitionId || key,
        field: 'active',
        oldValue: a.active,
        newValue: b.active,
      });
    }
  }

  // Calculation config changes (input values)
  const calcsA = buildCalcMap(snapA.activeCalculations || []);
  const calcsB = buildCalcMap(snapB.activeCalculations || []);

  const allCalcKeys = new Set([...calcsA.keys(), ...calcsB.keys()]);
  for (const key of allCalcKeys) {
    const a = calcsA.get(key);
    const b = calcsB.get(key);

    if (!a && b) {
      changes.push({
        category: 'calculation_config',
        description: `Calculation added: ${b.templateId || key}`,
        field: 'new',
      });
      continue;
    }
    if (a && !b) {
      changes.push({
        category: 'calculation_config',
        description: `Calculation removed: ${a.templateId || key}`,
        field: 'removed',
      });
      continue;
    }
    if (!a || !b) continue;

    // Compare input values
    const inputsA = a.inputValues || {};
    const inputsB = b.inputValues || {};
    const allInputKeys = new Set([...Object.keys(inputsA), ...Object.keys(inputsB)]);
    for (const ik of allInputKeys) {
      const va = inputsA[ik];
      const vb = inputsB[ik];
      if (va !== vb) {
        changes.push({
          category: 'calculation_config',
          description: `Input "${ik}" changed from ${fmtVal(va)} to ${fmtVal(vb)}`,
          field: ik,
          oldValue: va,
          newValue: vb,
        });
      }
    }
  }

  return changes;
}

// ===== Level 2: Catalog/Template Changes =====

/**
 * Diff pinned catalogs and calculation templates.
 * @param {Record<string, any>} snapA
 * @param {Record<string, any>} snapB
 * @returns {CatalogTemplateChange[]}
 */
function diffCatalogTemplates(snapA, snapB) {
  /** @type {CatalogTemplateChange[]} */
  const changes = [];

  // Pinned catalog version changes
  const pinnedA = snapA.pinnedCatalogVersions || {};
  const pinnedB = snapB.pinnedCatalogVersions || {};
  const allCatKeys = new Set([...Object.keys(pinnedA), ...Object.keys(pinnedB)]);
  for (const ck of allCatKeys) {
    if (pinnedA[ck] !== pinnedB[ck]) {
      changes.push({
        category: 'catalog',
        description: `${ck} catalog version changed`,
        entityName: ck,
        field: 'versionId',
        oldValue: pinnedA[ck] || 'none',
        newValue: pinnedB[ck] || 'none',
      });
    }
  }

  // Template changes (formulas, line_item_rules)
  const templatesA = buildTemplateMap(snapA.calculationTemplates || []);
  const templatesB = buildTemplateMap(snapB.calculationTemplates || []);

  const allTplKeys = new Set([...templatesA.keys(), ...templatesB.keys()]);
  for (const tk of allTplKeys) {
    const tA = templatesA.get(tk);
    const tB = templatesB.get(tk);
    if (!tA && tB) {
      changes.push({
        category: 'template',
        description: `Template added: ${tB.name || tk}`,
        entityName: tB.name || tk,
      });
      continue;
    }
    if (tA && !tB) {
      changes.push({
        category: 'template',
        description: `Template removed: ${tA.name || tk}`,
        entityName: tA.name || tk,
      });
      continue;
    }
    if (!tA || !tB) continue;

    // Compare formulas
    const formulasA = (tA.formulas || []);
    const formulasB = (tB.formulas || []);
    /** @type {Map<string, any>} */
    const fMapA = new Map(formulasA.map((/** @type {any} */ f) => [f.name, f]));
    /** @type {Map<string, any>} */
    const fMapB = new Map(formulasB.map((/** @type {any} */ f) => [f.name, f]));

    const allFormulaNames = new Set([...fMapA.keys(), ...fMapB.keys()]);
    for (const fn of allFormulaNames) {
      const fA = fMapA.get(fn);
      const fB = fMapB.get(fn);
      if (!fA && fB) {
        changes.push({
          category: 'template',
          description: `Formula "${fn}" added to template "${tA.name || tk}"`,
          entityName: tB.name || tk,
          field: fn,
        });
      } else if (fA && !fB) {
        changes.push({
          category: 'template',
          description: `Formula "${fn}" removed from template "${tA.name || tk}"`,
          entityName: tA.name || tk,
          field: fn,
        });
      } else if (fA && fB) {
        if (fA.expression !== fB.expression) {
          changes.push({
            category: 'template',
            description: `Formula "${fn}" expression changed in "${tA.name || tk}"`,
            entityName: tA.name || tk,
            field: fn,
            oldValue: fA.expression,
            newValue: fB.expression,
          });
        }
        if (fA.default_value !== fB.default_value) {
          changes.push({
            category: 'template',
            description: `Formula "${fn}" default value changed in "${tA.name || tk}"`,
            entityName: tA.name || tk,
            field: fn,
            oldValue: fA.default_value,
            newValue: fB.default_value,
          });
        }
      }
    }
  }

  return changes;
}

// ===== Level 3: Output Changes =====

/**
 * Diff line items between two snapshots and trace causes.
 * @param {Record<string, any>} snapA
 * @param {Record<string, any>} snapB
 * @param {InputChange[]} inputChanges
 * @param {CatalogTemplateChange[]} catalogChanges
 * @returns {LineItemDiff[]}
 */
function diffOutputs(snapA, snapB, inputChanges, catalogChanges) {
  const itemsA = snapA.lineItems || [];
  const itemsB = snapB.lineItems || [];

  return compareLineItemSets(itemsA, itemsB, inputChanges, catalogChanges);
}

// ===== Comparison Helpers =====

/**
 * Compare two sets of line items. Returns diffs with optional cause tracing.
 * @param {Record<string, any>[]} itemsA
 * @param {Record<string, any>[]} itemsB
 * @param {InputChange[]} [inputChanges]
 * @param {CatalogTemplateChange[]} [catalogChanges]
 * @returns {LineItemDiff[]}
 */
function compareLineItemSets(itemsA, itemsB, inputChanges, catalogChanges) {
  // Build maps keyed by item_name + cost_code + item_type
  /** @type {Map<string, Record<string, any>>} */
  const mapA = new Map();
  for (const li of itemsA) {
    const key = lineItemKey(li);
    const existing = mapA.get(key);
    if (existing) {
      existing.extended_amount = (existing.extended_amount || existing.amount || 0) + (li.extended_amount || li.amount || 0);
    } else {
      mapA.set(key, { ...li });
    }
  }

  /** @type {Map<string, Record<string, any>>} */
  const mapB = new Map();
  for (const li of itemsB) {
    const key = lineItemKey(li);
    const existing = mapB.get(key);
    if (existing) {
      existing.extended_amount = (existing.extended_amount || existing.amount || 0) + (li.extended_amount || li.amount || 0);
    } else {
      mapB.set(key, { ...li });
    }
  }

  /** @type {LineItemDiff[]} */
  const diffs = [];
  const allKeys = new Set([...mapA.keys(), ...mapB.keys()]);

  for (const key of allKeys) {
    const a = mapA.get(key);
    const b = mapB.get(key);
    const oldAmt = a ? (a.extended_amount || a.amount || 0) : 0;
    const newAmt = b ? (b.extended_amount || b.amount || 0) : 0;

    // Round to 2 decimal places before comparing to avoid floating point noise
    const roundedOld = Math.round(oldAmt * 100) / 100;
    const roundedNew = Math.round(newAmt * 100) / 100;

    if (roundedOld !== roundedNew) {
      const delta = roundedNew - roundedOld;
      const ref = b || a || {};
      const cause = traceCause(ref, inputChanges || [], catalogChanges || []);

      diffs.push({
        item_name: ref.item_name || ref.description || key,
        cost_code: ref.cost_code || '',
        item_type: ref.item_type || ref.category || '',
        old_amount: roundedOld,
        new_amount: roundedNew,
        delta,
        cause,
      });
    }
  }

  // Sort by absolute delta descending
  diffs.sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta));
  return diffs;
}

/**
 * Generate a stable key for a line item.
 * @param {Record<string, any>} li
 * @returns {string}
 */
function lineItemKey(li) {
  return `${li.item_name || li.description || ''}|${li.cost_code || ''}|${li.item_type || li.category || ''}`;
}

/**
 * Trace the likely cause of a line item change back to input or catalog/template changes.
 * @param {Record<string, any>} lineItem
 * @param {InputChange[]} inputChanges
 * @param {CatalogTemplateChange[]} catalogChanges
 * @returns {string}
 */
function traceCause(lineItem, inputChanges, catalogChanges) {
  const causes = [];
  const templateId = lineItem.templateId || '';

  // Check if any input value changed for this calc's template
  for (const ic of inputChanges) {
    if (ic.category === 'calculation_config' && ic.field && ic.oldValue !== undefined && ic.newValue !== undefined) {
      causes.push(`${ic.field} changed from ${fmtVal(ic.oldValue)} to ${fmtVal(ic.newValue)}`);
    }
    if (ic.category === 'scope_selection') {
      causes.push(ic.description);
    }
  }

  // Check template/catalog changes
  for (const cc of catalogChanges) {
    if (cc.category === 'catalog') {
      causes.push(cc.description);
    }
    if (cc.category === 'template') {
      causes.push(cc.description);
    }
  }

  if (causes.length === 0) return 'Unknown cause';
  // Return the most specific causes (limit to 3)
  return causes.slice(0, 3).join('; ');
}

// ===== Map Builders =====

/**
 * @param {Record<string, any>[]} scopes
 * @returns {Map<string, Record<string, any>>}
 */
function buildScopeMap(scopes) {
  return new Map(scopes.map((/** @type {any} */ s) => [s.scopeDefinitionId || s.id, s]));
}

/**
 * @param {Record<string, any>[]} calcs
 * @returns {Map<string, Record<string, any>>}
 */
function buildCalcMap(calcs) {
  return new Map(calcs.map((/** @type {any} */ c) => [
    `${c.scopeSelectionId}:${c.calculationTemplateId || c.templateId}`,
    c,
  ]));
}

/**
 * @param {Record<string, any>[]} templates
 * @returns {Map<string, Record<string, any>>}
 */
function buildTemplateMap(templates) {
  return new Map(templates.map((/** @type {any} */ t) => [t.id, t]));
}

// ===== Topological Sort =====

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
    if (visiting.has(id)) return; // skip cycles silently for recomputation
    visiting.add(id);
    for (const dep of (graph[id] || [])) visit(dep);
    visiting.delete(id);
    visited.add(id);
    order.push(id);
  }

  for (const id of ids) visit(id);
  return order;
}

// ===== CSV Export =====

/**
 * Export version diff as CSV.
 * @param {VersionDiffResult} diff
 * @param {string} versionALabel
 * @param {string} versionBLabel
 */
export function exportDiffCSV(diff, versionALabel, versionBLabel) {
  const rows = [
    ['Section', 'Category', 'Description', `${versionALabel} Amount`, `${versionBLabel} Amount`, 'Delta', 'Cause'],
  ];

  // Input changes
  for (const ic of diff.inputChanges) {
    rows.push(['Input', ic.category, ic.description, String(ic.oldValue ?? ''), String(ic.newValue ?? ''), '', '']);
  }

  // Catalog/template changes
  for (const cc of diff.catalogTemplateChanges) {
    rows.push(['Catalog/Template', cc.category, cc.description, String(cc.oldValue ?? ''), String(cc.newValue ?? ''), '', '']);
  }

  // Output changes
  for (const oc of diff.outputChanges) {
    rows.push([
      'Output',
      oc.item_type,
      `${oc.item_name} (${oc.cost_code})`,
      oc.old_amount.toFixed(2),
      oc.new_amount.toFixed(2),
      oc.delta.toFixed(2),
      oc.cause || '',
    ]);
  }

  // Summary
  rows.push([]);
  rows.push(['Summary']);
  rows.push(['Added', String(diff.summary.added)]);
  rows.push(['Removed', String(diff.summary.removed)]);
  rows.push(['Modified', String(diff.summary.modified)]);
  rows.push(['Total Dollar Impact', diff.summary.totalDollarImpact.toFixed(2)]);
  for (const [cat, amount] of Object.entries(diff.summary.byCategory).sort()) {
    rows.push(['Impact by ' + cat, amount.toFixed(2)]);
  }

  const csv = rows.map(r => r.map(escapeCSV).join(',')).join('\n');
  downloadCSV(csv, `version-diff-${versionALabel}-vs-${versionBLabel}.csv`);
}

/**
 * Export recompute result as CSV.
 * @param {RecomputeResult} result
 * @param {string} versionLabel
 */
export function exportRecomputeCSV(result, versionLabel) {
  const rows = [
    ['Item Name', 'Cost Code', 'Item Type', 'Stored Amount', 'Recomputed Amount', 'Delta'],
  ];

  for (const d of result.differences) {
    rows.push([
      d.item_name,
      d.cost_code,
      d.item_type,
      d.old_amount.toFixed(2),
      d.new_amount.toFixed(2),
      d.delta.toFixed(2),
    ]);
  }

  rows.push([]);
  rows.push(['Stored Total', result.storedTotal.toFixed(2)]);
  rows.push(['Recomputed Total', result.recomputedTotal.toFixed(2)]);
  rows.push(['Total Impact', result.totalDollarImpact.toFixed(2)]);

  const csv = rows.map(r => r.map(escapeCSV).join(',')).join('\n');
  downloadCSV(csv, `recompute-${versionLabel}.csv`);
}

// ===== UI Components =====

/**
 * Render the recompute result panel.
 * @param {RecomputeResult} result
 * @param {string} versionLabel
 * @returns {HTMLElement}
 */
export function renderRecomputeResult(result, versionLabel) {
  const container = el('div', { className: 'vd-recompute' });

  if (result.identical) {
    container.appendChild(
      el('div', { className: 'alert alert--success' },
        'Recomputation produced byte-identical output. All line items match stored values.',
      ),
    );
    return container;
  }

  container.appendChild(
    el('div', { className: 'alert alert--warning' },
      `Recomputation found ${result.differences.length} differing line item(s). ` +
      `Total dollar impact: ${formatCurrency(result.totalDollarImpact)}`,
    ),
  );

  // Summary cards
  container.appendChild(
    el('div', { className: 'vd-summary-cards' },
      el('div', { className: 'ev-stat-card' },
        el('div', { className: 'ev-stat-card__value' }, formatCurrency(result.storedTotal)),
        el('div', { className: 'ev-stat-card__label' }, 'Stored Total'),
      ),
      el('div', { className: 'ev-stat-card' },
        el('div', { className: 'ev-stat-card__value' }, formatCurrency(result.recomputedTotal)),
        el('div', { className: 'ev-stat-card__label' }, 'Recomputed Total'),
      ),
      el('div', { className: 'ev-stat-card' },
        el('div', { className: 'ev-stat-card__value vd-delta' }, formatCurrency(result.totalDollarImpact)),
        el('div', { className: 'ev-stat-card__label' }, 'Total Impact'),
      ),
    ),
  );

  // Difference table
  container.appendChild(renderDiffTable(result.differences, 'Stored', 'Recomputed'));

  // Export button
  container.appendChild(
    el('div', { className: 'vd-actions', style: { marginTop: 'var(--space-md)' } },
      el('button', {
        className: 'btn btn--sm btn--secondary',
        onClick: () => exportRecomputeCSV(result, versionLabel),
      }, 'Export CSV'),
    ),
  );

  return container;
}

/**
 * Render the version diff result panel.
 * @param {VersionDiffResult} diff
 * @param {string} labelA
 * @param {string} labelB
 * @returns {HTMLElement}
 */
export function renderDiffResult(diff, labelA, labelB) {
  const container = el('div', { className: 'vd-diff' });

  // Summary bar
  const summaryText = `${diff.summary.added} added, ${diff.summary.removed} removed, ${diff.summary.modified} modified. ` +
    `Net dollar impact: ${formatCurrency(diff.summary.totalDollarImpact)}`;
  container.appendChild(
    el('div', { className: 'alert alert--info' }, summaryText),
  );

  // Category breakdown
  const catEntries = Object.entries(diff.summary.byCategory).sort();
  if (catEntries.length > 0) {
    container.appendChild(
      el('div', { className: 'vd-category-summary' },
        ...catEntries.map(([cat, amt]) =>
          el('span', { className: `chip chip--${chipClass(cat)}` },
            `${cat}: ${formatCurrency(amt)}`,
          ),
        ),
      ),
    );
  }

  // Level 1: Input changes
  if (diff.inputChanges.length > 0) {
    container.appendChild(el('h4', { className: 'vd-section-title' }, 'Input Changes'));
    container.appendChild(renderChangeList(diff.inputChanges.map(ic => ic.description)));
  }

  // Level 2: Catalog/Template changes
  if (diff.catalogTemplateChanges.length > 0) {
    container.appendChild(el('h4', { className: 'vd-section-title' }, 'Catalog & Template Changes'));
    container.appendChild(renderChangeList(diff.catalogTemplateChanges.map(cc => cc.description)));
  }

  // Level 3: Output changes
  if (diff.outputChanges.length > 0) {
    container.appendChild(el('h4', { className: 'vd-section-title' }, 'Output Changes (Line Items)'));
    container.appendChild(renderDiffTable(diff.outputChanges, labelA, labelB));
  } else {
    container.appendChild(
      el('div', { className: 'alert alert--success', style: { marginTop: 'var(--space-md)' } },
        'No output differences between these versions.',
      ),
    );
  }

  // Export button
  container.appendChild(
    el('div', { className: 'vd-actions', style: { marginTop: 'var(--space-md)' } },
      el('button', {
        className: 'btn btn--sm btn--secondary',
        onClick: () => exportDiffCSV(diff, labelA, labelB),
      }, 'Export Diff CSV'),
    ),
  );

  return container;
}

// ===== Internal UI Helpers =====

/**
 * Render a table of line item differences.
 * @param {LineItemDiff[]} diffs
 * @param {string} labelA
 * @param {string} labelB
 * @returns {HTMLElement}
 */
function renderDiffTable(diffs, labelA, labelB) {
  const showCause = diffs.some(d => d.cause && d.cause !== 'Unknown cause');

  const headerCells = [
    el('th', {}, 'Item'),
    el('th', {}, 'Cost Code'),
    el('th', {}, 'Type'),
    el('th', { className: 'vd-amount' }, labelA),
    el('th', { className: 'vd-amount' }, labelB),
    el('th', { className: 'vd-amount' }, 'Delta'),
  ];
  if (showCause) headerCells.push(el('th', {}, 'Cause'));

  const rows = diffs.map(d => {
    const deltaClass = d.delta > 0 ? 'vd-delta--positive' : d.delta < 0 ? 'vd-delta--negative' : '';
    const cells = [
      el('td', {}, d.item_name),
      el('td', {}, d.cost_code),
      el('td', {}, el('span', { className: `chip chip--${chipClass(d.item_type)}` }, d.item_type)),
      el('td', { className: 'vd-amount' }, formatCurrency(d.old_amount)),
      el('td', { className: 'vd-amount' }, formatCurrency(d.new_amount)),
      el('td', { className: `vd-amount ${deltaClass}` },
        `${d.delta >= 0 ? '+' : ''}${formatCurrency(d.delta)}`,
      ),
    ];
    if (showCause) {
      cells.push(el('td', { className: 'vd-cause' }, d.cause || ''));
    }
    return el('tr', {}, ...cells);
  });

  return el('table', { className: 'table vd-table' },
    el('thead', {}, el('tr', {}, ...headerCells)),
    el('tbody', {}, ...rows),
  );
}

/**
 * Render a simple list of change descriptions.
 * @param {string[]} items
 * @returns {HTMLElement}
 */
function renderChangeList(items) {
  return el('ul', { className: 'vd-change-list' },
    ...items.map(item => el('li', {}, item)),
  );
}

// ===== Utility Functions =====

/**
 * @param {any} val
 * @returns {string}
 */
function fmtVal(val) {
  if (val === undefined || val === null) return 'N/A';
  if (typeof val === 'number') {
    return val.toLocaleString('en-US', { maximumFractionDigits: 4 });
  }
  return String(val);
}

/**
 * Map item type to chip CSS class.
 * @param {string} type
 * @returns {string}
 */
function chipClass(type) {
  /** @type {Record<string, string>} */
  const map = {
    material: 'material',
    labor: 'labor',
    equipment: 'equipment',
    subcontractor: 'subcontractor',
    travel: 'travel',
    overhead: 'overhead',
    other: 'other',
  };
  return map[type.toLowerCase()] || 'other';
}

/**
 * Escape a CSV field value.
 * @param {string} field
 * @returns {string}
 */
function escapeCSV(field) {
  if (!field) return '';
  const s = String(field);
  if (s.includes(',') || s.includes('"') || s.includes('\n')) {
    return '"' + s.replace(/"/g, '""') + '"';
  }
  return s;
}

/**
 * Trigger a CSV download.
 * @param {string} csv
 * @param {string} filename
 */
function downloadCSV(csv, filename) {
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
