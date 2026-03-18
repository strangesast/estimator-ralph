/**
 * Calculation Templates — configurer-defined cost rules.
 *
 * Templates contain named formulas and line item rules. Configurers build them;
 * estimators use them within scopes. Every calculation is data-driven and explainable.
 */

import { STORES, putRecord, getAllRecords, deleteRecord, getRecord, createCatalogVersion, logAuditEvent, generateId, clear } from './db.js';
import { el, pageHeader, emptyState, formatCurrency } from './ui.js';
import { evaluateAll, extractVariables, getEvaluationOrder } from './engine.js';

// ============================================================
// Type Definitions
// ============================================================

/**
 * @typedef {'MATERIAL' | 'LABOR' | 'EQUIPMENT' | 'TRAVEL' | 'OVERHEAD'} ItemType
 */

/**
 * @typedef {Object} OutputMappings
 * @property {string} [quantity_formula] - Formula name whose result maps to quantity
 * @property {string} [unit_rate_formula] - Formula name whose result maps to unit rate
 * @property {string} [cost_quantity_formula] - Formula name whose result maps to cost quantity
 * @property {string} [waste_factor_formula] - Formula name whose result maps to waste factor
 */

/**
 * @typedef {Object} LineItemRule
 * @property {string} item_name - Display name for the generated line item
 * @property {string} cost_code - Associated cost code
 * @property {string} account_group - Account grouping (e.g., 'Direct Material')
 * @property {ItemType} item_type - MATERIAL | LABOR | EQUIPMENT | TRAVEL | OVERHEAD
 * @property {string} [source_record_field] - Optional: read from takeoff record field
 * @property {number} [constant_quantity] - Optional: fixed quantity
 * @property {OutputMappings} output_mappings - Which formula results map to line item fields
 */

/**
 * @typedef {import('./engine.js').FormulaDef} FormulaDef
 */

/**
 * @typedef {Object} CalculationTemplate
 * @property {string} id
 * @property {string} name
 * @property {string} description
 * @property {number} version
 * @property {boolean} is_active
 * @property {string[]} applicable_scope_categories
 * @property {FormulaDef[]} formulas
 * @property {LineItemRule[]} line_item_rules
 * @property {string} [createdAt]
 * @property {string} [updatedAt]
 */

// ============================================================
// Constants
// ============================================================

const ITEM_TYPES = /** @type {ItemType[]} */ (['MATERIAL', 'LABOR', 'EQUIPMENT', 'TRAVEL', 'OVERHEAD']);

const SCOPE_CATEGORIES = ['Interiors', 'Structure', 'Demolition', 'Mechanical', 'Electrical', 'Site Work', 'General'];

/** @type {Record<string, string>} */
const ITEM_TYPE_CHIP_CLASS = {
  MATERIAL: 'chip--material',
  LABOR: 'chip--labor',
  EQUIPMENT: 'chip--equipment',
  TRAVEL: 'chip--travel',
  OVERHEAD: 'chip--overhead',
};

// ============================================================
// Sample Data — 15 pre-built templates
// ============================================================

