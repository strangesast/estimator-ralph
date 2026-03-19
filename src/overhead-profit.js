/**
 * Overhead & Profit — markup view with explainable cost breakdown.
 *
 * Overhead and profit rates are applied to direct cost subtotal.
 * overhead_amount = direct_cost_subtotal × overhead_rate
 * profit_amount = (direct_cost_subtotal + overhead_amount) × profit_rate
 * contingency_amount = (direct + overhead + profit) × contingency_rate (optional)
 */

import { el, pageHeader, emptyState, formatCurrency, formatNumber } from './ui.js';
import {
  STORES,
  getRecord,
  getAllRecords,
  putRecord,
  markNeedsRecalculation,
  logAuditEvent,
} from './db.js';

// ===== Types =====

/**
 * @typedef {import('./cost-budget.js').StoredLineItem} StoredLineItem
 */

/**
 * @typedef {Object} OverheadProfitRates
 * @property {string} id
 * @property {string} projectId
 * @property {number} overhead_rate  - stored as percentage (e.g., 12 for 12%)
 * @property {number} profit_rate    - stored as percentage (e.g., 10 for 10%)
 * @property {number} contingency_rate - stored as percentage, optional (0 if unused)
 * @property {string} [createdAt]
 * @property {string} [updatedAt]
 */

// ===== Module State =====

/** @type {string|null} Currently open explanation key */
let openExplanation = null;

// ===== Main Render =====

/**
 * Render the overhead & profit view at #/project/{id}/overhead-profit.
 * @param {HTMLElement} container
 * @param {string} projectId
 */
