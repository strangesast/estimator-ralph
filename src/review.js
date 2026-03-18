/**
 * Review stage — pre-submission checklist and approval.
 *
 * Verifies estimate completeness before finalizing:
 * auto-verified items (stages, calculations, line items) and
 * manual acknowledgements (risk, attachments).
 * Cost summary panel shows category breakdown with percentages.
 * Finalize creates an immutable version snapshot and locks the working version.
 */

import { el, pageHeader, emptyState, formatCurrency } from './ui.js';
import {
  STORES,
  getRecord,
  getAllRecords,
  logAuditEvent,
  getEntitiesNeedingRecalculation,
} from './db.js';
import {
  generateWorkflowStages,
  loadCompletionMap,
  setStageCompletion,
  getStageRoute,
} from './workflow.js';
import { createEstimateVersion } from './estimate-versions.js';

// ===== Types =====

/**
 * @typedef {import('./cost-budget.js').StoredLineItem} StoredLineItem
 * @typedef {import('./projects.js').ScopeSelection} ScopeSelection
 * @typedef {import('./overhead-profit.js').OverheadProfitRates} OverheadProfitRates
 */

/**
 * @typedef {Object} ChecklistItem
 * @property {string} id
 * @property {string} label
 * @property {string} description
 * @property {boolean} passed
 * @property {'auto'|'manual'} type
 * @property {string} [link] - Hash route to navigate to for fixing
 */

// ===== Module State =====

/** @type {Record<string, boolean>} */
let manualChecks = {};

// ===== Main Render =====

/**
 * Render the review view at #/project/{id}/review.
 * @param {HTMLElement} container
 * @param {string} projectId
 */
export async function renderReview(container, projectId) {
  container.innerHTML = '';
  manualChecks = {};

  // Load project
  const project = /** @type {Record<string, any>|null} */ (
    await getRecord(STORES.projects, projectId)
  );
  if (!project) {
    container.appendChild(emptyState('Project not found', 'The project could not be loaded.'));
    return;
  }

  // Breadcrumb
  container.appendChild(
    el('div', { className: 'proj-breadcrumb' },
      el('a', { href: '#/projects', className: 'proj-breadcrumb__link' }, 'Projects'),
      el('span', { className: 'proj-breadcrumb__sep' }, ' / '),
      el('a', { href: `#/project/${projectId}/overview`, className: 'proj-breadcrumb__link' }, project.name),
      el('span', { className: 'proj-breadcrumb__sep' }, ' / '),
      el('span', { className: 'proj-breadcrumb__current' }, 'Review'),
    ),
  );

  container.appendChild(
    pageHeader(
      'Review',
      'Verify completeness before finalizing the estimate. All auto-verified items must pass and manual items must be acknowledged.',
    ),
  );

  // Load data
  const completionMap = await loadCompletionMap(projectId);

  const allScopeSelections = /** @type {ScopeSelection[]} */ (
    await getAllRecords(STORES.scopeSelections)
  );
  const projectScopes = allScopeSelections.filter(
    (ss) => ss.projectId === projectId && ss.active,
  );

  const allScopeDefs = /** @type {Array<{id: string, name: string, code: string, category: string}>} */ (
    await getAllRecords(STORES.scopeDefinitions)
  );
  /** @type {Record<string, any>} */
  const scopeDefMap = {};
  for (const sd of allScopeDefs) {
    scopeDefMap[sd.id] = sd;
  }

  const stages = generateWorkflowStages(projectScopes, allScopeDefs, completionMap);

  const allLineItems = /** @type {StoredLineItem[]} */ (
    await getAllRecords(STORES.lineItems)
  );
  const projectItems = allLineItems.filter((li) => li.projectId === projectId);

  const needsRecalc = await getEntitiesNeedingRecalculation(STORES.activeCalculations);
  const allActiveCalcs = /** @type {Array<Record<string, any>>} */ (
    await getAllRecords(STORES.activeCalculations)
  );
  const scopeIds = new Set(projectScopes.map((s) => s.id));
  const projectCalcs = allActiveCalcs.filter((c) => scopeIds.has(c.scopeSelectionId));
  const projectRecalcIds = new Set(projectCalcs.map((c) => c.id));
  const pendingRecalc = needsRecalc.filter((r) => projectRecalcIds.has(r.id));

  const allRates = /** @type {OverheadProfitRates[]} */ (
    await getAllRecords(STORES.overheadProfitRates)
  );
  const opRates = allRates.find((r) => r.projectId === projectId) || null;

  // Build checklist
  const checklist = buildChecklist(
    stages, projectScopes, projectItems, pendingRecalc, projectId,
  );

  // Content wrapper
  const content = el('div', { className: 'rev-content' });
  container.appendChild(content);

  /** Re-render all dynamic content */
  function rerender() {
    content.innerHTML = '';

    // Checklist section
    content.appendChild(buildChecklistSection(checklist, projectId, rerender));

    // Cost summary section
    content.appendChild(buildCostSummary(projectItems, opRates));

    // Finalize section
    const allAutoPass = checklist.filter((c) => c.type === 'auto').every((c) => c.passed);
    const allManualPass = checklist.filter((c) => c.type === 'manual').every((c) => manualChecks[c.id]);
    const canFinalize = allAutoPass && allManualPass;

    content.appendChild(buildFinalizeSection(canFinalize, projectId, container));
  }

  rerender();
}

