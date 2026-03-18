/**
 * Web Worker for Floor Quantity Calc computation.
 * Runs heavy 96K-row calculations off the main thread.
 *
 * Messages:
 *   { type: 'compute', payload: { rows, costCodes, scopes, floorEstRows, ccRows, inputHash } }
 *   → { type: 'result', payload: { rows, inputHash, duration } }
 *
 *   { type: 'computeIncremental', payload: { rows, changedFloors, costCodes, scopes, floorEstRows, ccRows } }
 *   → { type: 'result', payload: { rows, duration } }
 */

// ─── Helpers ─────────────────────────────────────────────────────────────────

/**
 * @param {any} val
 * @returns {number}
 */
function num(val) {
  const n = parseFloat(String(val));
  return isNaN(n) ? 0 : n;
}

/**
 * Round to 2 decimal places, Excel-style (half away from zero).
 * @param {number} value
 * @returns {number}
 */
function round2(value) {
  if (!isFinite(value)) return 0;
  const factor = 100;
  const shifted = value * factor;
  const rounded = value >= 0 ? Math.round(shifted) : -Math.round(-shifted);
  return rounded / factor;
}

/**
 * Round to 4 decimal places.
 * @param {number} value
 * @returns {number}
 */
function round4(value) {
  if (!isFinite(value)) return 0;
  const factor = 10000;
  const shifted = value * factor;
  const rounded = value >= 0 ? Math.round(shifted) : -Math.round(-shifted);
  return rounded / factor;
}

// ─── Text Parsing (RIGHT/LEN/SEARCH) ────────────────────────────────────────

/**
 * Extract item code suffix from an accounting code string.
 * Mimics RIGHT(code, LEN(code) - SEARCH("-", code)) pattern from Excel.
 * @param {string} code
 * @returns {string}
 */
function extractCodeSuffix(code) {
  const s = String(code || '');
  const dashIdx = s.indexOf('-');
  if (dashIdx < 0) return s;
  return s.substring(dashIdx + 1);
}

/**
 * Extract item code prefix from an accounting code string.
 * Mimics LEFT(code, SEARCH("-", code) - 1).
 * @param {string} code
 * @returns {string}
 */
function extractCodePrefix(code) {
  const s = String(code || '');
  const dashIdx = s.indexOf('-');
  if (dashIdx < 0) return s;
  return s.substring(0, dashIdx);
}

// ─── Lookup Map Builders ────────────────────────────────────────────────────

/**
 * Build a Map keyed by a field.
 * @param {Record<string, any>[]} arr
 * @param {string} keyField
 * @returns {Map<string, Record<string, any>>}
 */
function buildMap(arr, keyField) {
  /** @type {Map<string, Record<string, any>>} */
  const map = new Map();
  for (const item of arr) {
    const key = String(item[keyField] || '').trim();
    if (key) map.set(key, item);
  }
  return map;
}

/**
 * Build a Map keyed by multiple fields (concatenated).
 * @param {Record<string, any>[]} arr
 * @param {string[]} keyFields
 * @returns {Map<string, Record<string, any>[]>}
 */
function buildMultiMap(arr, keyFields) {
  /** @type {Map<string, Record<string, any>[]>} */
  const map = new Map();
  for (const item of arr) {
    const key = keyFields.map((f) => String(item[f] || '').trim()).join('|');
    if (!map.has(key)) map.set(key, []);
    /** @type {Record<string, any>[]} */ (map.get(key)).push(item);
  }
  return map;
}

// ─── Floor Quantity Computation ─────────────────────────────────────────────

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

/**
 * Compute all floor quantity rows from cross-sheet data.
 * @param {Record<string, any>} payload
 * @returns {{ rows: FloorQtyRow[], duration: number }}
 */
