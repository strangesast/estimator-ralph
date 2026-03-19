/**
 * Project Dashboard — real-time cost summary with drill-down explanations.
 *
 * Shows summary cards for all cost categories, overhead, profit, grand total.
 * Includes pie chart by category, bar chart by scope, and drill-down to line items.
 * Renders from cached aggregations; shows recalculation status.
 */

import { el, pageHeader, emptyState, formatCurrency, formatNumber } from './ui.js';
import {
  STORES,
  getRecord,
  getAllRecords,
  getEntitiesNeedingRecalculation,
} from './db.js';

// ===== Types =====

/**
 * @typedef {import('./cost-budget.js').StoredLineItem} StoredLineItem
 * @typedef {import('./projects.js').ScopeSelection} ScopeSelection
 * @typedef {import('./overhead-profit.js').OverheadProfitRates} OverheadProfitRates
 */

/**
 * @typedef {Object} DashboardData
 * @property {Record<string, number>} categoryTotals
 * @property {Record<string, number>} scopeTotals
 * @property {Record<string, string>} scopeNames
 * @property {number} directCostSubtotal
 * @property {number} overheadAmount
 * @property {number} profitAmount
 * @property {number} contingencyAmount
 * @property {number} grandTotal
 * @property {number} overheadRate
 * @property {number} profitRate
 * @property {number} contingencyRate
 * @property {StoredLineItem[]} projectItems
 * @property {string} estimateVersion
 * @property {boolean} hasRecalcPending
 * @property {boolean} allStagesComplete
 */

// ===== Module State =====

/** @type {string|null} */
let openDrilldown = null;

/** @type {DashboardData|null} Cached aggregation for fast re-render */
let cachedData = null;

// ===== Main Render =====

/**
 * Render the project dashboard at #/project/{id}/dashboard.
 * @param {HTMLElement} container
 * @param {string} projectId
 */
export async function renderDashboard(container, projectId) {
  container.innerHTML = '';
  openDrilldown = null;
  cachedData = null;

  const project = await getRecord(STORES.projects, projectId);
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
      el('span', { className: 'proj-breadcrumb__current' }, 'Dashboard'),
    ),
  );

  container.appendChild(
    pageHeader(
      'Project Dashboard',
      'Real-time cost summary. Click any figure to drill down into component line items with explanations.',
    ),
  );

  const contentEl = el('div', { className: 'db-content' });
  container.appendChild(contentEl);

  // Load and cache data
  cachedData = await loadDashboardData(projectId);

  /** Re-render content from cached data */
  function renderContent() {
    contentEl.innerHTML = '';
    if (!cachedData) return;

    const data = cachedData;

    // Recalculation banner
    if (data.hasRecalcPending) {
      const banner = el('div', { className: 'db-banner db-banner--warning' },
        el('span', { className: 'db-banner__icon' }, '\u26A0'),
        el('span', { className: 'db-banner__text' },
          'Some calculations have changed inputs and need to be recalculated.',
        ),
        el('a', {
          className: 'btn btn--primary btn--sm db-banner__action',
          href: `#/project/${projectId}/scope-definition`,
        }, 'Recalculate Now'),
      );
      contentEl.appendChild(banner);
    }

    // All stages complete banner
    if (data.allStagesComplete && !data.hasRecalcPending) {
      contentEl.appendChild(
        el('div', { className: 'db-banner db-banner--success' },
          el('span', { className: 'db-banner__icon' }, '\u2705'),
          el('span', { className: 'db-banner__text' },
            'All workflow stages complete. Ready for review.',
          ),
        ),
      );
    }

    // Version + status bar
    const statusBar = el('div', { className: 'db-status' },
      el('span', { className: 'db-status__version' }, `Estimate Version: ${data.estimateVersion}`),
      el('span', {
        className: `db-status__indicator db-status__indicator--${data.hasRecalcPending ? 'stale' : 'current'}`,
      }, data.hasRecalcPending ? 'Needs Recalculation' : 'Up to Date'),
    );
    contentEl.appendChild(statusBar);

    // Summary cards
    if (data.projectItems.length === 0) {
      contentEl.appendChild(
        emptyState(
          'No cost data yet',
          'Complete scope configuration and calculations to see your project dashboard.',
        ),
      );
      return;
    }

    const cardsSection = el('div', { className: 'db-cards' });
    appendSummaryCard(cardsSection, 'Material', data.categoryTotals['Material'] || 0, 'material', renderContent);
    appendSummaryCard(cardsSection, 'Labor', data.categoryTotals['Labor'] || 0, 'labor', renderContent);
    appendSummaryCard(cardsSection, 'Equipment', data.categoryTotals['Equipment'] || 0, 'equipment', renderContent);
    appendSummaryCard(cardsSection, 'Subcontractor', data.categoryTotals['Subcontractor'] || 0, 'subcontractor', renderContent);
    appendSummaryCard(cardsSection, 'Overhead', data.overheadAmount, 'overhead', renderContent);
    appendSummaryCard(cardsSection, 'Profit', data.profitAmount, 'profit', renderContent);
    appendSummaryCard(cardsSection, 'Grand Total', data.grandTotal, 'grand-total', renderContent);
    contentEl.appendChild(cardsSection);

    // Drilldown panel
    if (openDrilldown) {
      const panel = buildDrilldownPanel(data, openDrilldown);
      if (panel) contentEl.appendChild(panel);
    }

    // Cost breakdown chart (pie-like horizontal bar)
    contentEl.appendChild(buildCategoryChart(data));

    // Scope breakdown bar chart
    contentEl.appendChild(buildScopeChart(data));
  }

  renderContent();
}

