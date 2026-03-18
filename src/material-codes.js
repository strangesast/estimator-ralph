/**
 * Material Code Catalog module for ExcelEstimates.
 * Schema, CSV import, sample data, and UI for managing material codes.
 */

import { el, pageHeader, emptyState, formatCurrency } from './ui.js';
import {
  STORES,
  getAllRecords,
  putRecord,
  deleteRecord,
  createCatalogVersion,
  logAuditEvent,
} from './db.js';

// ===== Schema / Types =====

/**
 * @typedef {Object} MaterialCode
 * @property {string} id
 * @property {string} code - e.g. 'MAT-0920-001'
 * @property {string} description
 * @property {number} unit_cost - cost per purchase unit
 * @property {string} purchase_unit - e.g. 'bag', 'sheet', 'LF', 'SF', 'EA'
 * @property {string} supplier
 * @property {number} waste_factor_default - default waste % (e.g. 5 = 5%)
 * @property {string} [size] - product spec
 * @property {string} [weight] - product spec
 * @property {string} [color] - product spec
 * @property {string} [material_type] - product spec (e.g. 'Type X', 'Grade A')
 * @property {string} [manufacturer] - product spec
 * @property {string} createdAt
 * @property {string} updatedAt
 */

/** @type {string[]} */
const PURCHASE_UNITS = ['EA', 'SF', 'LF', 'SY', 'CY', 'bag', 'box', 'roll', 'sheet', 'gallon', 'ton', 'lb', 'bundle', 'pallet'];

// ===== CSV Import =====

/**
 * Parse a CSV string into an array of string arrays.
 * Handles quoted fields with commas and newlines inside quotes.
 * @param {string} csvString
 * @returns {string[][]}
 */
function parseCSV(csvString) {
  /** @type {string[][]} */
  const rows = [];
  let i = 0;
  const len = csvString.length;

  while (i < len) {
    /** @type {string[]} */
    const row = [];
    while (i < len) {
      let value = '';
      if (csvString[i] === '"') {
        i++;
        while (i < len) {
          if (csvString[i] === '"') {
            if (i + 1 < len && csvString[i + 1] === '"') {
              value += '"';
              i += 2;
            } else {
              i++;
              break;
            }
          } else {
            value += csvString[i];
            i++;
          }
        }
        if (i < len && csvString[i] === ',') {
          i++;
          row.push(value);
          continue;
        }
      } else {
        while (i < len && csvString[i] !== ',' && csvString[i] !== '\r' && csvString[i] !== '\n') {
          value += csvString[i];
          i++;
        }
        if (i < len && csvString[i] === ',') {
          i++;
          row.push(value);
          continue;
        }
      }
      row.push(value);
      break;
    }
    if (i < len && csvString[i] === '\r') i++;
    if (i < len && csvString[i] === '\n') i++;
    if (row.length > 0 && !(row.length === 1 && row[0] === '')) {
      rows.push(row);
    }
  }
  return rows;
}

/**
 * Normalize a header string to a canonical column name.
 * @param {string} header
 * @returns {string}
 */
function normalizeHeader(header) {
  return header.trim().toLowerCase().replace(/[\s_-]+/g, '_');
}

/**
 * Parse a numeric value from a string, stripping currency symbols and commas.
 * @param {string} raw
 * @param {number} fallback
 * @returns {number}
 */
function parseNumber(raw, fallback) {
  const cleaned = raw.replace(/[$,\s]/g, '');
  const num = parseFloat(cleaned);
  return isNaN(num) ? fallback : num;
}

/**
 * Import material codes from a CSV string.
 * Expected columns (flexible header matching): code, description, unit_cost, purchase_unit, supplier, waste_factor_default.
 * Creates a new catalog version after import.
 * @param {string} csvString
 * @returns {Promise<{imported: number, skipped: number, warnings: string[]}>}
 */
export async function importMaterialCodesFromCSV(csvString) {
  const rows = parseCSV(csvString);
  if (rows.length < 2) {
    return { imported: 0, skipped: 0, warnings: ['CSV has no data rows.'] };
  }

  const headers = rows[0].map(normalizeHeader);

  const codeIdx = headers.findIndex((h) => h === 'code' || h === 'material_code' || h === 'mat_code');
  const descIdx = headers.findIndex((h) => h === 'description' || h === 'desc' || h === 'name');
  const costIdx = headers.findIndex((h) => h === 'unit_cost' || h === 'cost' || h === 'price' || h === 'unit_price');
  const unitIdx = headers.findIndex((h) => h === 'purchase_unit' || h === 'unit' || h === 'uom');
  const supplierIdx = headers.findIndex((h) => h === 'supplier' || h === 'vendor');
  const wasteIdx = headers.findIndex((h) => h === 'waste_factor_default' || h === 'waste' || h === 'waste_factor' || h === 'waste_%');
  const sizeIdx = headers.findIndex((h) => h === 'size');
  const weightIdx = headers.findIndex((h) => h === 'weight');
  const colorIdx = headers.findIndex((h) => h === 'color');
  const typeIdx = headers.findIndex((h) => h === 'material_type' || h === 'type' || h === 'grade');
  const mfrIdx = headers.findIndex((h) => h === 'manufacturer' || h === 'mfr');

  if (codeIdx === -1) {
    return { imported: 0, skipped: 0, warnings: ['CSV missing required "code" column.'] };
  }

  /** @type {string[]} */
  const warnings = [];
  let imported = 0;
  let skipped = 0;

  // Clear existing material codes before import
  const existing = await getAllRecords(STORES.materialCodes);
  for (const rec of existing) {
    await deleteRecord(STORES.materialCodes, rec.id);
  }

  for (let r = 1; r < rows.length; r++) {
    const row = rows[r];
    const code = (row[codeIdx] || '').trim();
    if (!code) {
      skipped++;
      warnings.push(`Row ${r + 1}: missing code, skipped.`);
      continue;
    }

    /** @type {Record<string, any>} */
    const record = {
      code,
      description: descIdx >= 0 ? (row[descIdx] || '').trim() : '',
      unit_cost: costIdx >= 0 ? parseNumber(row[costIdx] || '', 0) : 0,
      purchase_unit: unitIdx >= 0 ? (row[unitIdx] || '').trim() : 'EA',
      supplier: supplierIdx >= 0 ? (row[supplierIdx] || '').trim() : '',
      waste_factor_default: wasteIdx >= 0 ? parseNumber(row[wasteIdx] || '', 0) : 0,
    };

    // Optional product spec attributes
    if (sizeIdx >= 0) record.size = (row[sizeIdx] || '').trim();
    if (weightIdx >= 0) record.weight = (row[weightIdx] || '').trim();
    if (colorIdx >= 0) record.color = (row[colorIdx] || '').trim();
    if (typeIdx >= 0) record.material_type = (row[typeIdx] || '').trim();
    if (mfrIdx >= 0) record.manufacturer = (row[mfrIdx] || '').trim();

    await putRecord(STORES.materialCodes, record);
    imported++;
  }

  const allCodes = await getAllRecords(STORES.materialCodes);
  await createCatalogVersion('materialCodes', allCodes, 'system', `Imported ${imported} material codes from CSV`);

  await logAuditEvent('imported', 'materialCodes', '', null, 'system', {
    imported,
    skipped,
    warningCount: warnings.length,
  });

  return { imported, skipped, warnings };
}

// ===== Sample Data =====

