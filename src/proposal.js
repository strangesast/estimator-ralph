/**
 * Proposal Generation — printable client-facing output.
 *
 * Generates a formatted proposal document from estimate data:
 * scope summaries, total price, payment terms, exclusions.
 * Content is configurable — estimator toggles which sections appear.
 * Print-friendly CSS hides nav and interactive controls.
 */

import { el, pageHeader, emptyState, formatCurrency } from './ui.js';
import {
  STORES,
  getRecord,
  getAllRecords,
} from './db.js';

// ===== Types =====

/**
 * @typedef {import('./cost-budget.js').StoredLineItem} StoredLineItem
 * @typedef {import('./projects.js').ScopeSelection} ScopeSelection
 * @typedef {import('./revenue-budget.js').RevenuePricing} RevenuePricing
 * @typedef {import('./overhead-profit.js').OverheadProfitRates} OverheadProfitRates
 */

/**
 * @typedef {Object} ProposalConfig
 * @property {boolean} showScopeSummaries
 * @property {boolean} showCostBreakdown
 * @property {boolean} showPaymentTerms
 * @property {boolean} showExclusions
 * @property {boolean} showNotes
 * @property {Set<string>} visibleScopes - scope selection IDs to include
 * @property {string} paymentTermsText
 * @property {string} exclusionsText
 * @property {string} notesText
 */

// ===== Module State =====

/** @type {ProposalConfig} */
let config = createDefaultConfig();

/** Create a fresh default config. @returns {ProposalConfig} */
function createDefaultConfig() {
  return {
    showScopeSummaries: true,
    showCostBreakdown: true,
    showPaymentTerms: true,
    showExclusions: true,
    showNotes: false,
    visibleScopes: new Set(),
    paymentTermsText: 'Net 30 days from date of invoice. Progress billing monthly.',
    exclusionsText: 'Permits and fees, testing and inspections, temporary facilities unless noted.',
    notesText: '',
  };
}

// ===== Main Render =====

/**
 * Render the proposal view at #/project/{id}/proposal.
 * @param {HTMLElement} container
 * @param {string} projectId
 */
