/**
 * Line Item Views — material, labor, equipment views with drill-down explanations.
 *
 * Displays line items grouped by scope and cost code, with expandable per-record
 * breakdowns and clickable explanation panels showing human-readable derivations.
 */

import { el, pageHeader, emptyState, formatCurrency, formatNumber } from './ui.js';
import {
  STORES,
  getRecord,
  getAllRecords,
} from './db.js';
import { aggregateScopeLineItems } from './line-item-engine.js';

// ===== Types =====

/**
 * @typedef {import('./line-item-engine.js').GeneratedLineItem} GeneratedLineItem
 * @typedef {import('./line-item-engine.js').ScopeAggregation} ScopeAggregation
 * @typedef {import('./line-item-engine.js').ExplanationJson} ExplanationJson
 * @typedef {import('./scope-configuration.js').ActiveCalculation} ActiveCalculation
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

// ===== Module State =====

/** @type {Set<string>} Expanded aggregation row keys */
let expandedRows = new Set();

/** @type {string|null} Currently open explanation key */
let openExplanation = null;

/** @type {boolean} Show additional columns */
let showAllColumns = false;

/** @type {number} Virtual scroll viewport offset */
let virtualScrollOffset = 0;

const VIRTUAL_ROW_HEIGHT = 44;
const VIRTUAL_VIEWPORT_ROWS = 50;

// ===== View Configuration =====

/**
 * @typedef {Object} ViewConfig
 * @property {string} title
 * @property {string} headerDescription
 * @property {string} emptyTitle
 * @property {string} emptyDescription
 * @property {string[]} itemTypes - item_type values to include
 */

/** @type {Record<string, ViewConfig>} */
const VIEW_CONFIGS = {
  'material-takeoff': {
    title: 'Material Costs',
    headerDescription: 'Material costs for this estimate, grouped by scope and cost code. Click any value to see how it was calculated.',
    emptyTitle: 'No material line items yet',
    emptyDescription: 'No material line items yet. Complete the scope configuration steps to generate costs.',
    itemTypes: ['material'],
  },
  labor: {
    title: 'Labor Costs',
    headerDescription: 'Labor costs for this estimate, grouped by scope and cost code. Click any value to see how it was calculated.',
    emptyTitle: 'No labor line items yet',
    emptyDescription: 'No labor line items yet. Complete the scope configuration steps to generate costs.',
    itemTypes: ['labor'],
  },
  equipment: {
    title: 'Equipment & Travel Costs',
    headerDescription: 'Equipment and travel costs for this estimate, grouped by scope and cost code. Click any value to see how it was calculated.',
    emptyTitle: 'No equipment or travel line items yet',
    emptyDescription: 'No equipment or travel line items yet. Complete the scope configuration steps to generate costs.',
    itemTypes: ['equipment', 'travel'],
  },
};

// ===== Value Type Classification =====

/**
 * Classify a value's source type for color coding.
 * @param {string} fieldName
 * @param {ExplanationJson} explanationJson
 * @returns {'user-entered'|'calculated'|'catalog-lookup'|'takeoff-derived'}
 */
function classifyValueType(fieldName, explanationJson) {
  const explanation = explanationJson[/** @type {keyof ExplanationJson} */ (fieldName)] || '';
  if (explanation.includes('LOOKUP') || explanation.includes('catalog')) return 'catalog-lookup';
  if (explanation.includes('takeoff') || explanation.includes('record')) return 'takeoff-derived';
  if (explanation.includes('=') || explanation.includes('×') || explanation.includes('CEIL')) return 'calculated';
  return 'user-entered';
}

// ===== Main Render Functions =====

/**
 * Render a line item view (material, labor, or equipment).
 * @param {HTMLElement} container
 * @param {string} projectId
 * @param {string} viewType - 'material-takeoff' | 'labor' | 'equipment'
 */