export async function renderOverheadProfit(container, projectId) {
  container.innerHTML = '';
  openExplanation = null;

  // Load project
  const project = await getRecord(STORES.projects, projectId);
  if (!project) {
    container.appendChild(emptyState('Project not found', 'The project could not be loaded.'));
    return;
  }

  // Breadcrumb
  const breadcrumb = el('div', { className: 'proj-breadcrumb' },
    el('a', { href: '#/projects', className: 'proj-breadcrumb__link' }, 'Projects'),
    el('span', { className: 'proj-breadcrumb__sep' }, ' / '),
    el('a', { href: `#/project/${projectId}/overview`, className: 'proj-breadcrumb__link' }, project.name),
    el('span', { className: 'proj-breadcrumb__sep' }, ' / '),
    el('span', { className: 'proj-breadcrumb__current' }, 'Overhead & Profit'),
  );
  container.appendChild(breadcrumb);

  container.appendChild(
    pageHeader(
      'Overhead & Profit',
      'Apply overhead, profit, and optional contingency rates to the direct cost subtotal. Each calculated value is fully explainable.',
    ),
  );

  // Load line items
  const allLineItems = /** @type {StoredLineItem[]} */ (await getAllRecords(STORES.lineItems));
  const projectItems = allLineItems.filter((li) => li.projectId === projectId);

  if (projectItems.length === 0) {
    container.appendChild(
      emptyState(
        'No cost data yet',
        'Complete scope configuration and calculations to generate cost data before applying overhead and profit.',
      ),
    );
    return;
  }

  // Compute direct cost subtotal
  const directCostSubtotal = projectItems.reduce((sum, li) => sum + li.extended_amount, 0);

  // Load existing rates
  const allRates = /** @type {OverheadProfitRates[]} */ (await getAllRecords(STORES.overheadProfitRates));
  let rates = allRates.find((r) => r.projectId === projectId) || null;

  // Content container for re-renders
  const contentEl = el('div', { className: 'op-content' });
  container.appendChild(contentEl);

  /**
   * Save rates and re-render.
   * @param {number} overheadRate
   * @param {number} profitRate
   * @param {number} contingencyRate
   */
  async function saveRates(overheadRate, profitRate, contingencyRate) {
    /** @type {OverheadProfitRates} */
    const record = rates
      ? { ...rates, overhead_rate: overheadRate, profit_rate: profitRate, contingency_rate: contingencyRate }
      : { id: '', projectId, overhead_rate: overheadRate, profit_rate: profitRate, contingency_rate: contingencyRate };
    rates = /** @type {OverheadProfitRates} */ (await putRecord(STORES.overheadProfitRates, record));

    // Flag dependent calculations/budgets for recalculation
    await markNeedsRecalculation('costBudget', projectId);
    await markNeedsRecalculation('revenueBudget', projectId);

    await logAuditEvent('updated', 'overheadProfitRates', projectId, null, 'estimator', {
      overhead_rate: overheadRate,
      profit_rate: profitRate,
      contingency_rate: contingencyRate,
    });

    renderContent();
  }

  /** Render the overhead & profit content */
  function renderContent() {
    contentEl.innerHTML = '';

    const overheadRate = rates?.overhead_rate || 0;
    const profitRate = rates?.profit_rate || 0;
    const contingencyRate = rates?.contingency_rate || 0;

    // Calculate derived values
    const overheadAmount = directCostSubtotal * (overheadRate / 100);
    const subtotalWithOverhead = directCostSubtotal + overheadAmount;
    const profitAmount = subtotalWithOverhead * (profitRate / 100);
    const subtotalWithProfit = subtotalWithOverhead + profitAmount;
    const contingencyAmount = contingencyRate > 0
      ? subtotalWithProfit * (contingencyRate / 100)
      : 0;
    const grandTotal = subtotalWithProfit + contingencyAmount;

    // Rate input section
    const rateSection = el('div', { className: 'op-rates' },
      el('h3', { className: 'op-rates__title' }, 'Markup Rates'),
    );

    // Overhead rate input
    const overheadRow = el('div', { className: 'op-rates__row' },
      el('div', { className: 'op-rates__label-group' },
        el('label', { className: 'op-rates__label' }, 'Overhead Rate (%)'),
        el('span', {
          className: 'op-rates__info',
          title: 'Overhead covers indirect costs not tied to a specific scope \u2014 office rent, insurance, management salaries, etc.',
        }, '\u24D8'),
      ),
      el('div', { className: 'op-rates__input-group' },
        el('input', {
          type: 'number',
          className: 'op-rates__input',
          id: 'op-overhead-rate',
          step: '0.1',
          min: '0',
          max: '100',
          value: overheadRate > 0 ? String(overheadRate) : '',
          placeholder: 'Enter as a percentage (e.g., 15 for 15%)',
        }),
        el('span', { className: 'op-rates__pct' }, '%'),
      ),
    );

    // Profit rate input
    const profitRow = el('div', { className: 'op-rates__row' },
      el('div', { className: 'op-rates__label-group' },
        el('label', { className: 'op-rates__label' }, 'Profit Rate (%)'),
      ),
      el('div', { className: 'op-rates__input-group' },
        el('input', {
          type: 'number',
          className: 'op-rates__input',
          id: 'op-profit-rate',
          step: '0.1',
          min: '0',
          max: '100',
          value: profitRate > 0 ? String(profitRate) : '',
          placeholder: 'Enter as a percentage (e.g., 10 for 10%)',
        }),
        el('span', { className: 'op-rates__pct' }, '%'),
      ),
    );

    // Contingency rate input
    const contingencyRow = el('div', { className: 'op-rates__row' },
      el('div', { className: 'op-rates__label-group' },
        el('label', { className: 'op-rates__label' }, 'Contingency Rate (%) '),
        el('span', { className: 'op-rates__optional' }, '(optional)'),
      ),
      el('div', { className: 'op-rates__input-group' },
        el('input', {
          type: 'number',
          className: 'op-rates__input',
          id: 'op-contingency-rate',
          step: '0.1',
          min: '0',
          max: '100',
          value: contingencyRate > 0 ? String(contingencyRate) : '',
          placeholder: 'Enter as a percentage (e.g., 5 for 5%)',
        }),
        el('span', { className: 'op-rates__pct' }, '%'),
      ),
    );

    const applyBtn = el('button', {
      className: 'btn btn--primary',
      onClick: () => {
        const ohInput = /** @type {HTMLInputElement|null} */ (contentEl.querySelector('#op-overhead-rate'));
        const prInput = /** @type {HTMLInputElement|null} */ (contentEl.querySelector('#op-profit-rate'));
        const ctInput = /** @type {HTMLInputElement|null} */ (contentEl.querySelector('#op-contingency-rate'));
        const oh = parseFloat(ohInput?.value || '0') || 0;
        const pr = parseFloat(prInput?.value || '0') || 0;
        const ct = parseFloat(ctInput?.value || '0') || 0;
        saveRates(oh, pr, ct);
      },
    }, 'Apply Rates');

    rateSection.appendChild(overheadRow);
    rateSection.appendChild(profitRow);
    rateSection.appendChild(contingencyRow);
    rateSection.appendChild(el('div', { className: 'op-rates__actions' }, applyBtn));
    contentEl.appendChild(rateSection);

    // Summary breakdown
    const summarySection = el('div', { className: 'op-summary' },
      el('h3', { className: 'op-summary__title' }, 'Cost Breakdown'),
      el('p', { className: 'op-summary__desc' },
        buildSummaryText(directCostSubtotal, overheadRate, overheadAmount, profitRate, profitAmount, contingencyRate, contingencyAmount, grandTotal),
      ),
    );

    // Breakdown table with clickable values
    const breakdownTable = el('table', { className: 'op-table' });
    const thead = el('thead', {},
      el('tr', {},
        el('th', {}, 'Line Item'),
        el('th', { className: 'op-table__num' }, 'Amount'),
      ),
    );
    breakdownTable.appendChild(thead);

    const tbody = el('tbody', {});

    // Direct costs row
    appendBreakdownRow(tbody,
      'Direct Costs',
      directCostSubtotal,
      null,
      'direct-costs',
      `Sum of all direct cost line items: ${formatCurrency(directCostSubtotal)}`,
    );

    // Overhead row
    if (overheadRate > 0) {
      appendBreakdownRow(tbody,
        `+ Overhead (${formatNumber(overheadRate, 1)}%)`,
        overheadAmount,
        'add',
        'overhead',
        `Overhead = Direct Costs \u00d7 Overhead Rate = ${formatCurrency(directCostSubtotal)} \u00d7 ${formatNumber(overheadRate, 1)}% = ${formatCurrency(overheadAmount)}`,
      );
    }

    // Subtotal with overhead
    if (overheadRate > 0) {
      tbody.appendChild(
        el('tr', { className: 'op-table__subtotal' },
          el('td', {}, 'Subtotal (Direct + Overhead)'),
          el('td', { className: 'op-table__num' }, formatCurrency(subtotalWithOverhead)),
        ),
      );
    }

    // Profit row
    if (profitRate > 0) {
      const profitBase = overheadRate > 0 ? 'Direct Costs + Overhead' : 'Direct Costs';
      appendBreakdownRow(tbody,
        `+ Profit (${formatNumber(profitRate, 1)}%)`,
        profitAmount,
        'add',
        'profit',
        `Profit = (${profitBase}) \u00d7 Profit Rate = ${formatCurrency(subtotalWithOverhead)} \u00d7 ${formatNumber(profitRate, 1)}% = ${formatCurrency(profitAmount)}`,
      );
    }

    // Contingency row
    if (contingencyRate > 0) {
      appendBreakdownRow(tbody,
        `+ Contingency (${formatNumber(contingencyRate, 1)}%)`,
        contingencyAmount,
        'add',
        'contingency',
        `Contingency = (Direct + Overhead + Profit) \u00d7 Contingency Rate = ${formatCurrency(subtotalWithProfit)} \u00d7 ${formatNumber(contingencyRate, 1)}% = ${formatCurrency(contingencyAmount)}`,
      );
    }

    // Grand total row
    tbody.appendChild(
      el('tr', { className: 'op-table__grand-total' },
        el('td', {}, el('strong', {}, 'Grand Total')),
        el('td', { className: 'op-table__num' }, el('strong', {}, formatCurrency(grandTotal))),
      ),
    );

    breakdownTable.appendChild(tbody);
    summarySection.appendChild(breakdownTable);
    contentEl.appendChild(summarySection);

    // Category breakdown from direct costs
    const categoryBreakdown = buildCategoryBreakdown(projectItems, overheadRate, profitRate, contingencyRate);
    contentEl.appendChild(categoryBreakdown);
  }

  /**
   * Append a breakdown row (and optional explanation row) to the tbody.
   * @param {HTMLElement} tbody
   * @param {string} label
   * @param {number} amount
   * @param {string|null} prefix
   * @param {string} explKey
   * @param {string} explanation
   */
  function appendBreakdownRow(tbody, label, amount, prefix, explKey, explanation) {
    const isExplOpen = openExplanation === explKey;

    const row = el('tr', { className: `op-table__row${prefix ? ' op-table__row--add' : ''}` },
      el('td', {}, label),
      el('td', { className: 'op-table__num' },
        el('button', {
          className: `op-value-btn${isExplOpen ? ' op-value-btn--active' : ''}`,
          title: 'Click to see derivation',
          onClick: () => {
            openExplanation = openExplanation === explKey ? null : explKey;
            renderContent();
          },
        }, formatCurrency(amount)),
      ),
    );
    tbody.appendChild(row);

    if (isExplOpen) {
      const explRow = el('tr', { className: 'op-table__expl-row' },
        el('td', { colspan: '2', className: 'op-expl__cell' },
          el('div', { className: 'op-expl' },
            el('div', { className: 'op-expl__step' },
              el('span', { className: 'op-expl__label' }, 'Derivation: '),
              el('span', { className: 'op-expl__value' }, explanation),
            ),
          ),
        ),
      );
      tbody.appendChild(explRow);
    }
  }

  renderContent();
}

