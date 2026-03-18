/**
 * Calculation transparency — drill-down UI module.
 *
 * Provides a slide-out panel that shows how any computed value was derived.
 * Clicking a computed cell opens the panel with:
 * - The formula used
 * - Input values with their sources
 * - Color-coded by type: user (green), computed (blue), catalog (gray)
 * - Multi-level drill-down: click an input to see how IT was calculated
 *
 * Works across all calculation sheets via a unified FormulaProvider interface.
 */

// ─── Types ──────────────────────────────────────────────────────────────────

/**
 * @typedef {Object} DrillDownEntry
 * @property {string} nodeId - node identifier
 * @property {string} field - field name
 * @property {string} formula - human-readable formula description
 * @property {string} type - formula type: 'constant'|'arithmetic'|'index_match'|'xlookup'|'sumifs'|'ifs'|'reference'|etc
 * @property {string} cellType - 'user'|'computed'|'catalog'
 * @property {any} value - the computed/stored value
 * @property {Array<DrillDownInput>} inputs - input dependencies
 * @property {string[]} sources - source sheet names
 */

/**
 * @typedef {Object} DrillDownInput
 * @property {string} nodeId - dependency node ID
 * @property {string} label - human-readable label
 * @property {any} value - current value
 * @property {string} cellType - 'user'|'computed'|'catalog'
 * @property {boolean} drillable - can drill deeper
 */

/**
 * Callback to get formula info for a specific cell.
 * @callback FormulaProvider
 * @param {number} rowIdx
 * @param {string} field
 * @returns {DrillDownEntry|null}
 */

// ─── State ──────────────────────────────────────────────────────────────────

/** @type {DrillDownEntry[]} */
let _breadcrumbs = [];

/** @type {FormulaProvider|null} */
let _currentProvider = null;

/** @type {boolean} */
let _isOpen = false;

// ─── Panel Rendering ────────────────────────────────────────────────────────

/**
 * Get or create the drill-down panel element.
 * @returns {HTMLElement}
 */
function getPanel() {
  let panel = document.getElementById('drill-down-panel');
  if (!panel) {
    panel = document.createElement('div');
    panel.id = 'drill-down-panel';
    panel.className = 'drill-down-panel';
    document.body.appendChild(panel);
  }
  return panel;
}

/**
 * Format a value for display.
 * @param {any} value
 * @returns {string}
 */
function formatValue(value) {
  if (value == null || value === undefined) return '—';
  if (typeof value === 'number') {
    if (!isFinite(value)) return String(value);
    // Format currency-like numbers with commas and 2 decimals
    if (Math.abs(value) >= 1 || value === 0) {
      return value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    }
    // Small numbers — show more precision
    return value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 6 });
  }
  if (typeof value === 'string') return value || '(empty)';
  if (Array.isArray(value)) return `[${value.length} items]`;
  return String(value);
}

/**
 * Get CSS class for a cell type.
 * @param {string} cellType
 * @returns {string}
 */
function typeClass(cellType) {
  switch (cellType) {
    case 'user': return 'dd-type-user';
    case 'catalog': return 'dd-type-catalog';
    case 'computed': return 'dd-type-computed';
    default: return 'dd-type-computed';
  }
}

/**
 * Get label for a cell type.
 * @param {string} cellType
 * @returns {string}
 */
function typeLabel(cellType) {
  switch (cellType) {
    case 'user': return 'User Input';
    case 'catalog': return 'Catalog Lookup';
    case 'computed': return 'Calculated';
    default: return cellType;
  }
}

/**
 * Escape HTML for safe rendering.
 * @param {string} str
 * @returns {string}
 */
function escHtml(str) {
  const d = document.createElement('div');
  d.textContent = str;
  return d.innerHTML;
}

/**
 * Build a summary line like "Material cost = Unit Cost x Quantity = $2.50 x 1,200 SF = $3,000"
 * @param {DrillDownEntry} entry
 * @returns {string}
 */