export async function renderLineItemView(container, projectId, viewType) {
  container.innerHTML = '';
  expandedRows = new Set();
  openExplanation = null;
  showAllColumns = false;
  virtualScrollOffset = 0;

  const config = VIEW_CONFIGS[viewType];
  if (!config) {
    container.appendChild(emptyState('Unknown view', 'This view type is not recognized.'));
    return;
  }

  // Load project
  const project = await getRecord(STORES.projects, projectId);
  if (!project) {
    container.appendChild(emptyState('Project not found', 'The project could not be loaded.'));
    return;
  }

  // Load all line items for this project
  const allLineItems = /** @type {StoredLineItem[]} */ (await getAllRecords(STORES.lineItems));
  const projectItems = allLineItems.filter(
    (li) => li.projectId === projectId && config.itemTypes.includes((li.item_type || li.category || '').toLowerCase()),
  );

  // Load scope selections for grouping labels
  const allScopeSelections = /** @type {ScopeSelection[]} */ (await getAllRecords(STORES.scopeSelections));
  const projectScopes = allScopeSelections.filter((s) => s.projectId === projectId && s.active);

  // Load scope definitions for names
  const allScopeDefs = await getAllRecords(STORES.scopeDefinitions);
  /** @type {Map<string, string>} */
  const scopeNameMap = new Map();
  for (const sel of projectScopes) {
    const def = allScopeDefs.find((d) => d.id === sel.scopeDefinitionId);
    scopeNameMap.set(sel.id, def ? def.name : 'Unknown Scope');
  }

  // Header
  container.appendChild(pageHeader(config.title, config.headerDescription));

  if (projectItems.length === 0) {
    container.appendChild(emptyState(config.emptyTitle, config.emptyDescription));
    return;
  }

  // Toolbar
  const toolbar = el('div', { className: 'toolbar' },
    el('div', { className: 'toolbar__actions' },
      el('label', { className: 'li-toggle-label' },
        el('input', {
          type: 'checkbox',
          className: 'li-toggle-input',
          onChange: (/** @type {Event} */ e) => {
            const target = /** @type {HTMLInputElement} */ (e.target);
            showAllColumns = target.checked;
            renderContent();
          },
        }),
        ' Show additional columns',
      ),
      el('span', { className: 'li-total' },
        `Total: ${formatCurrency(projectItems.reduce((s, li) => s + li.extended_amount, 0))}`,
      ),
    ),
  );
  container.appendChild(toolbar);

  // Content container for re-renders
  const contentEl = el('div', { className: 'li-content' });
  container.appendChild(contentEl);

  // Group by scope
  /** @type {Map<string, StoredLineItem[]>} */
  const byScope = new Map();
  for (const li of projectItems) {
    const key = li.scopeSelectionId || 'unassigned';
    const arr = byScope.get(key) || [];
    arr.push(li);
    byScope.set(key, arr);
  }

  function renderContent() {
    contentEl.innerHTML = '';
    let grandTotal = 0;

    for (const [scopeId, scopeItems] of byScope) {
      const scopeName = scopeNameMap.get(scopeId) || 'Unassigned';
      const { aggregated, totalExtended } = aggregateScopeLineItems(/** @type {GeneratedLineItem[]} */ (scopeItems));
      grandTotal += totalExtended;

      // Group aggregated items by cost code
      /** @type {Map<string, ScopeAggregation[]>} */
      const byCostCode = new Map();
      for (const agg of aggregated) {
        const cc = agg.cost_code || 'No Code';
        const arr = byCostCode.get(cc) || [];
        arr.push(agg);
        byCostCode.set(cc, arr);
      }

      const totalRows = aggregated.length;
      const useVirtualization = totalRows > 500;

      // Scope section
      const scopeSection = el('div', { className: 'li-scope' },
        el('div', { className: 'li-scope__header' },
          el('h3', { className: 'li-scope__title' }, scopeName),
          el('span', { className: 'li-scope__total' }, formatCurrency(totalExtended)),
        ),
      );

      // Build table
      const table = el('table', { className: 'li-table' });
      const thead = el('thead', {},
        buildHeaderRow(),
      );
      table.appendChild(thead);

      const tbody = el('tbody', {});

      if (useVirtualization) {
        // Virtualized rendering
        const visibleAggs = aggregated.slice(virtualScrollOffset, virtualScrollOffset + VIRTUAL_VIEWPORT_ROWS);
        for (const [costCode, codeItems] of byCostCode) {
          const visibleCodeItems = codeItems.filter((ci) => visibleAggs.includes(ci));
          if (visibleCodeItems.length === 0) continue;
          tbody.appendChild(buildCostCodeHeader(costCode));
          for (const agg of visibleCodeItems) {
            appendAggregationRows(tbody, agg, scopeId);
          }
        }

        // Scroll sentinel
        if (totalRows > VIRTUAL_VIEWPORT_ROWS) {
          const sentinel = el('div', { className: 'li-scroll-sentinel' },
            `Showing ${Math.min(VIRTUAL_VIEWPORT_ROWS, totalRows)} of ${totalRows} rows. Scroll to load more.`,
          );
          const scrollHandler = () => {
            const rect = sentinel.getBoundingClientRect();
            if (rect && rect.top < window.innerHeight + 200) {
              virtualScrollOffset = Math.min(virtualScrollOffset + VIRTUAL_VIEWPORT_ROWS, totalRows - VIRTUAL_VIEWPORT_ROWS);
              renderContent();
              window.removeEventListener('scroll', scrollHandler);
            }
          };
          window.addEventListener('scroll', scrollHandler, { passive: true });
          scopeSection.appendChild(table);
          table.appendChild(tbody);
          scopeSection.appendChild(sentinel);
          contentEl.appendChild(scopeSection);
          continue;
        }
      }

      // Normal (non-virtualized) rendering
      for (const [costCode, codeItems] of byCostCode) {
        tbody.appendChild(buildCostCodeHeader(costCode));
        for (const agg of codeItems) {
          appendAggregationRows(tbody, agg, scopeId);
        }
      }

      // Scope subtotal row
      tbody.appendChild(buildSubtotalRow(totalExtended));

      table.appendChild(tbody);
      scopeSection.appendChild(table);
      contentEl.appendChild(scopeSection);
    }

    // Grand total
    const grandTotalEl = el('div', { className: 'li-grand-total' },
      el('strong', {}, 'Grand Total: '),
      el('span', {}, formatCurrency(grandTotal)),
    );
    contentEl.appendChild(grandTotalEl);
  }

  // Listen for re-render events (triggered by expand/explanation toggles)
  contentEl.addEventListener('li-rerender', () => renderContent());

  renderContent();
}