// ===== Summary Text Builder =====

/**
 * Build a natural-language summary like: "Direct Costs: $65,000 + Overhead (12%): $7,800 + Profit (10%): $7,280 = Grand Total: $80,080"
 * @param {number} directCost
 * @param {number} overheadRate
 * @param {number} overheadAmount
 * @param {number} profitRate
 * @param {number} profitAmount
 * @param {number} contingencyRate
 * @param {number} contingencyAmount
 * @param {number} grandTotal
 * @returns {string}
 */
function buildSummaryText(directCost, overheadRate, overheadAmount, profitRate, profitAmount, contingencyRate, contingencyAmount, grandTotal) {
  const parts = [`Direct Costs: ${formatCurrency(directCost)}`];
  if (overheadRate > 0) {
    parts.push(`Overhead (${formatNumber(overheadRate, 1)}%): ${formatCurrency(overheadAmount)}`);
  }
  if (profitRate > 0) {
    parts.push(`Profit (${formatNumber(profitRate, 1)}%): ${formatCurrency(profitAmount)}`);
  }
  if (contingencyRate > 0) {
    parts.push(`Contingency (${formatNumber(contingencyRate, 1)}%): ${formatCurrency(contingencyAmount)}`);
  }
  return parts.join(' + ') + ` = Grand Total: ${formatCurrency(grandTotal)}`;
}