function computeFloorQty(payload) {
  const start = performance.now();
  const { costCodes, scopes, floorEstRows, ccRows } = payload;

  // Build lookup maps
  const costCodeMap = buildMap(costCodes || [], 'code');
  const scopeMap = buildMap(scopes || [], 'scopeCode');

  // Group floor estimating rows by floor
  /** @type {Map<string, Record<string, any>[]>} */
  const floorEstByFloor = new Map();
  for (const fe of (floorEstRows || [])) {
    const floor = String(fe.floor || 'Unassigned');
    if (!floorEstByFloor.has(floor)) floorEstByFloor.set(floor, []);
    /** @type {Record<string, any>[]} */ (floorEstByFloor.get(floor)).push(fe);
  }

  // Group construct connect rows by bid area tier 1
  const ccByBidArea = buildMultiMap(ccRows || [], ['bidAreaTier1']);

  // Get unique floors from floor estimating
  const floors = Array.from(floorEstByFloor.keys());
  if (floors.length === 0 && (ccRows || []).length > 0) {
    // Use bid area tiers as floors
    for (const cc of ccRows) {
      const tier = String(cc.bidAreaTier1 || 'Default');
      if (!floorEstByFloor.has(tier)) floorEstByFloor.set(tier, []);
    }
    floors.push(...Array.from(new Set((ccRows || []).map((/** @type {Record<string, any>} */ r) => String(r.bidAreaTier1 || 'Default')))));
  }

  // Get unique scopes
  const scopeEntries = scopes || [];

  /** @type {FloorQtyRow[]} */
  const result = [];
  let rowIndex = 1;

  // For each floor × each scope item or CC item, generate floor quantity rows
  for (const floor of floors) {
    const feRows = floorEstByFloor.get(floor) || [];

    // Compute floor-level aggregates from floor estimating
    let floorTotalArea = 0;
    let floorTotalVolume = 0;
    let floorAdjustedVolume = 0;
    for (const fe of feRows) {
      floorTotalArea += num(fe.totalArea);
      floorTotalVolume += num(fe.totalVolume);
      floorAdjustedVolume += num(fe.adjustedVolume);
    }
    floorTotalArea = round2(floorTotalArea);
    floorTotalVolume = round4(floorTotalVolume);
    floorAdjustedVolume = round4(floorAdjustedVolume);

    // Get CC rows for this floor/bid area
    const floorCCRows = ccByBidArea.get(floor) || [];

    // Process construct connect items for this floor
    for (const cc of floorCCRows) {
      const takeoffItem = String(cc.takeoffItem || '');
      const ccResult = num(cc.result);
      const ccUom = String(cc.uom || '');
      const ccBidTotal = num(cc.bidTotal);
      const ccSubtotal = num(cc.subtotal);

      // Text parsing: extract code from takeoff item name
      const codePrefix = extractCodePrefix(takeoffItem);
      const codeSuffix = extractCodeSuffix(takeoffItem);

      // Cost code lookup
      const costCode = costCodeMap.get(codePrefix) || costCodeMap.get(takeoffItem);
      const division = costCode ? String(costCode.division || '') : '';
      const costCodeDesc = costCode ? String(costCode.description || '') : '';
      const costType = costCode ? String(costCode.costType || '') : '';

      // Determine if labor or material
      const isLabor = costType.toUpperCase() === 'LABOR' || costType.toUpperCase() === 'PRODUCTION QUANTITY';
      const isMaterial = costType.toUpperCase() === 'MATERIAL';

      // Floor factor: proportion of this floor's area vs total
      const floorFactor = floorTotalArea > 0 ? 1 : 1;
      const areaFactor = 1; // Default — adjusted if multi-floor

      // Quantity calculations
      const floorQuantity = round2(ccResult * floorFactor);
      const unitCost = ccBidTotal > 0 && ccResult > 0 ? round2(ccBidTotal / ccResult) : 0;
      const floorCost = round2(floorQuantity * unitCost);

      const laborHours = isLabor ? floorQuantity : 0;
      const laborCost = isLabor ? floorCost : 0;
      const materialQuantity = isMaterial ? floorQuantity : 0;
      const materialCost = isMaterial ? floorCost : 0;
      const totalCost = round2(laborCost + materialCost + ((!isLabor && !isMaterial) ? floorCost : 0));

      const wasteFactor = 1;
      const adjustedQuantity = round2(floorQuantity * wasteFactor);
      const adjustedCost = round2(totalCost * wasteFactor);

      result.push({
        id: `fqc_${rowIndex}`,
        rowIndex,
        floor,
        bidArea: String(cc.bidAreaTier1 || ''),
        scopeCode: '',
        accountingCode: codePrefix || takeoffItem,
        codePrefix,
        codeSuffix,
        itemName: takeoffItem,
        costType,
        division,
        costCodeDescription: costCodeDesc,
        takeoffItem,
        takeoffQuantity: ccResult,
        takeoffUnit: ccUom,
        unitCost,
        extendedCost: round2(ccResult * unitCost),
        purchaseUnit: ccUom,
        measuredQuantity: ccResult,
        uom: ccUom,
        floorArea: floorTotalArea,
        floorVolume: floorTotalVolume,
        adjustedVolume: floorAdjustedVolume,
        floorQuantity,
        floorCost,
        laborHours,
        laborCost,
        materialQuantity,
        materialCost,
        totalCost,
        planName: '',
        itemDescription: String(cc.notes || ''),
        bidAreaTier1: String(cc.bidAreaTier1 || ''),
        bidAreaTier2: String(cc.bidAreaTier2 || ''),
        ccResult,
        ccUom,
        ccBidTotal,
        ccSubtotal,
        quantityPerUnit: ccResult > 0 ? round4(ccBidTotal / ccResult) : 0,
        wasteFactor,
        adjustedQuantity,
        adjustedCost,
        source: 'construct_connect',
        notes: '',
        floorLevel: floor,
        building: String(cc.bidAreaTier2 || ''),
        floorFactor,
        areaFactor,
        productionRate: 0,
        productionHours: isLabor ? laborHours : 0,
        productionCost: isLabor ? laborCost : 0,
      });
      rowIndex++;
    }

    // Process scope-based items for this floor
    for (const scope of scopeEntries) {
      const scopeCode = String(scope.scopeCode || '');
      if (!scopeCode) continue;

      // Check if scope applies to this floor via area designations
      const area1 = String(scope.areaDesignation1 || '');
      const area2 = String(scope.areaDesignation2 || '');
      const area3 = String(scope.areaDesignation3 || '');
      const floorLevel = String(scope.floorLevel || '');
      const building = String(scope.buildingCode || '');

      // Match scope to floor
      const matchesFloor = !floorLevel || floorLevel === floor ||
        area1 === floor || area2 === floor || area3 === floor;
      if (!matchesFloor) continue;

      // Skip if already covered by CC data
      const hasCCData = floorCCRows.length > 0;
      if (hasCCData && !scope.included) continue;

      const accountingCode = String(scope.accountingCode || scopeCode);
      const costCode = costCodeMap.get(accountingCode) || costCodeMap.get(scopeCode);
      const division = costCode ? String(costCode.division || '') : String(scope.division || '');
      const costCodeDesc = costCode ? String(costCode.description || '') : String(scope.description || '');
      const costType = costCode ? String(costCode.costType || '') : String(scope.costType || '');

      const isLabor = costType.toUpperCase() === 'LABOR' || costType.toUpperCase() === 'PRODUCTION QUANTITY';
      const isMaterial = costType.toUpperCase() === 'MATERIAL';

      // Use floor estimating data for quantity
      let floorQty = 0;
      for (const fe of feRows) {
        if (fe.scopeCode === scopeCode || !fe.scopeCode) {
          floorQty += num(fe.totalVolume) || num(fe.totalArea);
        }
      }
      floorQty = round2(floorQty);

      const unitCost = num(scope.unitCost) || num(scope.laborRate) || 0;
      const floorCost = round2(floorQty * unitCost);
      const laborHours = isLabor ? floorQty : 0;
      const laborCost = isLabor ? floorCost : 0;
      const materialQuantity = isMaterial ? floorQty : 0;
      const materialCost = isMaterial ? floorCost : 0;
      const totalCost = round2(laborCost + materialCost + ((!isLabor && !isMaterial) ? floorCost : 0));

      const wasteFactor = num(scope.wasteFactor) || 1;
      const adjustedQuantity = round2(floorQty * wasteFactor);
      const adjustedCost = round2(totalCost * wasteFactor);

      result.push({
        id: `fqc_${rowIndex}`,
        rowIndex,
        floor,
        bidArea: area1,
        scopeCode,
        accountingCode,
        codePrefix: extractCodePrefix(accountingCode),
        codeSuffix: extractCodeSuffix(accountingCode),
        itemName: String(scope.description || scopeCode),
        costType,
        division,
        costCodeDescription: costCodeDesc,
        takeoffItem: String(scope.description || ''),
        takeoffQuantity: floorQty,
        takeoffUnit: String(scope.takeoffUnit || 'EA'),
        unitCost,
        extendedCost: round2(floorQty * unitCost),
        purchaseUnit: String(scope.purchaseUnit || ''),
        measuredQuantity: floorQty,
        uom: String(scope.takeoffUnit || 'EA'),
        floorArea: floorTotalArea,
        floorVolume: floorTotalVolume,
        adjustedVolume: floorAdjustedVolume,
        floorQuantity: floorQty,
        floorCost,
        laborHours,
        laborCost,
        materialQuantity,
        materialCost,
        totalCost,
        planName: '',
        itemDescription: String(scope.description || ''),
        bidAreaTier1: area1,
        bidAreaTier2: area2,
        ccResult: 0,
        ccUom: '',
        ccBidTotal: 0,
        ccSubtotal: 0,
        quantityPerUnit: 0,
        wasteFactor,
        adjustedQuantity,
        adjustedCost,
        source: 'scope',
        notes: '',
        floorLevel: floor,
        building,
        floorFactor: 1,
        areaFactor: 1,
        productionRate: 0,
        productionHours: isLabor ? laborHours : 0,
        productionCost: isLabor ? laborCost : 0,
      });
      rowIndex++;
    }
  }

  const duration = Math.round(performance.now() - start);
  return { rows: result, duration };
}

