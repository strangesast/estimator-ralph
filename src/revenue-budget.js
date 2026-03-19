/**
 * Revenue Budget — proportional revenue allocation with gross profit analysis.
 *
 * Revenue is allocated proportionally: line_revenue = line_cost × (scope_price / scope_total_cost).
 * Estimators enter proposed_price per scope; GP% is derived from cost/revenue, not an input.
 */

import { el, pageHeader, emptyState, formatCurrency, formatNumber } from './ui.js';
import {
  STORES,
  getRecord,
  getAllRecords,
  putRecord,
} from './db.js';

// ===== Types =====

/**
 * @typedef {import('./cost-budget.js').StoredLineItem} StoredLineItem
 * @typedef {import('./projects.js').ScopeSelection} ScopeSelection
 */

/**
 * @typedef {Object} RevenuePricing
 * @property {string} id
 * @property {string} projectId
 * @property {string} scopeSelectionId
 * @property {number} proposed_price
 * @property {string} [createdAt]
 * @property {string} [updatedAt]
 */

/**
 * @typedef {Object} ScopeRevenueLine
 * @property {string} scopeSelectionId
 * @property {string} scopeName
 * @property {string} cost_category
 * @property {number} cost_amount
 * @property {number} revenue_amount
 * @property {number} gross_profit
 * @property {number} gp_percent
 */

// ===== Module State =====

/** @type {string|null} Currently open explanation key */
let openExplanation = null;

// ===== Main Render =====

/**
 * Render the revenue budget view at #/project/{id}/revenue-budget.
 * @param {HTMLElement} container
 * @param {string} projectId
 */