/** @type {CalculationTemplate[]} */
const SAMPLE_TEMPLATES = [
  {
    id: '', name: 'Gypsum Cladding',
    description: 'Material cost calculation for gypsum board/underlayment. Computes bags required from area and coverage, applies waste factor, and produces a material line item.',
    version: 1, is_active: true,
    applicable_scope_categories: ['Interiors'],
    formulas: [
      { name: 'SquareFeetage', expression: '0', classification: 'input', human_description: 'Total square footage to cover', unit_of_measure: 'SF', default_value: 1000, source: 'takeoff-record' },
      { name: 'CoveragePerBag', expression: '0', classification: 'input', human_description: 'Square feet covered by one bag of gypsum', unit_of_measure: 'SF/bag', default_value: 50, source: 'user-entered' },
      { name: 'WastePercent', expression: '0', classification: 'input', human_description: 'Waste factor as a percentage', unit_of_measure: '%', default_value: 5, is_percent: true, source: 'user-entered' },
      { name: 'UnitCost', expression: '0', classification: 'input', human_description: 'Cost per bag of gypsum', unit_of_measure: '$', default_value: 5.00, source: 'catalog-lookup' },
      { name: 'BagsRequired', expression: 'SquareFeetage / CoveragePerBag', classification: 'intermediate', human_description: 'Bags needed = square footage divided by coverage per bag', unit_of_measure: 'bags', source: 'calculated' },
      { name: 'BagsWithWaste', expression: 'CEIL(BagsRequired * (1 + WastePercent))', classification: 'intermediate', human_description: 'Bags after adding waste factor, rounded up', unit_of_measure: 'bags', source: 'calculated' },
      { name: 'MaterialCost', expression: 'BagsWithWaste * UnitCost', classification: 'output', human_description: 'Total material cost = bags with waste × unit cost', unit_of_measure: '$', source: 'calculated' },
    ],
    line_item_rules: [
      { item_name: 'Gypsum Bags', cost_code: '09-2100', account_group: 'Direct Material', item_type: 'MATERIAL', output_mappings: { quantity_formula: 'BagsWithWaste', unit_rate_formula: 'UnitCost', waste_factor_formula: 'WastePercent' } },
    ],
  },
  {
    id: '', name: 'Metal Framing - Studs',
    description: 'Stud count and material cost for metal framing. Calculates studs from linear footage and spacing, applies waste, and produces a material line item.',
    version: 1, is_active: true,
    applicable_scope_categories: ['Interiors', 'Structure'],
    formulas: [
      { name: 'LinearFeet', expression: '0', classification: 'input', human_description: 'Total linear feet of wall to frame', unit_of_measure: 'LF', default_value: 500, source: 'takeoff-record' },
      { name: 'StudSpacing', expression: '0', classification: 'input', human_description: 'On-center spacing between studs (inches)', unit_of_measure: 'in', default_value: 16, source: 'user-entered' },
      { name: 'WastePercent', expression: '0', classification: 'input', human_description: 'Waste factor percentage', unit_of_measure: '%', default_value: 10, is_percent: true, source: 'user-entered' },
      { name: 'UnitCostPerStud', expression: '0', classification: 'input', human_description: 'Cost per metal stud', unit_of_measure: '$', default_value: 3.50, source: 'catalog-lookup' },
      { name: 'StudsRequired', expression: 'CEIL(LinearFeet * 12 / StudSpacing) + 1', classification: 'intermediate', human_description: 'Studs needed = (linear feet × 12 / spacing) + 1 end stud', unit_of_measure: 'EA', source: 'calculated' },
      { name: 'StudsWithWaste', expression: 'CEIL(StudsRequired * (1 + WastePercent))', classification: 'intermediate', human_description: 'Studs after adding waste factor', unit_of_measure: 'EA', source: 'calculated' },
      { name: 'MaterialCost', expression: 'StudsWithWaste * UnitCostPerStud', classification: 'output', human_description: 'Total material cost = studs with waste × unit cost per stud', unit_of_measure: '$', source: 'calculated' },
    ],
    line_item_rules: [
      { item_name: 'Metal Studs', cost_code: '05-4100', account_group: 'Direct Material', item_type: 'MATERIAL', output_mappings: { quantity_formula: 'StudsWithWaste', unit_rate_formula: 'UnitCostPerStud', waste_factor_formula: 'WastePercent' } },
    ],
  },
  {
    id: '', name: 'Acoustical Ceiling Tiles',
    description: 'Ceiling tile quantity and cost from ceiling area. Calculates tiles from area and tile dimensions, applies waste, and produces a material line item.',
    version: 1, is_active: true,
    applicable_scope_categories: ['Interiors'],
    formulas: [
      { name: 'CeilingArea', expression: '0', classification: 'input', human_description: 'Total ceiling area', unit_of_measure: 'SF', default_value: 2000, source: 'takeoff-record' },
      { name: 'TileCoverage', expression: '0', classification: 'input', human_description: 'Area covered per tile (e.g., 4 SF for 2×2 tile)', unit_of_measure: 'SF/tile', default_value: 4, source: 'user-entered' },
      { name: 'WastePercent', expression: '0', classification: 'input', human_description: 'Waste factor percentage', unit_of_measure: '%', default_value: 8, is_percent: true, source: 'user-entered' },
      { name: 'TileUnitCost', expression: '0', classification: 'input', human_description: 'Cost per ceiling tile', unit_of_measure: '$', default_value: 2.75, source: 'catalog-lookup' },
      { name: 'TilesRequired', expression: 'CEIL(CeilingArea / TileCoverage)', classification: 'intermediate', human_description: 'Tiles needed = ceiling area / tile coverage, rounded up', unit_of_measure: 'EA', source: 'calculated' },
      { name: 'TilesWithWaste', expression: 'CEIL(TilesRequired * (1 + WastePercent))', classification: 'intermediate', human_description: 'Tiles after adding waste factor', unit_of_measure: 'EA', source: 'calculated' },
      { name: 'MaterialCost', expression: 'TilesWithWaste * TileUnitCost', classification: 'output', human_description: 'Total material cost = tiles with waste × unit cost', unit_of_measure: '$', source: 'calculated' },
    ],
    line_item_rules: [
      { item_name: 'Acoustical Ceiling Tiles', cost_code: '09-5100', account_group: 'Direct Material', item_type: 'MATERIAL', output_mappings: { quantity_formula: 'TilesWithWaste', unit_rate_formula: 'TileUnitCost', waste_factor_formula: 'WastePercent' } },
    ],
  },
  {
    id: '', name: 'Interior Paint',
    description: 'Paint quantity and cost from wall area, coverage per gallon, and number of coats. Produces a material line item for paint gallons.',
    version: 1, is_active: true,
    applicable_scope_categories: ['Interiors'],
    formulas: [
      { name: 'WallArea', expression: '0', classification: 'input', human_description: 'Total wall area to paint', unit_of_measure: 'SF', default_value: 3000, source: 'takeoff-record' },
      { name: 'CoveragePerGallon', expression: '0', classification: 'input', human_description: 'Square feet covered by one gallon', unit_of_measure: 'SF/gal', default_value: 350, source: 'user-entered' },
      { name: 'CoatsRequired', expression: '0', classification: 'input', human_description: 'Number of coats', unit_of_measure: 'coats', default_value: 2, source: 'user-entered' },
      { name: 'WastePercent', expression: '0', classification: 'input', human_description: 'Waste factor percentage', unit_of_measure: '%', default_value: 10, is_percent: true, source: 'user-entered' },
      { name: 'GallonUnitCost', expression: '0', classification: 'input', human_description: 'Cost per gallon of paint', unit_of_measure: '$', default_value: 38.00, source: 'catalog-lookup' },
      { name: 'GallonsNeeded', expression: 'CEIL(WallArea * CoatsRequired / CoveragePerGallon)', classification: 'intermediate', human_description: 'Gallons = (wall area × coats) / coverage per gallon, rounded up', unit_of_measure: 'gal', source: 'calculated' },
      { name: 'GallonsWithWaste', expression: 'CEIL(GallonsNeeded * (1 + WastePercent))', classification: 'intermediate', human_description: 'Gallons after adding waste factor', unit_of_measure: 'gal', source: 'calculated' },
      { name: 'MaterialCost', expression: 'GallonsWithWaste * GallonUnitCost', classification: 'output', human_description: 'Total paint cost = gallons with waste × cost per gallon', unit_of_measure: '$', source: 'calculated' },
    ],
    line_item_rules: [
      { item_name: 'Interior Paint', cost_code: '09-9100', account_group: 'Direct Material', item_type: 'MATERIAL', output_mappings: { quantity_formula: 'GallonsWithWaste', unit_rate_formula: 'GallonUnitCost', waste_factor_formula: 'WastePercent' } },
    ],
  },
  {
    id: '', name: 'Concrete Flatwork',
    description: 'Concrete volume and cost from slab dimensions. Computes cubic yards from length, width, and depth, applies waste, and produces a material line item.',
    version: 1, is_active: true,
    applicable_scope_categories: ['Structure', 'Site Work'],
    formulas: [
      { name: 'Length', expression: '0', classification: 'input', human_description: 'Slab length', unit_of_measure: 'ft', default_value: 100, source: 'takeoff-record' },
      { name: 'Width', expression: '0', classification: 'input', human_description: 'Slab width', unit_of_measure: 'ft', default_value: 50, source: 'takeoff-record' },
      { name: 'Depth', expression: '0', classification: 'input', human_description: 'Slab depth (inches)', unit_of_measure: 'in', default_value: 4, source: 'user-entered' },
      { name: 'WastePercent', expression: '0', classification: 'input', human_description: 'Waste/over-pour factor', unit_of_measure: '%', default_value: 5, is_percent: true, source: 'user-entered' },
      { name: 'CostPerYard', expression: '0', classification: 'input', human_description: 'Cost per cubic yard of concrete', unit_of_measure: '$/CY', default_value: 145.00, source: 'catalog-lookup' },
      { name: 'CubicYards', expression: 'Length * Width * (Depth / 12) / 27', classification: 'intermediate', human_description: 'Cubic yards = L × W × (depth in ft) / 27', unit_of_measure: 'CY', source: 'calculated' },
      { name: 'YardsWithWaste', expression: 'CEIL(CubicYards * (1 + WastePercent))', classification: 'intermediate', human_description: 'Yards after waste factor, rounded up', unit_of_measure: 'CY', source: 'calculated' },
      { name: 'MaterialCost', expression: 'YardsWithWaste * CostPerYard', classification: 'output', human_description: 'Total concrete cost = yards with waste × cost per yard', unit_of_measure: '$', source: 'calculated' },
    ],
    line_item_rules: [
      { item_name: 'Ready-Mix Concrete', cost_code: '03-3000', account_group: 'Direct Material', item_type: 'MATERIAL', output_mappings: { quantity_formula: 'YardsWithWaste', unit_rate_formula: 'CostPerYard', waste_factor_formula: 'WastePercent' } },
    ],
  },
  {
    id: '', name: 'Insulation - Batt',
    description: 'Batt insulation quantity and cost from wall area and batt coverage. Calculates batts needed, applies waste, and produces a material line item.',
    version: 1, is_active: true,
    applicable_scope_categories: ['Interiors', 'Structure'],
    formulas: [
      { name: 'WallArea', expression: '0', classification: 'input', human_description: 'Total wall area to insulate', unit_of_measure: 'SF', default_value: 2000, source: 'takeoff-record' },
      { name: 'CoveragePerBatt', expression: '0', classification: 'input', human_description: 'Square feet covered by one batt', unit_of_measure: 'SF/batt', default_value: 40, source: 'user-entered' },
      { name: 'WastePercent', expression: '0', classification: 'input', human_description: 'Waste factor percentage', unit_of_measure: '%', default_value: 5, is_percent: true, source: 'user-entered' },
      { name: 'BattUnitCost', expression: '0', classification: 'input', human_description: 'Cost per batt', unit_of_measure: '$', default_value: 1.20, source: 'catalog-lookup' },
      { name: 'BattsRequired', expression: 'CEIL(WallArea / CoveragePerBatt)', classification: 'intermediate', human_description: 'Batts needed = wall area / coverage per batt, rounded up', unit_of_measure: 'EA', source: 'calculated' },
      { name: 'BattsWithWaste', expression: 'CEIL(BattsRequired * (1 + WastePercent))', classification: 'intermediate', human_description: 'Batts after adding waste factor', unit_of_measure: 'EA', source: 'calculated' },
      { name: 'MaterialCost', expression: 'BattsWithWaste * BattUnitCost', classification: 'output', human_description: 'Total insulation cost = batts with waste × unit cost', unit_of_measure: '$', source: 'calculated' },
    ],
    line_item_rules: [
      { item_name: 'Batt Insulation', cost_code: '07-2100', account_group: 'Direct Material', item_type: 'MATERIAL', output_mappings: { quantity_formula: 'BattsWithWaste', unit_rate_formula: 'BattUnitCost', waste_factor_formula: 'WastePercent' } },
    ],
  },
  {
    id: '', name: 'Interior Demolition',
    description: 'Labor and disposal cost for interior demolition. Computes labor hours from area and production rate, and disposal cost from estimated debris volume.',
    version: 1, is_active: true,
    applicable_scope_categories: ['Demolition'],
    formulas: [
      { name: 'DemoArea', expression: '0', classification: 'input', human_description: 'Total area to demolish', unit_of_measure: 'SF', default_value: 1500, source: 'takeoff-record' },
      { name: 'ProductionRate', expression: '0', classification: 'input', human_description: 'Square feet demolished per labor hour', unit_of_measure: 'SF/hr', default_value: 50, source: 'user-entered' },
      { name: 'LaborRate', expression: '0', classification: 'input', human_description: 'Burdened labor rate per hour', unit_of_measure: '$/hr', default_value: 65.00, source: 'catalog-lookup' },
      { name: 'DisposalYards', expression: '0', classification: 'input', human_description: 'Estimated debris volume for disposal', unit_of_measure: 'CY', default_value: 20, source: 'user-entered' },
      { name: 'DisposalRate', expression: '0', classification: 'input', human_description: 'Cost per cubic yard of disposal', unit_of_measure: '$/CY', default_value: 45.00, source: 'user-entered' },
      { name: 'LaborHours', expression: 'DemoArea / ProductionRate', classification: 'intermediate', human_description: 'Labor hours = demo area / production rate', unit_of_measure: 'hrs', source: 'calculated' },
      { name: 'LaborCost', expression: 'LaborHours * LaborRate', classification: 'output', human_description: 'Total labor cost = hours × burdened rate', unit_of_measure: '$', source: 'calculated' },
      { name: 'DisposalCost', expression: 'DisposalYards * DisposalRate', classification: 'output', human_description: 'Total disposal cost = yards × rate per yard', unit_of_measure: '$', source: 'calculated' },
    ],
    line_item_rules: [
      { item_name: 'Demolition Labor', cost_code: '02-4100', account_group: 'Direct Labor', item_type: 'LABOR', output_mappings: { quantity_formula: 'LaborHours', unit_rate_formula: 'LaborRate' } },
      { item_name: 'Debris Disposal', cost_code: '02-4200', account_group: 'Direct Equipment', item_type: 'EQUIPMENT', output_mappings: { quantity_formula: 'DisposalYards', unit_rate_formula: 'DisposalRate' } },
    ],
  },
  {
    id: '', name: 'Drywall Finishing',
    description: 'Joint compound, tape, and labor cost for drywall finishing. Computes material quantities from board area and produces material and labor line items.',
    version: 1, is_active: true,
    applicable_scope_categories: ['Interiors'],
    formulas: [
      { name: 'BoardArea', expression: '0', classification: 'input', human_description: 'Total drywall board area to finish', unit_of_measure: 'SF', default_value: 4000, source: 'takeoff-record' },
      { name: 'CompoundCoverage', expression: '0', classification: 'input', human_description: 'Square feet covered by one bucket of compound', unit_of_measure: 'SF/bucket', default_value: 200, source: 'user-entered' },
      { name: 'CompoundUnitCost', expression: '0', classification: 'input', human_description: 'Cost per bucket of joint compound', unit_of_measure: '$', default_value: 14.00, source: 'catalog-lookup' },
      { name: 'TapeRollCoverage', expression: '0', classification: 'input', human_description: 'Linear feet of tape per roll', unit_of_measure: 'LF/roll', default_value: 500, source: 'user-entered' },
      { name: 'TapeLinearFeet', expression: '0', classification: 'input', human_description: 'Linear feet of joints to tape (typically ~1.2 × perimeter)', unit_of_measure: 'LF', default_value: 800, source: 'takeoff-record' },
      { name: 'TapeUnitCost', expression: '0', classification: 'input', human_description: 'Cost per roll of tape', unit_of_measure: '$', default_value: 6.50, source: 'catalog-lookup' },
      { name: 'WastePercent', expression: '0', classification: 'input', human_description: 'Waste factor percentage', unit_of_measure: '%', default_value: 10, is_percent: true, source: 'user-entered' },
      { name: 'FinishRate', expression: '0', classification: 'input', human_description: 'Square feet finished per labor hour', unit_of_measure: 'SF/hr', default_value: 80, source: 'user-entered' },
      { name: 'LaborRate', expression: '0', classification: 'input', human_description: 'Burdened labor rate per hour', unit_of_measure: '$/hr', default_value: 58.00, source: 'catalog-lookup' },
      { name: 'BucketsNeeded', expression: 'CEIL(BoardArea / CompoundCoverage * (1 + WastePercent))', classification: 'intermediate', human_description: 'Compound buckets = board area / coverage × waste, rounded up', unit_of_measure: 'EA', source: 'calculated' },
      { name: 'TapeRolls', expression: 'CEIL(TapeLinearFeet / TapeRollCoverage * (1 + WastePercent))', classification: 'intermediate', human_description: 'Tape rolls = tape LF / roll coverage × waste, rounded up', unit_of_measure: 'EA', source: 'calculated' },
      { name: 'LaborHours', expression: 'BoardArea / FinishRate', classification: 'intermediate', human_description: 'Labor hours = board area / finish rate', unit_of_measure: 'hrs', source: 'calculated' },
      { name: 'CompoundCost', expression: 'BucketsNeeded * CompoundUnitCost', classification: 'output', human_description: 'Total compound cost = buckets × unit cost', unit_of_measure: '$', source: 'calculated' },
      { name: 'TapeCost', expression: 'TapeRolls * TapeUnitCost', classification: 'output', human_description: 'Total tape cost = rolls × unit cost', unit_of_measure: '$', source: 'calculated' },
      { name: 'LaborCost', expression: 'LaborHours * LaborRate', classification: 'output', human_description: 'Total labor cost = hours × burdened rate', unit_of_measure: '$', source: 'calculated' },
    ],
    line_item_rules: [
      { item_name: 'Joint Compound', cost_code: '09-2900', account_group: 'Direct Material', item_type: 'MATERIAL', output_mappings: { quantity_formula: 'BucketsNeeded', unit_rate_formula: 'CompoundUnitCost', waste_factor_formula: 'WastePercent' } },
      { item_name: 'Drywall Tape', cost_code: '09-2900', account_group: 'Direct Material', item_type: 'MATERIAL', output_mappings: { quantity_formula: 'TapeRolls', unit_rate_formula: 'TapeUnitCost', waste_factor_formula: 'WastePercent' } },
      { item_name: 'Finishing Labor', cost_code: '09-2900', account_group: 'Direct Labor', item_type: 'LABOR', output_mappings: { quantity_formula: 'LaborHours', unit_rate_formula: 'LaborRate' } },
    ],
  },
  {
    id: '', name: 'Sound Mat',
    description: 'Acoustic sound mat material calculation. Computes rolls or sheets required from floor area and mat coverage, applies waste factor, and produces a material line item.',
    version: 1, is_active: true,
    applicable_scope_categories: ['Interiors'],
    formulas: [
      { name: 'FloorArea', expression: '0', classification: 'input', human_description: 'Total floor area to cover with sound mat', unit_of_measure: 'SF', default_value: 2000, source: 'takeoff-record' },
      { name: 'MatCoverage', expression: '0', classification: 'input', human_description: 'Square feet covered per roll/sheet of mat', unit_of_measure: 'SF/roll', default_value: 100, source: 'user-entered' },
      { name: 'WastePercent', expression: '0', classification: 'input', human_description: 'Waste factor as a percentage', unit_of_measure: '%', default_value: 5, is_percent: true, source: 'user-entered' },
      { name: 'MatUnitCost', expression: '0', classification: 'input', human_description: 'Cost per roll/sheet of sound mat', unit_of_measure: '$', default_value: 45.00, source: 'catalog-lookup' },
      { name: 'RollsRequired', expression: 'CEIL(FloorArea / MatCoverage)', classification: 'intermediate', human_description: 'Rolls needed = floor area / mat coverage, rounded up', unit_of_measure: 'rolls', source: 'calculated' },
      { name: 'RollsWithWaste', expression: 'CEIL(RollsRequired * (1 + WastePercent))', classification: 'intermediate', human_description: 'Rolls after adding waste factor, rounded up', unit_of_measure: 'rolls', source: 'calculated' },
      { name: 'MaterialCost', expression: 'RollsWithWaste * MatUnitCost', classification: 'output', human_description: 'Total sound mat cost = rolls with waste × unit cost', unit_of_measure: '$', source: 'calculated' },
    ],
    line_item_rules: [
      { item_name: 'Sound Mat', cost_code: '09-8400', account_group: 'Direct Material', item_type: 'MATERIAL', output_mappings: { quantity_formula: 'RollsWithWaste', unit_rate_formula: 'MatUnitCost', waste_factor_formula: 'WastePercent' } },
    ],
  },
  {
    id: '', name: 'Wage Burden Calculator',
    description: 'Computes a fully burdened wage rate from a base hourly rate and statutory/benefit burden components (FICA, FUTA, SUTA, workers comp, health insurance, pension). Used to derive the loaded labor rate for downstream labor cost calculations.',
    version: 1, is_active: true,
    applicable_scope_categories: ['General'],
    formulas: [
      { name: 'BaseRate', expression: '0', classification: 'input', human_description: 'Base hourly wage rate', unit_of_measure: '$/hr', default_value: 35.00, source: 'catalog-lookup' },
      { name: 'FICA_Rate', expression: '0', classification: 'input', human_description: 'FICA tax rate (employer share)', unit_of_measure: '%', default_value: 7.65, is_percent: true, source: 'user-entered' },
      { name: 'FUTA_Rate', expression: '0', classification: 'input', human_description: 'Federal unemployment tax rate', unit_of_measure: '%', default_value: 0.6, is_percent: true, source: 'user-entered' },
      { name: 'SUTA_Rate', expression: '0', classification: 'input', human_description: 'State unemployment tax rate', unit_of_measure: '%', default_value: 2.7, is_percent: true, source: 'user-entered' },
      { name: 'WorkersComp_Rate', expression: '0', classification: 'input', human_description: 'Workers compensation insurance rate', unit_of_measure: '%', default_value: 8.5, is_percent: true, source: 'user-entered' },
      { name: 'HealthInsurance', expression: '0', classification: 'input', human_description: 'Hourly health insurance cost per worker', unit_of_measure: '$/hr', default_value: 4.50, source: 'user-entered' },
      { name: 'Pension', expression: '0', classification: 'input', human_description: 'Hourly pension/401k contribution per worker', unit_of_measure: '$/hr', default_value: 1.75, source: 'user-entered' },
      { name: 'FICA', expression: 'BaseRate * FICA_Rate', classification: 'intermediate', human_description: 'FICA cost = base rate × FICA rate', unit_of_measure: '$/hr', source: 'calculated' },
      { name: 'FUTA', expression: 'BaseRate * FUTA_Rate', classification: 'intermediate', human_description: 'FUTA cost = base rate × FUTA rate', unit_of_measure: '$/hr', source: 'calculated' },
      { name: 'SUTA', expression: 'BaseRate * SUTA_Rate', classification: 'intermediate', human_description: 'SUTA cost = base rate × SUTA rate', unit_of_measure: '$/hr', source: 'calculated' },
      { name: 'WorkersComp', expression: 'BaseRate * WorkersComp_Rate', classification: 'intermediate', human_description: 'Workers comp cost = base rate × workers comp rate', unit_of_measure: '$/hr', source: 'calculated' },
      { name: 'TotalBurden', expression: 'FICA + FUTA + SUTA + WorkersComp + HealthInsurance + Pension', classification: 'intermediate', human_description: 'Total burden = sum of all burden components', unit_of_measure: '$/hr', source: 'calculated' },
      { name: 'BurdenedRate', expression: 'BaseRate + TotalBurden', classification: 'output', human_description: 'Fully burdened rate = base rate + total burden', unit_of_measure: '$/hr', source: 'calculated' },
    ],
    line_item_rules: [],
  },
  {
    id: '', name: 'Material Tax',
    description: 'Calculates sales tax on material subtotals. Designed as a downstream dependency — receives MaterialSubtotal from an upstream material calculation and applies the tax rate. Produces a tax line item.',
    version: 1, is_active: true,
    applicable_scope_categories: ['General'],
    formulas: [
      { name: 'MaterialSubtotal', expression: '0', classification: 'input', human_description: 'Material subtotal from upstream calculation', unit_of_measure: '$', default_value: 5000.00, source: 'calculated' },
      { name: 'TaxRate', expression: '0', classification: 'input', human_description: 'Sales tax rate', unit_of_measure: '%', default_value: 7.5, is_percent: true, source: 'user-entered' },
      { name: 'TaxAmount', expression: 'MaterialSubtotal * TaxRate', classification: 'intermediate', human_description: 'Tax amount = material subtotal × tax rate', unit_of_measure: '$', source: 'calculated' },
      { name: 'TotalWithTax', expression: 'MaterialSubtotal + TaxAmount', classification: 'output', human_description: 'Total with tax = material subtotal + tax amount', unit_of_measure: '$', source: 'calculated' },
    ],
    line_item_rules: [
      { item_name: 'Material Sales Tax', cost_code: '01-5100', account_group: 'Tax & Insurance', item_type: 'OVERHEAD', output_mappings: { quantity_formula: 'MaterialSubtotal', unit_rate_formula: 'TaxRate' } },
    ],
  },
  {
    id: '', name: 'Labor/Burden Split',
    description: 'Splits total labor cost into a labor share and burden share for reporting and budgeting. Designed as a downstream dependency — receives TotalLaborCost from an upstream labor calculation.',
    version: 1, is_active: true,
    applicable_scope_categories: ['General'],
    formulas: [
      { name: 'TotalLaborCost', expression: '0', classification: 'input', human_description: 'Total labor cost from upstream calculation', unit_of_measure: '$', default_value: 10000.00, source: 'calculated' },
      { name: 'LaborSharePercent', expression: '0', classification: 'input', human_description: 'Percentage allocated to direct labor', unit_of_measure: '%', default_value: 62, is_percent: true, source: 'user-entered' },
      { name: 'LaborShare', expression: 'TotalLaborCost * LaborSharePercent', classification: 'output', human_description: 'Direct labor portion = total labor cost × labor share %', unit_of_measure: '$', source: 'calculated' },
      { name: 'BurdenShare', expression: 'TotalLaborCost * (1 - LaborSharePercent)', classification: 'output', human_description: 'Burden portion = total labor cost × (100% − labor share %)', unit_of_measure: '$', source: 'calculated' },
    ],
    line_item_rules: [
      { item_name: 'Direct Labor', cost_code: '01-3100', account_group: 'Direct Labor', item_type: 'LABOR', output_mappings: { quantity_formula: 'LaborShare' } },
      { item_name: 'Labor Burden', cost_code: '01-3200', account_group: 'Labor Burden', item_type: 'OVERHEAD', output_mappings: { quantity_formula: 'BurdenShare' } },
    ],
  },
  {
    id: '', name: 'Equipment Rental',
    description: 'Equipment rental cost from daily rate and duration. Produces an equipment line item for rental charges.',
    version: 1, is_active: true,
    applicable_scope_categories: ['General', 'Site Work'],
    formulas: [
      { name: 'DailyRate', expression: '0', classification: 'input', human_description: 'Daily equipment rental rate', unit_of_measure: '$/day', default_value: 250.00, source: 'user-entered' },
      { name: 'DaysOnSite', expression: '0', classification: 'input', human_description: 'Number of days equipment is needed on site', unit_of_measure: 'days', default_value: 10, source: 'user-entered' },
      { name: 'RentalCost', expression: 'DailyRate * DaysOnSite', classification: 'output', human_description: 'Total rental cost = daily rate × days on site', unit_of_measure: '$', source: 'calculated' },
    ],
    line_item_rules: [
      { item_name: 'Equipment Rental', cost_code: '01-5400', account_group: 'Direct Equipment', item_type: 'EQUIPMENT', output_mappings: { quantity_formula: 'DaysOnSite', unit_rate_formula: 'DailyRate' } },
    ],
  },
  {
    id: '', name: 'Travel',
    description: 'Travel cost calculation including vehicle mileage and per diem for crew. Computes mileage cost from trips and distance, and per diem from crew size and days. Produces two line items: Vehicle Mileage and Per Diem.',
    version: 1, is_active: true,
    applicable_scope_categories: ['General', 'Site Work'],
    formulas: [
      { name: 'MilesPerTrip', expression: '0', classification: 'input', human_description: 'One-way miles per trip to job site', unit_of_measure: 'miles', default_value: 45, source: 'user-entered' },
      { name: 'Trips', expression: '0', classification: 'input', human_description: 'Number of round trips', unit_of_measure: 'trips', default_value: 20, source: 'user-entered' },
      { name: 'MileageRate', expression: '0', classification: 'input', human_description: 'Reimbursement rate per mile', unit_of_measure: '$/mile', default_value: 0.67, source: 'user-entered' },
      { name: 'PerDiem', expression: '0', classification: 'input', human_description: 'Daily per diem allowance per person', unit_of_measure: '$/day', default_value: 75.00, source: 'user-entered' },
      { name: 'DaysOnSite', expression: '0', classification: 'input', human_description: 'Number of days on site', unit_of_measure: 'days', default_value: 10, source: 'user-entered' },
      { name: 'CrewSize', expression: '0', classification: 'input', human_description: 'Number of crew members', unit_of_measure: 'persons', default_value: 4, source: 'user-entered' },
      { name: 'MileageCost', expression: 'MilesPerTrip * 2 * Trips * MileageRate', classification: 'output', human_description: 'Mileage cost = miles per trip × 2 (round trip) × trips × rate per mile', unit_of_measure: '$', source: 'calculated' },
      { name: 'PerDiemCost', expression: 'PerDiem * DaysOnSite * CrewSize', classification: 'output', human_description: 'Per diem cost = daily allowance × days on site × crew size', unit_of_measure: '$', source: 'calculated' },
      { name: 'TotalTravel', expression: 'MileageCost + PerDiemCost', classification: 'output', human_description: 'Total travel cost = mileage cost + per diem cost', unit_of_measure: '$', source: 'calculated' },
    ],
    line_item_rules: [
      { item_name: 'Vehicle Mileage', cost_code: '01-5500', account_group: 'Travel', item_type: 'TRAVEL', output_mappings: { quantity_formula: 'Trips', unit_rate_formula: 'MileageRate' } },
      { item_name: 'Per Diem', cost_code: '01-5600', account_group: 'Travel', item_type: 'TRAVEL', output_mappings: { quantity_formula: 'DaysOnSite', unit_rate_formula: 'PerDiem' } },
    ],
  },
  {
    id: '', name: 'Floor Concrete Cylinders',
    description: 'Per-floor geometric calculation for concrete cylinder/column volumes. Computes CylinderVolume = PI × (DiameterInches/12/2)² × FloorHeight / 27 for each floor, then sums across all floors. Designed for multi-story projects with floor-level takeoff records.',
    version: 1, is_active: true,
    applicable_scope_categories: ['Structure'],
    formulas: [
      { name: 'FloorCount', expression: '0', classification: 'input', human_description: 'Number of floors in the building', unit_of_measure: 'floors', default_value: 5, source: 'user-entered' },
      { name: 'FloorHeight', expression: '0', classification: 'input', human_description: 'Height per floor (floor-to-floor)', unit_of_measure: 'ft', default_value: 10, source: 'user-entered' },
      { name: 'DiameterInches', expression: '0', classification: 'input', human_description: 'Column diameter in inches', unit_of_measure: 'in', default_value: 18, source: 'user-entered' },
      { name: 'ColumnsPerFloor', expression: '0', classification: 'input', human_description: 'Number of columns per floor', unit_of_measure: 'EA', default_value: 12, source: 'takeoff-record' },
      { name: 'PourDepth', expression: '0', classification: 'input', human_description: 'Slab pour depth in inches', unit_of_measure: 'in', default_value: 6, source: 'user-entered' },
      { name: 'WastePercent', expression: '0', classification: 'input', human_description: 'Concrete over-pour/waste factor', unit_of_measure: '%', default_value: 5, is_percent: true, source: 'user-entered' },
      { name: 'CostPerYard', expression: '0', classification: 'input', human_description: 'Cost per cubic yard of concrete', unit_of_measure: '$/CY', default_value: 155.00, source: 'catalog-lookup' },
      { name: 'RadiusFt', expression: 'DiameterInches / 12 / 2', classification: 'intermediate', human_description: 'Column radius converted from inches to feet', unit_of_measure: 'ft', source: 'calculated' },
      { name: 'CylinderVolumeCF', expression: 'PI * RadiusFt ^ 2 * FloorHeight', classification: 'intermediate', human_description: 'Single cylinder volume = PI × radius² × height (cubic feet)', unit_of_measure: 'CF', source: 'calculated' },
      { name: 'CylinderVolumeCY', expression: 'CylinderVolumeCF / 27', classification: 'intermediate', human_description: 'Single cylinder volume in cubic yards = CF / 27', unit_of_measure: 'CY', source: 'calculated' },
      { name: 'FloorCylindersCY', expression: 'CylinderVolumeCY * ColumnsPerFloor', classification: 'intermediate', human_description: 'Total cylinder concrete per floor = volume per cylinder × columns per floor', unit_of_measure: 'CY', source: 'calculated' },
      { name: 'TotalCylindersCY', expression: 'FloorCylindersCY * FloorCount', classification: 'intermediate', human_description: 'Total cylinder concrete all floors = per-floor volume × floor count', unit_of_measure: 'CY', source: 'calculated' },
      { name: 'TotalVolumeCY', expression: 'CEIL(TotalCylindersCY * (1 + WastePercent))', classification: 'output', human_description: 'Total concrete volume with waste, rounded up to whole yards', unit_of_measure: 'CY', source: 'calculated' },
      { name: 'TotalConcreteCost', expression: 'TotalVolumeCY * CostPerYard', classification: 'output', human_description: 'Total concrete cost = volume with waste × cost per yard', unit_of_measure: '$', source: 'calculated' },
    ],
    line_item_rules: [
      { item_name: 'Concrete Cylinders/Columns', cost_code: '03-3100', account_group: 'Direct Material', item_type: 'MATERIAL', output_mappings: { quantity_formula: 'TotalVolumeCY', unit_rate_formula: 'CostPerYard', waste_factor_formula: 'WastePercent' } },
    ],
  },
  {
    id: '', name: 'Floor Slab Area',
    description: 'Per-floor slab area and concrete volume calculation. Computes slab area per floor, total area across all floors, and concrete volume from slab thickness. Outputs feed downstream material and labor calculations.',
    version: 1, is_active: true,
    applicable_scope_categories: ['Structure'],
    formulas: [
      { name: 'FloorCount', expression: '0', classification: 'input', human_description: 'Number of floors in the building', unit_of_measure: 'floors', default_value: 5, source: 'user-entered' },
      { name: 'FloorLength', expression: '0', classification: 'input', human_description: 'Floor slab length', unit_of_measure: 'ft', default_value: 120, source: 'takeoff-record' },
      { name: 'FloorWidth', expression: '0', classification: 'input', human_description: 'Floor slab width', unit_of_measure: 'ft', default_value: 60, source: 'takeoff-record' },
      { name: 'SlabThickness', expression: '0', classification: 'input', human_description: 'Slab thickness in inches', unit_of_measure: 'in', default_value: 6, source: 'user-entered' },
      { name: 'WastePercent', expression: '0', classification: 'input', human_description: 'Concrete over-pour/waste factor', unit_of_measure: '%', default_value: 5, is_percent: true, source: 'user-entered' },
      { name: 'CostPerYard', expression: '0', classification: 'input', human_description: 'Cost per cubic yard of concrete', unit_of_measure: '$/CY', default_value: 145.00, source: 'catalog-lookup' },
      { name: 'SlabAreaPerFloor', expression: 'FloorLength * FloorWidth', classification: 'intermediate', human_description: 'Slab area per floor = length × width', unit_of_measure: 'SF', source: 'calculated' },
      { name: 'TotalAreaSF', expression: 'SlabAreaPerFloor * FloorCount', classification: 'output', human_description: 'Total slab area across all floors = area per floor × floor count', unit_of_measure: 'SF', source: 'calculated' },
      { name: 'SlabVolumeCF', expression: 'SlabAreaPerFloor * (SlabThickness / 12)', classification: 'intermediate', human_description: 'Slab volume per floor = area × thickness in feet', unit_of_measure: 'CF', source: 'calculated' },
      { name: 'SlabVolumeCY', expression: 'SlabVolumeCF / 27', classification: 'intermediate', human_description: 'Slab volume per floor in cubic yards', unit_of_measure: 'CY', source: 'calculated' },
      { name: 'TotalSlabCY', expression: 'SlabVolumeCY * FloorCount', classification: 'intermediate', human_description: 'Total slab concrete all floors = per-floor volume × floor count', unit_of_measure: 'CY', source: 'calculated' },
      { name: 'TotalVolumeCY', expression: 'CEIL(TotalSlabCY * (1 + WastePercent))', classification: 'output', human_description: 'Total slab concrete volume with waste, rounded up', unit_of_measure: 'CY', source: 'calculated' },
      { name: 'TotalSlabCost', expression: 'TotalVolumeCY * CostPerYard', classification: 'output', human_description: 'Total slab concrete cost = volume with waste × cost per yard', unit_of_measure: '$', source: 'calculated' },
    ],
    line_item_rules: [
      { item_name: 'Concrete Slab', cost_code: '03-3000', account_group: 'Direct Material', item_type: 'MATERIAL', output_mappings: { quantity_formula: 'TotalVolumeCY', unit_rate_formula: 'CostPerYard', waste_factor_formula: 'WastePercent' } },
    ],
  },
];