function buildSummaryLine(entry) {
  if (!entry.inputs || entry.inputs.length === 0) {
    return `<span class="${typeClass(entry.cellType)}">${escHtml(formatValue(entry.value))}</span>`;
  }
  const inputParts = entry.inputs.map(inp =>
    `<span class="${typeClass(inp.cellType)}">${escHtml(inp.label)}</span>`
  ).join(' , ');

  const valueParts = entry.inputs.map(inp =>
    `<span class="${typeClass(inp.cellType)}">${escHtml(formatValue(inp.value))}</span>`
  ).join(' , ');

  return `${escHtml(entry.formula)} ( ${inputParts} ) = ${escHtml(entry.formula)} ( ${valueParts} ) = <strong>${escHtml(formatValue(entry.value))}</strong>`;
}

/**
 * Render the drill-down panel content.
 * @param {DrillDownEntry} entry
 */
function renderPanel(entry) {
  const panel = getPanel();

  // Build breadcrumb navigation
  let breadcrumbHtml = '';
  if (_breadcrumbs.length > 1) {
    breadcrumbHtml = `<div class="dd-breadcrumbs">`;
    for (let i = 0; i < _breadcrumbs.length; i++) {
      const bc = _breadcrumbs[i];
      if (i < _breadcrumbs.length - 1) {
        breadcrumbHtml += `<a href="#" class="dd-breadcrumb-link" data-dd-bc-idx="${i}">${escHtml(bc.field)}</a> &rsaquo; `;
      } else {
        breadcrumbHtml += `<span class="dd-breadcrumb-current">${escHtml(bc.field)}</span>`;
      }
    }
    breadcrumbHtml += `</div>`;
  }

  // Build inputs table
  let inputsHtml = '';
  if (entry.inputs && entry.inputs.length > 0) {
    const inputRows = entry.inputs.map(inp => {
      const drillBtn = inp.drillable
        ? `<button class="dd-drill-btn" data-dd-node="${escHtml(inp.nodeId)}" title="Drill into this value">&#x25B6;</button>`
        : '';
      return `
        <tr class="dd-input-row ${typeClass(inp.cellType)}">
          <td class="dd-input-label">${escHtml(inp.label)}</td>
          <td class="dd-input-value">${escHtml(formatValue(inp.value))}</td>
          <td class="dd-input-type"><span class="dd-type-badge ${typeClass(inp.cellType)}">${escHtml(typeLabel(inp.cellType))}</span></td>
          <td class="dd-input-action">${drillBtn}</td>
        </tr>`;
    }).join('');

    inputsHtml = `
      <div class="dd-section">
        <h4 class="dd-section-title">Input Values</h4>
        <table class="dd-inputs-table">
          <thead>
            <tr><th>Input</th><th>Value</th><th>Type</th><th></th></tr>
          </thead>
          <tbody>${inputRows}</tbody>
        </table>
      </div>`;
  }

  // Sources section
  let sourcesHtml = '';
  if (entry.sources && entry.sources.length > 0) {
    sourcesHtml = `
      <div class="dd-section">
        <h4 class="dd-section-title">Data Sources</h4>
        <div class="dd-sources">
          ${entry.sources.map(s => `<span class="dd-source-tag">${escHtml(s)}</span>`).join('')}
        </div>
      </div>`;
  }

  panel.innerHTML = `
    <div class="dd-header">
      <div class="dd-header-top">
        <h3 class="dd-title">Formula Drill-Down</h3>
        <button class="dd-close-btn" id="dd-close" title="Close">&times;</button>
      </div>
      ${breadcrumbHtml}
    </div>
    <div class="dd-body">
      <div class="dd-result-card">
        <div class="dd-field-name">${escHtml(entry.field)}</div>
        <div class="dd-result-value ${typeClass(entry.cellType)}">${escHtml(formatValue(entry.value))}</div>
        <span class="dd-type-badge ${typeClass(entry.cellType)}">${escHtml(typeLabel(entry.cellType))}</span>
      </div>

      <div class="dd-section">
        <h4 class="dd-section-title">Formula</h4>
        <div class="dd-formula-box">
          <code class="dd-formula-text">${escHtml(entry.formula || '(direct value)')}</code>
          <div class="dd-formula-type">${escHtml(entry.type)}</div>
        </div>
      </div>

      ${inputsHtml}
      ${sourcesHtml}
    </div>`;

  // Attach event handlers
  const closeBtn = panel.querySelector('#dd-close');
  if (closeBtn) {
    closeBtn.addEventListener('click', closePanel);
  }

  // Breadcrumb navigation
  panel.querySelectorAll('.dd-breadcrumb-link').forEach(link => {
    link.addEventListener('click', (e) => {
      e.preventDefault();
      const el = /** @type {HTMLElement} */ (e.currentTarget);
      const idx = parseInt(el.dataset.ddBcIdx || '0', 10);
      _breadcrumbs = _breadcrumbs.slice(0, idx + 1);
      renderPanel(_breadcrumbs[_breadcrumbs.length - 1]);
    });
  });

  // Drill-down buttons
  panel.querySelectorAll('.dd-drill-btn').forEach(btn => {
    btn.addEventListener('click', (e) => {
      const el = /** @type {HTMLElement} */ (e.currentTarget);
      const nodeId = el.dataset.ddNode || '';
      drillIntoNode(nodeId);
    });
  });
}