// ===== Checklist Builder =====

/**
 * Build the review checklist items.
 * @param {import('./workflow.js').WorkflowStage[]} stages
 * @param {ScopeSelection[]} scopes
 * @param {StoredLineItem[]} lineItems
 * @param {Array<Record<string, any>>} pendingRecalc
 * @param {string} projectId
 * @returns {ChecklistItem[]}
 */
function buildChecklist(stages, scopes, lineItems, pendingRecalc, projectId) {
  /** @type {ChecklistItem[]} */
  const items = [];

  // 1. Scope selection done
  items.push({
    id: 'scope-selection',
    label: 'Scope selection complete',
    description: scopes.length > 0
      ? `${scopes.length} active scope(s) selected`
      : 'No scopes selected — add at least one scope',
    passed: scopes.length > 0,
    type: 'auto',
    link: `#/project/${projectId}/scope-definition`,
  });

  // 2. All required stages completed
  const requiredStages = stages.filter((s) => s.is_required);
  // Exclude 'review' stage itself from the check
  const requiredNonReview = requiredStages.filter((s) => {
    const base = s.code.split(':')[0];
    return base !== 'review';
  });
  const incompleteRequired = requiredNonReview.filter((s) => !s.is_completed);
  items.push({
    id: 'required-stages',
    label: 'All required stages completed',
    description: incompleteRequired.length === 0
      ? `All ${requiredNonReview.length} required stages are complete`
      : `${incompleteRequired.length} required stage(s) incomplete: ${incompleteRequired.map((s) => s.label).join(', ')}`,
    passed: incompleteRequired.length === 0,
    type: 'auto',
  });

  // 3. No calculations pending recalculation
  items.push({
    id: 'no-pending-recalc',
    label: 'No calculations pending recalculation',
    description: pendingRecalc.length === 0
      ? 'All calculations are up to date'
      : `${pendingRecalc.length} calculation(s) need recalculation`,
    passed: pendingRecalc.length === 0,
    type: 'auto',
  });

  // 4. All line items generated
  items.push({
    id: 'line-items-generated',
    label: 'Line items generated',
    description: lineItems.length > 0
      ? `${lineItems.length} line item(s) across all scopes`
      : 'No line items found — run calculations first',
    passed: lineItems.length > 0,
    type: 'auto',
  });

  // 5. Manual: Risk assessment acknowledged
  items.push({
    id: 'risk-acknowledged',
    label: 'Risk assessment acknowledged',
    description: 'Confirm that project risks have been reviewed and accepted',
    passed: false,
    type: 'manual',
  });

  // 6. Manual: Attachments reviewed
  items.push({
    id: 'attachments-reviewed',
    label: 'Attachments reviewed',
    description: 'Confirm that all supporting documents and attachments have been reviewed',
    passed: false,
    type: 'manual',
  });

  return items;
}

// ===== Checklist UI =====

/**
 * Build the checklist section UI.
 * @param {ChecklistItem[]} checklist
 * @param {string} projectId
 * @param {() => void} rerender
 * @returns {HTMLElement}
 */
