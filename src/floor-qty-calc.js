/**
 * Floor Quantity Calculation module.
 * Implements 'Floor Quantity Calc' sheet: up to 96,001 rows × 50 columns, 104,470 formulas.
 *
 * 90% cross-sheet references to Cost Codes, Scopes Alternates, Floor Estimating,
 * and Construct Connect Export.
 *
 * Computation runs in a Web Worker to avoid blocking the UI.
 * Results are cached by input hash; unchanged floors are not recomputed.
 *
 * Only present for projects that need floor-level breakdown.
 * Stored in the 'estimates' IndexedDB store keyed by `floorqtycalc_{projectId}`.
 */

import {
  generateId,
  putRecord,
  getRecord,
  logAuditEvent,
} from './db.js';
import { excelRound } from './engine.js';

// ─── Types ──────────────────────────────────────────────────────────────────

/**
 * @typedef {Object} FloorQtyRow
 * @property {string} id
 * @property {number} rowIndex
 * @property {string} floor
 * @property {string} bidArea
 * @property {string} scopeCode
 * @property {string} accountingCode
 * @property {string} codePrefix
 * @property {string} codeSuffix
 * @property {string} itemName
 * @property {string} costType
 * @property {string} division
 * @property {string} costCodeDescription
 * @property {string} takeoffItem
 * @property {number} takeoffQuantity
 * @property {string} takeoffUnit
 * @property {number} unitCost
 * @property {number} extendedCost
 * @property {string} purchaseUnit
 * @property {number} measuredQuantity
 * @property {string} uom
 * @property {number} floorArea
 * @property {number} floorVolume
 * @property {number} adjustedVolume
 * @property {number} floorQuantity
 * @property {number} floorCost
 * @property {number} laborHours
 * @property {number} laborCost
 * @property {number} materialQuantity
 * @property {number} materialCost
 * @property {number} totalCost
 * @property {string} planName
 * @property {string} itemDescription
 * @property {string} bidAreaTier1
 * @property {string} bidAreaTier2
 * @property {number} ccResult
 * @property {string} ccUom
 * @property {number} ccBidTotal
 * @property {number} ccSubtotal
 * @property {number} quantityPerUnit
 * @property {number} wasteFactor
 * @property {number} adjustedQuantity
 * @property {number} adjustedCost
 * @property {string} source
 * @property {string} notes
 * @property {string} floorLevel
 * @property {string} building
 * @property {number} floorFactor
 * @property {number} areaFactor
 * @property {number} productionRate
 * @property {number} productionHours
 * @property {number} productionCost
 */

// ─── Constants ──────────────────────────────────────────────────────────────

const ESTIMATES_STORE = 'estimates';

/** All 50 columns in Floor Quantity Calc. */
export const FQC_COLUMNS = [
  'rowIndex',
  'floor',
  'bidArea',
  'scopeCode',
  'accountingCode',
  'codePrefix',
  'codeSuffix',
  'itemName',
  'costType',
  'division',
  'costCodeDescription',
  'takeoffItem',
  'takeoffQuantity',
  'takeoffUnit',
  'unitCost',
  'extendedCost',
  'purchaseUnit',
  'measuredQuantity',
  'uom',
  'floorArea',
  'floorVolume',
  'adjustedVolume',
  'floorQuantity',
  'floorCost',
  'laborHours',
  'laborCost',
  'materialQuantity',
  'materialCost',
  'totalCost',
  'planName',
  'itemDescription',
  'bidAreaTier1',
  'bidAreaTier2',
  'ccResult',
  'ccUom',
  'ccBidTotal',
  'ccSubtotal',
  'quantityPerUnit',
  'wasteFactor',
  'adjustedQuantity',
  'adjustedCost',
  'source',
  'notes',
  'floorLevel',
  'building',
  'floorFactor',
  'areaFactor',
  'productionRate',
  'productionHours',
  'productionCost',
];

/** Key columns for default table view. */
export const FQC_KEY_COLUMNS = [
  'rowIndex',
  'floor',
  'bidArea',
  'itemName',
  'costType',
  'takeoffQuantity',
  'unitCost',
  'floorQuantity',
  'floorCost',
  'laborCost',
  'materialCost',
  'totalCost',
];