// ===== Table Building Helpers =====

/**
 * Build the table header row.
 * @returns {HTMLElement}
 */
function buildHeaderRow() {
  const cells = [
    el('th', {}, 'Item Name'),
    el('th', {}, 'Type'),
    el('th', {}, 'Cost Code'),
    el('th', { className: 'li-table__num' }, 'Qty'),
    el('th', { className: 'li-table__num' }, 'Unit Rate'),
    el('th', { className: 'li-table__num' }, 'Extended'),
  ];

  if (showAllColumns) {
    cells.splice(4, 0,
      el('th', { className: 'li-table__num' }, 'Waste %'),
      el('th', { className: 'li-table__num' }, 'Cost Qty'),
      el('th', {}, 'UOM'),
    );
  }

  return el('tr', {}, ...cells);
}

/**
 * Build a cost code group header row.
 * @param {string} costCode
 * @returns {HTMLElement}
 */
function buildCostCodeHeader(costCode) {
  const colSpan = showAllColumns ? 9 : 6;
  return el('tr', { className: 'li-table__cc-header' },
    el('td', { colspan: String(colSpan) }, `Cost Code: ${costCode}`),
  );
}

/**
 * Append aggregation row + expandable detail rows to tbody.
 * @param {HTMLElement} tbody
 * @param {ScopeAggregation} agg
 * @param {string} scopeId
 */