/**
 * Load 110 pre-built sample material codes.
 * @returns {Promise<number>} Number of records loaded
 */
export async function loadSampleMaterialCodes() {
  const existing = await getAllRecords(STORES.materialCodes);
  for (const rec of existing) {
    await deleteRecord(STORES.materialCodes, rec.id);
  }

  for (const mat of SAMPLE_MATERIALS) {
    await putRecord(STORES.materialCodes, mat);
  }

  const allCodes = await getAllRecords(STORES.materialCodes);
  await createCatalogVersion('materialCodes', allCodes, 'system', `Loaded ${allCodes.length} sample material codes`);
  await logAuditEvent('loaded_sample', 'materialCodes', '', null, 'system', { count: allCodes.length });

  return allCodes.length;
}

/** @type {Array<Omit<MaterialCode, 'id'|'createdAt'|'updatedAt'>>} */
const SAMPLE_MATERIALS = [
  // --- Gypsum / Drywall (09) ---
  { code: 'MAT-0920-001', description: 'Gypsum Board - 1/2" Regular', unit_cost: 12.50, purchase_unit: 'sheet', supplier: 'National Gypsum', waste_factor_default: 5, size: '4x8', material_type: 'Regular', manufacturer: 'National Gypsum' },
  { code: 'MAT-0920-002', description: 'Gypsum Board - 5/8" Type X Fire Rated', unit_cost: 14.75, purchase_unit: 'sheet', supplier: 'National Gypsum', waste_factor_default: 5, size: '4x8', material_type: 'Type X', manufacturer: 'National Gypsum' },
  { code: 'MAT-0920-003', description: 'Gypsum Board - 5/8" Type X Fire Rated', unit_cost: 18.90, purchase_unit: 'sheet', supplier: 'National Gypsum', waste_factor_default: 5, size: '4x12', material_type: 'Type X', manufacturer: 'National Gypsum' },
  { code: 'MAT-0920-004', description: 'Gypsum Board - 1/2" Moisture Resistant', unit_cost: 16.25, purchase_unit: 'sheet', supplier: 'Georgia-Pacific', waste_factor_default: 5, size: '4x8', material_type: 'Moisture Resistant', manufacturer: 'Georgia-Pacific' },
  { code: 'MAT-0920-005', description: 'Cement Board - 1/2"', unit_cost: 22.00, purchase_unit: 'sheet', supplier: 'USG', waste_factor_default: 5, size: '3x5', material_type: 'Cement', manufacturer: 'Durock' },
  { code: 'MAT-0920-006', description: 'Sheetrock Joint Compound - All Purpose', unit_cost: 18.50, purchase_unit: 'box', supplier: 'USG', waste_factor_default: 3, weight: '61.7 lb', material_type: 'All Purpose' },
  { code: 'MAT-0920-007', description: 'Joint Tape - Paper', unit_cost: 4.25, purchase_unit: 'roll', supplier: 'USG', waste_factor_default: 2, size: '250 ft' },
  { code: 'MAT-0920-008', description: 'Joint Tape - Mesh', unit_cost: 6.50, purchase_unit: 'roll', supplier: 'FibaTape', waste_factor_default: 2, size: '300 ft' },
  { code: 'MAT-0920-009', description: 'Corner Bead - Metal', unit_cost: 3.75, purchase_unit: 'EA', supplier: 'ClarkDietrich', waste_factor_default: 3, size: '8 ft' },
  { code: 'MAT-0920-010', description: 'Corner Bead - Vinyl', unit_cost: 4.50, purchase_unit: 'EA', supplier: 'Trim-Tex', waste_factor_default: 3, size: '8 ft' },
  // --- Metal Framing (05) ---
  { code: 'MAT-0510-001', description: 'Metal Stud - 3-5/8" 25ga', unit_cost: 6.85, purchase_unit: 'EA', supplier: 'ClarkDietrich', waste_factor_default: 5, size: '10 ft', material_type: '25 gauge' },
  { code: 'MAT-0510-002', description: 'Metal Stud - 3-5/8" 20ga', unit_cost: 9.75, purchase_unit: 'EA', supplier: 'ClarkDietrich', waste_factor_default: 5, size: '10 ft', material_type: '20 gauge' },
  { code: 'MAT-0510-003', description: 'Metal Stud - 6" 25ga', unit_cost: 8.50, purchase_unit: 'EA', supplier: 'ClarkDietrich', waste_factor_default: 5, size: '10 ft', material_type: '25 gauge' },
  { code: 'MAT-0510-004', description: 'Metal Stud - 6" 20ga', unit_cost: 12.25, purchase_unit: 'EA', supplier: 'ClarkDietrich', waste_factor_default: 5, size: '10 ft', material_type: '20 gauge' },
  { code: 'MAT-0510-005', description: 'Metal Track - 3-5/8" 25ga', unit_cost: 5.50, purchase_unit: 'EA', supplier: 'ClarkDietrich', waste_factor_default: 5, size: '10 ft', material_type: '25 gauge' },
  { code: 'MAT-0510-006', description: 'Metal Track - 6" 25ga', unit_cost: 7.00, purchase_unit: 'EA', supplier: 'ClarkDietrich', waste_factor_default: 5, size: '10 ft', material_type: '25 gauge' },
  { code: 'MAT-0510-007', description: 'Furring Channel - Hat Channel 25ga', unit_cost: 4.25, purchase_unit: 'EA', supplier: 'ClarkDietrich', waste_factor_default: 5, size: '12 ft' },
  { code: 'MAT-0510-008', description: 'Resilient Channel', unit_cost: 5.10, purchase_unit: 'EA', supplier: 'ClarkDietrich', waste_factor_default: 5, size: '12 ft' },
  { code: 'MAT-0510-009', description: 'Deflection Track - 3-5/8"', unit_cost: 12.50, purchase_unit: 'EA', supplier: 'ClarkDietrich', waste_factor_default: 3, size: '10 ft' },
  { code: 'MAT-0510-010', description: 'Shaft Wall Stud - 2-1/2" C-H', unit_cost: 8.75, purchase_unit: 'EA', supplier: 'ClarkDietrich', waste_factor_default: 5, size: '10 ft' },
  // --- Acoustical Ceilings (09.51) ---
  { code: 'MAT-0951-001', description: 'Ceiling Tile - 2x2 Mineral Fiber', unit_cost: 2.85, purchase_unit: 'SF', supplier: 'Armstrong', waste_factor_default: 5, size: '2x2', material_type: 'Mineral Fiber', manufacturer: 'Armstrong' },
  { code: 'MAT-0951-002', description: 'Ceiling Tile - 2x4 Mineral Fiber', unit_cost: 2.50, purchase_unit: 'SF', supplier: 'Armstrong', waste_factor_default: 5, size: '2x4', material_type: 'Mineral Fiber', manufacturer: 'Armstrong' },
  { code: 'MAT-0951-003', description: 'Main Tee - 12 ft', unit_cost: 5.40, purchase_unit: 'EA', supplier: 'Armstrong', waste_factor_default: 5, size: '12 ft' },
  { code: 'MAT-0951-004', description: 'Cross Tee - 4 ft', unit_cost: 2.10, purchase_unit: 'EA', supplier: 'Armstrong', waste_factor_default: 5, size: '4 ft' },
  { code: 'MAT-0951-005', description: 'Cross Tee - 2 ft', unit_cost: 1.60, purchase_unit: 'EA', supplier: 'Armstrong', waste_factor_default: 5, size: '2 ft' },
  { code: 'MAT-0951-006', description: 'Wall Angle - 12 ft', unit_cost: 3.75, purchase_unit: 'EA', supplier: 'Armstrong', waste_factor_default: 3, size: '12 ft' },
  { code: 'MAT-0951-007', description: 'Hanger Wire - 12ga', unit_cost: 0.15, purchase_unit: 'LF', supplier: 'Armstrong', waste_factor_default: 10 },
  { code: 'MAT-0951-008', description: 'Ceiling Tile - 2x2 Fiberglass', unit_cost: 3.50, purchase_unit: 'SF', supplier: 'USG', waste_factor_default: 5, size: '2x2', material_type: 'Fiberglass' },
  { code: 'MAT-0951-009', description: 'Hold-Down Clip', unit_cost: 0.45, purchase_unit: 'EA', supplier: 'Armstrong', waste_factor_default: 5 },
  { code: 'MAT-0951-010', description: 'Seismic Brace Kit', unit_cost: 28.00, purchase_unit: 'EA', supplier: 'Armstrong', waste_factor_default: 0 },
  // --- Fasteners (05.05) ---
  { code: 'MAT-0505-001', description: 'Drywall Screws - 1-1/4" Fine Thread', unit_cost: 32.00, purchase_unit: 'box', supplier: 'Grabber', waste_factor_default: 5, size: '10,000 ct' },
  { code: 'MAT-0505-002', description: 'Drywall Screws - 1-5/8" Fine Thread', unit_cost: 38.00, purchase_unit: 'box', supplier: 'Grabber', waste_factor_default: 5, size: '10,000 ct' },
  { code: 'MAT-0505-003', description: 'Self-Drilling Screws - #8 x 1/2"', unit_cost: 12.50, purchase_unit: 'box', supplier: 'Hilti', waste_factor_default: 5, size: '1,000 ct' },
  { code: 'MAT-0505-004', description: 'Powder-Actuated Pins - .300 x 3/4"', unit_cost: 45.00, purchase_unit: 'box', supplier: 'Hilti', waste_factor_default: 3, size: '100 ct' },
  { code: 'MAT-0505-005', description: 'Concrete Anchors - 1/4" x 1-3/4"', unit_cost: 22.00, purchase_unit: 'box', supplier: 'Hilti', waste_factor_default: 3, size: '100 ct' },
  { code: 'MAT-0505-006', description: 'Pop Rivets - 1/8" Aluminum', unit_cost: 8.50, purchase_unit: 'box', supplier: 'Stanley', waste_factor_default: 5, size: '500 ct' },
  { code: 'MAT-0505-007', description: 'Toggle Bolts - 1/4" x 4"', unit_cost: 18.75, purchase_unit: 'box', supplier: 'Powers', waste_factor_default: 3, size: '50 ct' },
  { code: 'MAT-0505-008', description: 'Lag Screws - 3/8" x 3"', unit_cost: 25.00, purchase_unit: 'box', supplier: 'Simpson', waste_factor_default: 3, size: '100 ct' },
  { code: 'MAT-0505-009', description: 'Masonry Screws - 3/16" x 2-3/4"', unit_cost: 15.50, purchase_unit: 'box', supplier: 'Tapcon', waste_factor_default: 5, size: '100 ct' },
  { code: 'MAT-0505-010', description: 'Framing Screws - #8 x 3/4" Sharp Point', unit_cost: 28.00, purchase_unit: 'box', supplier: 'Grabber', waste_factor_default: 5, size: '10,000 ct' },
  // --- Insulation (07.21) ---
  { code: 'MAT-0721-001', description: 'Batt Insulation - R-11 3-1/2"', unit_cost: 0.55, purchase_unit: 'SF', supplier: 'Owens Corning', waste_factor_default: 5, size: '3-1/2"', material_type: 'Fiberglass Batt' },
  { code: 'MAT-0721-002', description: 'Batt Insulation - R-19 6-1/4"', unit_cost: 0.75, purchase_unit: 'SF', supplier: 'Owens Corning', waste_factor_default: 5, size: '6-1/4"', material_type: 'Fiberglass Batt' },
  { code: 'MAT-0721-003', description: 'Batt Insulation - R-30 9-1/2"', unit_cost: 1.10, purchase_unit: 'SF', supplier: 'Owens Corning', waste_factor_default: 5, size: '9-1/2"', material_type: 'Fiberglass Batt' },
  { code: 'MAT-0721-004', description: 'Rigid Foam - 1" XPS', unit_cost: 0.85, purchase_unit: 'SF', supplier: 'Owens Corning', waste_factor_default: 5, size: '4x8 x 1"', material_type: 'XPS Foam' },
  { code: 'MAT-0721-005', description: 'Rigid Foam - 2" XPS', unit_cost: 1.45, purchase_unit: 'SF', supplier: 'Owens Corning', waste_factor_default: 5, size: '4x8 x 2"', material_type: 'XPS Foam' },
  { code: 'MAT-0721-006', description: 'Mineral Wool - 3" Safing', unit_cost: 2.25, purchase_unit: 'SF', supplier: 'Roxul', waste_factor_default: 3, size: '3"', material_type: 'Mineral Wool' },
  { code: 'MAT-0721-007', description: 'Spray Foam - Closed Cell', unit_cost: 1.75, purchase_unit: 'SF', supplier: 'BASF', waste_factor_default: 10, material_type: 'Closed Cell' },
  { code: 'MAT-0721-008', description: 'Spray Foam - Open Cell', unit_cost: 0.65, purchase_unit: 'SF', supplier: 'Icynene', waste_factor_default: 10, material_type: 'Open Cell' },
  { code: 'MAT-0721-009', description: 'Sound Attenuation Batts - 3-1/2"', unit_cost: 0.70, purchase_unit: 'SF', supplier: 'CertainTeed', waste_factor_default: 5, size: '3-1/2"', material_type: 'Sound Batt' },
  { code: 'MAT-0721-010', description: 'Pipe Insulation - 1" Fiberglass', unit_cost: 3.25, purchase_unit: 'LF', supplier: 'Johns Manville', waste_factor_default: 5, size: '1" ID', material_type: 'Fiberglass Pipe' },
  // --- Paint / Coatings (09.91) ---
  { code: 'MAT-0991-001', description: 'Primer - PVA Drywall', unit_cost: 28.00, purchase_unit: 'gallon', supplier: 'Sherwin-Williams', waste_factor_default: 10 },
  { code: 'MAT-0991-002', description: 'Latex Paint - Flat, White', unit_cost: 42.00, purchase_unit: 'gallon', supplier: 'Sherwin-Williams', waste_factor_default: 10, color: 'White' },
  { code: 'MAT-0991-003', description: 'Latex Paint - Eggshell, White', unit_cost: 48.00, purchase_unit: 'gallon', supplier: 'Sherwin-Williams', waste_factor_default: 10, color: 'White' },
  { code: 'MAT-0991-004', description: 'Latex Paint - Semi-Gloss, White', unit_cost: 52.00, purchase_unit: 'gallon', supplier: 'Sherwin-Williams', waste_factor_default: 10, color: 'White' },
  { code: 'MAT-0991-005', description: 'Epoxy Paint - 2-Part', unit_cost: 95.00, purchase_unit: 'gallon', supplier: 'Sherwin-Williams', waste_factor_default: 8 },
  { code: 'MAT-0991-006', description: 'Block Filler', unit_cost: 35.00, purchase_unit: 'gallon', supplier: 'Sherwin-Williams', waste_factor_default: 10 },
  { code: 'MAT-0991-007', description: 'Stain - Semi-Transparent', unit_cost: 55.00, purchase_unit: 'gallon', supplier: 'Benjamin Moore', waste_factor_default: 10 },
  { code: 'MAT-0991-008', description: 'Polyurethane - Satin', unit_cost: 65.00, purchase_unit: 'gallon', supplier: 'Minwax', waste_factor_default: 8 },
  { code: 'MAT-0991-009', description: 'Caulk - Paintable Acrylic', unit_cost: 5.50, purchase_unit: 'EA', supplier: 'DAP', waste_factor_default: 5, size: '10.1 oz' },
  { code: 'MAT-0991-010', description: 'Masking Tape - 1.5" Blue', unit_cost: 7.25, purchase_unit: 'roll', supplier: 'ScotchBlue', waste_factor_default: 5, size: '60 yd' },
  // --- Flooring (09.65) ---
  { code: 'MAT-0965-001', description: 'VCT Tile - 12x12 Standard', unit_cost: 1.25, purchase_unit: 'SF', supplier: 'Armstrong', waste_factor_default: 8, size: '12x12', material_type: 'VCT' },
  { code: 'MAT-0965-002', description: 'LVT Plank - 6x48', unit_cost: 3.75, purchase_unit: 'SF', supplier: 'Shaw', waste_factor_default: 8, size: '6x48', material_type: 'LVT' },
  { code: 'MAT-0965-003', description: 'Carpet Tile - 24x24 Nylon', unit_cost: 4.50, purchase_unit: 'SF', supplier: 'Interface', waste_factor_default: 5, size: '24x24', material_type: 'Nylon' },
  { code: 'MAT-0965-004', description: 'Sheet Vinyl - Commercial Grade', unit_cost: 2.80, purchase_unit: 'SF', supplier: 'Tarkett', waste_factor_default: 10, material_type: 'Sheet Vinyl' },
  { code: 'MAT-0965-005', description: 'Rubber Flooring - 1/8"', unit_cost: 5.50, purchase_unit: 'SF', supplier: 'Nora', waste_factor_default: 5, size: '1/8"', material_type: 'Rubber' },
  { code: 'MAT-0965-006', description: 'Epoxy Floor Coating', unit_cost: 3.50, purchase_unit: 'SF', supplier: 'Sherwin-Williams', waste_factor_default: 10, material_type: 'Epoxy' },
  { code: 'MAT-0965-007', description: 'Floor Adhesive - VCT', unit_cost: 22.00, purchase_unit: 'gallon', supplier: 'Henry', waste_factor_default: 5 },
  { code: 'MAT-0965-008', description: 'Floor Adhesive - Carpet Tile', unit_cost: 28.00, purchase_unit: 'gallon', supplier: 'Shaw', waste_factor_default: 5 },
  { code: 'MAT-0965-009', description: 'Self-Leveling Underlayment', unit_cost: 38.00, purchase_unit: 'bag', supplier: 'Ardex', waste_factor_default: 10, weight: '50 lb' },
  { code: 'MAT-0965-010', description: 'Transition Strip - Aluminum', unit_cost: 8.50, purchase_unit: 'EA', supplier: 'Schluter', waste_factor_default: 3, size: '8 ft' },
  // --- Concrete (03) ---
  { code: 'MAT-0300-001', description: 'Ready Mix Concrete - 3000 PSI', unit_cost: 145.00, purchase_unit: 'CY', supplier: 'Local Batch Plant', waste_factor_default: 5, material_type: '3000 PSI' },
  { code: 'MAT-0300-002', description: 'Ready Mix Concrete - 4000 PSI', unit_cost: 155.00, purchase_unit: 'CY', supplier: 'Local Batch Plant', waste_factor_default: 5, material_type: '4000 PSI' },
  { code: 'MAT-0300-003', description: 'Ready Mix Concrete - 5000 PSI', unit_cost: 170.00, purchase_unit: 'CY', supplier: 'Local Batch Plant', waste_factor_default: 5, material_type: '5000 PSI' },
  { code: 'MAT-0300-004', description: 'Rebar - #4 Grade 60', unit_cost: 0.65, purchase_unit: 'LF', supplier: 'Steel Supplier', waste_factor_default: 5, size: '#4 (1/2")', material_type: 'Grade 60' },
  { code: 'MAT-0300-005', description: 'Rebar - #5 Grade 60', unit_cost: 0.95, purchase_unit: 'LF', supplier: 'Steel Supplier', waste_factor_default: 5, size: '#5 (5/8")', material_type: 'Grade 60' },
  { code: 'MAT-0300-006', description: 'Wire Mesh - 6x6 W2.9/W2.9', unit_cost: 0.25, purchase_unit: 'SF', supplier: 'Steel Supplier', waste_factor_default: 10, size: '5x150' },
  { code: 'MAT-0300-007', description: 'Form Plywood - 3/4" BB', unit_cost: 48.00, purchase_unit: 'sheet', supplier: 'Lumber Yard', waste_factor_default: 15, size: '4x8' },
  { code: 'MAT-0300-008', description: 'Form Oil - Release Agent', unit_cost: 32.00, purchase_unit: 'gallon', supplier: 'W.R. Meadows', waste_factor_default: 5 },
  { code: 'MAT-0300-009', description: 'Concrete Cure & Seal', unit_cost: 28.00, purchase_unit: 'gallon', supplier: 'W.R. Meadows', waste_factor_default: 5 },
  { code: 'MAT-0300-010', description: 'Expansion Joint Filler - 1/2"', unit_cost: 1.75, purchase_unit: 'LF', supplier: 'W.R. Meadows', waste_factor_default: 3, size: '1/2" x 4"' },
  // --- Doors & Hardware (08) ---
  { code: 'MAT-0800-001', description: 'Hollow Metal Door Frame - 3-0 x 7-0', unit_cost: 185.00, purchase_unit: 'EA', supplier: 'Steelcraft', waste_factor_default: 0, size: '3-0 x 7-0' },
  { code: 'MAT-0800-002', description: 'Hollow Metal Door Frame - 3-0 x 7-0 Pair', unit_cost: 285.00, purchase_unit: 'EA', supplier: 'Steelcraft', waste_factor_default: 0, size: '6-0 x 7-0' },
  { code: 'MAT-0800-003', description: 'Hollow Metal Door - 3-0 x 7-0 18ga', unit_cost: 325.00, purchase_unit: 'EA', supplier: 'Steelcraft', waste_factor_default: 0, size: '3-0 x 7-0' },
  { code: 'MAT-0800-004', description: 'Wood Door - Solid Core Flush', unit_cost: 275.00, purchase_unit: 'EA', supplier: 'Masonite', waste_factor_default: 0, size: '3-0 x 7-0', material_type: 'Solid Core' },
  { code: 'MAT-0800-005', description: 'Lockset - Lever, Commercial Grade', unit_cost: 125.00, purchase_unit: 'EA', supplier: 'Schlage', waste_factor_default: 0 },
  { code: 'MAT-0800-006', description: 'Hinges - 4-1/2" x 4-1/2" Ball Bearing', unit_cost: 18.50, purchase_unit: 'EA', supplier: 'McKinney', waste_factor_default: 0 },
  { code: 'MAT-0800-007', description: 'Door Closer - Surface Mounted', unit_cost: 85.00, purchase_unit: 'EA', supplier: 'LCN', waste_factor_default: 0 },
  { code: 'MAT-0800-008', description: 'Kick Plate - 10" x 34" SS', unit_cost: 42.00, purchase_unit: 'EA', supplier: 'Ives', waste_factor_default: 0 },
  { code: 'MAT-0800-009', description: 'Weatherstripping - Door Set', unit_cost: 28.00, purchase_unit: 'EA', supplier: 'Pemko', waste_factor_default: 0 },
  { code: 'MAT-0800-010', description: 'Exit Device - Panic Bar', unit_cost: 425.00, purchase_unit: 'EA', supplier: 'Von Duprin', waste_factor_default: 0 },
  // --- Electrical (26) ---
  { code: 'MAT-2600-001', description: 'EMT Conduit - 3/4"', unit_cost: 3.85, purchase_unit: 'EA', supplier: 'Allied Tube', waste_factor_default: 5, size: '10 ft' },
  { code: 'MAT-2600-002', description: 'EMT Conduit - 1"', unit_cost: 5.50, purchase_unit: 'EA', supplier: 'Allied Tube', waste_factor_default: 5, size: '10 ft' },
  { code: 'MAT-2600-003', description: 'MC Cable - 12/2', unit_cost: 1.25, purchase_unit: 'LF', supplier: 'Southwire', waste_factor_default: 5, material_type: '12/2 MC' },
  { code: 'MAT-2600-004', description: 'MC Cable - 12/3', unit_cost: 1.65, purchase_unit: 'LF', supplier: 'Southwire', waste_factor_default: 5, material_type: '12/3 MC' },
  { code: 'MAT-2600-005', description: 'Duplex Receptacle - 20A', unit_cost: 4.50, purchase_unit: 'EA', supplier: 'Leviton', waste_factor_default: 3 },
  { code: 'MAT-2600-006', description: 'Light Switch - Single Pole', unit_cost: 3.75, purchase_unit: 'EA', supplier: 'Leviton', waste_factor_default: 3 },
  { code: 'MAT-2600-007', description: 'Junction Box - 4" Square', unit_cost: 2.25, purchase_unit: 'EA', supplier: 'Raco', waste_factor_default: 5 },
  { code: 'MAT-2600-008', description: 'Device Cover Plate - Single Gang', unit_cost: 1.50, purchase_unit: 'EA', supplier: 'Leviton', waste_factor_default: 3, color: 'White' },
  { code: 'MAT-2600-009', description: 'Wire - THHN 12 AWG', unit_cost: 0.28, purchase_unit: 'LF', supplier: 'Southwire', waste_factor_default: 5, material_type: 'THHN 12 AWG' },
  { code: 'MAT-2600-010', description: 'Wire Nut - Yellow (12-10 AWG)', unit_cost: 8.50, purchase_unit: 'box', supplier: 'Ideal', waste_factor_default: 5, size: '100 ct' },
  // --- Plumbing (22) ---
  { code: 'MAT-2200-001', description: 'Copper Pipe - 3/4" Type L', unit_cost: 4.85, purchase_unit: 'LF', supplier: 'Mueller', waste_factor_default: 5, size: '3/4"', material_type: 'Type L' },
  { code: 'MAT-2200-002', description: 'Copper Pipe - 1" Type L', unit_cost: 7.25, purchase_unit: 'LF', supplier: 'Mueller', waste_factor_default: 5, size: '1"', material_type: 'Type L' },
  { code: 'MAT-2200-003', description: 'PVC Pipe - 4" Schedule 40 DWV', unit_cost: 3.25, purchase_unit: 'LF', supplier: 'Charlotte Pipe', waste_factor_default: 5, size: '4"', material_type: 'Schedule 40' },
  { code: 'MAT-2200-004', description: 'PVC Pipe - 2" Schedule 40 DWV', unit_cost: 1.85, purchase_unit: 'LF', supplier: 'Charlotte Pipe', waste_factor_default: 5, size: '2"', material_type: 'Schedule 40' },
  { code: 'MAT-2200-005', description: 'PEX Pipe - 3/4" Red', unit_cost: 1.10, purchase_unit: 'LF', supplier: 'Uponor', waste_factor_default: 5, size: '3/4"', color: 'Red', material_type: 'PEX-A' },
  { code: 'MAT-2200-006', description: 'Lavatory Faucet - Single Handle Chrome', unit_cost: 125.00, purchase_unit: 'EA', supplier: 'Moen', waste_factor_default: 0, color: 'Chrome' },
  { code: 'MAT-2200-007', description: 'Water Closet - Floor Mount, ADA', unit_cost: 285.00, purchase_unit: 'EA', supplier: 'American Standard', waste_factor_default: 0, material_type: 'ADA' },
  { code: 'MAT-2200-008', description: 'Lavatory Sink - Undermount White', unit_cost: 165.00, purchase_unit: 'EA', supplier: 'Kohler', waste_factor_default: 0, color: 'White' },
  { code: 'MAT-2200-009', description: 'Floor Drain - 4" Cast Iron', unit_cost: 55.00, purchase_unit: 'EA', supplier: 'Zurn', waste_factor_default: 0, size: '4"' },
  { code: 'MAT-2200-010', description: 'Water Heater - 50 Gallon Electric', unit_cost: 650.00, purchase_unit: 'EA', supplier: 'A.O. Smith', waste_factor_default: 0, size: '50 gallon' },
  // --- HVAC (23) ---
  { code: 'MAT-2300-001', description: 'Ductwork - Galvanized Sheet 26ga', unit_cost: 2.50, purchase_unit: 'lb', supplier: 'Sheet Metal Supply', waste_factor_default: 10, material_type: '26 gauge' },
  { code: 'MAT-2300-002', description: 'Flex Duct - 8" Insulated', unit_cost: 2.75, purchase_unit: 'LF', supplier: 'Atco', waste_factor_default: 5, size: '8"' },
  { code: 'MAT-2300-003', description: 'Supply Diffuser - 2x2 4-Way', unit_cost: 45.00, purchase_unit: 'EA', supplier: 'Titus', waste_factor_default: 0, size: '24x24' },
  { code: 'MAT-2300-004', description: 'Return Air Grille - 20x20', unit_cost: 32.00, purchase_unit: 'EA', supplier: 'Titus', waste_factor_default: 0, size: '20x20' },
  { code: 'MAT-2300-005', description: 'Duct Insulation - 1.5" Fiberglass Liner', unit_cost: 1.25, purchase_unit: 'SF', supplier: 'Johns Manville', waste_factor_default: 5, size: '1.5"', material_type: 'Fiberglass Liner' },
  { code: 'MAT-2300-006', description: 'VAV Box - 10" with Hot Water Reheat', unit_cost: 850.00, purchase_unit: 'EA', supplier: 'Trane', waste_factor_default: 0, size: '10"' },
  { code: 'MAT-2300-007', description: 'Thermostat - Programmable Digital', unit_cost: 185.00, purchase_unit: 'EA', supplier: 'Honeywell', waste_factor_default: 0 },
  { code: 'MAT-2300-008', description: 'Copper Refrigerant Line Set - 3/8" x 7/8"', unit_cost: 8.50, purchase_unit: 'LF', supplier: 'Mueller', waste_factor_default: 5, size: '3/8" x 7/8"' },
  { code: 'MAT-2300-009', description: 'Duct Sealant - Water Based', unit_cost: 22.00, purchase_unit: 'gallon', supplier: 'Hardcast', waste_factor_default: 5 },
  { code: 'MAT-2300-010', description: 'Fire Damper - 12x12', unit_cost: 125.00, purchase_unit: 'EA', supplier: 'Ruskin', waste_factor_default: 0, size: '12x12' },
  // --- Fire Protection (21) ---
  { code: 'MAT-2100-001', description: 'Sprinkler Pipe - 1" Black Steel', unit_cost: 2.85, purchase_unit: 'LF', supplier: 'Wheatland', waste_factor_default: 5, size: '1"' },
  { code: 'MAT-2100-002', description: 'Sprinkler Pipe - 2" Black Steel', unit_cost: 5.50, purchase_unit: 'LF', supplier: 'Wheatland', waste_factor_default: 5, size: '2"' },
  { code: 'MAT-2100-003', description: 'Sprinkler Head - Pendant, 155°F', unit_cost: 12.50, purchase_unit: 'EA', supplier: 'Viking', waste_factor_default: 3 },
  { code: 'MAT-2100-004', description: 'Sprinkler Head - Concealed, 155°F', unit_cost: 28.00, purchase_unit: 'EA', supplier: 'Viking', waste_factor_default: 3 },
  { code: 'MAT-2100-005', description: 'Fire Extinguisher - 5lb ABC', unit_cost: 65.00, purchase_unit: 'EA', supplier: 'Amerex', waste_factor_default: 0, weight: '5 lb' },
  // --- Waterproofing / Sealants (07) ---
  { code: 'MAT-0700-001', description: 'Vapor Barrier - 6 mil Poly', unit_cost: 0.08, purchase_unit: 'SF', supplier: 'Stego', waste_factor_default: 10, size: '6 mil' },
  { code: 'MAT-0700-002', description: 'Air Barrier Membrane - Self-Adhered', unit_cost: 1.85, purchase_unit: 'SF', supplier: 'Grace', waste_factor_default: 5, material_type: 'Self-Adhered' },
  { code: 'MAT-0700-003', description: 'Silicone Sealant - Structural', unit_cost: 8.50, purchase_unit: 'EA', supplier: 'Dow Corning', waste_factor_default: 5, size: '10.1 oz' },
  { code: 'MAT-0700-004', description: 'Backer Rod - 1/2" Closed Cell', unit_cost: 0.12, purchase_unit: 'LF', supplier: 'Nomaco', waste_factor_default: 5, size: '1/2"' },
  { code: 'MAT-0700-005', description: 'Flashing - Peel & Stick 9"', unit_cost: 1.50, purchase_unit: 'LF', supplier: 'Grace', waste_factor_default: 5, size: '9" wide' },
];