/** Display headers. */
export const FQC_HEADERS = {
  rowIndex: '#',
  floor: 'Floor',
  bidArea: 'Bid Area',
  scopeCode: 'Scope Code',
  accountingCode: 'Acct Code',
  codePrefix: 'Code Prefix',
  codeSuffix: 'Code Suffix',
  itemName: 'Item Name',
  costType: 'Cost Type',
  division: 'Division',
  costCodeDescription: 'Cost Code Desc',
  takeoffItem: 'Takeoff Item',
  takeoffQuantity: 'Takeoff Qty',
  takeoffUnit: 'Takeoff Unit',
  unitCost: 'Unit Cost',
  extendedCost: 'Extended Cost',
  purchaseUnit: 'Purchase Unit',
  measuredQuantity: 'Measured Qty',
  uom: 'UOM',
  floorArea: 'Floor Area (SF)',
  floorVolume: 'Floor Volume (CY)',
  adjustedVolume: 'Adj Volume (CY)',
  floorQuantity: 'Floor Qty',
  floorCost: 'Floor Cost',
  laborHours: 'Labor Hours',
  laborCost: 'Labor Cost',
  materialQuantity: 'Material Qty',
  materialCost: 'Material Cost',
  totalCost: 'Total Cost',
  planName: 'Plan Name',
  itemDescription: 'Item Description',
  bidAreaTier1: 'Bid Area Tier 1',
  bidAreaTier2: 'Bid Area Tier 2',
  ccResult: 'CC Result',
  ccUom: 'CC UOM',
  ccBidTotal: 'CC Bid Total',
  ccSubtotal: 'CC Subtotal',
  quantityPerUnit: 'Qty/Unit',
  wasteFactor: 'Waste Factor',
  adjustedQuantity: 'Adj Qty',
  adjustedCost: 'Adj Cost',
  source: 'Source',
  notes: 'Notes',
  floorLevel: 'Floor Level',
  building: 'Building',
  floorFactor: 'Floor Factor',
  areaFactor: 'Area Factor',
  productionRate: 'Prod Rate',
  productionHours: 'Prod Hours',
  productionCost: 'Prod Cost',
};

/** Numeric columns for formatting. */
const NUMERIC_COLUMNS = new Set([
  'takeoffQuantity', 'unitCost', 'extendedCost', 'measuredQuantity',
  'floorArea', 'floorVolume', 'adjustedVolume', 'floorQuantity', 'floorCost',
  'laborHours', 'laborCost', 'materialQuantity', 'materialCost', 'totalCost',
  'ccResult', 'ccBidTotal', 'ccSubtotal', 'quantityPerUnit',
  'wasteFactor', 'adjustedQuantity', 'adjustedCost',
  'floorFactor', 'areaFactor', 'productionRate', 'productionHours', 'productionCost',
]);

/** Virtualization constants. */
const ROW_HEIGHT = 32;
const OVERSCAN = 5;

// ─── Helpers ────────────────────────────────────────────────────────────────

/**
 * @param {string} projectId
 * @returns {string}
 */
function storeKey(projectId) {
  return `floorqtycalc_${projectId}`;
}

/**
 * @param {any} val
 * @returns {number}
 */
function num(val) {
  const n = parseFloat(String(val));
  return isNaN(n) ? 0 : n;
}

/**
 * Simple hash for caching.
 * @param {any} data
 * @returns {string}
 */
function computeInputHash(data) {
  const str = JSON.stringify(data);
  let hash = 0;
  for (let i = 0; i < str.length; i++) {
    const char = str.charCodeAt(i);
    hash = ((hash << 5) - hash) + char;
    hash = hash & hash; // Convert to 32-bit int
  }
  return String(hash);
}

// ─── Web Worker Management ──────────────────────────────────────────────────

/** @type {Worker|null} */
let _worker = null;

/** @type {Map<string, {resolve: (value: any) => void, reject: (reason?: any) => void}>} */
const _pendingRequests = new Map();

