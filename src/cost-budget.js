/**
 * Cost Budget — aggregation view with explainable totals.
 *
 * Displays all line items grouped by division and account group, with expandable
 * drill-down to individual line items and their explanations. Includes category
 * summaries and CSV export with deterministic output.
 */

import { el, pageHeader, emptyState, formatCurrency, formatNumber } from './ui.js';
import {
  STORES,
  getRecord,
  getAllRecords,
  logAuditEvent,
} from './db.js';

// ===== Types =====

/**
 * @typedef {import('./line-item-engine.js').ExplanationJson} ExplanationJson
 * @typedef {import('./projects.js').ScopeSelection} ScopeSelection
 */

/**
 * @typedef {Object} StoredLineItem
 * @property {string} id
 * @property {string} projectId
 * @property {string} scopeSelectionId
 * @property {string} calculationId
 * @property {string} templateId
 * @property {string} cost_code
 * @property {string} account_group
 * @property {string} item_name
 * @property {string} item_type
 * @property {number} quantity
 * @property {number} cost_quantity
 * @property {number} unit_rate
 * @property {number} extended_amount
 * @property {string} [uom]
 * @property {number} [waste_percent]
 * @property {ExplanationJson} explanation_json
 * @property {string} [source_record_id]
 * @property {string} category
 * @property {string} description
 * @property {number} amount
 * @property {string} hash
 */

/**
 * @typedef {Object} BudgetLine
 * @property {string} division
 * @property {string} account_group
 * @property {string} cost_category
 * @property {number} line_item_count
 * @property {number} total_amount
 * @property {StoredLineItem[]} items
 */

// ===== Module State =====

/** @type {Set<string>} Expanded budget line keys */
let expandedLines = new Set();

/** @type {string|null} Currently open explanation key */
let openExplanation = null;

// ===== Cost Categories =====

/** @type {string[]} Ordered cost categories */
const COST_CATEGORIES = ['Material', 'Labor', 'Equipment', 'Subcontractor', 'Travel', 'Overhead'];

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

// ===== Division Lookup =====

/**
 * Infer division from cost code prefix (first 2 digits = CSI MasterFormat division).
 * @param {string} costCode
 * @returns {string}
 */
function inferDivision(costCode) {
  if (!costCode) return 'Unclassified';
  const match = costCode.match(/^(\d{2})/);
  if (!match) return 'Unclassified';
  /** @type {Record<string, string>} */
  const divisions = {
    '01': '01 - General Requirements',
    '02': '02 - Existing Conditions',
    '03': '03 - Concrete',
    '04': '04 - Masonry',
    '05': '05 - Metals',
    '06': '06 - Wood/Plastics/Composites',
    '07': '07 - Thermal/Moisture Protection',
    '08': '08 - Openings',
    '09': '09 - Finishes',
    '10': '10 - Specialties',
    '11': '11 - Equipment',
    '12': '12 - Furnishings',
    '13': '13 - Special Construction',
    '14': '14 - Conveying Equipment',
    '21': '21 - Fire Suppression',
    '22': '22 - Plumbing',
    '23': '23 - HVAC',
    '26': '26 - Electrical',
    '27': '27 - Communications',
    '28': '28 - Electronic Safety',
    '31': '31 - Earthwork',
    '32': '32 - Exterior Improvements',
    '33': '33 - Utilities',
  };
  return divisions[match[1]] || `${match[1]} - Division ${match[1]}`;
}

// ===== Main Render =====

/**
 * Render the cost budget view at #/project/{id}/cost-budget.
 * @param {HTMLElement} container
 * @param {string} projectId
 */