/**
 * Drill into a dependency node.
 * @param {string} nodeId
 */
function drillIntoNode(nodeId) {
  if (!_currentProvider) return;

  // Parse nodeId to extract rowIdx and field
  // Convention: "prefix.rowIdx.field" (e.g., "mce.5.extendedCost")
  const parts = nodeId.split('.');
  if (parts.length < 3) return;

  const rowIdx = parseInt(parts[1], 10);
  const field = parts.slice(2).join('.');

  if (isNaN(rowIdx)) return;

  const entry = _currentProvider(rowIdx, field);
  if (!entry) return;

  _breadcrumbs.push(entry);
  renderPanel(entry);
}

// ─── Public API ─────────────────────────────────────────────────────────────

/**
 * Open the drill-down panel for a specific cell.
 * @param {DrillDownEntry} entry - the formula info for the clicked cell
 * @param {FormulaProvider} provider - callback to get formula info for drill-down navigation
 */
export function openDrillDown(entry, provider) {
  _currentProvider = provider;
  _breadcrumbs = [entry];
  _isOpen = true;

  const panel = getPanel();
  panel.classList.add('dd-open');
  renderPanel(entry);
}

/**
 * Close the drill-down panel.
 */
export function closePanel() {
  _isOpen = false;
  _breadcrumbs = [];
  _currentProvider = null;

  const panel = getPanel();
  panel.classList.remove('dd-open');
  panel.innerHTML = '';
}

/**
 * Check if the drill-down panel is currently open.
 * @returns {boolean}
 */
export function isDrillDownOpen() {
  return _isOpen;
}

/**
 * Create a DrillDownEntry from a generic formula info object.
 * Adapts the various formula info formats used across modules into the unified format.
 *
 * @param {string} field - field name
 * @param {any} value - the cell value
 * @param {string} cellType - 'user'|'computed'|'catalog'
 * @param {Record<string, any>|null} formulaInfo - raw formula info from the module
 * @returns {DrillDownEntry}
 */