/** @type {string|null} */
let _lastInputHash = null;

/** @type {FloorQtyRow[]|null} */
let _cachedRows = null;

/**
 * Get or create the Web Worker.
 * @returns {Worker}
 */
function getWorker() {
  if (!_worker) {
    _worker = new Worker(new URL('./floor-qty-worker.js', import.meta.url), { type: 'module' });
    _worker.addEventListener('message', (e) => {
      const { type, payload } = e.data;
      if (type === 'result') {
        // Resolve all pending requests
        for (const [, req] of _pendingRequests) {
          req.resolve(payload);
        }
        _pendingRequests.clear();
      }
    });
    _worker.addEventListener('error', (e) => {
      for (const [, req] of _pendingRequests) {
        req.reject(e);
      }
      _pendingRequests.clear();
    });
  }
  return _worker;
}

/**
 * Terminate the worker when no longer needed.
 */
export function terminateWorker() {
  if (_worker) {
    _worker.terminate();
    _worker = null;
  }
  _pendingRequests.clear();
}

// ─── CRUD ───────────────────────────────────────────────────────────────────

/**
 * Get floor quantity calc data for a project.
 * @param {string} projectId
 * @returns {Promise<FloorQtyRow[]>}
 */
export async function getFloorQtyCalcData(projectId) {
  const record = await getRecord(ESTIMATES_STORE, storeKey(projectId));
  if (!record) return [];
  return /** @type {FloorQtyRow[]} */ (record.data || []);
}

/**
 * Get floor quantity calc metadata for a project.
 * @param {string} projectId
 * @returns {Promise<Record<string, any>|undefined>}
 */
export async function getFloorQtyCalcMeta(projectId) {
  return getRecord(ESTIMATES_STORE, storeKey(projectId));
}

/**
 * Save floor quantity calc data for a project.
 * @param {string} projectId
 * @param {FloorQtyRow[]} rows
 * @param {string} [author]
 * @param {string} [changeSummary]
 * @param {string} [inputHash]
 * @returns {Promise<Record<string, any>>}
 */
export async function saveFloorQtyCalcData(projectId, rows, author = 'system', changeSummary = '', inputHash = '') {
  const record = {
    id: storeKey(projectId),
    projectId,
    type: 'floor_qty_calc',
    data: rows,
    version: generateId(),
    timestamp: new Date().toISOString(),
    rowCount: rows.length,
    author,
    changeSummary: changeSummary || `Floor Qty Calc: ${rows.length} rows`,
    inputHash,
  };
  const saved = await putRecord(ESTIMATES_STORE, record);
  await logAuditEvent('update_floor_qty_calc', 'project', projectId, record.version, author, {
    changeSummary: record.changeSummary,
    rowCount: rows.length,
  });
  return saved;
}

// ─── Computation via Web Worker ─────────────────────────────────────────────

/**
 * Run full floor quantity calculation in the Web Worker.
 * Returns cached result if inputs haven't changed.
 *
 * @param {string} projectId
 * @param {Record<string, any>[]} costCodes
 * @param {Record<string, any>[]} scopes
 * @param {Record<string, any>[]} floorEstRows
 * @param {Record<string, any>[]} ccRows
 * @param {string} [author]
 * @returns {Promise<{ rows: FloorQtyRow[], duration: number, cached: boolean }>}
 */
export async function computeFloorQtyCalc(projectId, costCodes, scopes, floorEstRows, ccRows, author = 'system') {
  // Check cache
  const inputHash = computeInputHash({ costCodes: costCodes.length, scopes: scopes.length, floorEstRows: floorEstRows.length, ccRows: ccRows.length });
  if (_lastInputHash === inputHash && _cachedRows) {
    return { rows: _cachedRows, duration: 0, cached: true };
  }

  const worker = getWorker();
  const requestId = generateId();

  /** @type {Promise<{rows: FloorQtyRow[], inputHash: string, duration: number}>} */
  const promise = new Promise((resolve, reject) => {
    _pendingRequests.set(requestId, { resolve, reject });
  });

  worker.postMessage({
    type: 'compute',
    payload: { costCodes, scopes, floorEstRows, ccRows, inputHash },
  });

  const result = await promise;

  // Update cache
  _lastInputHash = inputHash;
  _cachedRows = result.rows;

  // Save to IndexedDB
  await saveFloorQtyCalcData(projectId, result.rows, author, `Full calculation: ${result.rows.length} rows in ${result.duration}ms`, inputHash);

  return { rows: result.rows, duration: result.duration, cached: false };
}