// ===== Data Loading =====

/**
 * Load and aggregate all dashboard data for a project.
 * @param {string} projectId
 * @returns {Promise<DashboardData>}
 */
export async function loadDashboardData(projectId) {
  const startTime = performance.now();

  // Parallel data loading
  const [allLineItems, allRates, allSelections, allEstimates, allScopeDefs, allCompletions, allActiveCalcs] = await Promise.all([
    getAllRecords(STORES.lineItems),
    getAllRecords(STORES.overheadProfitRates),
    getAllRecords(STORES.scopeSelections),
    getAllRecords(STORES.estimateVersions),
    getAllRecords(STORES.scopeDefinitions),
    getAllRecords(STORES.workflowStageCompletions),
    getAllRecords(STORES.activeCalculations),
  ]);

  const projectItems = /** @type {StoredLineItem[]} */ (allLineItems).filter(
    (li) => li.projectId === projectId,
  );

  // Category totals
  /** @type {Record<string, number>} */
  const categoryTotals = {};
  let directCostSubtotal = 0;
  for (const li of projectItems) {
    const cat = normalizeCostCategory(li.item_type);
    categoryTotals[cat] = (categoryTotals[cat] || 0) + li.extended_amount;
    directCostSubtotal += li.extended_amount;
  }

  // Scope totals and names
  const selections = /** @type {ScopeSelection[]} */ (allSelections).filter(
    (s) => s.projectId === projectId && s.active,
  );
  /** @type {Record<string, number>} */
  const scopeTotals = {};
  /** @type {Record<string, string>} */
  const scopeNames = {};
  for (const sel of selections) {
    const scopeDef = allScopeDefs.find((sd) => sd.id === sel.scopeDefinitionId);
    const name = scopeDef ? scopeDef.name : sel.scopeDefinitionId;
    scopeNames[sel.id] = name;
    const total = projectItems
      .filter((li) => li.scopeSelectionId === sel.id)
      .reduce((sum, li) => sum + li.extended_amount, 0);
    scopeTotals[sel.id] = total;
  }

  // Overhead/profit rates
  const rates = /** @type {OverheadProfitRates[]} */ (allRates).find(
    (r) => r.projectId === projectId,
  ) || null;
  const overheadRate = rates?.overhead_rate || 0;
  const profitRate = rates?.profit_rate || 0;
  const contingencyRate = rates?.contingency_rate || 0;

  const overheadAmount = directCostSubtotal * (overheadRate / 100);
  const subtotalWithOverhead = directCostSubtotal + overheadAmount;
  const profitAmount = subtotalWithOverhead * (profitRate / 100);
  const subtotalWithProfit = subtotalWithOverhead + profitAmount;
  const contingencyAmount = contingencyRate > 0
    ? subtotalWithProfit * (contingencyRate / 100)
    : 0;
  const grandTotal = subtotalWithProfit + contingencyAmount;

  // Estimate version
  const projectEstimates = allEstimates.filter((e) => e.projectId === projectId);
  const latestEstimate = projectEstimates.sort((a, b) =>
    (b.createdAt || '').localeCompare(a.createdAt || ''),
  )[0];
  const estimateVersion = latestEstimate ? latestEstimate.version || 'v0.1' : 'v0.1';

  // Recalculation status — check activeCalculations for needsRecalculation flag
  const projectCalcs = allActiveCalcs.filter((c) => c.projectId === projectId);
  const hasRecalcPending = projectCalcs.some((c) => c.needsRecalculation === true);

  // All stages complete check
  const projectCompletions = allCompletions.filter((c) => c.projectId === projectId);
  // Simple heuristic: check if required non-scope stages are complete
  const requiredStages = ['scope-definition', 'overhead-profit'];
  const completedCodes = new Set(projectCompletions.filter((c) => c.completed).map((c) => c.stageCode));
  const allStagesComplete = requiredStages.every((s) => completedCodes.has(s))
    && selections.length > 0
    && projectItems.length > 0;

  const elapsed = performance.now() - startTime;
  if (elapsed > 200) {
    // eslint-disable-next-line no-console
    console.warn(`Dashboard data load took ${elapsed.toFixed(0)}ms (target: <200ms)`);
  }

  return {
    categoryTotals,
    scopeTotals,
    scopeNames,
    directCostSubtotal,
    overheadAmount,
    profitAmount,
    contingencyAmount,
    grandTotal,
    overheadRate,
    profitRate,
    contingencyRate,
    projectItems,
    estimateVersion,
    hasRecalcPending,
    allStagesComplete,
  };
}

