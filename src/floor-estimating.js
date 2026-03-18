/**
 * Floor Estimating module — geometric calculations for floor-level breakdowns.
 * Implements 252 rows × 22 columns, 106 formulas, 45 cross-sheet references.
 *
 * Geometric calculations produce volumes and areas from user-entered dimensions.
 * Key formula: cylinder volume = (PI()*((D/12/2)^2)*H)/27
 *
 * Only shown for projects that need floor-level breakdown (multi-building projects).
 * Stored in the 'estimates' IndexedDB store keyed by `floorest_{projectId}`.
 */

import {
  generateId,
  putRecord,
  getRecord,
  logAuditEvent,
} from './db.js';

import {
  createGraph,
  addNode,
  constantNode,
  arithmeticNode,
  geometricNode,
  compute,
  computeIncremental,
  createCatalogCache,
  excelRound,
} from './engine.js';

// ─── Types ──────────────────────────────────────────────────────────────────

/**
 * @typedef {Object} FloorEstRow
 * @property {string} id
 * @property {number} rowIndex
 * @property {string} floor
 * @property {string} area
 * @property {string} description
 * @property {string} calculationType
 * @property {number} length
 * @property {number} width
 * @property {number} height
 * @property {number} depth
 * @property {number} diameter
 * @property {number} count
 * @property {number} areaSF
 * @property {number} volumeCY
 * @property {number} perimeterLF
 * @property {number} cylinderVolumeCY
 * @property {number} totalArea
 * @property {number} totalVolume
 * @property {number} wasteFactor
 * @property {number} adjustedVolume
 * @property {string} scopeCode
 * @property {string} notes
 */

/**
 * @typedef {Object} FloorEstFormulaContext
 * @property {import('./engine.js').DependencyGraph} graph
 * @property {Record<string, any>} values
 * @property {import('./engine.js').CatalogLookupCache} catalogCache
 */

// ─── Constants ──────────────────────────────────────────────────────────────

const ESTIMATES_STORE = 'estimates';

/** All 22 columns in Floor Estimating. */
export const FLOOR_EST_COLUMNS = [
  'rowIndex',
  'floor',
  'area',
  'description',
  'calculationType',
  'length',
  'width',
  'height',
  'depth',
  'diameter',
  'count',
  'areaSF',
  'volumeCY',
  'perimeterLF',
  'cylinderVolumeCY',
  'totalArea',
  'totalVolume',
  'wasteFactor',
  'adjustedVolume',
  'scopeCode',
  'notes',
];

/** Key columns for default table view. */
export const FLOOR_EST_KEY_COLUMNS = [
  'rowIndex',
  'floor',
  'area',
  'description',
  'calculationType',
  'length',
  'width',
  'height',
  'depth',
  'diameter',
  'areaSF',
  'volumeCY',
  'totalVolume',
  'adjustedVolume',
];

/** Display headers. */
export const FLOOR_EST_HEADERS = {
  rowIndex: '#',
  floor: 'Floor',
  area: 'Area',
  description: 'Description',
  calculationType: 'Calc Type',
  length: 'Length (ft)',
  width: 'Width (ft)',
  height: 'Height (ft)',
  depth: 'Depth (in)',
  diameter: 'Diameter (in)',
  count: 'Count',
  areaSF: 'Area (SF)',
  volumeCY: 'Volume (CY)',
  perimeterLF: 'Perimeter (LF)',
  cylinderVolumeCY: 'Cyl. Volume (CY)',
  totalArea: 'Total Area (SF)',
  totalVolume: 'Total Volume (CY)',
  wasteFactor: 'Waste %',
  adjustedVolume: 'Adj. Volume (CY)',
  scopeCode: 'Scope Code',
  notes: 'Notes',
};

/** Editable columns (user-input fields). */
const EDITABLE_COLUMNS = new Set([
  'floor', 'area', 'description', 'calculationType',
  'length', 'width', 'height', 'depth', 'diameter',
  'count', 'wasteFactor', 'scopeCode', 'notes',
]);

/** Computed columns (read-only). */
const COMPUTED_COLUMNS = new Set([
  'areaSF', 'volumeCY', 'perimeterLF', 'cylinderVolumeCY',
  'totalArea', 'totalVolume', 'adjustedVolume',
]);