// ===== UI Rendering =====

/** @type {boolean} */
let showAllColumns = false;

/**
 * Render the Material Codes catalog view.
 * @param {HTMLElement} container
 */
export async function renderMaterialCodes(container) {
  showAllColumns = false;

  container.appendChild(
    pageHeader(
      'Material Codes',
      'Material codes define pricing, units, and waste factors for all materials in your estimates. Each code links a material to its unit cost, purchase unit, and default waste percentage.',
    ),
  );

  // Toolbar
  const toolbar = el('div', { className: 'toolbar' },
    el('div', { className: 'toolbar__search' },
      el('input', {
        className: 'form-input',
        type: 'text',
        placeholder: 'Search material codes...',
        id: 'material-code-search',
      }),
    ),
    el('div', { className: 'toolbar__actions' },
      el('button', {
        className: 'btn btn--secondary',
        id: 'toggle-columns-btn',
      }, 'Show All Columns'),
      el('button', {
        className: 'btn btn--secondary',
        id: 'import-csv-btn',
      }, 'Import CSV'),
      el('button', {
        className: 'btn btn--primary',
        id: 'add-material-code-btn',
      }, 'Add Material Code'),
    ),
  );
  container.appendChild(toolbar);

  // Version indicator
  const versionBar = el('div', { className: 'version-bar', id: 'version-bar' });
  container.appendChild(versionBar);

  // Table container
  const tableContainer = el('div', { id: 'material-codes-table-container' });
  container.appendChild(tableContainer);

  // Modal placeholder
  const modalOverlay = el('div', { className: 'modal-overlay', id: 'modal-overlay', style: { display: 'none' } });
  container.appendChild(modalOverlay);

  // Load and render
  await refreshVersionBar();
  await refreshTable();

  // Wire up events
  const searchInput = document.getElementById('material-code-search');
  if (searchInput) {
    searchInput.addEventListener('input', () => {
      refreshTable();
    });
  }

  const toggleBtn = document.getElementById('toggle-columns-btn');
  if (toggleBtn) {
    toggleBtn.addEventListener('click', () => {
      showAllColumns = !showAllColumns;
      toggleBtn.textContent = showAllColumns ? 'Key Columns Only' : 'Show All Columns';
      refreshTable();
    });
  }

  const importBtn = document.getElementById('import-csv-btn');
  if (importBtn) {
    importBtn.addEventListener('click', showImportDialog);
  }

  const addBtn = document.getElementById('add-material-code-btn');
  if (addBtn) {
    addBtn.addEventListener('click', () => showEditDialog(null));
  }
}