// ===== Category Breakdown =====

/**
 * Build a breakdown of costs by category showing how overhead/profit distributes.
 * @param {StoredLineItem[]} items
 * @param {number} overheadRate
 * @param {number} profitRate
 * @param {number} contingencyRate
 * @returns {HTMLElement}
 */
function buildCategoryBreakdown(items, overheadRate, profitRate, contingencyRate) {
  // Group by cost category
  /** @type {Record<string, number>} */
  const catTotals = {};
  let totalDirect = 0;
  for (const li of items) {
    const cat = normalizeCostCategory(li.item_type);
    catTotals[cat] = (catTotals[cat] || 0) + li.extended_amount;
    totalDirect += li.extended_amount;
  }

  const section = el('div', { className: 'op-categories' },
    el('h3', { className: 'op-categories__title' }, 'Cost Distribution by Category'),
  );

  const table = el('table', { className: 'op-cat-table' });
  const thead = el('thead', {},
    el('tr', {},
      el('th', {}, 'Category'),
      el('th', { className: 'op-table__num' }, 'Direct Cost'),
      el('th', { className: 'op-table__num' }, 'Overhead Share'),
      el('th', { className: 'op-table__num' }, 'Profit Share'),
      ...(contingencyRate > 0
        ? [el('th', { className: 'op-table__num' }, 'Contingency Share')]
        : []),
      el('th', { className: 'op-table__num' }, 'Total'),
    ),
  );
  table.appendChild(thead);

  const tbody = el('tbody', {});
  const sortedCats = Object.keys(catTotals).sort();
  let grandDirect = 0;
  let grandOverhead = 0;
  let grandProfit = 0;
  let grandContingency = 0;
  let grandAll = 0;

  for (const cat of sortedCats) {
    const direct = catTotals[cat];
    const oh = direct * (overheadRate / 100);
    const pr = (direct + oh) * (profitRate / 100);
    const ct = contingencyRate > 0 ? (direct + oh + pr) * (contingencyRate / 100) : 0;
    const total = direct + oh + pr + ct;

    grandDirect += direct;
    grandOverhead += oh;
    grandProfit += pr;
    grandContingency += ct;
    grandAll += total;

    tbody.appendChild(
      el('tr', {},
        el('td', {}, el('span', { className: `chip chip--${cat.toLowerCase()}` }, cat)),
        el('td', { className: 'op-table__num' }, formatCurrency(direct)),
        el('td', { className: 'op-table__num' }, formatCurrency(oh)),
        el('td', { className: 'op-table__num' }, formatCurrency(pr)),
        ...(contingencyRate > 0
          ? [el('td', { className: 'op-table__num' }, formatCurrency(ct))]
          : []),
        el('td', { className: 'op-table__num' }, formatCurrency(total)),
      ),
    );
  }

  // Grand total
  tbody.appendChild(
    el('tr', { className: 'op-cat-table__grand' },
      el('td', {}, el('strong', {}, 'Total')),
      el('td', { className: 'op-table__num' }, el('strong', {}, formatCurrency(grandDirect))),
      el('td', { className: 'op-table__num' }, el('strong', {}, formatCurrency(grandOverhead))),
      el('td', { className: 'op-table__num' }, el('strong', {}, formatCurrency(grandProfit))),
      ...(contingencyRate > 0
        ? [el('td', { className: 'op-table__num' }, el('strong', {}, formatCurrency(grandContingency)))]
        : []),
      el('td', { className: 'op-table__num' }, el('strong', {}, formatCurrency(grandAll))),
    ),
  );

  table.appendChild(tbody);
  section.appendChild(table);
  return section;
}