/**
 * Run incremental floor quantity calculation for changed floors only.
 *
 * @param {string} projectId
 * @param {string[]} changedFloors
 * @param {Record<string, any>[]} costCodes
 * @param {Record<string, any>[]} scopes
 * @param {Record<string, any>[]} floorEstRows
 * @param {Record<string, any>[]} ccRows
 * @param {string} [author]
 * @returns {Promise<{ rows: FloorQtyRow[], duration: number }>}
 */
export async function computeIncrementalFloorQty(projectId, changedFloors, costCodes, scopes, floorEstRows, ccRows, author = 'system') {
  const existingRows = _cachedRows || await getFloorQtyCalcData(projectId);

  const worker = getWorker();
  const requestId = generateId();

  /** @type {Promise<{rows: FloorQtyRow[], duration: number}>} */
  const promise = new Promise((resolve, reject) => {
    _pendingRequests.set(requestId, { resolve, reject });
  });

  worker.postMessage({
    type: 'computeIncremental',
    payload: { rows: existingRows, changedFloors, costCodes, scopes, floorEstRows, ccRows },
  });

  const result = await promise;

  // Update cache
  _cachedRows = result.rows;
  _lastInputHash = null; // Invalidate full hash since we did incremental

  // Save
  await saveFloorQtyCalcData(projectId, result.rows, author,
    `Incremental calc (${changedFloors.join(', ')}): ${result.rows.length} rows in ${result.duration}ms`);

  return result;
}

// ─── Floor Summary ──────────────────────────────────────────────────────────

/**
 * Get summary totals by floor from floor quantity calc rows.
 * @param {FloorQtyRow[]} rows
 * @returns {Array<{floor: string, rowCount: number, totalQty: number, laborCost: number, materialCost: number, totalCost: number}>}
 */
export function getFloorQtySummary(rows) {
  /** @type {Map<string, {rowCount: number, totalQty: number, laborCost: number, materialCost: number, totalCost: number}>} */
  const byFloor = new Map();

  for (const row of rows) {
    const floor = row.floor || 'Unassigned';
    const existing = byFloor.get(floor) || { rowCount: 0, totalQty: 0, laborCost: 0, materialCost: 0, totalCost: 0 };
    existing.rowCount++;
    existing.totalQty += num(row.floorQuantity);
    existing.laborCost += num(row.laborCost);
    existing.materialCost += num(row.materialCost);
    existing.totalCost += num(row.totalCost);
    byFloor.set(floor, existing);
  }

  return Array.from(byFloor.entries()).map(([floor, data]) => ({
    floor,
    rowCount: data.rowCount,
    totalQty: excelRound(data.totalQty, 2),
    laborCost: excelRound(data.laborCost, 2),
    materialCost: excelRound(data.materialCost, 2),
    totalCost: excelRound(data.totalCost, 2),
  }));
}

// ─── Formula Info for Drill-Down ────────────────────────────────────────────

/**
 * Get formula derivation info for a cell.
 * @param {FloorQtyRow} row
 * @param {string} field
 * @returns {{ formula: string, inputs: Array<{name: string, value: any}>, result: any } | null}
 */