function buildChecklistSection(checklist, projectId, rerender) {
  const section = el('div', { className: 'rev-section' });
  section.appendChild(el('h2', { className: 'rev-section__title' }, 'Completion Checklist'));

  const list = el('div', { className: 'rev-checklist' });

  for (const item of checklist) {
    const isManualChecked = item.type === 'manual' && manualChecks[item.id];
    const isPassed = item.type === 'auto' ? item.passed : isManualChecked;
    const statusIcon = isPassed ? '\u2705' : '\u274C';

    const row = el('div', { className: `rev-check ${isPassed ? 'rev-check--pass' : 'rev-check--fail'}` });

    if (item.type === 'manual') {
      const checkbox = el('input', {
        type: 'checkbox',
        className: 'rev-check__input',
      });
      /** @type {HTMLInputElement} */ (checkbox).checked = !!manualChecks[item.id];
      checkbox.addEventListener('change', () => {
        manualChecks[item.id] = /** @type {HTMLInputElement} */ (checkbox).checked;
        rerender();
      });
      row.appendChild(checkbox);
    } else {
      row.appendChild(el('span', { className: 'rev-check__icon' }, statusIcon));
    }

    const textBlock = el('div', { className: 'rev-check__text' },
      el('span', { className: 'rev-check__label' }, item.label),
      el('span', { className: 'rev-check__desc' }, item.description),
    );
    row.appendChild(textBlock);

    // Link to fix for auto items that fail
    if (item.type === 'auto' && !item.passed && item.link) {
      row.appendChild(
        el('a', { href: item.link, className: 'rev-check__link' }, 'Go to page \u2192'),
      );
    }

    list.appendChild(row);
  }

  section.appendChild(list);
  return section;
}

// ===== Cost Summary =====

/**
 * Build cost summary section with category breakdown.
 * @param {StoredLineItem[]} lineItems
 * @param {OverheadProfitRates|null} opRates
 * @returns {HTMLElement}
 */
function buildCostSummary(lineItems, opRates) {
  const section = el('div', { className: 'rev-section' });
  section.appendChild(el('h2', { className: 'rev-section__title' }, 'Cost Summary'));

  if (lineItems.length === 0) {
    section.appendChild(el('p', { className: 'rev-empty' }, 'No line items to summarize.'));
    return section;
  }

  // Aggregate by category
  /** @type {Record<string, number>} */
  const categoryTotals = {};
  for (const li of lineItems) {
    const cat = li.item_type || 'Other';
    categoryTotals[cat] = (categoryTotals[cat] || 0) + li.extended_amount;
  }

  const directSubtotal = Object.values(categoryTotals).reduce((s, v) => s + v, 0);

  // Build table
  const table = el('table', { className: 'rev-table' });
  const thead = el('thead', {},
    el('tr', {},
      el('th', { className: 'rev-table__th' }, 'Category'),
      el('th', { className: 'rev-table__th rev-table__num' }, 'Amount'),
      el('th', { className: 'rev-table__th rev-table__num' }, '% of Direct'),
    ),
  );
  table.appendChild(thead);

  const tbody = el('tbody', {});
  const sortedCats = Object.entries(categoryTotals).sort((a, b) => b[1] - a[1]);

  for (const [cat, amount] of sortedCats) {
    const pct = directSubtotal > 0 ? ((amount / directSubtotal) * 100).toFixed(1) : '0.0';
    tbody.appendChild(
      el('tr', {},
        el('td', { className: 'rev-table__td' }, cat),
        el('td', { className: 'rev-table__td rev-table__num' }, formatCurrency(amount)),
        el('td', { className: 'rev-table__td rev-table__num' }, `${pct}%`),
      ),
    );
  }

  // Direct subtotal row
  tbody.appendChild(
    el('tr', { className: 'rev-table__subtotal' },
      el('td', {}, el('strong', {}, 'Direct Cost Subtotal')),
      el('td', { className: 'rev-table__num' }, el('strong', {}, formatCurrency(directSubtotal))),
      el('td', { className: 'rev-table__num' }, el('strong', {}, '100.0%')),
    ),
  );

  // Overhead, profit, contingency
  let grandTotal = directSubtotal;

  if (opRates && opRates.overhead_rate > 0) {
    const overheadAmt = directSubtotal * (opRates.overhead_rate / 100);
    grandTotal += overheadAmt;
    tbody.appendChild(
      el('tr', {},
        el('td', { className: 'rev-table__td' }, `Overhead (${opRates.overhead_rate}%)`),
        el('td', { className: 'rev-table__td rev-table__num' }, formatCurrency(overheadAmt)),
        el('td', { className: 'rev-table__td rev-table__num' }, ''),
      ),
    );
  }

  if (opRates && opRates.profit_rate > 0) {
    const overheadAmt = directSubtotal * ((opRates.overhead_rate || 0) / 100);
    const profitAmt = (directSubtotal + overheadAmt) * (opRates.profit_rate / 100);
    grandTotal += profitAmt;
    tbody.appendChild(
      el('tr', {},
        el('td', { className: 'rev-table__td' }, `Profit (${opRates.profit_rate}%)`),
        el('td', { className: 'rev-table__td rev-table__num' }, formatCurrency(profitAmt)),
        el('td', { className: 'rev-table__td rev-table__num' }, ''),
      ),
    );
  }

  if (opRates && opRates.contingency_rate > 0) {
    const overheadAmt = directSubtotal * ((opRates.overhead_rate || 0) / 100);
    const profitAmt = (directSubtotal + overheadAmt) * ((opRates.profit_rate || 0) / 100);
    const contingencyBase = directSubtotal + overheadAmt + profitAmt;
    const contingencyAmt = contingencyBase * (opRates.contingency_rate / 100);
    grandTotal += contingencyAmt;
    tbody.appendChild(
      el('tr', {},
        el('td', { className: 'rev-table__td' }, `Contingency (${opRates.contingency_rate}%)`),
        el('td', { className: 'rev-table__td rev-table__num' }, formatCurrency(contingencyAmt)),
        el('td', { className: 'rev-table__td rev-table__num' }, ''),
      ),
    );
  }

  // Grand total
  tbody.appendChild(
    el('tr', { className: 'rev-table__grand' },
      el('td', {}, el('strong', {}, 'Grand Total')),
      el('td', { className: 'rev-table__num' }, el('strong', {}, formatCurrency(grandTotal))),
      el('td', { className: 'rev-table__num' }, ''),
    ),
  );

  table.appendChild(tbody);
  section.appendChild(table);

  return section;
}