/**
 * Refresh the version indicator bar.
 */
async function refreshVersionBar() {
  const bar = document.getElementById('version-bar');
  if (!bar) return;

  const versions = await getAllRecords(STORES.catalogVersions);
  const matVersions = versions
    .filter((v) => v.type === 'materialCodes')
    .sort((a, b) => (a.createdAt > b.createdAt ? -1 : 1));

  const allCodes = await getAllRecords(STORES.materialCodes);

  if (matVersions.length > 0) {
    const latest = matVersions[0];
    const date = new Date(latest.createdAt).toLocaleDateString();
    bar.innerHTML = '';
    bar.appendChild(
      el('span', { className: 'version-bar__text' },
        `${allCodes.length} material codes \u00b7 Version ${matVersions.length} \u00b7 Last updated ${date}`,
      ),
    );
  } else {
    bar.innerHTML = '';
    bar.appendChild(
      el('span', { className: 'version-bar__text' }, `${allCodes.length} material codes \u00b7 No versions yet`),
    );
  }
}

/**
 * Get the current search query.
 * @returns {string}
 */
function getSearchQuery() {
  const input = /** @type {HTMLInputElement|null} */ (document.getElementById('material-code-search'));
  return input ? input.value.trim().toLowerCase() : '';
}

/**
 * Refresh the material codes table.
 */