function appendAggregationRows(tbody, agg, scopeId) {
  const rowKey = `${scopeId}|${agg.item_name}|${agg.cost_code}|${agg.item_type}`;
  const isExpanded = expandedRows.has(rowKey);
  const hasDetails = agg.items.length > 1 || agg.items.some((i) => i.source_record_id);

  // Main aggregation row
  const expandIcon = hasDetails ? (isExpanded ? '\u25BC' : '\u25B6') : '';
  const cells = [
    el('td', { className: 'li-table__name' },
      hasDetails
        ? el('button', {
            className: 'li-expand-btn',
            onClick: () => {
              if (isExpanded) expandedRows.delete(rowKey);
              else expandedRows.add(rowKey);
              // Re-render the nearest li-content
              const contentRoot = tbody.closest('.li-content');
              if (contentRoot) {
                const renderEvt = new CustomEvent('li-rerender');
                contentRoot.dispatchEvent(renderEvt);
              }
            },
          }, expandIcon)
        : el('span', { className: 'li-expand-spacer' }, ''),
      ` ${agg.item_name}`,
    ),
    el('td', {}, el('span', { className: `chip chip--${agg.item_type}` }, agg.item_type)),
    el('td', {}, agg.cost_code),
    el('td', { className: 'li-table__num' }, formatNumber(agg.ceil_cost_quantity, 0)),
    el('td', { className: 'li-table__num' }, formatCurrency(agg.unit_rate)),
    el('td', { className: 'li-table__num li-table__total' },
      buildClickableValue(formatCurrency(agg.scope_extended_amount), agg.explanation, rowKey + ':extended'),
    ),
  ];

  if (showAllColumns) {
    cells.splice(4, 0,
      el('td', { className: 'li-table__num' }, agg.waste_percent ? formatNumber(agg.waste_percent, 1) + '%' : '-'),
      el('td', { className: 'li-table__num' }, formatNumber(agg.sum_cost_quantity, 2)),
      el('td', {}, agg.uom || '-'),
    );
  }

  tbody.appendChild(el('tr', { className: 'li-table__agg-row' }, ...cells));

  // Explanation panel (inline below row)
  if (openExplanation === rowKey + ':extended') {
    tbody.appendChild(buildExplanationRow(agg.explanation, agg.items[0]?.explanation_json, showAllColumns ? 9 : 6));
  }

  // Expanded per-record rows
  if (isExpanded && hasDetails) {
    for (const item of agg.items) {
      const detailCells = [
        el('td', { className: 'li-table__name li-table__detail-name' }, `  ${item.description || item.item_name}`),
        el('td', {}),
        el('td', {}),
        el('td', { className: 'li-table__num' },
          buildClickableValue(
            formatNumber(item.quantity, 2),
            item.explanation_json?.quantity || '',
            rowKey + ':qty:' + (item.source_record_id || 'scalar'),
            classifyValueType('quantity', item.explanation_json),
          ),
        ),
        el('td', { className: 'li-table__num' },
          buildClickableValue(
            formatCurrency(item.unit_rate),
            item.explanation_json?.unit_rate || '',
            rowKey + ':rate:' + (item.source_record_id || 'scalar'),
            classifyValueType('unit_rate', item.explanation_json),
          ),
        ),
        el('td', { className: 'li-table__num' },
          buildClickableValue(
            formatCurrency(item.extended_amount),
            item.explanation_json?.extended_amount || '',
            rowKey + ':ext:' + (item.source_record_id || 'scalar'),
            classifyValueType('extended_amount', item.explanation_json),
          ),
        ),
      ];

      if (showAllColumns) {
        detailCells.splice(4, 0,
          el('td', { className: 'li-table__num' },
            item.waste_percent
              ? buildClickableValue(
                  formatNumber(item.waste_percent, 1) + '%',
                  item.explanation_json?.waste_percent || '',
                  rowKey + ':waste:' + (item.source_record_id || 'scalar'),
                  classifyValueType('waste_percent', item.explanation_json),
                )
              : '-',
          ),
          el('td', { className: 'li-table__num' },
            buildClickableValue(
              formatNumber(item.cost_quantity, 2),
              item.explanation_json?.cost_quantity || '',
              rowKey + ':cq:' + (item.source_record_id || 'scalar'),
              classifyValueType('cost_quantity', item.explanation_json),
            ),
          ),
          el('td', {}, item.uom || '-'),
        );
      }

      tbody.appendChild(el('tr', { className: 'li-table__detail-row' }, ...detailCells));

      // Inline explanation for detail value
      const detailKeys = [
        rowKey + ':qty:' + (item.source_record_id || 'scalar'),
        rowKey + ':rate:' + (item.source_record_id || 'scalar'),
        rowKey + ':ext:' + (item.source_record_id || 'scalar'),
        rowKey + ':waste:' + (item.source_record_id || 'scalar'),
        rowKey + ':cq:' + (item.source_record_id || 'scalar'),
      ];
      for (const dk of detailKeys) {
        if (openExplanation === dk) {
          const field = dk.split(':')[dk.split(':').length - 2];
          const expText = getExplanationForField(field, item.explanation_json);
          tbody.appendChild(buildExplanationRow(expText, item.explanation_json, showAllColumns ? 9 : 6));
        }
      }
    }
  }
}

/**
 * Get explanation text for a specific field.
 * @param {string} field
 * @param {ExplanationJson} explanationJson
 * @returns {string}
 */
function getExplanationForField(field, explanationJson) {
  if (!explanationJson) return '';
  switch (field) {
    case 'qty': return explanationJson.quantity || '';
    case 'rate': return explanationJson.unit_rate || '';
    case 'ext': return explanationJson.extended_amount || '';
    case 'waste': return explanationJson.waste_percent || '';
    case 'cq': return explanationJson.cost_quantity || '';
    default: return '';
  }
}

/**
 * Build a clickable value element that opens the explanation panel.
 * @param {string} displayText
 * @param {string} explanation
 * @param {string} explKey
 * @param {'user-entered'|'calculated'|'catalog-lookup'|'takeoff-derived'} [valueType]
 * @returns {HTMLElement}
 */