// ===== Finalize Section =====

/**
 * Build the finalize section with confirmation button.
 * @param {boolean} canFinalize
 * @param {string} projectId
 * @param {HTMLElement} rootContainer
 * @returns {HTMLElement}
 */
function buildFinalizeSection(canFinalize, projectId, rootContainer) {
  const section = el('div', { className: 'rev-section rev-finalize' });

  if (!canFinalize) {
    section.appendChild(
      el('div', { className: 'rev-finalize__blocked' },
        el('p', { className: 'rev-finalize__msg' },
          'Cannot finalize — resolve all checklist items above before proceeding.',
        ),
      ),
    );
    // Disabled button
    section.appendChild(
      el('button', {
        className: 'btn btn--primary',
        disabled: 'true',
      }, 'Finalize Estimate'),
    );
    return section;
  }

  section.appendChild(
    el('div', { className: 'rev-finalize__ready' },
      el('p', { className: 'rev-finalize__msg' },
        'All checks passed. This will create an immutable snapshot of the current estimate. You can still create new versions later.',
      ),
    ),
  );

  const finalizeBtn = el('button', {
    className: 'btn btn--primary rev-finalize__btn',
    onClick: async () => {
      // Confirmation
      const confirmed = window.confirm(
        'Finalize this estimate? This will create an immutable snapshot of the current estimate. You can still create new versions later.',
      );
      if (!confirmed) return;

      finalizeBtn.setAttribute('disabled', 'true');
      finalizeBtn.textContent = 'Finalizing...';

      try {
        // Create immutable version snapshot
        const version = await createEstimateVersion(
          projectId,
          'Finalized Estimate',
          '',
          'Finalized via review checklist',
        );

        // Mark review stage as complete
        await setStageCompletion(projectId, 'review', true);

        await logAuditEvent('estimate_finalized', 'project', projectId, null, '', {
          versionId: version.id,
          versionNumber: version.version,
        });

        // Re-render to show updated state
        await renderReview(rootContainer, projectId);
      } catch (err) {
        finalizeBtn.removeAttribute('disabled');
        finalizeBtn.textContent = 'Finalize Estimate';
        const errorMsg = err instanceof Error ? err.message : 'Unknown error';
        section.appendChild(
          el('p', { className: 'rev-finalize__error' }, `Error: ${errorMsg}`),
        );
      }
    },
  }, 'Finalize Estimate');

  section.appendChild(finalizeBtn);

  return section;
}