// ===== Summary Cards =====

/**
 * Append a summary card to the cards container.
 * @param {HTMLElement} parent
 * @param {string} label
 * @param {number} amount
 * @param {string} key
 * @param {() => void} rerender
 */
function appendSummaryCard(parent, label, amount, key, rerender) {
  const isOpen = openDrilldown === key;
  const card = el('div', {
    className: `db-card db-card--${key}${isOpen ? ' db-card--active' : ''}`,
  },
    el('div', { className: 'db-card__label' }, label),
    el('button', {
      className: 'db-card__value',
      title: `Click to drill down into ${label} details`,
      onClick: () => {
        openDrilldown = openDrilldown === key ? null : key;
        rerender();
      },
    }, formatCurrency(amount)),
  );
  parent.appendChild(card);
}

// ===== Drilldown Panel =====

/**
 * Build drill-down panel for a given key.
 * @param {DashboardData} data
 * @param {string} key
 * @returns {HTMLElement|null}
 */
function buildDrilldownPanel(data, key) {
  const panel = el('div', { className: 'db-drilldown' });

  if (key === 'overhead') {
    panel.appendChild(el('h3', { className: 'db-drilldown__title' }, 'Overhead Breakdown'));
    panel.appendChild(
      el('div', { className: 'db-drilldown__expl' },
        el('p', {},
          `Overhead = Direct Costs \u00d7 Overhead Rate = ${formatCurrency(data.directCostSubtotal)} \u00d7 ${formatNumber(data.overheadRate, 1)}% = ${formatCurrency(data.overheadAmount)}`,
        ),
      ),
    );
    return panel;
  }

  if (key === 'profit') {
    const base = data.directCostSubtotal + data.overheadAmount;
    panel.appendChild(el('h3', { className: 'db-drilldown__title' }, 'Profit Breakdown'));
    panel.appendChild(
      el('div', { className: 'db-drilldown__expl' },
        el('p', {},
          `Profit = (Direct Costs + Overhead) \u00d7 Profit Rate = ${formatCurrency(base)} \u00d7 ${formatNumber(data.profitRate, 1)}% = ${formatCurrency(data.profitAmount)}`,
        ),
      ),
    );
    return panel;
  }

  if (key === 'grand-total') {
    panel.appendChild(el('h3', { className: 'db-drilldown__title' }, 'Grand Total Breakdown'));
    const parts = [`Direct Costs: ${formatCurrency(data.directCostSubtotal)}`];
    if (data.overheadRate > 0) parts.push(`Overhead (${formatNumber(data.overheadRate, 1)}%): ${formatCurrency(data.overheadAmount)}`);
    if (data.profitRate > 0) parts.push(`Profit (${formatNumber(data.profitRate, 1)}%): ${formatCurrency(data.profitAmount)}`);
    if (data.contingencyRate > 0) parts.push(`Contingency (${formatNumber(data.contingencyRate, 1)}%): ${formatCurrency(data.contingencyAmount)}`);
    panel.appendChild(
      el('div', { className: 'db-drilldown__expl' },
        el('p', {}, parts.join(' + ') + ` = ${formatCurrency(data.grandTotal)}`),
      ),
    );
    return panel;
  }

  // Category drilldown — show line items for the category
  /** @type {Record<string, string>} */
  const categoryMap = {
    'material': 'Material',
    'labor': 'Labor',
    'equipment': 'Equipment',
    'subcontractor': 'Subcontractor',
  };
  const catName = categoryMap[key];
  if (!catName) return null;

  const items = data.projectItems.filter(
    (li) => normalizeCostCategory(li.item_type) === catName,
  );

  panel.appendChild(
    el('h3', { className: 'db-drilldown__title' }, `${catName} Line Items (${items.length})`),
  );

  if (items.length === 0) {
    panel.appendChild(el('p', { className: 'db-drilldown__empty' }, `No ${catName.toLowerCase()} line items.`));
    return panel;
  }

  // Summary table
  const table = el('table', { className: 'db-drilldown__table' });
  table.appendChild(
    el('thead', {},
      el('tr', {},
        el('th', {}, 'Item'),
        el('th', {}, 'Cost Code'),
        el('th', { className: 'db-drilldown__num' }, 'Quantity'),
        el('th', { className: 'db-drilldown__num' }, 'Unit Rate'),
        el('th', { className: 'db-drilldown__num' }, 'Amount'),
      ),
    ),
  );

  const tbody = el('tbody', {});
  // Show up to 50 items, sorted by amount descending
  const sorted = [...items].sort((a, b) => b.extended_amount - a.extended_amount);
  const display = sorted.slice(0, 50);

  for (const li of display) {
    const explJson = li.explanation_json || {};
    const qtyExpl = explJson.quantity || '';
    const rateExpl = explJson.unit_rate || '';
    const amtExpl = explJson.extended_amount || '';

    tbody.appendChild(
      el('tr', {},
        el('td', {}, li.item_name || li.description || '—'),
        el('td', {}, li.cost_code || '—'),
        el('td', { className: 'db-drilldown__num', title: qtyExpl }, formatNumber(li.quantity, 2)),
        el('td', { className: 'db-drilldown__num', title: rateExpl }, formatCurrency(li.unit_rate)),
        el('td', { className: 'db-drilldown__num', title: amtExpl }, formatCurrency(li.extended_amount)),
      ),
    );
  }

  if (items.length > 50) {
    tbody.appendChild(
      el('tr', { className: 'db-drilldown__more' },
        el('td', { colspan: '5' }, `... and ${items.length - 50} more items`),
      ),
    );
  }

  // Total row
  const catTotal = items.reduce((sum, li) => sum + li.extended_amount, 0);
  tbody.appendChild(
    el('tr', { className: 'db-drilldown__total' },
      el('td', { colspan: '4' }, el('strong', {}, 'Total')),
      el('td', { className: 'db-drilldown__num' }, el('strong', {}, formatCurrency(catTotal))),
    ),
  );

  table.appendChild(tbody);
  panel.appendChild(table);
  return panel;
}