export async function renderRevenueBudget(container, projectId) {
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
    el('span', { className: 'proj-breadcrumb__current' }, 'Revenue Budget'),
  );
  container.appendChild(breadcrumb);

  container.appendChild(
    pageHeader(
      'Revenue Budget',
      'Allocate revenue proportionally across scopes based on cost. Enter a proposed price per scope to see gross profit analysis.',
    ),
  );

  // Load data
  const allLineItems = /** @type {StoredLineItem[]} */ (await getAllRecords(STORES.lineItems));
  const projectItems = allLineItems.filter((li) => li.projectId === projectId);

  if (projectItems.length === 0) {
    container.appendChild(
      emptyState(
        'No cost data yet',
        'Complete scope configuration and calculations to generate cost data before setting revenue targets.',
      ),
    );
    return;
  }

  // Load scope selections and scope definitions for names
  const allScopeSelections = /** @type {ScopeSelection[]} */ (await getAllRecords(STORES.scopeSelections));
  const projectScopes = allScopeSelections.filter((ss) => ss.projectId === projectId && ss.active);

  const allScopeDefs = await getAllRecords(STORES.scopeDefinitions);
  /** @type {Record<string, string>} */
  const scopeDefNames = {};
  for (const sd of allScopeDefs) {
    scopeDefNames[sd.id] = sd.name || sd.code || sd.id;
  }

  // Build scope name map
  /** @type {Record<string, string>} */
  const scopeNames = {};
  for (const ss of projectScopes) {
    scopeNames[ss.id] = scopeDefNames[ss.scopeDefinitionId] || ss.scopeDefinitionId;
  }

  // Group line items by scope
  /** @type {Record<string, StoredLineItem[]>} */
  const itemsByScope = {};
  for (const li of projectItems) {
    const sid = li.scopeSelectionId;
    if (!itemsByScope[sid]) itemsByScope[sid] = [];
    itemsByScope[sid].push(li);
  }

  // Compute total cost per scope
  /** @type {Record<string, number>} */
  const scopeTotalCost = {};
  for (const [sid, items] of Object.entries(itemsByScope)) {
    scopeTotalCost[sid] = items.reduce((sum, li) => sum + li.extended_amount, 0);
  }

  // Load existing revenue pricing
  const allPricing = /** @type {RevenuePricing[]} */ (await getAllRecords(STORES.revenuePricing));
  /** @type {Record<string, RevenuePricing>} */
  const pricingByScope = {};
  for (const rp of allPricing) {
    if (rp.projectId === projectId) {
      pricingByScope[rp.scopeSelectionId] = rp;
    }
  }

  // Content container for re-renders
  const contentEl = el('div', { className: 'rb-content' });
  container.appendChild(contentEl);

  /**
   * Save pricing for a scope and re-render.
   * @param {string} scopeSelectionId
   * @param {number} price
   */
  async function saveScopePricing(scopeSelectionId, price) {
    const existing = pricingByScope[scopeSelectionId];
    /** @type {RevenuePricing} */
    const record = existing
      ? { ...existing, proposed_price: price }
      : { id: '', projectId, scopeSelectionId, proposed_price: price };
    const saved = /** @type {RevenuePricing} */ (await putRecord(STORES.revenuePricing, record));
    pricingByScope[scopeSelectionId] = saved;
    renderContent();
  }

  /**
   * Distribute a total price proportionally across scopes by cost share.
   * @param {number} totalPrice
   */
  async function distributeTotalPrice(totalPrice) {
    const grandCost = Object.values(scopeTotalCost).reduce((a, b) => a + b, 0);
    if (grandCost <= 0) return;
    for (const sid of Object.keys(itemsByScope)) {
      const share = scopeTotalCost[sid] / grandCost;
      const price = totalPrice * share;
      const existing = pricingByScope[sid];
      /** @type {RevenuePricing} */
      const record = existing
        ? { ...existing, proposed_price: price }
        : { id: '', projectId, scopeSelectionId: sid, proposed_price: price };
      const saved = /** @type {RevenuePricing} */ (await putRecord(STORES.revenuePricing, record));
      pricingByScope[sid] = saved;
    }
    renderContent();
  }

  /** Render the revenue budget table and summary */
  function renderContent() {
    contentEl.innerHTML = '';

    // Compute revenue lines
    const revenueLines = buildRevenueLines(itemsByScope, scopeNames, scopeTotalCost, pricingByScope);

    // Compute totals
    let totalCost = 0;
    let totalRevenue = 0;
    for (const rl of revenueLines) {
      totalCost += rl.cost_amount;
      totalRevenue += rl.revenue_amount;
    }
    const totalGP = totalRevenue - totalCost;
    const totalGPPct = totalRevenue > 0 ? (totalGP / totalRevenue) * 100 : 0;

    // Pricing input section
    const pricingSection = el('div', { className: 'rb-pricing' },
      el('h3', { className: 'rb-pricing__title' }, 'Scope Pricing'),
      el('p', { className: 'rb-pricing__desc' },
        'Enter a proposed price per scope, or set a total project price to distribute by cost share.',
      ),
    );

    // Total price input
    const totalPriceRow = el('div', { className: 'rb-pricing__total-row' },
      el('label', { className: 'rb-pricing__label' }, 'Total Project Price:'),
      el('input', {
        type: 'number',
        className: 'rb-pricing__input rb-pricing__input--total',
        placeholder: 'Enter total price...',
        step: '0.01',
        min: '0',
        value: totalRevenue > 0 ? totalRevenue.toFixed(2) : '',
      }),
      el('button', {
        className: 'btn btn--primary btn--sm',
        onClick: (/** @type {MouseEvent} */ e) => {
          const btn = /** @type {HTMLElement} */ (e.target);
          const row = /** @type {HTMLElement} */ (btn.parentElement);
          const input = /** @type {HTMLInputElement} */ (row.querySelector('.rb-pricing__input--total'));
          const val = parseFloat(input.value);
          if (!isNaN(val) && val >= 0) {
            distributeTotalPrice(val);
          }
        },
      }, 'Distribute'),
    );
    pricingSection.appendChild(totalPriceRow);

    // Per-scope price inputs
    const scopeGrid = el('div', { className: 'rb-pricing__grid' });
    const sortedScopes = Object.keys(itemsByScope).sort((a, b) =>
      (scopeNames[a] || a).localeCompare(scopeNames[b] || b),
    );

    for (const sid of sortedScopes) {
      const cost = scopeTotalCost[sid] || 0;
      const currentPrice = pricingByScope[sid]?.proposed_price || 0;
      const gp = currentPrice - cost;
      const gpPct = currentPrice > 0 ? (gp / currentPrice) * 100 : 0;

      const scopeRow = el('div', { className: 'rb-pricing__scope-row' },
        el('div', { className: 'rb-pricing__scope-info' },
          el('span', { className: 'rb-pricing__scope-name' }, scopeNames[sid] || sid),
          el('span', { className: 'rb-pricing__scope-cost' }, `Cost: ${formatCurrency(cost)}`),
        ),
        el('div', { className: 'rb-pricing__scope-input-group' },
          el('label', { className: 'rb-pricing__label--sm' }, 'Price:'),
          el('input', {
            type: 'number',
            className: 'rb-pricing__input',
            step: '0.01',
            min: '0',
            value: currentPrice > 0 ? currentPrice.toFixed(2) : '',
            placeholder: 'Proposed price...',
            dataset: { scopeId: sid },
            onBlur: (/** @type {FocusEvent} */ e) => {
              const input = /** @type {HTMLInputElement} */ (e.target);
              const val = parseFloat(input.value);
              if (!isNaN(val) && val >= 0) {
                saveScopePricing(sid, val);
              }
            },
            onKeydown: (/** @type {KeyboardEvent} */ e) => {
              if (e.key === 'Enter') {
                const input = /** @type {HTMLInputElement} */ (e.target);
                const val = parseFloat(input.value);
                if (!isNaN(val) && val >= 0) {
                  saveScopePricing(sid, val);
                }
              }
            },
          }),
          el('span', {
            className: `rb-pricing__gp-badge${gp >= 0 ? ' rb-pricing__gp-badge--positive' : ' rb-pricing__gp-badge--negative'}`,
          }, currentPrice > 0 ? `GP: ${formatNumber(gpPct, 1)}%` : 'No price set'),
        ),
      );
      scopeGrid.appendChild(scopeRow);
    }
    pricingSection.appendChild(scopeGrid);
    contentEl.appendChild(pricingSection);

    // Summary bar
    const summaryBar = el('div', { className: 'rb-summary-bar' },
      el('div', { className: 'rb-summary-bar__item' },
        el('span', { className: 'rb-summary-bar__label' }, 'Total Cost'),
        el('span', { className: 'rb-summary-bar__value' }, formatCurrency(totalCost)),
      ),
      el('div', { className: 'rb-summary-bar__item' },
        el('span', { className: 'rb-summary-bar__label' }, 'Total Revenue'),
        el('span', { className: 'rb-summary-bar__value' }, formatCurrency(totalRevenue)),
      ),
      el('div', { className: 'rb-summary-bar__item' },
        el('span', { className: 'rb-summary-bar__label' }, 'Gross Profit'),
        el('span', {
          className: `rb-summary-bar__value${totalGP >= 0 ? ' rb-summary-bar__value--positive' : ' rb-summary-bar__value--negative'}`,
        }, formatCurrency(totalGP)),
      ),
      el('div', { className: 'rb-summary-bar__item' },
        el('span', { className: 'rb-summary-bar__label' }, 'GP%'),
        el('span', {
          className: `rb-summary-bar__value${totalGP >= 0 ? ' rb-summary-bar__value--positive' : ' rb-summary-bar__value--negative'}`,
        }, formatNumber(totalGPPct, 1) + '%'),
      ),
    );
    contentEl.appendChild(summaryBar);

    // Revenue allocation table
    if (revenueLines.length > 0 && totalRevenue > 0) {
      const table = el('table', { className: 'rb-table' });
      const thead = el('thead', {},
        el('tr', {},
          el('th', {}, 'Scope'),
          el('th', {}, 'Cost Category'),
          el('th', { className: 'rb-table__num' }, 'Cost Amount'),
          el('th', { className: 'rb-table__num' }, 'Revenue Amount'),
          el('th', { className: 'rb-table__num' }, 'Gross Profit'),
          el('th', { className: 'rb-table__num' }, 'GP%'),
        ),
      );
      table.appendChild(thead);

      const tbody = el('tbody', {});

      // Group by scope for section headers
      let currentScope = '';
      for (const rl of revenueLines) {
        if (rl.scopeName !== currentScope) {
          currentScope = rl.scopeName;
          const scopeCost = scopeTotalCost[rl.scopeSelectionId] || 0;
          const scopePrice = pricingByScope[rl.scopeSelectionId]?.proposed_price || 0;
          const scopeGP = scopePrice - scopeCost;
          const scopeGPPct = scopePrice > 0 ? (scopeGP / scopePrice) * 100 : 0;

          tbody.appendChild(
            el('tr', { className: 'rb-table__scope-header' },
              el('td', { colspan: '2' }, el('strong', {}, rl.scopeName)),
              el('td', { className: 'rb-table__num' }, formatCurrency(scopeCost)),
              el('td', { className: 'rb-table__num' }, formatCurrency(scopePrice)),
              el('td', { className: 'rb-table__num' }, formatCurrency(scopeGP)),
              el('td', { className: 'rb-table__num' }, formatNumber(scopeGPPct, 1) + '%'),
            ),
          );
        }

        const explKey = `${rl.scopeSelectionId}|${rl.cost_category}`;
        const isExplOpen = openExplanation === explKey;

        const row = el('tr', { className: 'rb-table__row' },
          el('td', {}),
          el('td', {}, el('span', { className: `chip chip--${rl.cost_category.toLowerCase()}` }, rl.cost_category)),
          el('td', { className: 'rb-table__num' }, formatCurrency(rl.cost_amount)),
          el('td', { className: 'rb-table__num' },
            el('button', {
              className: `rb-value-btn${isExplOpen ? ' rb-value-btn--active' : ''}`,
              title: 'Click to see revenue allocation explanation',
              onClick: () => {
                openExplanation = openExplanation === explKey ? null : explKey;
                renderContent();
              },
            }, formatCurrency(rl.revenue_amount)),
          ),
          el('td', { className: `rb-table__num${rl.gross_profit >= 0 ? '' : ' rb-table__num--negative'}` },
            formatCurrency(rl.gross_profit),
          ),
          el('td', { className: `rb-table__num${rl.gp_percent >= 0 ? '' : ' rb-table__num--negative'}` },
            formatNumber(rl.gp_percent, 1) + '%',
          ),
        );
        tbody.appendChild(row);

        // Explanation panel
        if (isExplOpen) {
          const scopePrice = pricingByScope[rl.scopeSelectionId]?.proposed_price || 0;
          const scopeCost = scopeTotalCost[rl.scopeSelectionId] || 0;
          tbody.appendChild(buildRevenueExplanationRow(rl, scopePrice, scopeCost));
        }
      }

      // Grand total row
      tbody.appendChild(
        el('tr', { className: 'rb-table__grand-total' },
          el('td', { colspan: '2' }, el('strong', {}, 'Grand Total')),
          el('td', { className: 'rb-table__num' }, el('strong', {}, formatCurrency(totalCost))),
          el('td', { className: 'rb-table__num' }, el('strong', {}, formatCurrency(totalRevenue))),
          el('td', { className: 'rb-table__num' }, el('strong', {}, formatCurrency(totalGP))),
          el('td', { className: 'rb-table__num' }, el('strong', {}, formatNumber(totalGPPct, 1) + '%')),
        ),
      );

      table.appendChild(tbody);
      contentEl.appendChild(table);
    }
  }

  renderContent();
}