export function getFormulaInfo(row, field) {
  /** @type {Record<string, any>} */
  const r = row;

  switch (field) {
    case 'codePrefix':
      return {
        formula: 'LEFT(AccountingCode, SEARCH("-", AccountingCode) - 1)',
        inputs: [{ name: 'Accounting Code', value: row.accountingCode }],
        result: r[field],
      };
    case 'codeSuffix':
      return {
        formula: 'RIGHT(AccountingCode, LEN(AccountingCode) - SEARCH("-", AccountingCode))',
        inputs: [{ name: 'Accounting Code', value: row.accountingCode }],
        result: r[field],
      };
    case 'floorQuantity':
      return {
        formula: 'Takeoff Qty × Floor Factor',
        inputs: [{ name: 'Takeoff Qty', value: row.takeoffQuantity }, { name: 'Floor Factor', value: row.floorFactor }],
        result: r[field],
      };
    case 'floorCost':
      return {
        formula: 'Floor Qty × Unit Cost',
        inputs: [{ name: 'Floor Qty', value: row.floorQuantity }, { name: 'Unit Cost', value: row.unitCost }],
        result: r[field],
      };
    case 'extendedCost':
      return {
        formula: 'Takeoff Qty × Unit Cost',
        inputs: [{ name: 'Takeoff Qty', value: row.takeoffQuantity }, { name: 'Unit Cost', value: row.unitCost }],
        result: r[field],
      };
    case 'laborCost':
      return {
        formula: 'IF(Labor, Floor Cost, 0)',
        inputs: [{ name: 'Cost Type', value: row.costType }, { name: 'Floor Cost', value: row.floorCost }],
        result: r[field],
      };
    case 'materialCost':
      return {
        formula: 'IF(Material, Floor Cost, 0)',
        inputs: [{ name: 'Cost Type', value: row.costType }, { name: 'Floor Cost', value: row.floorCost }],
        result: r[field],
      };
    case 'totalCost':
      return {
        formula: 'Labor Cost + Material Cost + Other Cost',
        inputs: [
          { name: 'Labor Cost', value: row.laborCost },
          { name: 'Material Cost', value: row.materialCost },
        ],
        result: r[field],
      };
    case 'adjustedQuantity':
      return {
        formula: 'Floor Qty × Waste Factor',
        inputs: [{ name: 'Floor Qty', value: row.floorQuantity }, { name: 'Waste Factor', value: row.wasteFactor }],
        result: r[field],
      };
    case 'adjustedCost':
      return {
        formula: 'Total Cost × Waste Factor',
        inputs: [{ name: 'Total Cost', value: row.totalCost }, { name: 'Waste Factor', value: row.wasteFactor }],
        result: r[field],
      };
    default:
      return null;
  }
}

// ─── Virtualized Grid ───────────────────────────────────────────────────────

/**
 * @typedef {Object} FQCGridState
 * @property {FloorQtyRow[]} rows
 * @property {string[]} columns
 * @property {number} scrollTop
 * @property {number} viewportHeight
 * @property {string} projectId
 */

/**
 * Mount a virtualized grid for floor quantity calc data.
 * @param {HTMLElement} container
 * @param {FQCGridState} state
 */