// ===== Category Chart =====

/**
 * Build a horizontal bar chart showing cost distribution by category.
 * @param {DashboardData} data
 * @returns {HTMLElement}
 */
function buildCategoryChart(data) {
  const section = el('div', { className: 'db-chart-section' },
    el('h3', { className: 'db-chart-section__title' }, 'Cost Breakdown by Category'),
  );

  const categories = Object.keys(data.categoryTotals).sort();
  if (categories.length === 0) {
    section.appendChild(el('p', { className: 'db-chart-section__empty' }, 'No cost data available.'));
    return section;
  }

  const total = data.directCostSubtotal || 1;
  const chart = el('div', { className: 'db-bar-chart' });

  // Stacked bar
  const bar = el('div', { className: 'db-bar-chart__bar' });
  for (const cat of categories) {
    const amount = data.categoryTotals[cat];
    const pct = (amount / total) * 100;
    if (pct < 0.5) continue;
    bar.appendChild(
      el('div', {
        className: `db-bar-chart__segment db-bar-chart__segment--${cat.toLowerCase()}`,
        style: { width: `${pct}%` },
        title: `${cat}: ${formatCurrency(amount)} (${formatNumber(pct, 1)}%)`,
      }),
    );
  }
  chart.appendChild(bar);

  // Legend
  const legend = el('div', { className: 'db-bar-chart__legend' });
  for (const cat of categories) {
    const amount = data.categoryTotals[cat];
    const pct = (amount / total) * 100;
    legend.appendChild(
      el('div', { className: 'db-bar-chart__legend-item' },
        el('span', { className: `db-bar-chart__swatch db-bar-chart__swatch--${cat.toLowerCase()}` }),
        el('span', {}, `${cat}: ${formatCurrency(amount)} (${formatNumber(pct, 1)}%)`),
      ),
    );
  }
  chart.appendChild(legend);
  section.appendChild(chart);
  return section;
}