// ============================================================
// Module State
// ============================================================

/** @type {HTMLElement|null} */
let moduleContainer = null;
/** @type {string} */
let searchQuery = '';

// ============================================================
// Data Management
// ============================================================

/**
 * Load sample calculation templates.
 */
export async function loadSampleCalculationTemplates() {
  await clear(STORES.calculationTemplates);
  for (const tpl of SAMPLE_TEMPLATES) {
    await putRecord(STORES.calculationTemplates, { ...tpl, id: undefined });
  }
  const all = await getAllRecords(STORES.calculationTemplates);
  await createCatalogVersion('calculationTemplates', all, 'system', `Loaded ${all.length} sample calculation templates`);
  await logAuditEvent('sample-load', 'calculationTemplates', '', null, 'system', { count: all.length });
}

// ============================================================
// CSV Helpers
// ============================================================

/**
 * Parse a CSV string into rows of string arrays.
 * @param {string} csv
 * @returns {string[][]}
 */
function parseCSV(csv) {
  /** @type {string[][]} */
  const rows = [];
  let i = 0;
  while (i < csv.length) {
    /** @type {string[]} */
    const row = [];
    while (i < csv.length) {
      if (csv[i] === '"') {
        i++;
        let field = '';
        while (i < csv.length) {
          if (csv[i] === '"') {
            if (i + 1 < csv.length && csv[i + 1] === '"') {
              field += '"';
              i += 2;
            } else {
              i++;
              break;
            }
          } else {
            field += csv[i];
            i++;
          }
        }
        row.push(field);
      } else {
        let field = '';
        while (i < csv.length && csv[i] !== ',' && csv[i] !== '\n' && csv[i] !== '\r') {
          field += csv[i];
          i++;
        }
        row.push(field.trim());
      }
      if (i < csv.length && csv[i] === ',') {
        i++;
      } else {
        break;
      }
    }
    // Skip line endings
    if (i < csv.length && csv[i] === '\r') i++;
    if (i < csv.length && csv[i] === '\n') i++;
    if (row.length > 0 && row.some((f) => f.length > 0)) {
      rows.push(row);
    }
  }
  return rows;
}