export async function renderProposal(container, projectId) {
  container.innerHTML = '';
  config = createDefaultConfig();

  // Load project
  const project = /** @type {Record<string, any>} */ (await getRecord(STORES.projects, projectId));
  if (!project) {
    container.appendChild(emptyState('Project not found', 'The project could not be loaded.'));
    return;
  }

  // Breadcrumb (hidden when printing)
  const breadcrumb = el('div', { className: 'proj-breadcrumb' },
    el('a', { href: '#/projects', className: 'proj-breadcrumb__link' }, 'Projects'),
    el('span', { className: 'proj-breadcrumb__sep' }, ' / '),
    el('a', { href: `#/project/${projectId}/overview`, className: 'proj-breadcrumb__link' }, project.name),
    el('span', { className: 'proj-breadcrumb__sep' }, ' / '),
    el('span', { className: 'proj-breadcrumb__current' }, 'Proposal'),
  );
  container.appendChild(breadcrumb);

  container.appendChild(
    pageHeader(
      'Proposal',
      'Generate a printable client-facing proposal. Toggle sections below, then use your browser\'s print function (Ctrl+P / Cmd+P).',
    ),
  );

  // Load all data
  const allLineItems = /** @type {StoredLineItem[]} */ (await getAllRecords(STORES.lineItems));
  const projectItems = allLineItems.filter((li) => li.projectId === projectId);

  if (projectItems.length === 0) {
    container.appendChild(
      emptyState(
        'No estimate data yet',
        'Complete scope configuration and calculations before generating a proposal.',
      ),
    );
    return;
  }

  const allScopeSelections = /** @type {ScopeSelection[]} */ (await getAllRecords(STORES.scopeSelections));
  const projectScopes = allScopeSelections.filter((ss) => ss.projectId === projectId && ss.active);

  const allScopeDefs = await getAllRecords(STORES.scopeDefinitions);
  /** @type {Record<string, any>} */
  const scopeDefMap = {};
  for (const sd of allScopeDefs) {
    scopeDefMap[sd.id] = sd;
  }

  /** @type {Record<string, string>} */
  const scopeNames = {};
  for (const ss of projectScopes) {
    const def = scopeDefMap[ss.scopeDefinitionId];
    scopeNames[ss.id] = def ? (def.name || def.code || ss.id) : ss.scopeDefinitionId;
  }

  // Initialize visible scopes to all
  for (const ss of projectScopes) {
    config.visibleScopes.add(ss.id);
  }

  // Group line items by scope
  /** @type {Record<string, StoredLineItem[]>} */
  const itemsByScope = {};
  for (const li of projectItems) {
    const sid = li.scopeSelectionId;
    if (!itemsByScope[sid]) itemsByScope[sid] = [];
    itemsByScope[sid].push(li);
  }

  // Compute scope costs
  /** @type {Record<string, number>} */
  const scopeTotalCost = {};
  for (const [sid, items] of Object.entries(itemsByScope)) {
    scopeTotalCost[sid] = items.reduce((sum, li) => sum + li.extended_amount, 0);
  }

  // Load revenue pricing
  const allPricing = /** @type {RevenuePricing[]} */ (await getAllRecords(STORES.revenuePricing));
  /** @type {Record<string, RevenuePricing>} */
  const pricingByScope = {};
  for (const rp of allPricing) {
    if (rp.projectId === projectId) {
      pricingByScope[rp.scopeSelectionId] = rp;
    }
  }

  // Load overhead/profit rates
  const allRates = /** @type {OverheadProfitRates[]} */ (await getAllRecords(STORES.overheadProfitRates));
  const opRates = allRates.find((r) => r.projectId === projectId) || null;

  // Controls (hidden when printing)
  const controlsPanel = buildControlsPanel(projectScopes, scopeNames);
  container.appendChild(controlsPanel);

  // Print button (hidden when printing)
  const printBar = el('div', { className: 'prop-print-bar' },
    el('button', {
      className: 'btn btn--primary',
      onClick: () => window.print(),
    }, 'Print Proposal'),
  );
  container.appendChild(printBar);

  // Proposal document container
  const proposalDoc = el('div', { className: 'prop-document' });
  container.appendChild(proposalDoc);

  /** Render the proposal document content */
  function renderDocument() {
    proposalDoc.innerHTML = '';

    // Header
    proposalDoc.appendChild(buildProposalHeader(project));

    // Scope summaries
    if (config.showScopeSummaries) {
      proposalDoc.appendChild(
        buildScopeSummaries(projectScopes, scopeNames, scopeDefMap, itemsByScope, scopeTotalCost, pricingByScope),
      );
    }

    // Cost breakdown
    if (config.showCostBreakdown) {
      proposalDoc.appendChild(
        buildCostBreakdown(projectScopes, scopeNames, itemsByScope, scopeTotalCost, pricingByScope, opRates),
      );
    }

    // Payment terms
    if (config.showPaymentTerms) {
      proposalDoc.appendChild(buildTextSection('Payment Terms', config.paymentTermsText));
    }

    // Exclusions
    if (config.showExclusions) {
      proposalDoc.appendChild(buildTextSection('Exclusions', config.exclusionsText));
    }

    // Notes
    if (config.showNotes && config.notesText.trim()) {
      proposalDoc.appendChild(buildTextSection('Notes', config.notesText));
    }

    // Signature block
    proposalDoc.appendChild(buildSignatureBlock(project));
  }

  /**
   * Build controls panel for toggling proposal sections.
   * @param {ScopeSelection[]} scopes
   * @param {Record<string, string>} names
   * @returns {HTMLElement}
   */
  function buildControlsPanel(scopes, names) {
    const panel = el('div', { className: 'prop-controls' },
      el('h3', { className: 'prop-controls__title' }, 'Proposal Settings'),
    );

    // Section toggles
    const toggles = el('div', { className: 'prop-controls__toggles' },
      el('span', { className: 'prop-controls__heading' }, 'Sections:'),
    );

    const sectionToggles = [
      { key: 'showScopeSummaries', label: 'Scope Summaries' },
      { key: 'showCostBreakdown', label: 'Cost Breakdown' },
      { key: 'showPaymentTerms', label: 'Payment Terms' },
      { key: 'showExclusions', label: 'Exclusions' },
      { key: 'showNotes', label: 'Notes' },
    ];

    for (const toggle of sectionToggles) {
      const key = /** @type {keyof ProposalConfig} */ (toggle.key);
      const checkbox = el('input', {
        type: 'checkbox',
        checked: config[key] ? 'checked' : undefined,
        onChange: () => {
          // @ts-ignore - dynamic key assignment
          config[key] = !config[key];
          renderDocument();
        },
      });
      if (config[key]) {
        /** @type {HTMLInputElement} */ (checkbox).checked = true;
      }
      toggles.appendChild(
        el('label', { className: 'prop-controls__toggle' },
          checkbox,
          el('span', {}, ` ${toggle.label}`),
        ),
      );
    }
    panel.appendChild(toggles);

    // Scope visibility
    if (scopes.length > 0) {
      const scopeSection = el('div', { className: 'prop-controls__toggles' },
        el('span', { className: 'prop-controls__heading' }, 'Scopes:'),
      );

      for (const ss of scopes) {
        const scopeName = names[ss.id] || ss.id;
        const cb = el('input', {
          type: 'checkbox',
          checked: 'checked',
          onChange: () => {
            if (config.visibleScopes.has(ss.id)) {
              config.visibleScopes.delete(ss.id);
            } else {
              config.visibleScopes.add(ss.id);
            }
            renderDocument();
          },
        });
        scopeSection.appendChild(
          el('label', { className: 'prop-controls__toggle' },
            cb,
            el('span', {}, ` ${scopeName}`),
          ),
        );
      }
      panel.appendChild(scopeSection);
    }

    // Editable text fields
    const textFields = el('div', { className: 'prop-controls__text-fields' });

    textFields.appendChild(buildTextInput('Payment Terms', config.paymentTermsText, (val) => {
      config.paymentTermsText = val;
      renderDocument();
    }));

    textFields.appendChild(buildTextInput('Exclusions', config.exclusionsText, (val) => {
      config.exclusionsText = val;
      renderDocument();
    }));

    textFields.appendChild(buildTextInput('Notes', config.notesText, (val) => {
      config.notesText = val;
      renderDocument();
    }));

    panel.appendChild(textFields);

    return panel;
  }

  renderDocument();
}