// ===== Revenue Line Building =====

/**
 * Build revenue allocation lines grouped by scope + cost_category.
 * Revenue formula: line_revenue = line_cost × (scope_price / scope_total_cost)
 *
 * @param {Record<string, StoredLineItem[]>} itemsByScope
 * @param {Record<string, string>} scopeNames
 * @param {Record<string, number>} scopeTotalCost
 * @param {Record<string, RevenuePricing>} pricingByScope
 * @returns {ScopeRevenueLine[]}
 */
function buildRevenueLines(itemsByScope, scopeNames, scopeTotalCost, pricingByScope) {
  /** @type {ScopeRevenueLine[]} */
  const lines = [];

  const sortedScopes = Object.keys(itemsByScope).sort((a, b) =>
    (scopeNames[a] || a).localeCompare(scopeNames[b] || b),
  );

  for (const sid of sortedScopes) {
    const items = itemsByScope[sid];
    const scopeCost = scopeTotalCost[sid] || 0;
    const scopePrice = pricingByScope[sid]?.proposed_price || 0;
    const ratio = scopeCost > 0 ? scopePrice / scopeCost : 0;

    // Group by cost category within scope
    /** @type {Record<string, number>} */
    const catCosts = {};
    for (const li of items) {
      const cat = normalizeCostCategory(li.item_type);
      catCosts[cat] = (catCosts[cat] || 0) + li.extended_amount;
    }

    // Build lines sorted by category
    const sortedCats = Object.keys(catCosts).sort();
    for (const cat of sortedCats) {
      const costAmount = catCosts[cat];
      const revenueAmount = costAmount * ratio;
      const grossProfit = revenueAmount - costAmount;
      const gpPercent = revenueAmount > 0 ? (grossProfit / revenueAmount) * 100 : 0;

      lines.push({
        scopeSelectionId: sid,
        scopeName: scopeNames[sid] || sid,
        cost_category: cat,
        cost_amount: costAmount,
        revenue_amount: revenueAmount,
        gross_profit: grossProfit,
        gp_percent: gpPercent,
      });
    }
  }

  return lines;
}