/**
 * @param {string} h
 * @returns {string}
 */
function normalizeHeader(h) {
  return h.toLowerCase().replace(/[\s\-]+/g, '_').replace(/[^a-z0-9_]/g, '');
}

/**
 * Parse pipe-delimited list.
 * @param {string} raw
 * @returns {string[]}
 */
function parsePipeList(raw) {
  if (!raw || !raw.trim()) return [];
  return raw.split('|').map((s) => s.trim()).filter(Boolean);
}

/**
 * Parse comma-separated list.
 * @param {string} raw
 * @returns {string[]}
 */
function parseCommaList(raw) {
  if (!raw || !raw.trim()) return [];
  return raw.split(',').map((s) => s.trim()).filter(Boolean);
}

/**
 * Import calculation templates from CSV.
 * CSV must have columns: name, description, applicable_scope_categories (pipe-delimited).
 * Formulas and line item rules must be added via the UI.
 * @param {string} csvString
 * @returns {Promise<{imported: number, skipped: number, warnings: string[]}>}
 */
export async function importTemplatesFromCSV(csvString) {
  const rows = parseCSV(csvString);
  if (rows.length < 2) return { imported: 0, skipped: 0, warnings: ['CSV must have a header row and at least one data row.'] };

  const headers = rows[0].map(normalizeHeader);
  const nameIdx = headers.indexOf('name');
  if (nameIdx < 0) return { imported: 0, skipped: 0, warnings: ['Missing required column: name'] };

  const descIdx = headers.indexOf('description');
  const catIdx = headers.findIndex((h) => h.includes('scope') || h.includes('categor'));
  const activeIdx = headers.findIndex((h) => h.includes('active'));

  /** @type {string[]} */
  const warnings = [];
  let imported = 0;
  let skipped = 0;

  await clear(STORES.calculationTemplates);

  for (let r = 1; r < rows.length; r++) {
    const row = rows[r];
    const name = row[nameIdx] || '';
    if (!name) { skipped++; warnings.push(`Row ${r + 1}: skipped — no name`); continue; }

    const description = descIdx >= 0 ? (row[descIdx] || '') : '';
    const categories = catIdx >= 0 ? parsePipeList(row[catIdx] || '') : [];
    const isActive = activeIdx >= 0 ? (row[activeIdx] || '').toLowerCase() !== 'false' : true;

    await putRecord(STORES.calculationTemplates, {
      name,
      description,
      version: 1,
      is_active: isActive,
      applicable_scope_categories: categories,
      formulas: [],
      line_item_rules: [],
    });
    imported++;
  }

  const all = await getAllRecords(STORES.calculationTemplates);
  await createCatalogVersion('calculationTemplates', all, 'system', `Imported ${imported} templates from CSV`);
  await logAuditEvent('csv-import', 'calculationTemplates', '', null, 'system', { imported, skipped });

  return { imported, skipped, warnings };
}