// ===== Scope Chart =====

/**
 * Build a horizontal bar chart showing cost per scope.
 * @param {DashboardData} data
 * @returns {HTMLElement}
 */
function buildScopeChart(data) {
  const section = el('div', { className: 'db-chart-section' },
    el('h3', { className: 'db-chart-section__title' }, 'Cost Breakdown by Scope'),
  );

  const scopeIds = Object.keys(data.scopeTotals);
  if (scopeIds.length === 0) {
    section.appendChild(el('p', { className: 'db-chart-section__empty' }, 'No scope data available.'));
    return section;
  }

  const maxAmount = Math.max(...Object.values(data.scopeTotals), 1);
  const chart = el('div', { className: 'db-scope-chart' });

  // Sort scopes by amount descending
  const sorted = [...scopeIds].sort((a, b) => (data.scopeTotals[b] || 0) - (data.scopeTotals[a] || 0));

  for (const scopeId of sorted) {
    const amount = data.scopeTotals[scopeId] || 0;
    const name = data.scopeNames[scopeId] || scopeId;
    const pct = (amount / maxAmount) * 100;

    chart.appendChild(
      el('div', { className: 'db-scope-chart__row' },
        el('div', { className: 'db-scope-chart__label' }, name),
        el('div', { className: 'db-scope-chart__bar-wrap' },
          el('div', {
            className: 'db-scope-chart__bar',
            style: { width: `${Math.max(pct, 2)}%` },
          }),
          el('span', { className: 'db-scope-chart__amount' }, formatCurrency(amount)),
        ),
      ),
    );
  }

  section.appendChild(chart);
  return section;
}

// ===== Helpers =====

/**
 * Normalize item_type to display cost category.
 * @param {string} itemType
 * @returns {string}
 */
export function normalizeCostCategory(itemType) {
  const lower = (itemType || '').toLowerCase();
  if (lower === 'material') return 'Material';
  if (lower === 'labor') return 'Labor';
  if (lower === 'equipment') return 'Equipment';
  if (lower === 'subcontractor' || lower === 'sub') return 'Subcontractor';
  if (lower === 'travel') return 'Travel';
  if (lower === 'overhead' || lower === 'oh') return 'Overhead';
  return itemType || 'Other';
}