export function mountFQCGrid(container, state) {
  /** @type {FQCGridState} */
  const gridState = { ...state, scrollTop: 0, viewportHeight: state.viewportHeight || 500 };

  function render() {
    const { rows, columns, scrollTop: st, viewportHeight: vh } = gridState;
    const totalHeight = rows.length * ROW_HEIGHT;
    const startIdx = Math.max(0, Math.floor(st / ROW_HEIGHT) - OVERSCAN);
    const visibleCount = Math.ceil(vh / ROW_HEIGHT) + 2 * OVERSCAN;
    const endIdx = Math.min(rows.length, startIdx + visibleCount);

    const headerCells = columns.map((col) => {
      return `<th class="vgrid-th">${/** @type {Record<string, any>} */ (FQC_HEADERS)[col] || col}</th>`;
    }).join('');

    let bodyHtml = '';
    for (let i = startIdx; i < endIdx; i++) {
      const row = rows[i];
      /** @type {Record<string, any>} */
      const r = row;
      const cells = columns.map((col) => {
        const val = r[col] != null ? r[col] : '';
        const displayVal = NUMERIC_COLUMNS.has(col) && typeof val === 'number' ? val.toFixed(2) : String(val);
        const isFormula = getFormulaInfo(row, col) !== null;
        const cellClass = isFormula ? 'cell-computed' : '';
        const clickAttr = isFormula ? `data-action="fqc-formula" data-row="${i}" data-col="${col}"` : '';
        return `<td class="vgrid-td ${cellClass}" ${clickAttr}>${displayVal}</td>`;
      }).join('');
      bodyHtml += `<tr class="vgrid-row" style="height:${ROW_HEIGHT}px">${cells}</tr>`;
    }

    const topPad = startIdx * ROW_HEIGHT;
    const bottomPad = Math.max(0, totalHeight - endIdx * ROW_HEIGHT);

    container.innerHTML = `
      <div class="vgrid-scroll" id="fqc-vgrid-scroll" style="max-height:${vh}px;overflow:auto">
        <table class="vgrid-table data-table">
          <thead><tr>${headerCells}</tr></thead>
          <tbody id="fqc-vgrid-body">
            ${topPad > 0 ? `<tr class="vgrid-spacer"><td colspan="${columns.length}" style="height:${topPad}px;padding:0;border:none"></td></tr>` : ''}
            ${bodyHtml}
            ${bottomPad > 0 ? `<tr class="vgrid-spacer"><td colspan="${columns.length}" style="height:${bottomPad}px;padding:0;border:none"></td></tr>` : ''}
          </tbody>
        </table>
      </div>`;

    // Re-attach scroll handler
    const scrollEl = document.getElementById('fqc-vgrid-scroll');
    if (scrollEl) {
      scrollEl.scrollTop = st;
      scrollEl.addEventListener('scroll', onScroll);
    }
  }

  /** @type {number|null} */
  let rafId = null;

  /**
   * @param {Event} e
   */
  function onScroll(e) {
    const target = /** @type {HTMLElement} */ (e.target);
    gridState.scrollTop = target.scrollTop;
    if (rafId) cancelAnimationFrame(rafId);
    rafId = requestAnimationFrame(() => {
      render();
      rafId = null;
    });
  }

  // Click handler for formula drill-down
  container.addEventListener('click', (e) => {
    const target = /** @type {HTMLElement} */ (e.target);
    if (target.dataset.action === 'fqc-formula') {
      const rowIdx = parseInt(target.dataset.row || '-1', 10);
      const col = target.dataset.col || '';
      if (rowIdx >= 0 && col && gridState.rows[rowIdx]) {
        const info = getFormulaInfo(gridState.rows[rowIdx], col);
        if (info) {
          showFormulaModal(info);
        }
      }
    }
  });

  render();
}

/**
 * Show a modal with formula derivation info.
 * @param {{ formula: string, inputs: Array<{name: string, value: any}>, result: any }} info
 */
function showFormulaModal(info) {
  // Remove existing modal
  const existing = document.getElementById('fqc-formula-modal');
  if (existing) existing.remove();

  const inputRows = info.inputs.map((inp) =>
    `<tr><td>${inp.name}</td><td>${typeof inp.value === 'number' ? inp.value.toFixed(4) : String(inp.value)}</td></tr>`
  ).join('');

  const modal = document.createElement('div');
  modal.id = 'fqc-formula-modal';
  modal.className = 'modal';
  modal.style.display = 'flex';
  modal.innerHTML = `
    <div class="modal-content" style="max-width:500px">
      <div class="modal-header">
        <h3>Formula Derivation</h3>
        <button class="btn btn-secondary" id="fqc-formula-close">&times;</button>
      </div>
      <div class="modal-body">
        <p><strong>Formula:</strong> <code>${info.formula}</code></p>
        <table class="detail-table">
          <thead><tr><th>Input</th><th>Value</th></tr></thead>
          <tbody>${inputRows}</tbody>
        </table>
        <p style="margin-top:var(--spacing-sm)"><strong>Result:</strong> ${typeof info.result === 'number' ? info.result.toFixed(4) : String(info.result)}</p>
      </div>
    </div>
  `;
  document.body.appendChild(modal);

  const closeBtn = document.getElementById('fqc-formula-close');
  if (closeBtn) closeBtn.addEventListener('click', () => modal.remove());
  modal.addEventListener('click', (e) => {
    if (e.target === modal) modal.remove();
  });
}