// ============================================================
// Formula Preview Helper
// ============================================================

/**
 * Run evaluateAll on a template's formulas with default input values.
 * @param {FormulaDef[]} formulas
 * @returns {{ values: Record<string, number>, explanations: Record<string, string>, error: string|null }}
 */
function previewFormulas(formulas) {
  try {
    // Build input values from defaults
    /** @type {Record<string, number>} */
    const inputValues = {};
    for (const f of formulas) {
      if (f.classification === 'input') {
        inputValues[f.name] = f.default_value != null ? f.default_value : 0;
      }
    }
    const result = evaluateAll(formulas, inputValues, {});
    return { values: result.values, explanations: result.explanations, error: null };
  } catch (/** @type {any} */ e) {
    return { values: {}, explanations: {}, error: e.message || String(e) };
  }
}

// ============================================================
// UI — Main Render
// ============================================================

/**
 * Render the Calculation Templates page.
 * @param {HTMLElement} container
 */
export async function renderCalculationTemplates(container) {
  moduleContainer = container;
  container.innerHTML = '';

  container.appendChild(
    pageHeader(
      'Calculation Templates',
      'Calculation templates are configurer-defined cost rules. Each template contains named formulas and line item rules. Input formulas are what estimators fill in. Intermediate formulas are internal math. Output formulas become line item values or feed downstream calculations.',
    ),
  );

  // Toolbar
  const searchInput = el('input', {
    className: 'form-input toolbar__search',
    type: 'text',
    placeholder: 'Search templates...',
    value: searchQuery,
    onInput: (/** @type {Event} */ e) => {
      searchQuery = /** @type {HTMLInputElement} */ (e.target).value;
      refreshList();
    },
  });

  const toolbar = el('div', { className: 'toolbar' },
    searchInput,
    el('div', { className: 'toolbar__actions' },
      el('button', { className: 'btn btn--secondary', onClick: showImportDialog }, 'Import CSV'),
      el('button', { className: 'btn btn--secondary', onClick: () => loadSampleCalculationTemplates().then(() => refreshAll()) }, 'Load Sample Data'),
      el('button', { className: 'btn btn--primary', onClick: () => showTemplateEditor(null) }, '+ Add Template'),
    ),
  );
  container.appendChild(toolbar);

  // Version bar
  container.appendChild(el('div', { className: 'version-bar', id: 'tpl-version-bar' }));

  // Template list
  container.appendChild(el('div', { id: 'tpl-list' }));

  // Modal overlay
  container.appendChild(el('div', { id: 'tpl-modal-overlay', style: { display: 'none' } }));

  await refreshAll();
}