function buildClickableValue(displayText, explanation, explKey, valueType) {
  if (!explanation) {
    const span = el('span', {}, displayText);
    if (valueType) span.className = `li-value li-value--${valueType}`;
    return span;
  }

  const isOpen = openExplanation === explKey;
  const btn = el('button', {
    className: `li-value-btn${isOpen ? ' li-value-btn--active' : ''}${valueType ? ` li-value--${valueType}` : ''}`,
    title: 'Click to see explanation',
    onClick: (/** @type {Event} */ e) => {
      e.stopPropagation();
      openExplanation = openExplanation === explKey ? null : explKey;
      // Re-render
      const contentRoot = /** @type {HTMLElement|null} */ (
        /** @type {HTMLElement} */ (e.target).closest('.li-content')
      );
      if (contentRoot) {
        contentRoot.dispatchEvent(new CustomEvent('li-rerender'));
      }
    },
  }, displayText);

  return btn;
}

/**
 * Build an explanation panel row (spans full table width).
 * @param {string} mainExplanation
 * @param {ExplanationJson|undefined} explanationJson
 * @param {number} colSpan
 * @returns {HTMLElement}
 */
function buildExplanationRow(mainExplanation, explanationJson, colSpan) {
  const panelContent = el('div', { className: 'li-expl' });

  // Main explanation
  if (mainExplanation) {
    panelContent.appendChild(el('div', { className: 'li-expl__main' }, mainExplanation));
  }

  // Multi-level drill-down: show all explanation fields
  if (explanationJson) {
    const fields = [
      { key: 'quantity', label: 'Quantity', type: classifyValueType('quantity', explanationJson) },
      { key: 'cost_quantity', label: 'Cost Quantity (with waste)', type: classifyValueType('cost_quantity', explanationJson) },
      { key: 'unit_rate', label: 'Unit Rate', type: classifyValueType('unit_rate', explanationJson) },
      { key: 'waste_percent', label: 'Waste Factor', type: classifyValueType('waste_percent', explanationJson) },
      { key: 'extended_amount', label: 'Extended Amount', type: classifyValueType('extended_amount', explanationJson) },
    ];

    let hasDetail = false;
    for (const f of fields) {
      const val = explanationJson[/** @type {keyof ExplanationJson} */ (f.key)];
      if (val && val !== mainExplanation) {
        if (!hasDetail) {
          panelContent.appendChild(el('div', { className: 'li-expl__divider' }, 'Calculation chain:'));
          hasDetail = true;
        }
        panelContent.appendChild(
          el('div', { className: `li-expl__step li-expl__step--${f.type}` },
            el('span', { className: 'li-expl__label' }, f.label + ': '),
            el('span', { className: 'li-expl__value' }, val),
          ),
        );
      }
    }
  }

  // Color legend
  panelContent.appendChild(buildColorLegend());

  const td = el('td', { colspan: String(colSpan), className: 'li-expl__cell' });
  td.appendChild(panelContent);
  return el('tr', { className: 'li-table__expl-row' }, td);
}

/**
 * Build the color coding legend.
 * @returns {HTMLElement}
 */
function buildColorLegend() {
  return el('div', { className: 'li-expl__legend' },
    el('span', { className: 'li-legend-item li-value--user-entered' }, 'User-entered'),
    el('span', { className: 'li-legend-item li-value--calculated' }, 'Calculated'),
    el('span', { className: 'li-legend-item li-value--catalog-lookup' }, 'Catalog lookup'),
    el('span', { className: 'li-legend-item li-value--takeoff-derived' }, 'Takeoff-derived'),
  );
}

/**
 * Build the scope subtotal row.
 * @param {number} total
 * @returns {HTMLElement}
 */
function buildSubtotalRow(total) {
  const colSpan = showAllColumns ? 8 : 5;
  return el('tr', { className: 'li-table__subtotal' },
    el('td', { colspan: String(colSpan) }, 'Scope Subtotal'),
    el('td', { className: 'li-table__num' }, el('strong', {}, formatCurrency(total))),
  );
}

// ===== Export View Renderers =====

/**
 * Render the material line items view.
 * @param {HTMLElement} container
 * @param {string} projectId
 */
export async function renderMaterialLineItems(container, projectId) {
  await renderLineItemView(container, projectId, 'material-takeoff');
}

/**
 * Render the labor line items view.
 * @param {HTMLElement} container
 * @param {string} projectId
 */
export async function renderLaborLineItems(container, projectId) {
  await renderLineItemView(container, projectId, 'labor');
}

/**
 * Render the equipment & travel line items view.
 * @param {HTMLElement} container
 * @param {string} projectId
 */
export async function renderEquipmentLineItems(container, projectId) {
  await renderLineItemView(container, projectId, 'equipment');
}

// ===== Exports for testing =====
export { VIEW_CONFIGS, classifyValueType, getExplanationForField };