async function refreshTable() {
  const tableContainer = document.getElementById('material-codes-table-container');
  if (!tableContainer) return;
  tableContainer.innerHTML = '';

  const allCodes = await getAllRecords(STORES.materialCodes);
  const query = getSearchQuery();

  /** @type {Record<string, any>[]} */
  const filtered = query
    ? allCodes.filter((mc) => {
        const searchable = `${mc.code} ${mc.description} ${mc.purchase_unit} ${mc.supplier} ${mc.material_type || ''} ${mc.manufacturer || ''}`.toLowerCase();
        return searchable.includes(query);
      })
    : allCodes;

  filtered.sort((a, b) => (a.code || '').localeCompare(b.code || ''));

  if (filtered.length === 0 && allCodes.length === 0) {
    tableContainer.appendChild(
      emptyState(
        'No material codes loaded',
        'Import from CSV or load sample data to get started.',
        el('div', { className: 'empty-state__actions' },
          el('button', {
            className: 'btn btn--primary',
            onClick: () => showImportDialog(),
          }, 'Import CSV'),
          el('button', {
            className: 'btn btn--secondary',
            onClick: async () => {
              const count = await loadSampleMaterialCodes();
              await refreshVersionBar();
              await refreshTable();
              alert(`Loaded ${count} sample material codes.`);
            },
          }, 'Load Sample Data'),
        ),
      ),
    );
    return;
  }

  if (filtered.length === 0) {
    tableContainer.appendChild(
      el('div', { className: 'card', style: { textAlign: 'center', padding: '2rem' } },
        el('p', { style: { color: 'var(--color-text-secondary)' } }, `No material codes match "${getSearchQuery()}".`),
      ),
    );
    return;
  }

  // Key columns: code, description, unit_cost, purchase_unit, waste_factor_default
  // Full columns: + supplier, size, weight, color, material_type, manufacturer
  const headerCells = [
    el('th', {}, 'Code'),
    el('th', {}, 'Description'),
    el('th', { style: { textAlign: 'right' } }, 'Unit Cost'),
    el('th', {}, 'Unit'),
    el('th', { style: { textAlign: 'right' } }, 'Waste %'),
  ];

  if (showAllColumns) {
    headerCells.push(
      el('th', {}, 'Supplier'),
      el('th', {}, 'Size'),
      el('th', {}, 'Weight'),
      el('th', {}, 'Color'),
      el('th', {}, 'Type'),
      el('th', {}, 'Manufacturer'),
    );
  }

  headerCells.push(el('th', { style: { width: '100px' } }, 'Actions'));

  const table = el('table', { className: 'table card' },
    el('thead', {},
      el('tr', {}, ...headerCells),
    ),
  );

  const tbody = el('tbody', {});
  for (const mc of filtered) {
    const cells = [
      el('td', { className: 'material-code__code' }, mc.code || ''),
      el('td', {}, mc.description || ''),
      el('td', { style: { textAlign: 'right', fontFamily: 'var(--font-mono, monospace)' } }, formatCurrency(mc.unit_cost || 0)),
      el('td', {}, mc.purchase_unit || ''),
      el('td', { style: { textAlign: 'right' } }, mc.waste_factor_default != null ? `${mc.waste_factor_default}%` : ''),
    ];

    if (showAllColumns) {
      cells.push(
        el('td', {}, mc.supplier || ''),
        el('td', {}, mc.size || ''),
        el('td', {}, mc.weight || ''),
        el('td', {}, mc.color || ''),
        el('td', {}, mc.material_type || ''),
        el('td', {}, mc.manufacturer || ''),
      );
    }

    cells.push(
      el('td', { className: 'actions-cell' },
        el('button', {
          className: 'btn btn--sm btn--secondary',
          onClick: () => showEditDialog(mc),
        }, 'Edit'),
        el('button', {
          className: 'btn btn--sm btn--danger',
          onClick: () => confirmDelete(mc),
        }, 'Delete'),
      ),
    );

    tbody.appendChild(el('tr', {}, ...cells));
  }
  table.appendChild(tbody);
  tableContainer.appendChild(table);
}