export async function renderCostBudget(container, projectId) {
  container.innerHTML = '';
  expandedLines = new Set();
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
    el('span', { className: 'proj-breadcrumb__current' }, 'Cost Budget'),
  );
  container.appendChild(breadcrumb);

  container.appendChild(
    pageHeader(
      'Cost Budget',
      'Cost budget grouped by division and account. Click any row to see the line items that make up that total.',
    ),
  );

  // Load all line items for this project
  const allLineItems = /** @type {StoredLineItem[]} */ (await getAllRecords(STORES.lineItems));
  const projectItems = allLineItems.filter((li) => li.projectId === projectId);

  if (projectItems.length === 0) {
    container.appendChild(
      emptyState(
        'No cost data yet',
        'Complete scope configuration and calculations to generate cost data for the budget view.',
      ),
    );
    return;
  }

  // Build budget lines: group by division + account_group
  const budgetLines = buildBudgetLines(projectItems);

  // Sort by division then account_group
  budgetLines.sort((a, b) => {
    const divCmp = a.division.localeCompare(b.division);
    if (divCmp !== 0) return divCmp;
    return a.account_group.localeCompare(b.account_group);
  });

  // Compute category totals
  /** @type {Record<string, number>} */
  const categoryTotals = {};
  let grandTotal = 0;
  for (const bl of budgetLines) {
    const cat = bl.cost_category;
    categoryTotals[cat] = (categoryTotals[cat] || 0) + bl.total_amount;
    grandTotal += bl.total_amount;
  }

  // Toolbar with export buttons
  const toolbar = el('div', { className: 'toolbar' },
    el('div', { className: 'toolbar__actions' },
      el('button', {
        className: 'btn btn--secondary',
        onClick: () => exportCostBudgetCSV(budgetLines, projectId, project.name),
      }, 'Export Cost Budget CSV'),
      el('button', {
        className: 'btn btn--secondary',
        onClick: () => handleItemCostExport(projectId, project.name, projectItems),
      }, 'Export Item-Cost CSV'),
      el('span', { className: 'cb-grand-total' },
        `Grand Total: ${formatCurrency(grandTotal)}`,
      ),
    ),
  );
  container.appendChild(toolbar);

  // Content container for re-renders
  const contentEl = el('div', { className: 'cb-content' });
  container.appendChild(contentEl);

  /** Render the budget table and summary */
  function renderContent() {
    contentEl.innerHTML = '';

    // Budget table
    const table = el('table', { className: 'cb-table' });
    const thead = el('thead', {},
      el('tr', {},
        el('th', {}, 'Division'),
        el('th', {}, 'Account Group'),
        el('th', {}, 'Cost Category'),
        el('th', { className: 'cb-table__num' }, 'Line Items'),
        el('th', { className: 'cb-table__num' }, 'Total Amount'),
      ),
    );
    table.appendChild(thead);

    const tbody = el('tbody', {});

    // Group by division for visual section headers
    let currentDivision = '';
    for (const bl of budgetLines) {
      if (bl.division !== currentDivision) {
        currentDivision = bl.division;
        tbody.appendChild(
          el('tr', { className: 'cb-table__div-header' },
            el('td', { colspan: '5' }, bl.division),
          ),
        );
      }

      const rowKey = `${bl.division}|${bl.account_group}|${bl.cost_category}`;
      const isExpanded = expandedLines.has(rowKey);

      // Budget line row
      const row = el('tr', {
        className: `cb-table__row${isExpanded ? ' cb-table__row--expanded' : ''}`,
      },
        el('td', {}),
        el('td', {},
          el('button', {
            className: 'cb-expand-btn',
            onClick: () => {
              if (isExpanded) expandedLines.delete(rowKey);
              else expandedLines.add(rowKey);
              renderContent();
            },
          }, isExpanded ? '\u25BC' : '\u25B6'),
          ` ${bl.account_group}`,
        ),
        el('td', {}, el('span', { className: `chip chip--${bl.cost_category.toLowerCase()}` }, bl.cost_category)),
        el('td', { className: 'cb-table__num' }, String(bl.line_item_count)),
        el('td', { className: 'cb-table__num cb-table__amount' }, formatCurrency(bl.total_amount)),
      );
      tbody.appendChild(row);

      // Expanded line items
      if (isExpanded) {
        for (const item of bl.items) {
          const itemKey = `${rowKey}|${item.id}`;
          const isExplOpen = openExplanation === itemKey;

          const detailRow = el('tr', { className: 'cb-table__detail-row' },
            el('td', {}),
            el('td', { className: 'cb-detail__name' }, item.description || item.item_name),
            el('td', {}, item.cost_code || ''),
            el('td', { className: 'cb-table__num' }, formatNumber(item.cost_quantity, 2)),
            el('td', { className: 'cb-table__num' },
              el('button', {
                className: `cb-value-btn${isExplOpen ? ' cb-value-btn--active' : ''}`,
                title: 'Click to see explanation',
                onClick: () => {
                  openExplanation = openExplanation === itemKey ? null : itemKey;
                  renderContent();
                },
              }, formatCurrency(item.extended_amount)),
            ),
          );
          tbody.appendChild(detailRow);

          // Explanation panel
          if (isExplOpen && item.explanation_json) {
            tbody.appendChild(buildExplanationRow(item.explanation_json));
          }
        }

        // Subtotal for this budget line
        tbody.appendChild(
          el('tr', { className: 'cb-table__subtotal' },
            el('td', { colspan: '4' }, `Subtotal (${bl.line_item_count} items)`),
            el('td', { className: 'cb-table__num' }, el('strong', {}, formatCurrency(bl.total_amount))),
          ),
        );
      }
    }

    table.appendChild(tbody);
    contentEl.appendChild(table);

    // Category summary
    const summaryEl = el('div', { className: 'cb-summary' },
      el('h3', { className: 'cb-summary__title' }, 'Cost Summary by Category'),
    );

    const summaryTable = el('table', { className: 'cb-summary-table' },
      el('thead', {},
        el('tr', {},
          el('th', {}, 'Cost Category'),
          el('th', { className: 'cb-table__num' }, 'Total'),
          el('th', { className: 'cb-table__num' }, '% of Total'),
        ),
      ),
    );

    const summaryBody = el('tbody', {});
    for (const cat of COST_CATEGORIES) {
      const total = categoryTotals[cat];
      if (!total) continue;
      const pct = grandTotal > 0 ? (total / grandTotal) * 100 : 0;
      summaryBody.appendChild(
        el('tr', {},
          el('td', {}, el('span', { className: `chip chip--${cat.toLowerCase()}` }, cat)),
          el('td', { className: 'cb-table__num' }, formatCurrency(total)),
          el('td', { className: 'cb-table__num' }, formatNumber(pct, 1) + '%'),
        ),
      );
    }

    // Other categories not in the standard list
    for (const [cat, total] of Object.entries(categoryTotals)) {
      if (COST_CATEGORIES.includes(cat)) continue;
      const pct = grandTotal > 0 ? (total / grandTotal) * 100 : 0;
      summaryBody.appendChild(
        el('tr', {},
          el('td', {}, el('span', { className: 'chip chip--other' }, cat)),
          el('td', { className: 'cb-table__num' }, formatCurrency(total)),
          el('td', { className: 'cb-table__num' }, formatNumber(pct, 1) + '%'),
        ),
      );
    }

    // Grand total row
    summaryBody.appendChild(
      el('tr', { className: 'cb-summary__grand' },
        el('td', {}, el('strong', {}, 'Grand Total')),
        el('td', { className: 'cb-table__num' }, el('strong', {}, formatCurrency(grandTotal))),
        el('td', { className: 'cb-table__num' }, '100.0%'),
      ),
    );

    summaryTable.appendChild(summaryBody);
    summaryEl.appendChild(summaryTable);
    contentEl.appendChild(summaryEl);
  }

  renderContent();
}