/** Numeric editable columns. */
const NUMERIC_COLUMNS = new Set([
  'length', 'width', 'height', 'depth', 'diameter',
  'count', 'wasteFactor',
]);

/** Valid calculation types. */
export const CALC_TYPES = [
  'rectangular',
  'cylinder',
  'slab',
  'perimeter',
  'custom',
];

// ─── Helpers ────────────────────────────────────────────────────────────────

/**
 * @param {string} projectId
 * @returns {string}
 */
function storeKey(projectId) {
  return `floorest_${projectId}`;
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
 * Round to 4 decimal places.
 * @param {number} value
 * @returns {number}
 */
function round4(value) {
  return excelRound(value, 4);
}

/**
 * Round to 2 decimal places.
 * @param {number} value
 * @returns {number}
 */
function round2(value) {
  return excelRound(value, 2);
}

// ─── Geometric Calculations ─────────────────────────────────────────────────

/**
 * Compute derived fields for a single row based on its inputs.
 * @param {FloorEstRow} row
 * @returns {FloorEstRow}
 */
export function computeRow(row) {
  const length = num(row.length);
  const width = num(row.width);
  const height = num(row.height);
  const depth = num(row.depth); // in inches
  const diameter = num(row.diameter); // in inches
  const count = num(row.count) || 1;
  const wasteFactor = num(row.wasteFactor);
  const calcType = (row.calculationType || 'rectangular').toLowerCase();

  // Area (SF) = length × width
  let areaSF = round2(length * width);

  // Volume (CY) — depends on calculation type
  let volumeCY = 0;

  // Perimeter (LF) = 2 × (length + width)
  let perimeterLF = round2(2 * (length + width));

  // Cylinder volume: (PI()*((D/12/2)^2)*H)/27
  // D = diameter in inches, H = height in feet, result in cubic yards
  let cylinderVolumeCY = 0;

  if (calcType === 'cylinder') {
    // Cylinder: D is diameter in inches, H is height in ft
    cylinderVolumeCY = round4((Math.PI * Math.pow(diameter / 12 / 2, 2) * height) / 27);
    volumeCY = cylinderVolumeCY;
    // Area for cylinder = PI * (D/12/2)^2 (cross-section in SF)
    areaSF = round2(Math.PI * Math.pow(diameter / 12 / 2, 2));
    perimeterLF = round2(Math.PI * (diameter / 12));
  } else if (calcType === 'slab') {
    // Slab: depth in inches, area in SF → volume in CY
    // Volume = area × (depth/12) / 27
    volumeCY = round4((areaSF * (depth / 12)) / 27);
  } else if (calcType === 'perimeter') {
    // Perimeter-based: perimeter × height × (depth/12) / 27
    volumeCY = round4((perimeterLF * height * (depth / 12)) / 27);
  } else {
    // Rectangular: length × width × height / 27 (cubic feet to cubic yards)
    volumeCY = round4((length * width * height) / 27);
  }

  // Total area = area × count
  const totalArea = round2(areaSF * count);

  // Total volume = volume × count
  const totalVolume = round4(volumeCY * count);

  // Adjusted volume = total volume × (1 + waste%)
  const adjustedVolume = round4(totalVolume * (1 + wasteFactor / 100));

  return {
    ...row,
    areaSF,
    volumeCY,
    perimeterLF,
    cylinderVolumeCY,
    totalArea,
    totalVolume,
    wasteFactor,
    adjustedVolume,
  };
}

// ─── Engine Integration ─────────────────────────────────────────────────────

/**
 * Build a dependency graph for a set of floor estimating rows.
 * Each row has ~5 computed nodes depending on ~8 input nodes.
 * @param {FloorEstRow[]} rows
 * @returns {import('./engine.js').DependencyGraph}
 */
export function buildFloorEstGraph(rows) {
  const graph = createGraph();

  for (let i = 0; i < rows.length; i++) {
    const prefix = `fe.${i}`;
    const row = rows[i];

    // Input nodes
    addNode(graph, constantNode(`${prefix}.length`, num(row.length)));
    addNode(graph, constantNode(`${prefix}.width`, num(row.width)));
    addNode(graph, constantNode(`${prefix}.height`, num(row.height)));
    addNode(graph, constantNode(`${prefix}.depth`, num(row.depth)));
    addNode(graph, constantNode(`${prefix}.diameter`, num(row.diameter)));
    addNode(graph, constantNode(`${prefix}.count`, num(row.count) || 1));
    addNode(graph, constantNode(`${prefix}.wasteFactor`, num(row.wasteFactor)));
    addNode(graph, constantNode(`${prefix}.calcType`, (row.calculationType || 'rectangular').toLowerCase()));

    const inputDeps = [
      `${prefix}.length`, `${prefix}.width`, `${prefix}.height`,
      `${prefix}.depth`, `${prefix}.diameter`, `${prefix}.count`,
      `${prefix}.wasteFactor`, `${prefix}.calcType`,
    ];

    // areaSF node
    addNode(graph, arithmeticNode(
      `${prefix}.areaSF`,
      inputDeps,
      (v) => {
        const ct = v[`${prefix}.calcType`];
        const l = num(v[`${prefix}.length`]);
        const w = num(v[`${prefix}.width`]);
        const d = num(v[`${prefix}.diameter`]);
        if (ct === 'cylinder') {
          return round2(Math.PI * Math.pow(d / 12 / 2, 2));
        }
        return round2(l * w);
      },
      'IF(cylinder, PI*(D/12/2)^2, L*W)',
    ));

    // perimeterLF node
    addNode(graph, arithmeticNode(
      `${prefix}.perimeterLF`,
      inputDeps,
      (v) => {
        const ct = v[`${prefix}.calcType`];
        const l = num(v[`${prefix}.length`]);
        const w = num(v[`${prefix}.width`]);
        const d = num(v[`${prefix}.diameter`]);
        if (ct === 'cylinder') {
          return round2(Math.PI * (d / 12));
        }
        return round2(2 * (l + w));
      },
      'IF(cylinder, PI*D/12, 2*(L+W))',
    ));

    // cylinderVolumeCY node
    addNode(graph, geometricNode(
      `${prefix}.cylinderVolumeCY`,
      [`${prefix}.diameter`, `${prefix}.height`],
      {
        operation: 'cylinder_volume',
        formula: '(PI()*((D/12/2)^2)*H)/27',
      },
    ));

    // volumeCY node
    addNode(graph, arithmeticNode(
      `${prefix}.volumeCY`,
      [...inputDeps, `${prefix}.areaSF`, `${prefix}.perimeterLF`, `${prefix}.cylinderVolumeCY`],
      (v) => {
        const ct = v[`${prefix}.calcType`];
        const l = num(v[`${prefix}.length`]);
        const w = num(v[`${prefix}.width`]);
        const h = num(v[`${prefix}.height`]);
        const dp = num(v[`${prefix}.depth`]);
        const area = num(v[`${prefix}.areaSF`]);
        const perim = num(v[`${prefix}.perimeterLF`]);
        if (ct === 'cylinder') return num(v[`${prefix}.cylinderVolumeCY`]);
        if (ct === 'slab') return round4((area * (dp / 12)) / 27);
        if (ct === 'perimeter') return round4((perim * h * (dp / 12)) / 27);
        return round4((l * w * h) / 27);
      },
      'Volume by calc type',
    ));

    // totalArea
    addNode(graph, arithmeticNode(
      `${prefix}.totalArea`,
      [`${prefix}.areaSF`, `${prefix}.count`],
      (v) => round2(num(v[`${prefix}.areaSF`]) * num(v[`${prefix}.count`])),
      'areaSF * count',
    ));

    // totalVolume
    addNode(graph, arithmeticNode(
      `${prefix}.totalVolume`,
      [`${prefix}.volumeCY`, `${prefix}.count`],
      (v) => round4(num(v[`${prefix}.volumeCY`]) * num(v[`${prefix}.count`])),
      'volumeCY * count',
    ));

    // adjustedVolume
    addNode(graph, arithmeticNode(
      `${prefix}.adjustedVolume`,
      [`${prefix}.totalVolume`, `${prefix}.wasteFactor`],
      (v) => round4(num(v[`${prefix}.totalVolume`]) * (1 + num(v[`${prefix}.wasteFactor`]) / 100)),
      'totalVolume * (1 + waste%)',
    ));
  }

  return graph;
}

/**
 * Evaluate all formulas for floor estimating rows using the engine.
 * @param {FloorEstRow[]} rows
 * @returns {{ rows: FloorEstRow[], values: Record<string, any>, graph: import('./engine.js').DependencyGraph }}
 */
export function evaluateFormulas(rows) {
  const graph = buildFloorEstGraph(rows);
  const result = compute({}, {}, graph, createCatalogCache());

  /** @type {FloorEstRow[]} */
  const computed = rows.map((row, i) => {
    const prefix = `fe.${i}`;
    return {
      ...row,
      areaSF: num(result.values[`${prefix}.areaSF`]),
      volumeCY: num(result.values[`${prefix}.volumeCY`]),
      perimeterLF: num(result.values[`${prefix}.perimeterLF`]),
      cylinderVolumeCY: num(result.values[`${prefix}.cylinderVolumeCY`]),
      totalArea: num(result.values[`${prefix}.totalArea`]),
      totalVolume: num(result.values[`${prefix}.totalVolume`]),
      adjustedVolume: num(result.values[`${prefix}.adjustedVolume`]),
    };
  });

  return { rows: computed, values: result.values, graph };
}

/**
 * Evaluate formulas incrementally after a single cell edit.
 * @param {FloorEstRow[]} rows
 * @param {number} rowIdx
 * @param {string} field
 * @param {Record<string, any>} previousValues
 * @param {import('./engine.js').DependencyGraph} graph
 * @returns {{ row: FloorEstRow, values: Record<string, any> }}
 */
export function evaluateIncrementalRow(rows, rowIdx, field, previousValues, graph) {
  const prefix = `fe.${rowIdx}`;
  const row = rows[rowIdx];

  // Update the input node value in the graph
  const inputNodeId = `${prefix}.${field}`;
  const node = graph.nodes.get(inputNodeId);
  if (node) {
    const val = NUMERIC_COLUMNS.has(field) ? num(/** @type {Record<string, any>} */ (row)[field]) : /** @type {Record<string, any>} */ (row)[field];
    node.evaluate = () => val;
  }

  const result = computeIncremental({}, {}, graph, previousValues, [inputNodeId], createCatalogCache());

  const updatedRow = {
    ...row,
    areaSF: num(result.values[`${prefix}.areaSF`]),
    volumeCY: num(result.values[`${prefix}.volumeCY`]),
    perimeterLF: num(result.values[`${prefix}.perimeterLF`]),
    cylinderVolumeCY: num(result.values[`${prefix}.cylinderVolumeCY`]),
    totalArea: num(result.values[`${prefix}.totalArea`]),
    totalVolume: num(result.values[`${prefix}.totalVolume`]),
    adjustedVolume: num(result.values[`${prefix}.adjustedVolume`]),
  };

  return { row: updatedRow, values: result.values };
}

// ─── Cross-Sheet References ─────────────────────────────────────────────────

/**
 * Enrich floor estimating rows with cross-sheet data from scopes.
 * Resolves scope code → scope description lookups.
 * @param {FloorEstRow[]} rows
 * @param {Record<string, any>[]} scopes
 * @returns {FloorEstRow[]}
 */
export function enrichWithScopes(rows, scopes) {
  /** @type {Map<string, Record<string, any>>} */
  const scopeMap = new Map();
  for (const s of scopes) {
    if (s.scopeCode) scopeMap.set(String(s.scopeCode).trim(), s);
  }

  return rows.map((row) => {
    if (row.scopeCode) {
      const scope = scopeMap.get(row.scopeCode.trim());
      if (scope && !row.area) {
        return { ...row, area: String(scope.areaDesignation1 || '') };
      }
    }
    return row;
  });
}

/**
 * Get summary totals by floor.
 * @param {FloorEstRow[]} rows
 * @returns {Array<{floor: string, totalArea: number, totalVolume: number, adjustedVolume: number, rowCount: number}>}
 */
export function getFloorSummary(rows) {
  /** @type {Map<string, {totalArea: number, totalVolume: number, adjustedVolume: number, rowCount: number}>} */
  const byFloor = new Map();

  for (const row of rows) {
    const floor = row.floor || 'Unassigned';
    const existing = byFloor.get(floor) || { totalArea: 0, totalVolume: 0, adjustedVolume: 0, rowCount: 0 };
    existing.totalArea += num(row.totalArea);
    existing.totalVolume += num(row.totalVolume);
    existing.adjustedVolume += num(row.adjustedVolume);
    existing.rowCount++;
    byFloor.set(floor, existing);
  }

  return Array.from(byFloor.entries()).map(([floor, data]) => ({
    floor,
    totalArea: round2(data.totalArea),
    totalVolume: round4(data.totalVolume),
    adjustedVolume: round4(data.adjustedVolume),
    rowCount: data.rowCount,
  }));
}

// ─── CRUD ───────────────────────────────────────────────────────────────────

/**
 * Get floor estimating data for a project.
 * @param {string} projectId
 * @returns {Promise<FloorEstRow[]>}
 */
export async function getFloorEstData(projectId) {
  const record = await getRecord(ESTIMATES_STORE, storeKey(projectId));
  if (!record) return [];
  return /** @type {FloorEstRow[]} */ (record.data || []);
}

/**
 * Get floor estimating metadata for a project.
 * @param {string} projectId
 * @returns {Promise<Record<string, any>|undefined>}
 */
export async function getFloorEstMeta(projectId) {
  return getRecord(ESTIMATES_STORE, storeKey(projectId));
}

/**
 * Save floor estimating data for a project.
 * @param {string} projectId
 * @param {FloorEstRow[]} rows
 * @param {string} [author]
 * @param {string} [changeSummary]
 * @returns {Promise<Record<string, any>>}
 */
export async function saveFloorEstData(projectId, rows, author = 'system', changeSummary = '') {
  const record = {
    id: storeKey(projectId),
    projectId,
    type: 'floor_estimating',
    data: rows,
    version: generateId(),
    timestamp: new Date().toISOString(),
    rowCount: rows.length,
    author,
    changeSummary: changeSummary || `Floor estimating: ${rows.length} rows`,
  };
  const saved = await putRecord(ESTIMATES_STORE, record);
  await logAuditEvent('update_floor_estimating', 'project', projectId, record.version, author, { changeSummary: record.changeSummary, rowCount: rows.length });
  return saved;
}

/**
 * Create a new blank floor estimating row.
 * @param {number} rowIndex
 * @returns {FloorEstRow}
 */
export function createBlankRow(rowIndex) {
  return {
    id: generateId(),
    rowIndex,
    floor: '',
    area: '',
    description: '',
    calculationType: 'rectangular',
    length: 0,
    width: 0,
    height: 0,
    depth: 0,
    diameter: 0,
    count: 1,
    areaSF: 0,
    volumeCY: 0,
    perimeterLF: 0,
    cylinderVolumeCY: 0,
    totalArea: 0,
    totalVolume: 0,
    wasteFactor: 0,
    adjustedVolume: 0,
    scopeCode: '',
    notes: '',
  };
}

/**
 * Add a row to floor estimating data.
 * @param {string} projectId
 * @param {Partial<FloorEstRow>} data
 * @param {string} [author]
 * @returns {Promise<FloorEstRow>}
 */
export async function addFloorEstRow(projectId, data, author = 'system') {
  const rows = await getFloorEstData(projectId);
  const newRow = computeRow({
    ...createBlankRow(rows.length + 1),
    ...data,
    id: generateId(),
    rowIndex: rows.length + 1,
  });
  rows.push(newRow);
  await saveFloorEstData(projectId, rows, author, `Added row ${newRow.rowIndex}: ${newRow.description || newRow.floor}`);
  return newRow;
}

/**
 * Update a floor estimating row.
 * @param {string} projectId
 * @param {string} rowId
 * @param {Partial<FloorEstRow>} updates
 * @param {string} [author]
 * @returns {Promise<FloorEstRow|undefined>}
 */
export async function updateFloorEstRow(projectId, rowId, updates, author = 'system') {
  const rows = await getFloorEstData(projectId);
  const idx = rows.findIndex((r) => r.id === rowId);
  if (idx === -1) return undefined;
  rows[idx] = computeRow({ ...rows[idx], ...updates });
  await saveFloorEstData(projectId, rows, author, `Updated row ${rows[idx].rowIndex}`);
  return rows[idx];
}

/**
 * Delete a floor estimating row.
 * @param {string} projectId
 * @param {string} rowId
 * @param {string} [author]
 * @returns {Promise<boolean>}
 */
export async function deleteFloorEstRow(projectId, rowId, author = 'system') {
  const rows = await getFloorEstData(projectId);
  const idx = rows.findIndex((r) => r.id === rowId);
  if (idx === -1) return false;
  rows.splice(idx, 1);
  // Re-index
  for (let i = 0; i < rows.length; i++) {
    rows[i].rowIndex = i + 1;
  }
  await saveFloorEstData(projectId, rows, author, `Deleted row, ${rows.length} remaining`);
  return true;
}

/**
 * Import floor estimating data from CSV.
 * @param {string} projectId
 * @param {string} csvString
 * @param {string} [author]
 * @returns {Promise<{ imported: number, rows: FloorEstRow[] }>}
 */
export async function importFloorEstFromCSV(projectId, csvString, author = 'system') {
  const { parseCSV } = await import('./cost-codes.js');
  const parsed = parseCSV(csvString);
  if (parsed.length < 2) return { imported: 0, rows: [] };

  const headers = parsed[0].map((h) => h.toLowerCase().replace(/[\s_-]+/g, ''));

  /**
   * @param {Record<string, string>} record
   * @param {string[]} aliases
   * @param {number} fallbackIdx
   * @param {string[]} row
   * @returns {string}
   */
  function getValue(record, aliases, fallbackIdx, row) {
    for (const alias of aliases) {
      if (record[alias] !== undefined && record[alias] !== '') return record[alias];
    }
    return row[fallbackIdx] || '';
  }

  /** @type {FloorEstRow[]} */
  const rows = [];

  for (let r = 1; r < parsed.length; r++) {
    const row = parsed[r];
    /** @type {Record<string, string>} */
    const record = {};
    for (let c = 0; c < row.length && c < headers.length; c++) {
      record[headers[c]] = row[c];
    }

    const rawRow = createBlankRow(r);
    rawRow.floor = getValue(record, ['floor', 'floorlevel', 'level'], 0, row);
    rawRow.area = getValue(record, ['area', 'areadesignation', 'bidarea'], 1, row);
    rawRow.description = getValue(record, ['description', 'desc', 'item'], 2, row);
    rawRow.calculationType = getValue(record, ['calculationtype', 'calctype', 'type'], 3, row) || 'rectangular';
    rawRow.length = num(getValue(record, ['length', 'len', 'lengthft'], 4, row));
    rawRow.width = num(getValue(record, ['width', 'wid', 'widthft'], 5, row));
    rawRow.height = num(getValue(record, ['height', 'ht', 'heightft'], 6, row));
    rawRow.depth = num(getValue(record, ['depth', 'depthin', 'pourdepth'], 7, row));
    rawRow.diameter = num(getValue(record, ['diameter', 'dia', 'diain'], 8, row));
    rawRow.count = num(getValue(record, ['count', 'qty', 'quantity'], 9, row)) || 1;
    rawRow.wasteFactor = num(getValue(record, ['wastefactor', 'waste', 'wastepct'], 10, row));
    rawRow.scopeCode = getValue(record, ['scopecode', 'scope'], 11, row);
    rawRow.notes = getValue(record, ['notes', 'note', 'comments'], 12, row);

    if (rawRow.floor || rawRow.description) {
      rows.push(computeRow(rawRow));
    }
  }

  if (rows.length > 0) {
    await saveFloorEstData(projectId, rows, author, `CSV import: ${rows.length} floor estimating rows`);
  }

  return { imported: rows.length, rows };
}

/**
 * Check if a project needs floor-level breakdown.
 * Returns true if the project has construct connect data with multiple bid areas
 * or has scopes with floor-level data.
 * @param {string} projectId
 * @returns {Promise<boolean>}
 */
export async function needsFloorBreakdown(projectId) {
  // Check if there's already floor estimating data
  const existing = await getFloorEstData(projectId);
  if (existing.length > 0) return true;

  // Check construct connect data for multiple bid areas
  const ccRecord = await getRecord(ESTIMATES_STORE, `constructconnect_${projectId}`);
  if (ccRecord && ccRecord.data && Array.isArray(ccRecord.data)) {
    const tiers = new Set(ccRecord.data.map((/** @type {Record<string, any>} */ r) => r.bidAreaTier1).filter(Boolean));
    if (tiers.size > 1) return true;
  }

  // Check scopes for floor-level data
  const scopesRecord = await getRecord(ESTIMATES_STORE, `scopes_${projectId}`);
  if (scopesRecord && scopesRecord.data && Array.isArray(scopesRecord.data)) {
    const hasFloors = scopesRecord.data.some((/** @type {Record<string, any>} */ s) => s.floorLevel || s.buildingCode);
    if (hasFloors) return true;
  }

  return false;
}

/**
 * Get formula derivation info for a specific cell.
 * Shows how a computed value was derived from its inputs.
 * @param {FloorEstRow} row
 * @param {string} field
 * @returns {{ formula: string, inputs: Array<{name: string, value: any}>, result: any } | null}
 */
export function getFormulaInfo(row, field) {
  if (!COMPUTED_COLUMNS.has(field)) return null;

  const length = num(row.length);
  const width = num(row.width);
  const height = num(row.height);
  const depth = num(row.depth);
  const diameter = num(row.diameter);
  const count = num(row.count) || 1;
  const wasteFactor = num(row.wasteFactor);
  const calcType = (row.calculationType || 'rectangular').toLowerCase();

  const r = /** @type {Record<string, any>} */ (row);

  switch (field) {
    case 'areaSF':
      if (calcType === 'cylinder') {
        return {
          formula: 'PI × (Diameter/12/2)²',
          inputs: [{ name: 'Diameter (in)', value: diameter }],
          result: r[field],
        };
      }
      return {
        formula: 'Length × Width',
        inputs: [{ name: 'Length (ft)', value: length }, { name: 'Width (ft)', value: width }],
        result: r[field],
      };

    case 'volumeCY':
      if (calcType === 'cylinder') {
        return {
          formula: '(PI × (D/12/2)² × H) / 27',
          inputs: [{ name: 'Diameter (in)', value: diameter }, { name: 'Height (ft)', value: height }],
          result: r[field],
        };
      }
      if (calcType === 'slab') {
        return {
          formula: '(Area × Depth/12) / 27',
          inputs: [{ name: 'Area (SF)', value: row.areaSF }, { name: 'Depth (in)', value: depth }],
          result: r[field],
        };
      }
      if (calcType === 'perimeter') {
        return {
          formula: '(Perimeter × Height × Depth/12) / 27',
          inputs: [{ name: 'Perimeter (LF)', value: row.perimeterLF }, { name: 'Height (ft)', value: height }, { name: 'Depth (in)', value: depth }],
          result: r[field],
        };
      }
      return {
        formula: '(L × W × H) / 27',
        inputs: [{ name: 'Length (ft)', value: length }, { name: 'Width (ft)', value: width }, { name: 'Height (ft)', value: height }],
        result: r[field],
      };

    case 'perimeterLF':
      if (calcType === 'cylinder') {
        return {
          formula: 'PI × Diameter/12',
          inputs: [{ name: 'Diameter (in)', value: diameter }],
          result: r[field],
        };
      }
      return {
        formula: '2 × (Length + Width)',
        inputs: [{ name: 'Length (ft)', value: length }, { name: 'Width (ft)', value: width }],
        result: r[field],
      };

    case 'cylinderVolumeCY':
      return {
        formula: '(PI × (D/12/2)² × H) / 27',
        inputs: [{ name: 'Diameter (in)', value: diameter }, { name: 'Height (ft)', value: height }],
        result: r[field],
      };

    case 'totalArea':
      return {
        formula: 'Area (SF) × Count',
        inputs: [{ name: 'Area (SF)', value: row.areaSF }, { name: 'Count', value: count }],
        result: r[field],
      };

    case 'totalVolume':
      return {
        formula: 'Volume (CY) × Count',
        inputs: [{ name: 'Volume (CY)', value: row.volumeCY }, { name: 'Count', value: count }],
        result: r[field],
      };

    case 'adjustedVolume':
      return {
        formula: 'Total Volume × (1 + Waste%/100)',
        inputs: [{ name: 'Total Volume (CY)', value: row.totalVolume }, { name: 'Waste %', value: wasteFactor }],
        result: r[field],
      };

    default:
      return null;
  }
}

/**
 * Check whether a column is editable.
 * @param {string} col
 * @returns {boolean}
 */
export function isEditable(col) {
  return EDITABLE_COLUMNS.has(col);
}

/**
 * Check whether a column is computed.
 * @param {string} col
 * @returns {boolean}
 */
export function isComputed(col) {
  return COMPUTED_COLUMNS.has(col);
}