// ===== Import Dialog =====

function showImportDialog() {
  const overlay = document.getElementById('modal-overlay');
  if (!overlay) return;

  overlay.innerHTML = '';
  overlay.style.display = 'flex';

  const modal = el('div', { className: 'modal' },
    el('div', { className: 'modal__header' },
      el('h2', { className: 'modal__title' }, 'Import Material Codes from CSV'),
      el('button', { className: 'modal__close', onClick: closeModal }, '\u00d7'),
    ),
    el('div', { className: 'modal__body' },
      el('p', { className: 'modal__hint' },
        'Upload a CSV file with columns: code, description, unit_cost, purchase_unit, supplier, waste_factor_default. Optional columns: size, weight, color, material_type, manufacturer. Existing material codes will be replaced.',
      ),
      el('div', { className: 'form-group' },
        el('label', { className: 'form-label', for: 'csv-file-input' }, 'CSV File'),
        el('input', { type: 'file', className: 'form-input', id: 'csv-file-input', accept: '.csv,text/csv' }),
      ),
      el('div', { id: 'import-status', style: { display: 'none' } }),
    ),
    el('div', { className: 'modal__footer' },
      el('button', { className: 'btn btn--secondary', onClick: closeModal }, 'Cancel'),
      el('button', {
        className: 'btn btn--primary',
        id: 'do-import-btn',
        onClick: doImport,
      }, 'Import'),
    ),
  );

  overlay.appendChild(modal);
}