// ===== Budget Line Building =====

/**
 * Build budget lines from line items, grouped by division + account_group.
 * @param {StoredLineItem[]} items
 * @returns {BudgetLine[]}
 */
function buildBudgetLines(items) {
  /** @type {Map<string, BudgetLine>} */
  const map = new Map();

  for (const item of items) {
    const division = inferDivision(item.cost_code);
    const accountGroup = item.account_group || 'General';
    const costCategory = normalizeCostCategory(item.item_type);
    const key = `${division}|${accountGroup}|${costCategory}`;

    let bl = map.get(key);
    if (!bl) {
      bl = {
        division,
        account_group: accountGroup,
        cost_category: costCategory,
        line_item_count: 0,
        total_amount: 0,
        items: [],
      };
      map.set(key, bl);
    }

    bl.line_item_count += 1;
    bl.total_amount += item.extended_amount;
    bl.items.push(item);
  }

  return [...map.values()];
}

// ===== Explanation Row =====

/**
 * Build an explanation panel row for a line item.
 * @param {ExplanationJson} explanationJson
 * @returns {HTMLElement}
 */
function buildExplanationRow(explanationJson) {
  const panelContent = el('div', { className: 'cb-expl' });

  /** @type {Array<{key: string, label: string}>} */
  const fields = [
    { key: 'quantity', label: 'Quantity' },
    { key: 'cost_quantity', label: 'Cost Quantity (with waste)' },
    { key: 'unit_rate', label: 'Unit Rate' },
    { key: 'waste_percent', label: 'Waste Factor' },
    { key: 'extended_amount', label: 'Extended Amount' },
  ];

  for (const f of fields) {
    const val = explanationJson[/** @type {keyof ExplanationJson} */ (f.key)];
    if (val) {
      panelContent.appendChild(
        el('div', { className: 'cb-expl__step' },
          el('span', { className: 'cb-expl__label' }, f.label + ': '),
          el('span', { className: 'cb-expl__value' }, val),
        ),
      );
    }
  }

  if (panelContent.childNodes.length === 0) {
    panelContent.appendChild(el('div', { className: 'cb-expl__empty' }, 'No explanation available.'));
  }

  const td = el('td', { colspan: '5', className: 'cb-expl__cell' });
  td.appendChild(panelContent);
  return el('tr', { className: 'cb-table__expl-row' }, td);
}