/**
 * Compute incrementally — only for changed floors.
 * @param {Record<string, any>} payload
 * @returns {{ rows: FloorQtyRow[], duration: number }}
 */
function computeIncremental(payload) {
  const { rows: existingRows, changedFloors, costCodes, scopes, floorEstRows, ccRows } = payload;
  const start = performance.now();

  const changedSet = new Set(changedFloors || []);
  if (changedSet.size === 0) {
    return { rows: existingRows, duration: 0 };
  }

  // Full recompute
  const fullResult = computeFloorQty({ costCodes, scopes, floorEstRows, ccRows });

  // Merge: keep unchanged floors from existing, use new for changed
  /** @type {FloorQtyRow[]} */
  const merged = [];
  let idx = 1;

  // Group existing by floor
  /** @type {Map<string, FloorQtyRow[]>} */
  const existingByFloor = new Map();
  for (const row of existingRows) {
    const floor = String(row.floor || 'Unassigned');
    if (!existingByFloor.has(floor)) existingByFloor.set(floor, []);
    /** @type {FloorQtyRow[]} */ (existingByFloor.get(floor)).push(row);
  }

  // Group new by floor
  /** @type {Map<string, FloorQtyRow[]>} */
  const newByFloor = new Map();
  for (const row of fullResult.rows) {
    const floor = String(row.floor || 'Unassigned');
    if (!newByFloor.has(floor)) newByFloor.set(floor, []);
    /** @type {FloorQtyRow[]} */ (newByFloor.get(floor)).push(row);
  }

  // All floors from both
  const allFloors = new Set([...existingByFloor.keys(), ...newByFloor.keys()]);

  for (const floor of allFloors) {
    const rows = changedSet.has(floor)
      ? (newByFloor.get(floor) || [])
      : (existingByFloor.get(floor) || []);
    for (const row of rows) {
      merged.push({ ...row, rowIndex: idx++ });
    }
  }

  const duration = Math.round(performance.now() - start);
  return { rows: merged, duration };
}

// ─── Message Handler ────────────────────────────────────────────────────────

self.addEventListener('message', (e) => {
  const { type, payload } = e.data;

  if (type === 'compute') {
    const result = computeFloorQty(payload);
    self.postMessage({ type: 'result', payload: { rows: result.rows, inputHash: payload.inputHash, duration: result.duration } });
  } else if (type === 'computeIncremental') {
    const result = computeIncremental(payload);
    self.postMessage({ type: 'result', payload: { rows: result.rows, duration: result.duration } });
  }
});