// ===== Builder Functions =====

/**
 * Build a text input field for the controls panel.
 * @param {string} label
 * @param {string} value
 * @param {(val: string) => void} onChange
 * @returns {HTMLElement}
 */
function buildTextInput(label, value, onChange) {
  const textarea = el('textarea', {
    className: 'prop-controls__textarea',
    rows: '3',
    placeholder: `Enter ${label.toLowerCase()}...`,
  });
  /** @type {HTMLTextAreaElement} */ (textarea).value = value;
  textarea.addEventListener('blur', () => {
    onChange(/** @type {HTMLTextAreaElement} */ (textarea).value);
  });

  return el('div', { className: 'prop-controls__field' },
    el('label', { className: 'prop-controls__label' }, label),
    textarea,
  );
}

/**
 * Build the proposal header with project info.
 * @param {Record<string, any>} project
 * @returns {HTMLElement}
 */
function buildProposalHeader(project) {
  const header = el('div', { className: 'prop-header' },
    el('h1', { className: 'prop-header__title' }, 'PROPOSAL'),
    el('div', { className: 'prop-header__meta' },
      el('div', { className: 'prop-header__row' },
        el('span', { className: 'prop-header__label' }, 'Project:'),
        el('span', { className: 'prop-header__value' }, project.name || ''),
      ),
      el('div', { className: 'prop-header__row' },
        el('span', { className: 'prop-header__label' }, 'Company:'),
        el('span', { className: 'prop-header__value' }, project.company || ''),
      ),
      el('div', { className: 'prop-header__row' },
        el('span', { className: 'prop-header__label' }, 'Estimator:'),
        el('span', { className: 'prop-header__value' }, project.estimator || ''),
      ),
      el('div', { className: 'prop-header__row' },
        el('span', { className: 'prop-header__label' }, 'Date:'),
        el('span', { className: 'prop-header__value' }, formatProposalDate(project.bid_date)),
      ),
    ),
  );

  if (project.address) {
    const metaEl = header.querySelector('.prop-header__meta');
    if (metaEl) {
      metaEl.appendChild(
        el('div', { className: 'prop-header__row' },
          el('span', { className: 'prop-header__label' }, 'Location:'),
          el('span', { className: 'prop-header__value' }, project.address),
        ),
      );
    }
  }

  return header;
}