async function refreshAll() {
  await refreshVersionBar();
  await refreshList();
}

async function refreshVersionBar() {
  const bar = document.getElementById('tpl-version-bar');
  if (!bar) return;
  const all = await getAllRecords(STORES.calculationTemplates);
  const active = all.filter((t) => t.is_active);
  const lastUpdated = all.reduce((/** @type {string} */ latest, t) => (t.updatedAt > latest ? t.updatedAt : latest), '');
  const dateStr = lastUpdated ? new Date(lastUpdated).toLocaleDateString() : '—';
  bar.textContent = `${all.length} templates (${active.length} active) · Last updated: ${dateStr}`;
}

async function refreshList() {
  const listEl = document.getElementById('tpl-list');
  if (!listEl) return;
  listEl.innerHTML = '';

  const all = await getAllRecords(STORES.calculationTemplates);
  const query = searchQuery.toLowerCase();
  const filtered = query
    ? all.filter((t) =>
      t.name.toLowerCase().includes(query) ||
      t.description.toLowerCase().includes(query) ||
      (t.applicable_scope_categories || []).some((/** @type {string} */ c) => c.toLowerCase().includes(query)),
    )
    : all;

  // Sort: active first, then by name
  filtered.sort((a, b) => {
    if (a.is_active !== b.is_active) return a.is_active ? -1 : 1;
    return a.name.localeCompare(b.name);
  });

  if (filtered.length === 0) {
    listEl.appendChild(
      emptyState(
        'No calculation templates yet',
        'Create a template to define cost rules, or load sample data to see working examples.',
        el('div', { className: 'empty-state__actions' },
          el('button', { className: 'btn btn--secondary', onClick: () => loadSampleCalculationTemplates().then(() => refreshAll()) }, 'Load Sample Data'),
          el('button', { className: 'btn btn--primary', onClick: () => showTemplateEditor(null) }, '+ Add Template'),
        ),
      ),
    );
    return;
  }

  for (const tpl of filtered) {
    listEl.appendChild(renderTemplateCard(tpl));
  }
}

// ============================================================
// UI — Template Card
// ============================================================

/**
 * Render a template card for the list view.
 * @param {Record<string, any>} tpl
 * @returns {HTMLElement}
 */
function renderTemplateCard(tpl) {
  const formulas = /** @type {FormulaDef[]} */ (tpl.formulas || []);
  const lineItemRules = /** @type {LineItemRule[]} */ (tpl.line_item_rules || []);
  const inputFormulas = formulas.filter((f) => f.classification === 'input');
  const intermediateFormulas = formulas.filter((f) => f.classification === 'intermediate');
  const outputFormulas = formulas.filter((f) => f.classification === 'output');

  // Preview result
  const preview = formulas.length > 0 ? previewFormulas(formulas) : null;

  const activeChip = tpl.is_active
    ? el('span', { className: 'chip chip--labor' }, 'ACTIVE')
    : el('span', { className: 'chip chip--other' }, 'INACTIVE');

  const card = el('div', { className: 'card tpl-card' },
    // Header
    el('div', { className: 'tpl-card__header' },
      el('div', { className: 'tpl-card__title-row' },
        el('span', { className: 'tpl-card__name' }, tpl.name),
        activeChip,
        el('span', { className: 'tpl-card__version' }, `v${tpl.version}`),
      ),
      el('div', { className: 'tpl-card__actions' },
        el('button', { className: 'btn btn--sm btn--secondary', onClick: () => showTemplateEditor(tpl) }, 'Edit'),
        el('button', { className: 'btn btn--sm btn--danger', onClick: () => deleteTemplate(tpl.id) }, 'Delete'),
      ),
    ),
    // Description
    el('p', { className: 'tpl-card__description' }, tpl.description || 'No description'),
    // Scope categories
    el('div', { className: 'tpl-card__tags' },
      el('span', { className: 'tpl-card__tags-label' }, 'Scopes:'),
      ...(tpl.applicable_scope_categories || []).map((/** @type {string} */ cat) =>
        el('span', { className: 'scope-card__tag' }, cat),
      ),
    ),
    // Formula summary
    el('div', { className: 'tpl-card__formula-summary' },
      el('span', { className: 'tpl-card__formula-count' }, `${inputFormulas.length} inputs`),
      el('span', { className: 'tpl-card__formula-sep' }, '·'),
      el('span', { className: 'tpl-card__formula-count' }, `${intermediateFormulas.length} intermediate`),
      el('span', { className: 'tpl-card__formula-sep' }, '·'),
      el('span', { className: 'tpl-card__formula-count' }, `${outputFormulas.length} outputs`),
      el('span', { className: 'tpl-card__formula-sep' }, '·'),
      el('span', { className: 'tpl-card__formula-count' }, `${lineItemRules.length} line item rules`),
    ),
  );

  // Output preview values
  if (preview && !preview.error && outputFormulas.length > 0) {
    const previewEl = el('div', { className: 'tpl-card__preview' },
      el('span', { className: 'tpl-card__preview-label' }, 'Sample output (default values):'),
    );
    for (const f of outputFormulas) {
      const val = preview.values[f.name];
      const uom = f.unit_of_measure || '';
      const display = uom === '$' ? formatCurrency(val || 0) : `${(val || 0).toLocaleString()} ${uom}`;
      previewEl.appendChild(
        el('span', { className: 'tpl-card__preview-value' },
          `${f.name} = ${display}`,
        ),
      );
    }
    card.appendChild(previewEl);
  } else if (preview && preview.error) {
    card.appendChild(el('div', { className: 'alert alert--warning' }, `Preview error: ${preview.error}`));
  }

  // Line item rule chips
  if (lineItemRules.length > 0) {
    const rulesEl = el('div', { className: 'tpl-card__tags' },
      el('span', { className: 'tpl-card__tags-label' }, 'Line Items:'),
      ...lineItemRules.map((rule) =>
        el('span', { className: `chip ${ITEM_TYPE_CHIP_CLASS[rule.item_type] || 'chip--other'}` }, `${rule.item_name} (${rule.item_type})`),
      ),
    );
    card.appendChild(rulesEl);
  }

  return card;
}

// ============================================================
// UI — Template Editor (Modal)
// ============================================================

/**
 * Show the template editor modal.
 * @param {Record<string, any>|null} existing - null for new template
 */