// ===== Explanation Row =====

/**
 * Build an explanation row for a revenue allocation line.
 * @param {ScopeRevenueLine} rl
 * @param {number} scopePrice
 * @param {number} scopeCost
 * @returns {HTMLElement}
 */
function buildRevenueExplanationRow(rl, scopePrice, scopeCost) {
  const panelContent = el('div', { className: 'rb-expl' });

  panelContent.appendChild(
    el('div', { className: 'rb-expl__step' },
      el('span', { className: 'rb-expl__label' }, 'Formula: '),
      el('span', { className: 'rb-expl__value' },
        'Revenue = Cost Amount \u00d7 (Scope Price / Scope Total Cost)',
      ),
    ),
  );

  panelContent.appendChild(
    el('div', { className: 'rb-expl__step' },
      el('span', { className: 'rb-expl__label' }, 'Calculation: '),
      el('span', { className: 'rb-expl__value' },
        `Revenue for ${rl.scopeName} ${rl.cost_category} = ${formatCurrency(rl.cost_amount)} cost \u00d7 (${formatCurrency(scopePrice)} scope price / ${formatCurrency(scopeCost)} scope cost) = ${formatCurrency(rl.revenue_amount)}`,
      ),
    ),
  );

  panelContent.appendChild(
    el('div', { className: 'rb-expl__step' },
      el('span', { className: 'rb-expl__label' }, 'Gross Profit: '),
      el('span', { className: 'rb-expl__value' },
        `${formatCurrency(rl.revenue_amount)} revenue \u2212 ${formatCurrency(rl.cost_amount)} cost = ${formatCurrency(rl.gross_profit)} (${formatNumber(rl.gp_percent, 1)}%)`,
      ),
    ),
  );

  const td = el('td', { colspan: '6', className: 'rb-expl__cell' });
  td.appendChild(panelContent);
  return el('tr', { className: 'rb-table__expl-row' }, td);
}

// ===== Cost Category Normalization =====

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

// ===== Exports for testing =====
export { buildRevenueLines, normalizeCostCategory };