/**
 * Build scope summaries section.
 * @param {ScopeSelection[]} scopes
 * @param {Record<string, string>} scopeNames
 * @param {Record<string, any>} scopeDefMap
 * @param {Record<string, StoredLineItem[]>} itemsByScope
 * @param {Record<string, number>} scopeTotalCost
 * @param {Record<string, RevenuePricing>} pricingByScope
 * @returns {HTMLElement}
 */
function buildScopeSummaries(scopes, scopeNames, scopeDefMap, itemsByScope, scopeTotalCost, pricingByScope) {
  const section = el('div', { className: 'prop-section' },
    el('h2', { className: 'prop-section__title' }, 'Scope of Work'),
  );

  const sortedScopes = scopes
    .filter((ss) => config.visibleScopes.has(ss.id))
    .sort((a, b) => (scopeNames[a.id] || '').localeCompare(scopeNames[b.id] || ''));

  if (sortedScopes.length === 0) {
    section.appendChild(el('p', { className: 'prop-section__empty' }, 'No scopes selected.'));
    return section;
  }

  for (const ss of sortedScopes) {
    const name = scopeNames[ss.id] || ss.id;
    const def = scopeDefMap[ss.scopeDefinitionId];
    const description = def?.description || '';
    const price = pricingByScope[ss.id]?.proposed_price || scopeTotalCost[ss.id] || 0;

    const items = itemsByScope[ss.id] || [];
    // Group by cost category
    /** @type {Record<string, number>} */
    const catTotals = {};
    for (const li of items) {
      const cat = normalizeCostCategory(li.item_type);
      catTotals[cat] = (catTotals[cat] || 0) + li.extended_amount;
    }

    const scopeCard = el('div', { className: 'prop-scope' },
      el('div', { className: 'prop-scope__header' },
        el('h3', { className: 'prop-scope__name' }, name),
        el('span', { className: 'prop-scope__price' }, formatCurrency(price)),
      ),
    );

    if (description) {
      scopeCard.appendChild(el('p', { className: 'prop-scope__desc' }, description));
    }

    // Category breakdown
    const cats = Object.entries(catTotals).sort((a, b) => a[0].localeCompare(b[0]));
    if (cats.length > 0) {
      const catList = el('ul', { className: 'prop-scope__categories' });
      for (const [cat, amount] of cats) {
        catList.appendChild(
          el('li', { className: 'prop-scope__cat-item' },
            el('span', { className: 'prop-scope__cat-name' }, cat),
            el('span', { className: 'prop-scope__cat-amount' }, formatCurrency(amount)),
          ),
        );
      }
      scopeCard.appendChild(catList);
    }

    section.appendChild(scopeCard);
  }

  return section;
}

/**
 * Build cost breakdown section with totals table.
 * @param {ScopeSelection[]} scopes
 * @param {Record<string, string>} scopeNames
 * @param {Record<string, StoredLineItem[]>} itemsByScope
 * @param {Record<string, number>} scopeTotalCost
 * @param {Record<string, RevenuePricing>} pricingByScope
 * @param {OverheadProfitRates|null} opRates
 * @returns {HTMLElement}
 */