// ===== CSV Export =====

/**
 * Export the cost budget as a deterministic CSV.
 * Same version produces byte-identical output.
 *
 * @param {BudgetLine[]} budgetLines
 * @param {string} projectId
 * @param {string} projectName
 */
async function exportCostBudgetCSV(budgetLines, projectId, projectName) {
  // Build CSV rows deterministically (already sorted by division + account_group)
  const header = 'Division,Account Group,Cost Category,Amount';
  const rows = budgetLines.map((bl) =>
    `${csvEscape(bl.division)},${csvEscape(bl.account_group)},${csvEscape(bl.cost_category)},${bl.total_amount.toFixed(2)}`,
  );

  const csv = [header, ...rows].join('\n') + '\n';
  const contentHash = fnv1aHash(csv);

  // Download
  downloadCSV(csv, `cost-budget_${safeName(projectName)}.csv`);

  // Log audit event with content hash
  await logAuditEvent('exported', 'costBudget', projectId, null, 'estimator', {
    format: 'csv',
    contentHash,
    timestamp: new Date().toISOString(),
    lineCount: budgetLines.length,
  });
}

// ===== Item-Cost Export Handler =====

/**
 * Gather takeoff record data and scope names, then export item-cost CSV.
 * @param {string} projectId
 * @param {string} projectName
 * @param {StoredLineItem[]} projectItems
 */
async function handleItemCostExport(projectId, projectName, projectItems) {
  // Build scope name map
  const allScopeSelections = await getAllRecords(STORES.scopeSelections);
  const projectScopes = allScopeSelections.filter((/** @type {any} */ s) => s.projectId === projectId);
  const allScopeDefs = await getAllRecords(STORES.scopeDefinitions);
  /** @type {Map<string, string>} */
  const scopeNameMap = new Map();
  for (const sel of projectScopes) {
    const def = allScopeDefs.find((/** @type {any} */ d) => d.id === sel.scopeDefinitionId);
    scopeNameMap.set(sel.id, def ? def.name : 'Unknown Scope');
  }

  // Build takeoff record data map for source_record_id lookups
  /** @type {Map<string, Record<string, any>>} */
  const recordDataMap = new Map();
  const sourceIds = projectItems
    .map((li) => li.source_record_id)
    .filter((/** @type {string|undefined} */ id) => !!id);

  if (sourceIds.length > 0) {
    const allRecords = await getAllRecords(STORES.records);
    for (const rec of allRecords) {
      const r = /** @type {any} */ (rec);
      if (r.projectId === projectId && r.data) {
        recordDataMap.set(r.id, r.data);
      }
    }
  }

  // Takeoff file name map (not critical, but useful for takeoff_name fallback)
  /** @type {Map<string, string>} */
  const takeoffFileNameMap = new Map();

  await exportItemCostCSV(projectItems, scopeNameMap, recordDataMap, takeoffFileNameMap, projectId, projectName);
}

// ===== Item-Cost CSV Export =====