function showTemplateEditor(existing) {
  const overlay = document.getElementById('tpl-modal-overlay');
  if (!overlay) return;

  const isNew = !existing;
  const tpl = existing ? { ...existing } : {
    name: '', description: '', version: 1, is_active: true,
    applicable_scope_categories: /** @type {string[]} */ ([]),
    formulas: /** @type {FormulaDef[]} */ ([]),
    line_item_rules: /** @type {LineItemRule[]} */ ([]),
  };

  // Working copies
  /** @type {FormulaDef[]} */
  let formulas = JSON.parse(JSON.stringify(tpl.formulas || []));
  /** @type {LineItemRule[]} */
  let lineItemRules = JSON.parse(JSON.stringify(tpl.line_item_rules || []));

  overlay.style.display = '';
  overlay.className = 'modal-overlay';
  overlay.innerHTML = '';

  const modal = el('div', { className: 'modal tpl-modal' },
    // Header
    el('div', { className: 'modal__header' },
      el('span', { className: 'modal__title' }, isNew ? 'New Calculation Template' : `Edit: ${tpl.name}`),
      el('button', { className: 'modal__close', onClick: closeModal }, '×'),
    ),
    el('div', { className: 'modal__body', id: 'tpl-editor-body' }),
    el('div', { className: 'modal__footer' },
      el('button', { className: 'btn btn--secondary', onClick: closeModal }, 'Cancel'),
      el('button', { className: 'btn btn--primary', id: 'tpl-save-btn' }, isNew ? 'Create Template' : 'Save Changes'),
    ),
  );

  overlay.appendChild(modal);

  const body = /** @type {HTMLElement} */ (document.getElementById('tpl-editor-body'));

  // Inline guidance
  body.appendChild(el('div', { className: 'modal__hint' },
    'Input formulas are what estimators fill in. Intermediate formulas are internal math. Output formulas become line item values or feed downstream calculations.',
  ));

  // Template metadata
  body.appendChild(el('div', { className: 'form-group' },
    el('label', { className: 'form-label' }, 'Template Name'),
    el('input', { className: 'form-input', id: 'tpl-name', type: 'text', value: tpl.name || '', placeholder: 'e.g., Gypsum Cladding' }),
  ));

  body.appendChild(el('div', { className: 'form-group' },
    el('label', { className: 'form-label' }, 'Description'),
    el('textarea', { className: 'form-input', id: 'tpl-desc', rows: '2', placeholder: 'What does this template calculate?' }, tpl.description || ''),
  ));

  body.appendChild(el('div', { className: 'form-row' },
    el('div', { className: 'form-group' },
      el('label', { className: 'form-label' }, 'Applicable Scope Categories'),
      el('span', { className: 'form-hint' }, 'Comma-separated (e.g., Interiors, Structure)'),
      el('input', { className: 'form-input', id: 'tpl-categories', type: 'text', value: (tpl.applicable_scope_categories || []).join(', ') }),
    ),
    el('div', { className: 'form-group' },
      el('label', { className: 'form-label' }, 'Active'),
      el('select', { className: 'form-input', id: 'tpl-active' },
        el('option', { value: 'true', ...(tpl.is_active ? { selected: '' } : {}) }, 'Yes'),
        el('option', { value: 'false', ...(!tpl.is_active ? { selected: '' } : {}) }, 'No'),
      ),
    ),
  ));

  // ---- Formulas Section ----
  body.appendChild(el('div', { className: 'form-section-label' }, 'Formulas'));
  body.appendChild(el('div', { id: 'tpl-formulas-list' }));
  body.appendChild(el('button', { className: 'btn btn--secondary btn--sm', onClick: () => { addFormulaRow(formulas); renderFormulas(formulas); } }, '+ Add Formula'));

  // ---- Live Preview Section ----
  body.appendChild(el('div', { className: 'form-section-label' }, 'Live Preview'));
  body.appendChild(el('div', { id: 'tpl-preview' }));

  // ---- Line Item Rules Section ----
  body.appendChild(el('div', { className: 'form-section-label' }, 'Line Item Rules'));
  body.appendChild(el('div', { id: 'tpl-line-items-list' }));
  body.appendChild(el('button', { className: 'btn btn--secondary btn--sm', onClick: () => { addLineItemRuleRow(lineItemRules); renderLineItemRules(lineItemRules, formulas); } }, '+ Add Line Item Rule'));

  // Render formulas and line items
  renderFormulas(formulas);
  renderLineItemRules(lineItemRules, formulas);

  // Wire save
  const saveBtn = document.getElementById('tpl-save-btn');
  if (saveBtn) {
    saveBtn.addEventListener('click', async () => {
      // Read latest formula values from DOM
      readFormulasFromDOM(formulas);
      readLineItemRulesFromDOM(lineItemRules);

      const nameVal = /** @type {HTMLInputElement|null} */ (document.getElementById('tpl-name'));
      const descVal = /** @type {HTMLTextAreaElement|null} */ (document.getElementById('tpl-desc'));
      const catVal = /** @type {HTMLInputElement|null} */ (document.getElementById('tpl-categories'));
      const activeVal = /** @type {HTMLSelectElement|null} */ (document.getElementById('tpl-active'));

      const name = nameVal ? nameVal.value.trim() : '';
      if (!name) { alert('Template name is required.'); return; }

      const record = {
        ...(existing ? { id: existing.id } : {}),
        name,
        description: descVal ? descVal.value.trim() : '',
        version: existing ? (existing.version || 1) + 1 : 1,
        is_active: activeVal ? activeVal.value === 'true' : true,
        applicable_scope_categories: catVal ? parseCommaList(catVal.value) : [],
        formulas,
        line_item_rules: lineItemRules,
      };

      await putRecord(STORES.calculationTemplates, record);
      const all = await getAllRecords(STORES.calculationTemplates);
      await createCatalogVersion('calculationTemplates', all, 'user', isNew ? `Created template: ${name}` : `Updated template: ${name}`);
      await logAuditEvent(isNew ? 'created' : 'updated', 'calculationTemplates', record.id || '', null, 'user', { name });

      closeModal();
      await refreshAll();
    });
  }

  /**
   * Render formulas list.
   * @param {FormulaDef[]} fList
   */
  function renderFormulas(fList) {
    const listEl = document.getElementById('tpl-formulas-list');
    if (!listEl) return;
    listEl.innerHTML = '';

    if (fList.length === 0) {
      listEl.appendChild(el('p', { style: { color: 'var(--color-text-muted)', fontSize: 'var(--font-size-sm)' } }, 'No formulas yet. Click "+ Add Formula" to start.'));
      updatePreview(fList);
      return;
    }

    for (let i = 0; i < fList.length; i++) {
      listEl.appendChild(renderFormulaRow(fList, i));
    }
    updatePreview(fList);
  }

  /**
   * Render a single formula row.
   * @param {FormulaDef[]} fList
   * @param {number} idx
   * @returns {HTMLElement}
   */
  function renderFormulaRow(fList, idx) {
    const f = fList[idx];
    const row = el('div', { className: 'tpl-formula-row', dataset: { idx: String(idx) } },
      el('div', { className: 'tpl-formula-row__top' },
        el('input', { className: 'form-input tpl-formula-row__name', value: f.name || '', placeholder: 'FormulaName', dataset: { field: 'name', idx: String(idx) } }),
        el('select', { className: 'form-input tpl-formula-row__class', dataset: { field: 'classification', idx: String(idx) } },
          el('option', { value: 'input', ...(f.classification === 'input' ? { selected: '' } : {}) }, 'Input'),
          el('option', { value: 'intermediate', ...(f.classification === 'intermediate' ? { selected: '' } : {}) }, 'Intermediate'),
          el('option', { value: 'output', ...(f.classification === 'output' ? { selected: '' } : {}) }, 'Output'),
        ),
        el('input', { className: 'form-input tpl-formula-row__uom', value: f.unit_of_measure || '', placeholder: 'UOM', dataset: { field: 'unit_of_measure', idx: String(idx) } }),
        el('button', { className: 'btn btn--sm btn--danger', onClick: () => { fList.splice(idx, 1); renderFormulas(fList); } }, '×'),
      ),
      el('div', { className: 'tpl-formula-row__bottom' },
        el('input', {
          className: 'form-input tpl-formula-row__expr',
          value: f.classification === 'input' ? '' : (f.expression || ''),
          placeholder: f.classification === 'input' ? '(inputs use default value below)' : 'e.g., SquareFeetage / CoveragePerBag',
          dataset: { field: 'expression', idx: String(idx) },
          ...(f.classification === 'input' ? { disabled: '' } : {}),
          onInput: () => { readFormulasFromDOM(fList); updatePreview(fList); },
        }),
        el('input', {
          className: 'form-input tpl-formula-row__default',
          type: 'number',
          value: f.default_value != null ? String(f.default_value) : '',
          placeholder: 'Default',
          dataset: { field: 'default_value', idx: String(idx) },
          onInput: () => { readFormulasFromDOM(fList); updatePreview(fList); },
        }),
        el('label', { className: 'tpl-formula-row__percent', title: 'Is this a percentage value? (5 = 5%)' },
          el('input', { type: 'checkbox', dataset: { field: 'is_percent', idx: String(idx) }, ...(f.is_percent ? { checked: '' } : {}) }),
          ' %',
        ),
      ),
      el('div', { className: 'tpl-formula-row__desc' },
        el('input', {
          className: 'form-input',
          value: f.human_description || '',
          placeholder: 'Plain-English description (e.g., Bags needed = SF / coverage)',
          dataset: { field: 'human_description', idx: String(idx) },
        }),
      ),
    );
    return row;
  }

  /**
   * Update the live preview panel.
   * @param {FormulaDef[]} fList
   */
  function updatePreview(fList) {
    const previewEl = document.getElementById('tpl-preview');
    if (!previewEl) return;
    previewEl.innerHTML = '';

    if (fList.length === 0) {
      previewEl.appendChild(el('p', { style: { color: 'var(--color-text-muted)', fontSize: 'var(--font-size-sm)' } }, 'Add formulas to see a live preview.'));
      return;
    }

    const result = previewFormulas(fList);

    if (result.error) {
      previewEl.appendChild(el('div', { className: 'alert alert--warning' }, result.error));
      return;
    }

    const table = el('table', { className: 'table tpl-preview-table' },
      el('thead', {},
        el('tr', {},
          el('th', {}, 'Formula'),
          el('th', {}, 'Class'),
          el('th', {}, 'Value'),
          el('th', {}, 'Explanation'),
        ),
      ),
    );
    const tbody = el('tbody', {});

    for (const f of fList) {
      const val = result.values[f.name];
      const expl = result.explanations[f.name] || '';
      const uom = f.unit_of_measure || '';
      const display = val != null
        ? (uom === '$' ? formatCurrency(val) : `${Number(val).toLocaleString()} ${uom}`.trim())
        : '—';

      const classChip = f.classification === 'input' ? 'chip--material'
        : f.classification === 'output' ? 'chip--labor'
          : 'chip--other';

      tbody.appendChild(
        el('tr', {},
          el('td', { style: { fontWeight: '500' } }, f.name),
          el('td', {}, el('span', { className: `chip ${classChip}` }, f.classification)),
          el('td', { style: { fontFamily: 'var(--font-mono)', textAlign: 'right' } }, display),
          el('td', { style: { fontSize: 'var(--font-size-xs)', color: 'var(--color-text-secondary)', maxWidth: '300px', wordBreak: 'break-word' } }, expl),
        ),
      );
    }

    table.appendChild(tbody);
    previewEl.appendChild(table);
  }

  /**
   * @param {LineItemRule[]} rules
   * @param {FormulaDef[]} fList
   */
  function renderLineItemRules(rules, fList) {
    const listEl = document.getElementById('tpl-line-items-list');
    if (!listEl) return;
    listEl.innerHTML = '';

    if (rules.length === 0) {
      listEl.appendChild(el('p', { style: { color: 'var(--color-text-muted)', fontSize: 'var(--font-size-sm)' } }, 'No line item rules yet. Click "+ Add Line Item Rule" to define output mappings.'));
      return;
    }

    const formulaNames = fList.map((f) => f.name).filter(Boolean);

    for (let i = 0; i < rules.length; i++) {
      listEl.appendChild(renderLineItemRuleRow(rules, i, formulaNames));
    }
  }

  /**
   * @param {LineItemRule[]} rules
   * @param {number} idx
   * @param {string[]} formulaNames
   * @returns {HTMLElement}
   */
  function renderLineItemRuleRow(rules, idx, formulaNames) {
    const rule = rules[idx];

    const row = el('div', { className: 'tpl-line-item-row', dataset: { lidx: String(idx) } },
      el('div', { className: 'tpl-line-item-row__top' },
        el('input', { className: 'form-input', value: rule.item_name || '', placeholder: 'Item Name', dataset: { lfield: 'item_name', lidx: String(idx) } }),
        el('input', { className: 'form-input', value: rule.cost_code || '', placeholder: 'Cost Code', dataset: { lfield: 'cost_code', lidx: String(idx) }, style: { maxWidth: '120px' } }),
        el('input', { className: 'form-input', value: rule.account_group || '', placeholder: 'Account Group', dataset: { lfield: 'account_group', lidx: String(idx) } }),
        buildSelect('lfield', 'item_type', idx, ITEM_TYPES, rule.item_type || 'MATERIAL'),
        el('button', { className: 'btn btn--sm btn--danger', onClick: () => { rules.splice(idx, 1); renderLineItemRules(rules, formulas); } }, '×'),
      ),
      el('div', { className: 'tpl-line-item-row__bottom' },
        el('div', { className: 'form-group', style: { flex: '1' } },
          el('label', { className: 'form-hint' }, 'Quantity Formula'),
          buildFormulaSelect('lfield', 'quantity_formula', idx, formulaNames, (rule.output_mappings || {}).quantity_formula || ''),
        ),
        el('div', { className: 'form-group', style: { flex: '1' } },
          el('label', { className: 'form-hint' }, 'Unit Rate Formula'),
          buildFormulaSelect('lfield', 'unit_rate_formula', idx, formulaNames, (rule.output_mappings || {}).unit_rate_formula || ''),
        ),
        el('div', { className: 'form-group', style: { flex: '1' } },
          el('label', { className: 'form-hint' }, 'Waste Factor Formula'),
          buildFormulaSelect('lfield', 'waste_factor_formula', idx, formulaNames, (rule.output_mappings || {}).waste_factor_formula || ''),
        ),
      ),
    );
    return row;
  }

  /**
   * @param {string} dsKey
   * @param {string} field
   * @param {number} idx
   * @param {string[]} options
   * @param {string} selected
   * @returns {HTMLElement}
   */
  function buildSelect(dsKey, field, idx, options, selected) {
    const sel = el('select', { className: 'form-input', dataset: { [dsKey]: field, lidx: String(idx) } });
    for (const opt of options) {
      const o = el('option', { value: opt }, opt);
      if (opt === selected) o.setAttribute('selected', '');
      sel.appendChild(o);
    }
    return sel;
  }

  /**
   * @param {string} dsKey
   * @param {string} field
   * @param {number} idx
   * @param {string[]} formulaNames
   * @param {string} selected
   * @returns {HTMLElement}
   */
  function buildFormulaSelect(dsKey, field, idx, formulaNames, selected) {
    const sel = el('select', { className: 'form-input', dataset: { [dsKey]: field, lidx: String(idx) } });
    sel.appendChild(el('option', { value: '' }, '(none)'));
    for (const name of formulaNames) {
      const o = el('option', { value: name }, name);
      if (name === selected) o.setAttribute('selected', '');
      sel.appendChild(o);
    }
    return sel;
  }
}