function buildCostBreakdown(scopes, scopeNames, itemsByScope, scopeTotalCost, pricingByScope, opRates) {
  const section = el('div', { className: 'prop-section' },
    el('h2', { className: 'prop-section__title' }, 'Price Summary'),
  );

  const table = el('table', { className: 'prop-table' });
  const thead = el('thead', {},
    el('tr', {},
      el('th', { className: 'prop-table__th' }, 'Scope'),
      el('th', { className: 'prop-table__th prop-table__num' }, 'Amount'),
    ),
  );
  table.appendChild(thead);

  const tbody = el('tbody', {});
  let directTotal = 0;
  let revenueTotal = 0;

  const sortedScopes = scopes
    .filter((ss) => config.visibleScopes.has(ss.id))
    .sort((a, b) => (scopeNames[a.id] || '').localeCompare(scopeNames[b.id] || ''));

  for (const ss of sortedScopes) {
    const cost = scopeTotalCost[ss.id] || 0;
    const price = pricingByScope[ss.id]?.proposed_price || cost;
    directTotal += cost;
    revenueTotal += price;

    tbody.appendChild(
      el('tr', {},
        el('td', { className: 'prop-table__td' }, scopeNames[ss.id] || ss.id),
        el('td', { className: 'prop-table__td prop-table__num' }, formatCurrency(price)),
      ),
    );
  }

  // Direct subtotal row
  tbody.appendChild(
    el('tr', { className: 'prop-table__subtotal' },
      el('td', { className: 'prop-table__td' }, el('strong', {}, 'Direct Cost Subtotal')),
      el('td', { className: 'prop-table__td prop-table__num' }, el('strong', {}, formatCurrency(revenueTotal))),
    ),
  );

  // Overhead, profit, contingency if configured
  let grandTotal = revenueTotal;
  if (opRates) {
    if (opRates.overhead_rate > 0) {
      const overheadAmount = directTotal * (opRates.overhead_rate / 100);
      grandTotal += overheadAmount;
      tbody.appendChild(
        el('tr', {},
          el('td', { className: 'prop-table__td' }, `Overhead (${opRates.overhead_rate}%)`),
          el('td', { className: 'prop-table__td prop-table__num' }, formatCurrency(overheadAmount)),
        ),
      );
    }

    if (opRates.profit_rate > 0) {
      const overheadAmount = directTotal * (opRates.overhead_rate / 100);
      const profitAmount = (directTotal + overheadAmount) * (opRates.profit_rate / 100);
      grandTotal += profitAmount;
      tbody.appendChild(
        el('tr', {},
          el('td', { className: 'prop-table__td' }, `Profit (${opRates.profit_rate}%)`),
          el('td', { className: 'prop-table__td prop-table__num' }, formatCurrency(profitAmount)),
        ),
      );
    }

    if (opRates.contingency_rate > 0) {
      const overheadAmount = directTotal * (opRates.overhead_rate / 100);
      const profitAmount = (directTotal + overheadAmount) * (opRates.profit_rate / 100);
      const contingencyBase = directTotal + overheadAmount + profitAmount;
      const contingencyAmount = contingencyBase * (opRates.contingency_rate / 100);
      grandTotal += contingencyAmount;
      tbody.appendChild(
        el('tr', {},
          el('td', { className: 'prop-table__td' }, `Contingency (${opRates.contingency_rate}%)`),
          el('td', { className: 'prop-table__td prop-table__num' }, formatCurrency(contingencyAmount)),
        ),
      );
    }
  }

  // Grand total
  tbody.appendChild(
    el('tr', { className: 'prop-table__grand-total' },
      el('td', { className: 'prop-table__td' }, el('strong', {}, 'TOTAL PRICE')),
      el('td', { className: 'prop-table__td prop-table__num' }, el('strong', {}, formatCurrency(grandTotal))),
    ),
  );

  table.appendChild(tbody);
  section.appendChild(table);

  return section;
}

/**
 * Build a text section (payment terms, exclusions, notes).
 * @param {string} title
 * @param {string} text
 * @returns {HTMLElement}
 */
function buildTextSection(title, text) {
  return el('div', { className: 'prop-section' },
    el('h2', { className: 'prop-section__title' }, title),
    el('p', { className: 'prop-section__text' }, text),
  );
}

/**
 * Build the signature block.
 * @param {Record<string, any>} project
 * @returns {HTMLElement}
 */
function buildSignatureBlock(project) {
  return el('div', { className: 'prop-signature' },
    el('div', { className: 'prop-signature__block' },
      el('div', { className: 'prop-signature__line' }),
      el('div', { className: 'prop-signature__label' }, 'Authorized Signature'),
    ),
    el('div', { className: 'prop-signature__block' },
      el('div', { className: 'prop-signature__line' }),
      el('div', { className: 'prop-signature__label' }, 'Date'),
    ),
    el('div', { className: 'prop-signature__block' },
      el('div', { className: 'prop-signature__line' }),
      el('div', { className: 'prop-signature__label' }, 'Accepted By (Client)'),
    ),
    el('div', { className: 'prop-signature__block' },
      el('div', { className: 'prop-signature__line' }),
      el('div', { className: 'prop-signature__label' }, 'Date'),
    ),
  );
}

// ===== Helpers =====

/**
 * Format a date string for proposal display.
 * @param {string} [dateStr]
 * @returns {string}
 */
function formatProposalDate(dateStr) {
  if (!dateStr) return new Date().toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' });
  try {
    return new Date(dateStr).toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' });
  } catch {
    return dateStr;
  }
}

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