// ===== Helpers =====

/**
 * Normalize item_type to a display cost category.
 * @param {string} itemType
 * @returns {string}
 */
function normalizeCostCategory(itemType) {
  const lower = (itemType || '').toLowerCase();
  if (lower === 'material') return 'Material';
  if (lower === 'labor') return 'Labor';
  if (lower === 'equipment') return 'Equipment';
  if (lower === 'subcontractor' || lower === 'sub') return 'Subcontractor';
  if (lower === 'travel') return 'Travel';
  if (lower === 'overhead' || lower === 'oh') return 'Overhead';
  return itemType || 'Other';
}

/**
 * Compute overhead, profit, contingency, and grand total from direct costs and rates.
 * @param {number} directCostSubtotal
 * @param {number} overheadRate - percentage (e.g. 12 for 12%)
 * @param {number} profitRate - percentage (e.g. 10 for 10%)
 * @param {number} contingencyRate - percentage (e.g. 5 for 5%)
 * @returns {{ overheadAmount: number, profitAmount: number, contingencyAmount: number, grandTotal: number, subtotalWithOverhead: number, subtotalWithProfit: number }}
 */
export function computeOverheadProfit(directCostSubtotal, overheadRate, profitRate, contingencyRate) {
  const overheadAmount = directCostSubtotal * (overheadRate / 100);
  const subtotalWithOverhead = directCostSubtotal + overheadAmount;
  const profitAmount = subtotalWithOverhead * (profitRate / 100);
  const subtotalWithProfit = subtotalWithOverhead + profitAmount;
  const contingencyAmount = contingencyRate > 0
    ? subtotalWithProfit * (contingencyRate / 100)
    : 0;
  const grandTotal = subtotalWithProfit + contingencyAmount;
  return { overheadAmount, profitAmount, contingencyAmount, grandTotal, subtotalWithOverhead, subtotalWithProfit };
}

export { buildSummaryText, normalizeCostCategory };