async function doImport() {
  const fileInput = /** @type {HTMLInputElement|null} */ (document.getElementById('csv-file-input'));
  const statusDiv = document.getElementById('import-status');
  if (!fileInput || !statusDiv) return;

  const file = fileInput.files && fileInput.files[0];
  if (!file) {
    statusDiv.style.display = 'block';
    statusDiv.className = 'alert alert--warning';
    statusDiv.textContent = 'Please select a CSV file.';
    return;
  }

  statusDiv.style.display = 'block';
  statusDiv.className = 'alert alert--info';
  statusDiv.textContent = 'Importing...';

  try {
    const text = await file.text();
    const result = await importMaterialCodesFromCSV(text);

    statusDiv.className = 'alert alert--success';
    let msg = `Imported ${result.imported} material codes.`;
    if (result.skipped > 0) {
      msg += ` Skipped ${result.skipped} rows.`;
    }
    if (result.warnings.length > 0) {
      msg += ` ${result.warnings.length} warnings.`;
    }
    statusDiv.textContent = msg;

    setTimeout(() => {
      closeModal();
      refreshVersionBar();
      refreshTable();
    }, 1200);
  } catch (err) {
    statusDiv.className = 'alert alert--danger';
    statusDiv.textContent = `Import failed: ${err instanceof Error ? err.message : String(err)}`;
  }
}

// ===== Add/Edit Dialog =====

/**
 * Show the add/edit material code dialog.
 * @param {Record<string, any>|null} materialCode - null for add, object for edit
 */