export function createDrillDownEntry(field, value, cellType, formulaInfo) {
  if (!formulaInfo) {
    return {
      nodeId: '',
      field,
      formula: cellType === 'user' ? 'User-entered value' : 'Direct value',
      type: cellType === 'user' ? 'constant' : 'reference',
      cellType,
      value,
      inputs: [],
      sources: [],
    };
  }

  // Handle MCE-style formula info (has inputs as Record<string, any>)
  /** @type {DrillDownInput[]} */
  let inputs = [];
  if (formulaInfo.inputs && typeof formulaInfo.inputs === 'object' && !Array.isArray(formulaInfo.inputs)) {
    const inputMap = /** @type {Record<string, any>} */ (formulaInfo.inputs);
    for (const [depId, depVal] of Object.entries(inputMap)) {
      const parts = depId.split('.');
      const depField = parts.length >= 3 ? parts.slice(2).join('.') : depId;
      const depCellType = guessNodeCellType(depId, formulaInfo.type);
      inputs.push({
        nodeId: depId,
        label: depField,
        value: depVal,
        cellType: depCellType,
        drillable: depCellType === 'computed',
      });
    }
  }

  // Handle floor-estimating-style formula info (has inputs as Array<{name, value}>)
  if (Array.isArray(formulaInfo.inputs)) {
    inputs = formulaInfo.inputs.map((/** @type {Record<string, any>} */ inp) => ({
      nodeId: '',
      label: inp.name || inp.label || '',
      value: inp.value,
      cellType: 'user',
      drillable: false,
    }));
  }

  return {
    nodeId: formulaInfo.nodeId || '',
    field,
    formula: formulaInfo.formula || '',
    type: formulaInfo.type || 'computed',
    cellType,
    value,
    inputs,
    sources: formulaInfo.sources || [],
  };
}

/**
 * Guess the cell type of a dependency node based on its ID and parent formula type.
 * @param {string} nodeId
 * @param {string} _parentType
 * @returns {string}
 */
function guessNodeCellType(nodeId, _parentType) {
  // Node IDs ending in known editable fields are user inputs
  const parts = nodeId.split('.');
  const field = parts.length >= 3 ? parts.slice(2).join('.') : '';

  // Common user-input fields
  const userFields = new Set([
    'scope', 'areaDesignation1', 'areaDesignation2', 'areaDesignation3',
    'accountingCode', 'itemName', 'costType', 'unitCost', 'takeoffQuantity',
    'purchaseUnit', 'measuredQuantity', 'takeoffUnit', 'planName',
    'itemDescription', 'takeoffName', 'markupPct', 'contingencyPct',
    'length', 'width', 'height', 'depth', 'diameter', 'count', 'wasteFactor',
  ]);

  // Common catalog lookup fields
  const catalogFields = new Set([
    'division', 'description', 'costCodeDescription',
    'materialDescription', 'supplierInfo',
  ]);

  if (userFields.has(field)) return 'user';
  if (catalogFields.has(field)) return 'catalog';
  return 'computed';
}

/**
 * Build a FormulaProvider from module-specific getFormulaInfo functions.
 *
 * @param {string} sheetName - display name for the sheet
 * @param {(rowIdx: number, field: string) => Record<string, any>|null} getFormulaInfoFn - module's formula info getter
 * @param {(field: string) => string} getCellTypeFn - function to determine cell type for a field
 * @param {(rowIdx: number, field: string) => any} getValueFn - function to get cell value
 * @returns {FormulaProvider}
 */
export function buildFormulaProvider(sheetName, getFormulaInfoFn, getCellTypeFn, getValueFn) {
  return (rowIdx, field) => {
    const cellType = getCellTypeFn(field);
    const value = getValueFn(rowIdx, field);
    const formulaInfo = getFormulaInfoFn(rowIdx, field);
    const entry = createDrillDownEntry(field, value, cellType, formulaInfo);
    if (!entry.sources.length) {
      entry.sources = [sheetName];
    }
    return entry;
  };
}

/**
 * Attach drill-down click handling to a container element.
 * Listens for clicks on cells with `data-dd-row` and `data-dd-col` attributes.
 *
 * @param {HTMLElement} container
 * @param {FormulaProvider} provider
 */
export function attachDrillDownHandler(container, provider) {
  container.addEventListener('click', (e) => {
    const target = /** @type {HTMLElement} */ (e.target);
    const cell = target.closest('[data-dd-row][data-dd-col]');
    if (!cell) return;

    const el = /** @type {HTMLElement} */ (cell);
    const rowIdx = parseInt(el.dataset.ddRow || '-1', 10);
    const field = el.dataset.ddCol || '';
    if (rowIdx < 0 || !field) return;

    const entry = provider(rowIdx, field);
    if (entry) {
      openDrillDown(entry, provider);
    }
  });
}