/**
 * Add a blank formula row.
 * @param {FormulaDef[]} fList
 */
function addFormulaRow(fList) {
  fList.push({
    name: '',
    expression: '0',
    classification: 'input',
    human_description: '',
    unit_of_measure: '',
    default_value: 0,
    is_percent: false,
    source: 'user-entered',
  });
}

/**
 * Add a blank line item rule row.
 * @param {LineItemRule[]} rules
 */
function addLineItemRuleRow(rules) {
  rules.push({
    item_name: '',
    cost_code: '',
    account_group: '',
    item_type: 'MATERIAL',
    output_mappings: {},
  });
}

/**
 * Read formula values from DOM back into the array.
 * @param {FormulaDef[]} fList
 */
function readFormulasFromDOM(fList) {
  for (let i = 0; i < fList.length; i++) {
    const nameEl = /** @type {HTMLInputElement|null} */ (document.querySelector(`[data-field="name"][data-idx="${i}"]`));
    const classEl = /** @type {HTMLSelectElement|null} */ (document.querySelector(`[data-field="classification"][data-idx="${i}"]`));
    const uomEl = /** @type {HTMLInputElement|null} */ (document.querySelector(`[data-field="unit_of_measure"][data-idx="${i}"]`));
    const exprEl = /** @type {HTMLInputElement|null} */ (document.querySelector(`[data-field="expression"][data-idx="${i}"]`));
    const defEl = /** @type {HTMLInputElement|null} */ (document.querySelector(`[data-field="default_value"][data-idx="${i}"]`));
    const pctEl = /** @type {HTMLInputElement|null} */ (document.querySelector(`[data-field="is_percent"][data-idx="${i}"]`));
    const descEl = /** @type {HTMLInputElement|null} */ (document.querySelector(`[data-field="human_description"][data-idx="${i}"]`));

    if (nameEl) fList[i].name = nameEl.value.trim();
    if (classEl) fList[i].classification = /** @type {import('./engine.js').FormulaClassification} */ (classEl.value);
    if (uomEl) fList[i].unit_of_measure = uomEl.value.trim();
    if (exprEl && fList[i].classification !== 'input') fList[i].expression = exprEl.value.trim() || '0';
    if (fList[i].classification === 'input') fList[i].expression = '0';
    if (defEl) fList[i].default_value = defEl.value !== '' ? parseFloat(defEl.value) : 0;
    if (pctEl) fList[i].is_percent = pctEl.checked;
    if (descEl) fList[i].human_description = descEl.value;

    // Auto-set source
    if (fList[i].classification === 'input') {
      fList[i].source = fList[i].source || 'user-entered';
    } else {
      fList[i].source = 'calculated';
    }
  }
}

/**
 * Read line item rule values from DOM.
 * @param {LineItemRule[]} rules
 */
function readLineItemRulesFromDOM(rules) {
  for (let i = 0; i < rules.length; i++) {
    const nameEl = /** @type {HTMLInputElement|null} */ (document.querySelector(`[data-lfield="item_name"][data-lidx="${i}"]`));
    const codeEl = /** @type {HTMLInputElement|null} */ (document.querySelector(`[data-lfield="cost_code"][data-lidx="${i}"]`));
    const groupEl = /** @type {HTMLInputElement|null} */ (document.querySelector(`[data-lfield="account_group"][data-lidx="${i}"]`));
    const typeEl = /** @type {HTMLSelectElement|null} */ (document.querySelector(`[data-lfield="item_type"][data-lidx="${i}"]`));
    const qtyEl = /** @type {HTMLSelectElement|null} */ (document.querySelector(`[data-lfield="quantity_formula"][data-lidx="${i}"]`));
    const rateEl = /** @type {HTMLSelectElement|null} */ (document.querySelector(`[data-lfield="unit_rate_formula"][data-lidx="${i}"]`));
    const wasteEl = /** @type {HTMLSelectElement|null} */ (document.querySelector(`[data-lfield="waste_factor_formula"][data-lidx="${i}"]`));

    if (nameEl) rules[i].item_name = nameEl.value.trim();
    if (codeEl) rules[i].cost_code = codeEl.value.trim();
    if (groupEl) rules[i].account_group = groupEl.value.trim();
    if (typeEl) rules[i].item_type = /** @type {ItemType} */ (typeEl.value);

    rules[i].output_mappings = {
      quantity_formula: qtyEl ? qtyEl.value : '',
      unit_rate_formula: rateEl ? rateEl.value : '',
      waste_factor_formula: wasteEl ? wasteEl.value : '',
    };
  }
}

// ============================================================
// UI — Import Dialog
// ============================================================

function showImportDialog() {
  const overlay = document.getElementById('tpl-modal-overlay');
  if (!overlay) return;
  overlay.style.display = '';
  overlay.className = 'modal-overlay';
  overlay.innerHTML = '';

  const modal = el('div', { className: 'modal' },
    el('div', { className: 'modal__header' },
      el('span', { className: 'modal__title' }, 'Import Templates from CSV'),
      el('button', { className: 'modal__close', onClick: closeModal }, '×'),
    ),
    el('div', { className: 'modal__body' },
      el('div', { className: 'modal__hint' }, 'CSV should have columns: name, description, applicable_scope_categories (pipe-delimited). Formulas and line item rules should be added via the editor after import.'),
      el('input', { type: 'file', id: 'tpl-import-file', accept: '.csv' }),
      el('div', { id: 'tpl-import-status' }),
    ),
    el('div', { className: 'modal__footer' },
      el('button', { className: 'btn btn--secondary', onClick: closeModal }, 'Cancel'),
      el('button', { className: 'btn btn--primary', id: 'tpl-import-btn' }, 'Import'),
    ),
  );

  overlay.appendChild(modal);

  const importBtn = document.getElementById('tpl-import-btn');
  if (importBtn) {
    importBtn.addEventListener('click', async () => {
      const fileInput = /** @type {HTMLInputElement|null} */ (document.getElementById('tpl-import-file'));
      const statusEl = document.getElementById('tpl-import-status');
      if (!fileInput || !fileInput.files || !fileInput.files[0]) {
        if (statusEl) statusEl.innerHTML = '<div class="alert alert--warning">Please select a CSV file.</div>';
        return;
      }
      const text = await fileInput.files[0].text();
      const result = await importTemplatesFromCSV(text);
      if (statusEl) {
        const msgs = [`Imported ${result.imported} templates.`];
        if (result.skipped > 0) msgs.push(`Skipped ${result.skipped}.`);
        if (result.warnings.length > 0) msgs.push(result.warnings.join('; '));
        statusEl.innerHTML = `<div class="alert alert--${result.imported > 0 ? 'success' : 'warning'}">${msgs.join(' ')}</div>`;
      }
      if (result.imported > 0) {
        setTimeout(async () => { closeModal(); await refreshAll(); }, 1200);
      }
    });
  }
}

// ============================================================
// UI — Delete
// ============================================================

/**
 * Delete a template.
 * @param {string} id
 */
async function deleteTemplate(id) {
  if (!confirm('Delete this calculation template?')) return;
  const existing = await getRecord(STORES.calculationTemplates, id);
  await deleteRecord(STORES.calculationTemplates, id);
  const all = await getAllRecords(STORES.calculationTemplates);
  await createCatalogVersion('calculationTemplates', all, 'user', `Deleted template: ${existing ? existing.name : id}`);
  await logAuditEvent('deleted', 'calculationTemplates', id, null, 'user', null);
  await refreshAll();
}

// ============================================================
// UI — Modal Helpers
// ============================================================

function closeModal() {
  const overlay = document.getElementById('tpl-modal-overlay');
  if (overlay) {
    overlay.style.display = 'none';
    overlay.innerHTML = '';
  }
}