function showEditDialog(materialCode) {
  const overlay = document.getElementById('modal-overlay');
  if (!overlay) return;

  overlay.innerHTML = '';
  overlay.style.display = 'flex';

  const isEdit = materialCode !== null;
  const title = isEdit ? 'Edit Material Code' : 'Add Material Code';

  const modal = el('div', { className: 'modal' },
    el('div', { className: 'modal__header' },
      el('h2', { className: 'modal__title' }, title),
      el('button', { className: 'modal__close', onClick: closeModal }, '\u00d7'),
    ),
    el('div', { className: 'modal__body' },
      // Core fields
      el('div', { className: 'form-group' },
        el('label', { className: 'form-label' }, 'Code'),
        el('span', { className: 'form-hint' }, 'e.g., MAT-0920-001'),
        el('input', {
          className: 'form-input', id: 'edit-code', type: 'text',
          placeholder: 'MAT-0920-001',
          value: isEdit ? materialCode.code : '',
        }),
      ),
      el('div', { className: 'form-group' },
        el('label', { className: 'form-label' }, 'Description'),
        el('input', {
          className: 'form-input', id: 'edit-description', type: 'text',
          placeholder: 'Gypsum Board - 5/8" Type X',
          value: isEdit ? materialCode.description : '',
        }),
      ),
      el('div', { className: 'form-row' },
        el('div', { className: 'form-group' },
          el('label', { className: 'form-label' }, 'Unit Cost ($)'),
          el('input', {
            className: 'form-input', id: 'edit-unit-cost', type: 'number', step: '0.01', min: '0',
            value: isEdit ? String(materialCode.unit_cost || 0) : '',
          }),
        ),
        el('div', { className: 'form-group' },
          el('label', { className: 'form-label' }, 'Purchase Unit'),
          el('select', { className: 'form-input', id: 'edit-purchase-unit' },
            ...PURCHASE_UNITS.map((u) =>
              el('option', {
                value: u,
                ...(isEdit && materialCode.purchase_unit === u ? { selected: 'selected' } : {}),
              }, u),
            ),
          ),
        ),
        el('div', { className: 'form-group' },
          el('label', { className: 'form-label' }, 'Waste Factor (%)'),
          el('input', {
            className: 'form-input', id: 'edit-waste-factor', type: 'number', step: '0.5', min: '0', max: '100',
            value: isEdit ? String(materialCode.waste_factor_default || 0) : '5',
          }),
        ),
      ),
      el('div', { className: 'form-group' },
        el('label', { className: 'form-label' }, 'Supplier'),
        el('input', {
          className: 'form-input', id: 'edit-supplier', type: 'text',
          placeholder: 'Supplier name',
          value: isEdit ? materialCode.supplier || '' : '',
        }),
      ),
      // Product specification fields
      el('div', { className: 'form-section-label' }, 'Product Specifications (optional)'),
      el('div', { className: 'form-row' },
        el('div', { className: 'form-group' },
          el('label', { className: 'form-label' }, 'Size'),
          el('input', {
            className: 'form-input', id: 'edit-size', type: 'text',
            placeholder: '4x8',
            value: isEdit ? materialCode.size || '' : '',
          }),
        ),
        el('div', { className: 'form-group' },
          el('label', { className: 'form-label' }, 'Weight'),
          el('input', {
            className: 'form-input', id: 'edit-weight', type: 'text',
            placeholder: '61.7 lb',
            value: isEdit ? materialCode.weight || '' : '',
          }),
        ),
        el('div', { className: 'form-group' },
          el('label', { className: 'form-label' }, 'Color'),
          el('input', {
            className: 'form-input', id: 'edit-color', type: 'text',
            placeholder: 'White',
            value: isEdit ? materialCode.color || '' : '',
          }),
        ),
      ),
      el('div', { className: 'form-row' },
        el('div', { className: 'form-group' },
          el('label', { className: 'form-label' }, 'Material Type'),
          el('input', {
            className: 'form-input', id: 'edit-material-type', type: 'text',
            placeholder: 'Type X, Grade A, etc.',
            value: isEdit ? materialCode.material_type || '' : '',
          }),
        ),
        el('div', { className: 'form-group' },
          el('label', { className: 'form-label' }, 'Manufacturer'),
          el('input', {
            className: 'form-input', id: 'edit-manufacturer', type: 'text',
            placeholder: 'Manufacturer name',
            value: isEdit ? materialCode.manufacturer || '' : '',
          }),
        ),
      ),
      el('div', { id: 'edit-status', style: { display: 'none' } }),
    ),
    el('div', { className: 'modal__footer' },
      el('button', { className: 'btn btn--secondary', onClick: closeModal }, 'Cancel'),
      el('button', {
        className: 'btn btn--primary',
        onClick: () => saveEditDialog(isEdit ? materialCode.id : null),
      }, isEdit ? 'Save Changes' : 'Add Material Code'),
    ),
  );

  overlay.appendChild(modal);
}

/**
 * Save from the edit dialog.
 * @param {string|null} existingId
 */
async function saveEditDialog(existingId) {
  const code = /** @type {HTMLInputElement|null} */ (document.getElementById('edit-code'));
  const desc = /** @type {HTMLInputElement|null} */ (document.getElementById('edit-description'));
  const unitCost = /** @type {HTMLInputElement|null} */ (document.getElementById('edit-unit-cost'));
  const purchaseUnit = /** @type {HTMLSelectElement|null} */ (document.getElementById('edit-purchase-unit'));
  const wasteFactor = /** @type {HTMLInputElement|null} */ (document.getElementById('edit-waste-factor'));
  const supplier = /** @type {HTMLInputElement|null} */ (document.getElementById('edit-supplier'));
  const size = /** @type {HTMLInputElement|null} */ (document.getElementById('edit-size'));
  const weight = /** @type {HTMLInputElement|null} */ (document.getElementById('edit-weight'));
  const color = /** @type {HTMLInputElement|null} */ (document.getElementById('edit-color'));
  const matType = /** @type {HTMLInputElement|null} */ (document.getElementById('edit-material-type'));
  const mfr = /** @type {HTMLInputElement|null} */ (document.getElementById('edit-manufacturer'));
  const statusDiv = document.getElementById('edit-status');

  if (!code || !desc || !unitCost || !purchaseUnit || !wasteFactor || !supplier || !statusDiv) return;

  const codeVal = code.value.trim();
  if (!codeVal) {
    statusDiv.style.display = 'block';
    statusDiv.className = 'alert alert--warning';
    statusDiv.textContent = 'Code is required.';
    return;
  }

  /** @type {Record<string, any>} */
  const record = {
    code: codeVal,
    description: desc.value.trim(),
    unit_cost: parseFloat(unitCost.value) || 0,
    purchase_unit: purchaseUnit.value,
    waste_factor_default: parseFloat(wasteFactor.value) || 0,
    supplier: supplier.value.trim(),
  };

  // Optional spec fields
  if (size) record.size = size.value.trim();
  if (weight) record.weight = weight.value.trim();
  if (color) record.color = color.value.trim();
  if (matType) record.material_type = matType.value.trim();
  if (mfr) record.manufacturer = mfr.value.trim();

  if (existingId) {
    record.id = existingId;
  }

  const action = existingId ? 'updated' : 'created';

  await putRecord(STORES.materialCodes, record);

  const allCodes = await getAllRecords(STORES.materialCodes);
  await createCatalogVersion('materialCodes', allCodes, 'user', `${action} material code ${codeVal}`);
  await logAuditEvent(action, 'materialCodes', record.id || '', null, 'user', { code: codeVal });

  closeModal();
  await refreshVersionBar();
  await refreshTable();
}

// ===== Delete =====

/**
 * Confirm and delete a material code.
 * @param {Record<string, any>} materialCode
 */
async function confirmDelete(materialCode) {
  if (!confirm(`Delete material code "${materialCode.code} - ${materialCode.description}"?`)) {
    return;
  }

  await deleteRecord(STORES.materialCodes, materialCode.id);

  const allCodes = await getAllRecords(STORES.materialCodes);
  await createCatalogVersion('materialCodes', allCodes, 'user', `Deleted material code ${materialCode.code}`);
  await logAuditEvent('deleted', 'materialCodes', materialCode.id, null, 'user', { code: materialCode.code });

  await refreshVersionBar();
  await refreshTable();
}

// ===== Modal Helpers =====

function closeModal() {
  const overlay = document.getElementById('modal-overlay');
  if (overlay) {
    overlay.style.display = 'none';
    overlay.innerHTML = '';
  }
}