/**
 * Export all line items as an item-cost CSV with takeoff record data.
 * Deterministic: same data → byte-identical output.
 *
 * @param {StoredLineItem[]} lineItems - All project line items
 * @param {Map<string, string>} scopeNameMap - scopeSelectionId → scope name
 * @param {Map<string, Record<string, any>>} recordDataMap - source_record_id → takeoff record data
 * @param {Map<string, string>} takeoffFileNameMap - takeoffFileId → filename
 * @param {string} projectId
 * @param {string} projectName
 */
export async function exportItemCostCSV(lineItems, scopeNameMap, recordDataMap, takeoffFileNameMap, projectId, projectName) {
  const header = [
    'Scope', 'Area Designation 1', 'Area Designation 2', 'Area Designation 3',
    'Accounting Code', 'Item Name', 'Cost Type', 'Unit Cost', 'Takeoff Quantity',
    'Purchase Unit', 'Extended Cost', 'Measured Quantity', 'Takeoff Unit',
    'Plan Name', 'Item Description', 'Takeoff Name',
  ].join(',');

  // Sort deterministically: by scope name, then cost_code, then item_name, then item_type
  const sorted = [...lineItems].sort((a, b) => {
    const scopeA = scopeNameMap.get(a.scopeSelectionId) || '';
    const scopeB = scopeNameMap.get(b.scopeSelectionId) || '';
    const cmp1 = scopeA.localeCompare(scopeB);
    if (cmp1 !== 0) return cmp1;
    const cmp2 = (a.cost_code || '').localeCompare(b.cost_code || '');
    if (cmp2 !== 0) return cmp2;
    const cmp3 = (a.item_name || '').localeCompare(b.item_name || '');
    if (cmp3 !== 0) return cmp3;
    return (a.item_type || '').localeCompare(b.item_type || '');
  });

  const rows = sorted.map((li) => {
    const scopeName = scopeNameMap.get(li.scopeSelectionId) || '';
    const rd = li.source_record_id ? (recordDataMap.get(li.source_record_id) || {}) : {};

    return [
      csvEscape(scopeName),
      csvEscape(rd.area_designation_1 || ''),
      csvEscape(rd.area_designation_2 || ''),
      csvEscape(rd.area_designation_3 || ''),
      csvEscape(li.cost_code || ''),
      csvEscape(li.item_name || ''),
      csvEscape(li.item_type || ''),
      li.unit_rate.toFixed(2),
      li.quantity.toFixed(2),
      csvEscape(li.uom || rd.purchase_unit || ''),
      li.extended_amount.toFixed(2),
      (li.cost_quantity != null ? li.cost_quantity : li.quantity).toFixed(2),
      csvEscape(rd.takeoff_unit || ''),
      csvEscape(rd.plan_name || ''),
      csvEscape(li.description || rd.item_description || ''),
      csvEscape(rd.takeoff_name || ''),
    ].join(',');
  });

  const csv = [header, ...rows].join('\n') + '\n';
  const contentHash = fnv1aHash(csv);

  downloadCSV(csv, `item-cost_${safeName(projectName)}.csv`);

  await logAuditEvent('exported', 'itemCost', projectId, null, 'estimator', {
    format: 'csv',
    contentHash,
    timestamp: new Date().toISOString(),
    lineCount: lineItems.length,
  });
}

// ===== CSV Helpers =====

/**
 * Escape a value for CSV output.
 * @param {string} value
 * @returns {string}
 */
function csvEscape(value) {
  if (!value) return '';
  if (value.includes(',') || value.includes('"') || value.includes('\n')) {
    return '"' + value.replace(/"/g, '""') + '"';
  }
  return value;
}

/**
 * Trigger a CSV file download.
 * @param {string} csv
 * @param {string} filename
 */
function downloadCSV(csv, filename) {
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

/**
 * Sanitize a project name for use in filenames.
 * @param {string} name
 * @returns {string}
 */
function safeName(name) {
  return (name || 'project').replace(/[^a-zA-Z0-9_-]/g, '_');
}

/**
 * FNV-1a hash of a string, returned as hex.
 * @param {string} str
 * @returns {string}
 */
function fnv1aHash(str) {
  let hash = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    hash ^= str.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

// ===== Exports for testing =====
export {
  buildBudgetLines,
  normalizeCostCategory,
  inferDivision,
  csvEscape,
  fnv1aHash,
  safeName,
  exportCostBudgetCSV,
  COST_CATEGORIES,
};
