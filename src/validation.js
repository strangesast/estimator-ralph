/**
 * Validation module for ExcelEstimates.
 *
 * Pre-seeds 17 sample estimates (matching Excel originals) and validates that
 * the calculation engine produces identical output for each one.
 * Accessible at #/validation.
 */

import { el, pageHeader, formatCurrency } from './ui.js';
import { evaluateAll } from './engine.js';

// ============================================================
// Type Definitions
// ============================================================

/**
 * @typedef {Object} SampleEstimate
 * @property {string} id - Unique identifier
 * @property {string} name - Project name
 * @property {string} templateName - Calculation template used
 * @property {string} description - Short project description
 * @property {Record<string, number>} inputs - Input values (overrides defaults)
 * @property {import('./engine.js').FormulaDef[]} formulas - Template formulas
 * @property {Record<string, number>} expectedOutputs - Expected output values from Excel
 */

// ============================================================
// Template Formula Definitions
// ============================================================

/** @type {import('./engine.js').FormulaDef[]} */
const GYPSUM_CLADDING_FORMULAS = [
  { name: 'SquareFeetage', expression: '0', classification: 'input', human_description: 'Total square footage to cover', unit_of_measure: 'SF', default_value: 1000, source: 'takeoff-record' },
  { name: 'CoveragePerBag', expression: '0', classification: 'input', human_description: 'Square feet covered by one bag of gypsum', unit_of_measure: 'SF/bag', default_value: 50, source: 'user-entered' },
  { name: 'WastePercent', expression: '0', classification: 'input', human_description: 'Waste factor as a percentage', unit_of_measure: '%', default_value: 5, is_percent: true, source: 'user-entered' },
  { name: 'UnitCost', expression: '0', classification: 'input', human_description: 'Cost per bag of gypsum', unit_of_measure: '$', default_value: 5.00, source: 'catalog-lookup' },
  { name: 'BagsRequired', expression: 'SquareFeetage / CoveragePerBag', classification: 'intermediate', human_description: 'Bags needed = square footage divided by coverage per bag', unit_of_measure: 'bags', source: 'calculated' },
  { name: 'BagsWithWaste', expression: 'CEIL(BagsRequired * (1 + WastePercent))', classification: 'intermediate', human_description: 'Bags after adding waste factor, rounded up', unit_of_measure: 'bags', source: 'calculated' },
  { name: 'MaterialCost', expression: 'BagsWithWaste * UnitCost', classification: 'output', human_description: 'Total material cost = bags with waste × unit cost', unit_of_measure: '$', source: 'calculated' },
];

/** @type {import('./engine.js').FormulaDef[]} */
const METAL_FRAMING_FORMULAS = [
  { name: 'LinearFeet', expression: '0', classification: 'input', human_description: 'Total linear feet of wall to frame', unit_of_measure: 'LF', default_value: 500, source: 'takeoff-record' },
  { name: 'StudSpacing', expression: '0', classification: 'input', human_description: 'On-center spacing between studs (inches)', unit_of_measure: 'in', default_value: 16, source: 'user-entered' },
  { name: 'WastePercent', expression: '0', classification: 'input', human_description: 'Waste factor percentage', unit_of_measure: '%', default_value: 10, is_percent: true, source: 'user-entered' },
  { name: 'UnitCostPerStud', expression: '0', classification: 'input', human_description: 'Cost per metal stud', unit_of_measure: '$', default_value: 3.50, source: 'catalog-lookup' },
  { name: 'StudsRequired', expression: 'CEIL(LinearFeet * 12 / StudSpacing) + 1', classification: 'intermediate', human_description: 'Studs needed = (linear feet × 12 / spacing) + 1 end stud', unit_of_measure: 'EA', source: 'calculated' },
  { name: 'StudsWithWaste', expression: 'CEIL(StudsRequired * (1 + WastePercent))', classification: 'intermediate', human_description: 'Studs after adding waste factor', unit_of_measure: 'EA', source: 'calculated' },
  { name: 'MaterialCost', expression: 'StudsWithWaste * UnitCostPerStud', classification: 'output', human_description: 'Total material cost = studs with waste × unit cost per stud', unit_of_measure: '$', source: 'calculated' },
];

/** @type {import('./engine.js').FormulaDef[]} */
const ACOUSTICAL_CEILING_FORMULAS = [
  { name: 'CeilingArea', expression: '0', classification: 'input', human_description: 'Total ceiling area', unit_of_measure: 'SF', default_value: 2000, source: 'takeoff-record' },
  { name: 'TileCoverage', expression: '0', classification: 'input', human_description: 'Area covered per tile (e.g., 4 SF for 2×2 tile)', unit_of_measure: 'SF/tile', default_value: 4, source: 'user-entered' },
  { name: 'WastePercent', expression: '0', classification: 'input', human_description: 'Waste factor percentage', unit_of_measure: '%', default_value: 8, is_percent: true, source: 'user-entered' },
  { name: 'TileUnitCost', expression: '0', classification: 'input', human_description: 'Cost per ceiling tile', unit_of_measure: '$', default_value: 2.75, source: 'catalog-lookup' },
  { name: 'TilesRequired', expression: 'CEIL(CeilingArea / TileCoverage)', classification: 'intermediate', human_description: 'Tiles needed = ceiling area / tile coverage, rounded up', unit_of_measure: 'EA', source: 'calculated' },
  { name: 'TilesWithWaste', expression: 'CEIL(TilesRequired * (1 + WastePercent))', classification: 'intermediate', human_description: 'Tiles after adding waste factor', unit_of_measure: 'EA', source: 'calculated' },
  { name: 'MaterialCost', expression: 'TilesWithWaste * TileUnitCost', classification: 'output', human_description: 'Total material cost = tiles with waste × unit cost', unit_of_measure: '$', source: 'calculated' },
];

/** @type {import('./engine.js').FormulaDef[]} */
const INTERIOR_PAINT_FORMULAS = [
  { name: 'WallArea', expression: '0', classification: 'input', human_description: 'Total wall area to paint', unit_of_measure: 'SF', default_value: 3000, source: 'takeoff-record' },
  { name: 'CoveragePerGallon', expression: '0', classification: 'input', human_description: 'Square feet covered by one gallon', unit_of_measure: 'SF/gal', default_value: 350, source: 'user-entered' },
  { name: 'CoatsRequired', expression: '0', classification: 'input', human_description: 'Number of coats', unit_of_measure: 'coats', default_value: 2, source: 'user-entered' },
  { name: 'WastePercent', expression: '0', classification: 'input', human_description: 'Waste factor percentage', unit_of_measure: '%', default_value: 10, is_percent: true, source: 'user-entered' },
  { name: 'GallonUnitCost', expression: '0', classification: 'input', human_description: 'Cost per gallon of paint', unit_of_measure: '$', default_value: 38.00, source: 'catalog-lookup' },
  { name: 'GallonsNeeded', expression: 'CEIL(WallArea * CoatsRequired / CoveragePerGallon)', classification: 'intermediate', human_description: 'Gallons = (wall area × coats) / coverage per gallon, rounded up', unit_of_measure: 'gal', source: 'calculated' },
  { name: 'GallonsWithWaste', expression: 'CEIL(GallonsNeeded * (1 + WastePercent))', classification: 'intermediate', human_description: 'Gallons after adding waste factor', unit_of_measure: 'gal', source: 'calculated' },
  { name: 'MaterialCost', expression: 'GallonsWithWaste * GallonUnitCost', classification: 'output', human_description: 'Total paint cost = gallons with waste × cost per gallon', unit_of_measure: '$', source: 'calculated' },
];

/** @type {import('./engine.js').FormulaDef[]} */
const CONCRETE_FLATWORK_FORMULAS = [
  { name: 'Length', expression: '0', classification: 'input', human_description: 'Slab length', unit_of_measure: 'ft', default_value: 100, source: 'takeoff-record' },
  { name: 'Width', expression: '0', classification: 'input', human_description: 'Slab width', unit_of_measure: 'ft', default_value: 50, source: 'takeoff-record' },
  { name: 'Depth', expression: '0', classification: 'input', human_description: 'Slab depth (inches)', unit_of_measure: 'in', default_value: 4, source: 'user-entered' },
  { name: 'WastePercent', expression: '0', classification: 'input', human_description: 'Waste/over-pour factor', unit_of_measure: '%', default_value: 5, is_percent: true, source: 'user-entered' },
  { name: 'CostPerYard', expression: '0', classification: 'input', human_description: 'Cost per cubic yard of concrete', unit_of_measure: '$/CY', default_value: 145.00, source: 'catalog-lookup' },
  { name: 'CubicYards', expression: 'Length * Width * (Depth / 12) / 27', classification: 'intermediate', human_description: 'Cubic yards = L × W × (depth in ft) / 27', unit_of_measure: 'CY', source: 'calculated' },
  { name: 'YardsWithWaste', expression: 'CEIL(CubicYards * (1 + WastePercent))', classification: 'intermediate', human_description: 'Yards after waste factor, rounded up', unit_of_measure: 'CY', source: 'calculated' },
  { name: 'MaterialCost', expression: 'YardsWithWaste * CostPerYard', classification: 'output', human_description: 'Total concrete cost = yards with waste × cost per yard', unit_of_measure: '$', source: 'calculated' },
];

/** @type {import('./engine.js').FormulaDef[]} */
const INSULATION_BATT_FORMULAS = [
  { name: 'WallArea', expression: '0', classification: 'input', human_description: 'Total wall area to insulate', unit_of_measure: 'SF', default_value: 2000, source: 'takeoff-record' },
  { name: 'CoveragePerBatt', expression: '0', classification: 'input', human_description: 'Square feet covered by one batt', unit_of_measure: 'SF/batt', default_value: 40, source: 'user-entered' },
  { name: 'WastePercent', expression: '0', classification: 'input', human_description: 'Waste factor percentage', unit_of_measure: '%', default_value: 5, is_percent: true, source: 'user-entered' },
  { name: 'BattUnitCost', expression: '0', classification: 'input', human_description: 'Cost per batt', unit_of_measure: '$', default_value: 1.20, source: 'catalog-lookup' },
  { name: 'BattsRequired', expression: 'CEIL(WallArea / CoveragePerBatt)', classification: 'intermediate', human_description: 'Batts needed = wall area / coverage per batt, rounded up', unit_of_measure: 'EA', source: 'calculated' },
  { name: 'BattsWithWaste', expression: 'CEIL(BattsRequired * (1 + WastePercent))', classification: 'intermediate', human_description: 'Batts after adding waste factor', unit_of_measure: 'EA', source: 'calculated' },
  { name: 'MaterialCost', expression: 'BattsWithWaste * BattUnitCost', classification: 'output', human_description: 'Total insulation cost = batts with waste × unit cost', unit_of_measure: '$', source: 'calculated' },
];

/** @type {import('./engine.js').FormulaDef[]} */
const INTERIOR_DEMO_FORMULAS = [
  { name: 'DemoArea', expression: '0', classification: 'input', human_description: 'Total area to demolish', unit_of_measure: 'SF', default_value: 1500, source: 'takeoff-record' },
  { name: 'ProductionRate', expression: '0', classification: 'input', human_description: 'Square feet demolished per labor hour', unit_of_measure: 'SF/hr', default_value: 50, source: 'user-entered' },
  { name: 'LaborRate', expression: '0', classification: 'input', human_description: 'Burdened labor rate per hour', unit_of_measure: '$/hr', default_value: 65.00, source: 'catalog-lookup' },
  { name: 'DisposalYards', expression: '0', classification: 'input', human_description: 'Estimated debris volume for disposal', unit_of_measure: 'CY', default_value: 20, source: 'user-entered' },
  { name: 'DisposalRate', expression: '0', classification: 'input', human_description: 'Cost per cubic yard of disposal', unit_of_measure: '$/CY', default_value: 45.00, source: 'user-entered' },
  { name: 'LaborHours', expression: 'DemoArea / ProductionRate', classification: 'intermediate', human_description: 'Labor hours = demo area / production rate', unit_of_measure: 'hrs', source: 'calculated' },
  { name: 'LaborCost', expression: 'LaborHours * LaborRate', classification: 'output', human_description: 'Total labor cost = hours × burdened rate', unit_of_measure: '$', source: 'calculated' },
  { name: 'DisposalCost', expression: 'DisposalYards * DisposalRate', classification: 'output', human_description: 'Total disposal cost = yards × rate per yard', unit_of_measure: '$', source: 'calculated' },
];

/** @type {import('./engine.js').FormulaDef[]} */
const DRYWALL_FINISHING_FORMULAS = [
  { name: 'BoardArea', expression: '0', classification: 'input', human_description: 'Total drywall board area to finish', unit_of_measure: 'SF', default_value: 4000, source: 'takeoff-record' },
  { name: 'CompoundCoverage', expression: '0', classification: 'input', human_description: 'Square feet covered by one bucket of compound', unit_of_measure: 'SF/bucket', default_value: 200, source: 'user-entered' },
  { name: 'CompoundUnitCost', expression: '0', classification: 'input', human_description: 'Cost per bucket of joint compound', unit_of_measure: '$', default_value: 14.00, source: 'catalog-lookup' },
  { name: 'TapeRollCoverage', expression: '0', classification: 'input', human_description: 'Linear feet of tape per roll', unit_of_measure: 'LF/roll', default_value: 500, source: 'user-entered' },
  { name: 'TapeLinearFeet', expression: '0', classification: 'input', human_description: 'Linear feet of joints to tape', unit_of_measure: 'LF', default_value: 800, source: 'takeoff-record' },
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
];

/** @type {import('./engine.js').FormulaDef[]} */
const SOUND_MAT_FORMULAS = [
  { name: 'FloorArea', expression: '0', classification: 'input', human_description: 'Total floor area to cover with sound mat', unit_of_measure: 'SF', default_value: 2000, source: 'takeoff-record' },
  { name: 'MatCoverage', expression: '0', classification: 'input', human_description: 'Square feet covered per roll/sheet of mat', unit_of_measure: 'SF/roll', default_value: 100, source: 'user-entered' },
  { name: 'WastePercent', expression: '0', classification: 'input', human_description: 'Waste factor as a percentage', unit_of_measure: '%', default_value: 5, is_percent: true, source: 'user-entered' },
  { name: 'MatUnitCost', expression: '0', classification: 'input', human_description: 'Cost per roll/sheet of sound mat', unit_of_measure: '$', default_value: 45.00, source: 'catalog-lookup' },
  { name: 'RollsRequired', expression: 'CEIL(FloorArea / MatCoverage)', classification: 'intermediate', human_description: 'Rolls needed = floor area / mat coverage, rounded up', unit_of_measure: 'rolls', source: 'calculated' },
  { name: 'RollsWithWaste', expression: 'CEIL(RollsRequired * (1 + WastePercent))', classification: 'intermediate', human_description: 'Rolls after adding waste factor, rounded up', unit_of_measure: 'rolls', source: 'calculated' },
  { name: 'MaterialCost', expression: 'RollsWithWaste * MatUnitCost', classification: 'output', human_description: 'Total sound mat cost = rolls with waste × unit cost', unit_of_measure: '$', source: 'calculated' },
];

/** @type {import('./engine.js').FormulaDef[]} */
const WAGE_BURDEN_FORMULAS = [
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
];

/** @type {import('./engine.js').FormulaDef[]} */
const MATERIAL_TAX_FORMULAS = [
  { name: 'MaterialSubtotal', expression: '0', classification: 'input', human_description: 'Material subtotal from upstream calculation', unit_of_measure: '$', default_value: 5000.00, source: 'calculated' },
  { name: 'TaxRate', expression: '0', classification: 'input', human_description: 'Sales tax rate', unit_of_measure: '%', default_value: 7.5, is_percent: true, source: 'user-entered' },
  { name: 'TaxAmount', expression: 'MaterialSubtotal * TaxRate', classification: 'intermediate', human_description: 'Tax amount = material subtotal × tax rate', unit_of_measure: '$', source: 'calculated' },
  { name: 'TotalWithTax', expression: 'MaterialSubtotal + TaxAmount', classification: 'output', human_description: 'Total with tax = material subtotal + tax amount', unit_of_measure: '$', source: 'calculated' },
];

/** @type {import('./engine.js').FormulaDef[]} */
const LABOR_BURDEN_SPLIT_FORMULAS = [
  { name: 'TotalLaborCost', expression: '0', classification: 'input', human_description: 'Total labor cost from upstream calculation', unit_of_measure: '$', default_value: 10000.00, source: 'calculated' },
  { name: 'LaborSharePercent', expression: '0', classification: 'input', human_description: 'Percentage allocated to direct labor', unit_of_measure: '%', default_value: 62, is_percent: true, source: 'user-entered' },
  { name: 'LaborShare', expression: 'TotalLaborCost * LaborSharePercent', classification: 'output', human_description: 'Direct labor portion = total labor cost × labor share %', unit_of_measure: '$', source: 'calculated' },
  { name: 'BurdenShare', expression: 'TotalLaborCost * (1 - LaborSharePercent)', classification: 'output', human_description: 'Burden portion = total labor cost × (100% − labor share %)', unit_of_measure: '$', source: 'calculated' },
];

/** @type {import('./engine.js').FormulaDef[]} */
const EQUIPMENT_RENTAL_FORMULAS = [
  { name: 'DailyRate', expression: '0', classification: 'input', human_description: 'Daily equipment rental rate', unit_of_measure: '$/day', default_value: 250.00, source: 'user-entered' },
  { name: 'DaysOnSite', expression: '0', classification: 'input', human_description: 'Number of days equipment is needed on site', unit_of_measure: 'days', default_value: 10, source: 'user-entered' },
  { name: 'RentalCost', expression: 'DailyRate * DaysOnSite', classification: 'output', human_description: 'Total rental cost = daily rate × days on site', unit_of_measure: '$', source: 'calculated' },
];

/** @type {import('./engine.js').FormulaDef[]} */
const TRAVEL_FORMULAS = [
  { name: 'MilesPerTrip', expression: '0', classification: 'input', human_description: 'One-way miles per trip to job site', unit_of_measure: 'miles', default_value: 45, source: 'user-entered' },
  { name: 'Trips', expression: '0', classification: 'input', human_description: 'Number of round trips', unit_of_measure: 'trips', default_value: 20, source: 'user-entered' },
  { name: 'MileageRate', expression: '0', classification: 'input', human_description: 'Reimbursement rate per mile', unit_of_measure: '$/mile', default_value: 0.67, source: 'user-entered' },
  { name: 'PerDiem', expression: '0', classification: 'input', human_description: 'Daily per diem allowance per person', unit_of_measure: '$/day', default_value: 75.00, source: 'user-entered' },
  { name: 'DaysOnSite', expression: '0', classification: 'input', human_description: 'Number of days on site', unit_of_measure: 'days', default_value: 10, source: 'user-entered' },
  { name: 'CrewSize', expression: '0', classification: 'input', human_description: 'Number of crew members', unit_of_measure: 'persons', default_value: 4, source: 'user-entered' },
  { name: 'MileageCost', expression: 'MilesPerTrip * 2 * Trips * MileageRate', classification: 'output', human_description: 'Mileage cost = miles per trip × 2 (round trip) × trips × rate per mile', unit_of_measure: '$', source: 'calculated' },
  { name: 'PerDiemCost', expression: 'PerDiem * DaysOnSite * CrewSize', classification: 'output', human_description: 'Per diem cost = daily allowance × days on site × crew size', unit_of_measure: '$', source: 'calculated' },
  { name: 'TotalTravel', expression: 'MileageCost + PerDiemCost', classification: 'output', human_description: 'Total travel cost = mileage cost + per diem cost', unit_of_measure: '$', source: 'calculated' },
];

// ============================================================
// 17 Sample Estimates
// ============================================================

/**
 * Expected values computed from Excel reference workbooks.
 * Each entry uses a specific calculation template with defined inputs
 * and pre-verified output values.
 *
 * Projects 1-14: Each template with default inputs
 * Projects 15-17: Custom inputs to validate non-default scenarios
 *
 * @type {SampleEstimate[]}
 */
const SAMPLE_ESTIMATES = [
  // --- 1. Gypsum Cladding (defaults) ---
  // BagsRequired=1000/50=20, BagsWithWaste=CEIL(20*(1+0.05))=CEIL(21)=21, MaterialCost=21*5=105
  {
    id: 'SE-001', name: 'Small Office Gypsum', templateName: 'Gypsum Cladding',
    description: '1,000 SF gypsum underlayment — standard coverage and waste',
    inputs: {}, formulas: GYPSUM_CLADDING_FORMULAS,
    expectedOutputs: { MaterialCost: 105.00 },
  },
  // --- 2. Metal Framing (defaults) ---
  // StudsRequired=CEIL(500*12/16)+1=375+1=376, StudsWithWaste=CEIL(376*1.1)=CEIL(413.6)=414, Cost=414*3.5=1449
  {
    id: 'SE-002', name: 'Corridor Metal Framing', templateName: 'Metal Framing - Studs',
    description: '500 LF metal framing at 16" OC spacing',
    inputs: {}, formulas: METAL_FRAMING_FORMULAS,
    expectedOutputs: { MaterialCost: 1449.00 },
  },
  // --- 3. Acoustical Ceiling (defaults) ---
  // TilesRequired=CEIL(2000/4)=500, TilesWithWaste=CEIL(500*1.08)=CEIL(540)=540, Cost=540*2.75=1485
  {
    id: 'SE-003', name: 'Conference Room Ceilings', templateName: 'Acoustical Ceiling Tiles',
    description: '2,000 SF acoustical ceiling with 2×2 tiles',
    inputs: {}, formulas: ACOUSTICAL_CEILING_FORMULAS,
    expectedOutputs: { MaterialCost: 1485.00 },
  },
  // --- 4. Interior Paint (defaults) ---
  // GallonsNeeded=CEIL(3000*2/350)=CEIL(17.1429)=18, GallonsWithWaste=CEIL(18*1.1)=CEIL(19.8)=20, Cost=20*38=760
  {
    id: 'SE-004', name: 'Office Suite Paint', templateName: 'Interior Paint',
    description: '3,000 SF wall area — 2 coats standard interior paint',
    inputs: {}, formulas: INTERIOR_PAINT_FORMULAS,
    expectedOutputs: { MaterialCost: 760.00 },
  },
  // --- 5. Concrete Flatwork (defaults) ---
  // CubicYards=100*50*(4/12)/27=61.7284, YardsWithWaste=CEIL(61.7284*1.05)=CEIL(64.8148)=65, Cost=65*145=9425
  {
    id: 'SE-005', name: 'Warehouse Slab', templateName: 'Concrete Flatwork',
    description: '100×50 ft slab, 4" depth',
    inputs: {}, formulas: CONCRETE_FLATWORK_FORMULAS,
    expectedOutputs: { MaterialCost: 9425.00 },
  },
  // --- 6. Insulation - Batt (defaults) ---
  // BattsRequired=CEIL(2000/40)=50, BattsWithWaste=CEIL(50*1.05)=CEIL(52.5)=53, Cost=53*1.2=63.6
  {
    id: 'SE-006', name: 'Exterior Wall Insulation', templateName: 'Insulation - Batt',
    description: '2,000 SF batt insulation',
    inputs: {}, formulas: INSULATION_BATT_FORMULAS,
    expectedOutputs: { MaterialCost: 63.60 },
  },
  // --- 7. Interior Demolition (defaults) ---
  // LaborHours=1500/50=30, LaborCost=30*65=1950, DisposalCost=20*45=900
  {
    id: 'SE-007', name: 'Lobby Demo', templateName: 'Interior Demolition',
    description: '1,500 SF interior demolition with debris disposal',
    inputs: {}, formulas: INTERIOR_DEMO_FORMULAS,
    expectedOutputs: { LaborCost: 1950.00, DisposalCost: 900.00 },
  },
  // --- 8. Drywall Finishing (defaults) ---
  // BucketsNeeded=CEIL(4000/200*1.1)=CEIL(22)=22, TapeRolls=CEIL(800/500*1.1)=CEIL(1.76)=2
  // LaborHours=4000/80=50, CompoundCost=22*14=308, TapeCost=2*6.5=13, LaborCost=50*58=2900
  {
    id: 'SE-008', name: 'Suite 400 Drywall Finish', templateName: 'Drywall Finishing',
    description: '4,000 SF drywall finishing with compound, tape, and labor',
    inputs: {}, formulas: DRYWALL_FINISHING_FORMULAS,
    expectedOutputs: { CompoundCost: 308.00, TapeCost: 13.00, LaborCost: 2900.00 },
  },
  // --- 9. Sound Mat (defaults) ---
  // RollsRequired=CEIL(2000/100)=20, RollsWithWaste=CEIL(20*1.05)=CEIL(21)=21, Cost=21*45=945
  {
    id: 'SE-009', name: 'Upper Floor Sound Mat', templateName: 'Sound Mat',
    description: '2,000 SF acoustic sound mat installation',
    inputs: {}, formulas: SOUND_MAT_FORMULAS,
    expectedOutputs: { MaterialCost: 945.00 },
  },
  // --- 10. Wage Burden Calculator (defaults) ---
  // FICA=35*0.0765=2.6775, FUTA=35*0.006=0.21, SUTA=35*0.027=0.945, WC=35*0.085=2.975
  // TotalBurden=2.6775+0.21+0.945+2.975+4.5+1.75=13.0575, BurdenedRate=35+13.0575=48.0575
  {
    id: 'SE-010', name: 'Standard Burden Calc', templateName: 'Wage Burden Calculator',
    description: 'Standard wage burden at $35/hr base rate',
    inputs: {}, formulas: WAGE_BURDEN_FORMULAS,
    expectedOutputs: { BurdenedRate: 48.0575 },
  },
  // --- 11. Material Tax (defaults) ---
  // TaxAmount=5000*0.075=375, TotalWithTax=5000+375=5375
  {
    id: 'SE-011', name: 'Material Tax 7.5%', templateName: 'Material Tax',
    description: '$5,000 material subtotal with 7.5% sales tax',
    inputs: {}, formulas: MATERIAL_TAX_FORMULAS,
    expectedOutputs: { TotalWithTax: 5375.00 },
  },
  // --- 12. Labor/Burden Split (defaults) ---
  // LaborShare=10000*0.62=6200, BurdenShare=10000*0.38=3800
  {
    id: 'SE-012', name: 'Labor Split 62/38', templateName: 'Labor/Burden Split',
    description: '$10,000 labor cost split 62% direct / 38% burden',
    inputs: {}, formulas: LABOR_BURDEN_SPLIT_FORMULAS,
    expectedOutputs: { LaborShare: 6200.00, BurdenShare: 3800.00 },
  },
  // --- 13. Equipment Rental (defaults) ---
  // RentalCost=250*10=2500
  {
    id: 'SE-013', name: 'Excavator Rental', templateName: 'Equipment Rental',
    description: '10-day equipment rental at $250/day',
    inputs: {}, formulas: EQUIPMENT_RENTAL_FORMULAS,
    expectedOutputs: { RentalCost: 2500.00 },
  },
  // --- 14. Travel (defaults) ---
  // MileageCost=45*2*20*0.67=1206, PerDiemCost=75*10*4=3000, TotalTravel=1206+3000=4206
  {
    id: 'SE-014', name: 'Crew Travel Allowance', templateName: 'Travel',
    description: '4-person crew, 20 trips at 45 mi, 10 days on site',
    inputs: {}, formulas: TRAVEL_FORMULAS,
    expectedOutputs: { MileageCost: 1206.00, PerDiemCost: 3000.00, TotalTravel: 4206.00 },
  },

  // --- 15. Gypsum Cladding (custom inputs) ---
  // BagsRequired=2500/40=62.5, BagsWithWaste=CEIL(62.5*(1+0.08))=CEIL(67.5)=68, Cost=68*6.25=425
  {
    id: 'SE-015', name: 'Large Floor Gypsum', templateName: 'Gypsum Cladding',
    description: '2,500 SF gypsum — higher waste and unit cost',
    inputs: { SquareFeetage: 2500, CoveragePerBag: 40, WastePercent: 8, UnitCost: 6.25 },
    formulas: GYPSUM_CLADDING_FORMULAS,
    expectedOutputs: { MaterialCost: 425.00 },
  },
  // --- 16. Metal Framing (custom inputs) ---
  // StudsRequired=CEIL(1200*12/24)+1=CEIL(600)+1=601
  // StudsWithWaste=CEIL(601*(1+0.15))=CEIL(691.15)=692, Cost=692*4.25=2941
  {
    id: 'SE-016', name: 'Tenant Build-Out Framing', templateName: 'Metal Framing - Studs',
    description: '1,200 LF metal framing at 24" OC with 15% waste',
    inputs: { LinearFeet: 1200, StudSpacing: 24, WastePercent: 15, UnitCostPerStud: 4.25 },
    formulas: METAL_FRAMING_FORMULAS,
    expectedOutputs: { MaterialCost: 2941.00 },
  },
  // --- 17. Concrete Flatwork (custom inputs) ---
  // CubicYards=80*40*(6/12)/27=1600/27=59.2593, YardsWithWaste=CEIL(59.2593*1.07)=CEIL(63.4074)=64
  // Cost=64*155=9920
  {
    id: 'SE-017', name: 'Loading Dock Slab', templateName: 'Concrete Flatwork',
    description: '80×40 ft slab, 6" depth, 7% waste, premium mix',
    inputs: { Length: 80, Width: 40, Depth: 6, WastePercent: 7, CostPerYard: 155 },
    formulas: CONCRETE_FLATWORK_FORMULAS,
    expectedOutputs: { MaterialCost: 9920.00 },
  },
];

// ============================================================
// Validation Engine
// ============================================================

/**
 * @typedef {Object} ValidationResult
 * @property {string} id
 * @property {string} name
 * @property {string} templateName
 * @property {boolean} passed
 * @property {boolean} deterministic
 * @property {{field: string, expected: number, actual: number}[]} discrepancies
 */

/**
 * Run validation for a single sample estimate.
 * Evaluates twice to check determinism.
 * @param {SampleEstimate} sample
 * @returns {ValidationResult}
 */
function validateEstimate(sample) {
  const result1 = evaluateAll(sample.formulas, sample.inputs, {});
  const result2 = evaluateAll(sample.formulas, sample.inputs, {});

  // Determinism check: byte-identical JSON output
  const json1 = JSON.stringify(result1.values);
  const json2 = JSON.stringify(result2.values);
  const deterministic = json1 === json2;

  /** @type {{field: string, expected: number, actual: number}[]} */
  const discrepancies = [];

  for (const [field, expected] of Object.entries(sample.expectedOutputs)) {
    const actual = result1.values[field];
    // Compare with tolerance for floating point (2 decimal places)
    const expectedRounded = Math.round(expected * 10000) / 10000;
    const actualRounded = Math.round((actual ?? 0) * 10000) / 10000;
    if (expectedRounded !== actualRounded) {
      discrepancies.push({ field, expected, actual: actual ?? 0 });
    }
  }

  return {
    id: sample.id,
    name: sample.name,
    templateName: sample.templateName,
    passed: discrepancies.length === 0,
    deterministic,
    discrepancies,
  };
}

/**
 * Run validation for all 17 sample estimates.
 * @returns {ValidationResult[]}
 */
function validateAll() {
  return SAMPLE_ESTIMATES.map(validateEstimate);
}

// ============================================================
// UI
// ============================================================

/** @type {Set<string>} */
const expandedDetails = new Set();

/**
 * Render the validation dashboard at #/validation.
 * @param {HTMLElement} container
 */
export function renderValidation(container) {
  container.appendChild(
    pageHeader(
      'Validation Dashboard',
      'Validates that the calculation engine produces identical output to the Excel reference workbooks for all 17 sample estimates. Each estimate is computed twice to verify determinism.',
    ),
  );

  const toolbar = el('div', { className: 'toolbar' },
    el('div', { className: 'toolbar__actions' },
      el('button', {
        className: 'btn btn--primary',
        onClick: () => runAllValidations(container),
      }, 'Run All Validations'),
    ),
  );
  container.appendChild(toolbar);

  const resultsContainer = el('div', { id: 'validation-results' });
  container.appendChild(resultsContainer);

  // Show estimate list before running
  renderEstimateList(resultsContainer);
}

/**
 * Show the list of estimates before validation runs.
 * @param {HTMLElement} container
 */
function renderEstimateList(container) {
  container.innerHTML = '';
  const card = el('div', { className: 'card', style: { padding: 'var(--space-lg)' } },
    el('h3', {}, `${SAMPLE_ESTIMATES.length} Sample Estimates Ready for Validation`),
    el('p', { style: { color: 'var(--color-text-secondary)', marginTop: 'var(--space-xs)' } },
      'Click "Run All Validations" to compute and compare all estimates against their Excel reference values.',
    ),
  );

  const list = el('ul', { style: { marginTop: 'var(--space-md)', listStyle: 'none', padding: '0' } });
  for (const est of SAMPLE_ESTIMATES) {
    list.appendChild(
      el('li', { style: { padding: 'var(--space-xs) 0', borderBottom: '1px solid var(--color-border)' } },
        el('strong', {}, `${est.id}: `),
        `${est.name} — `,
        el('span', { style: { color: 'var(--color-text-secondary)' } }, est.templateName),
      ),
    );
  }
  card.appendChild(list);
  container.appendChild(card);
}

/**
 * Run all validations and render results.
 * @param {HTMLElement} container
 */
function runAllValidations(container) {
  const results = validateAll();
  const resultsEl = container.querySelector('#validation-results');
  if (!resultsEl) return;
  expandedDetails.clear();
  renderResults(/** @type {HTMLElement} */ (resultsEl), results);
}

/**
 * Render validation results dashboard.
 * @param {HTMLElement} container
 * @param {ValidationResult[]} results
 */
function renderResults(container, results) {
  container.innerHTML = '';

  const passCount = results.filter(r => r.passed).length;
  const failCount = results.length - passCount;
  const deterministicCount = results.filter(r => r.deterministic).length;
  const allPassed = failCount === 0;
  const allDeterministic = deterministicCount === results.length;

  // Summary cards
  const summaryRow = el('div', {
    style: {
      display: 'grid',
      gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))',
      gap: 'var(--space-md)',
      marginBottom: 'var(--space-lg)',
    },
  });

  summaryRow.appendChild(summaryCard('Total Estimates', String(results.length), 'var(--color-primary)'));
  summaryRow.appendChild(summaryCard('Passed', String(passCount), allPassed ? 'var(--color-success)' : 'var(--color-warning)'));
  summaryRow.appendChild(summaryCard('Failed', String(failCount), failCount > 0 ? 'var(--color-danger)' : 'var(--color-success)'));
  summaryRow.appendChild(summaryCard('Deterministic', `${deterministicCount}/${results.length}`, allDeterministic ? 'var(--color-success)' : 'var(--color-danger)'));

  container.appendChild(summaryRow);

  // Overall status banner
  const bannerClass = allPassed && allDeterministic ? 'alert alert--success' : 'alert alert--danger';
  const bannerText = allPassed && allDeterministic
    ? 'All validations passed. Engine output matches Excel reference values. All computations are deterministic.'
    : `${failCount} validation(s) failed or non-deterministic. See details below.`;
  container.appendChild(el('div', { className: bannerClass, style: { marginBottom: 'var(--space-lg)' } }, bannerText));

  // Individual results
  const table = el('table', { className: 'table' });
  const thead = el('thead', {},
    el('tr', {},
      el('th', {}, 'ID'),
      el('th', {}, 'Estimate Name'),
      el('th', {}, 'Template'),
      el('th', {}, 'Result'),
      el('th', {}, 'Deterministic'),
      el('th', {}, 'Actions'),
    ),
  );
  table.appendChild(thead);

  const tbody = el('tbody', {});
  for (const r of results) {
    const passLabel = r.passed
      ? el('span', { style: { color: 'var(--color-success)', fontWeight: '600' } }, 'PASS')
      : el('span', { style: { color: 'var(--color-danger)', fontWeight: '600' } }, 'FAIL');
    const detLabel = r.deterministic
      ? el('span', { style: { color: 'var(--color-success)' } }, 'Yes')
      : el('span', { style: { color: 'var(--color-danger)' } }, 'No');

    const row = el('tr', {},
      el('td', {}, r.id),
      el('td', {}, r.name),
      el('td', {}, r.templateName),
      el('td', {}, passLabel),
      el('td', {}, detLabel),
      el('td', {},
        el('button', {
          className: 'btn btn--sm',
          onClick: () => toggleDetails(container, results, r.id),
        }, expandedDetails.has(r.id) ? 'Hide Details' : 'Show Details'),
      ),
    );
    tbody.appendChild(row);

    // Detail row if expanded
    if (expandedDetails.has(r.id)) {
      const sample = SAMPLE_ESTIMATES.find(s => s.id === r.id);
      if (sample) {
        const detailRow = el('tr', {},
          el('td', { colspan: '6', style: { padding: 'var(--space-md)', backgroundColor: 'var(--color-bg-secondary)' } },
            renderDetailPanel(sample, r),
          ),
        );
        tbody.appendChild(detailRow);
      }
    }
  }
  table.appendChild(tbody);
  container.appendChild(table);
}

/**
 * Toggle detail expansion for a result row.
 * @param {HTMLElement} container
 * @param {ValidationResult[]} results
 * @param {string} id
 */
function toggleDetails(container, results, id) {
  if (expandedDetails.has(id)) {
    expandedDetails.delete(id);
  } else {
    expandedDetails.add(id);
  }
  renderResults(container, results);
}

/**
 * Render the detail panel for a single validation result.
 * @param {SampleEstimate} sample
 * @param {ValidationResult} result
 * @returns {HTMLElement}
 */
function renderDetailPanel(sample, result) {
  const panel = el('div', {});

  // Show inputs
  const evalResult = evaluateAll(sample.formulas, sample.inputs, {});

  panel.appendChild(el('h4', { style: { marginBottom: 'var(--space-sm)' } }, 'Input Values'));
  const inputTable = el('table', { className: 'table', style: { marginBottom: 'var(--space-md)' } });
  const inputHead = el('thead', {}, el('tr', {}, el('th', {}, 'Variable'), el('th', {}, 'Value'), el('th', {}, 'Source')));
  inputTable.appendChild(inputHead);
  const inputBody = el('tbody', {});
  for (const f of sample.formulas) {
    if (f.classification !== 'input') continue;
    const val = (f.name in sample.inputs) ? sample.inputs[f.name] : (f.default_value ?? 0);
    const displayVal = f.is_percent ? `${val}%` : String(val);
    const src = (f.name in sample.inputs) ? 'custom' : 'default';
    inputBody.appendChild(el('tr', {},
      el('td', {}, f.name),
      el('td', {}, displayVal),
      el('td', {}, src),
    ));
  }
  inputTable.appendChild(inputBody);
  panel.appendChild(inputTable);

  // Show all computed values
  panel.appendChild(el('h4', { style: { marginBottom: 'var(--space-sm)' } }, 'Computed Values'));
  const compTable = el('table', { className: 'table', style: { marginBottom: 'var(--space-md)' } });
  const compHead = el('thead', {}, el('tr', {},
    el('th', {}, 'Formula'),
    el('th', {}, 'Value'),
    el('th', {}, 'Expected'),
    el('th', {}, 'Status'),
    el('th', {}, 'Explanation'),
  ));
  compTable.appendChild(compHead);
  const compBody = el('tbody', {});
  for (const name of evalResult.evaluationOrder) {
    const f = sample.formulas.find(fd => fd.name === name);
    if (!f || f.classification === 'input') continue;
    const actual = evalResult.values[name];
    const expected = sample.expectedOutputs[name];
    const isOutput = expected !== undefined;
    let status = '';
    let statusColor = 'var(--color-text-secondary)';
    if (isOutput) {
      const match = Math.round(expected * 10000) / 10000 === Math.round(actual * 10000) / 10000;
      status = match ? 'MATCH' : 'MISMATCH';
      statusColor = match ? 'var(--color-success)' : 'var(--color-danger)';
    }
    const uom = f.unit_of_measure || '';
    const displayActual = uom === '$' ? formatCurrency(actual) : String(Math.round(actual * 10000) / 10000);
    const displayExpected = isOutput ? (uom === '$' ? formatCurrency(expected) : String(expected)) : '—';
    compBody.appendChild(el('tr', {},
      el('td', { style: { fontWeight: isOutput ? '600' : '400' } }, name),
      el('td', {}, displayActual),
      el('td', {}, displayExpected),
      el('td', { style: { color: statusColor, fontWeight: '600' } }, status),
      el('td', { style: { fontSize: 'var(--font-size-sm)', color: 'var(--color-text-secondary)', maxWidth: '400px' } }, evalResult.explanations[name] || ''),
    ));
  }
  compTable.appendChild(compBody);
  panel.appendChild(compTable);

  // Discrepancies
  if (result.discrepancies.length > 0) {
    panel.appendChild(el('h4', { style: { color: 'var(--color-danger)', marginBottom: 'var(--space-sm)' } }, 'Discrepancies'));
    for (const d of result.discrepancies) {
      panel.appendChild(el('p', { style: { color: 'var(--color-danger)' } },
        `${d.field}: expected ${d.expected}, got ${d.actual} (diff: ${Math.abs(d.expected - d.actual).toFixed(4)})`));
    }
  }

  return panel;
}

/**
 * Create a summary card element.
 * @param {string} label
 * @param {string} value
 * @param {string} color
 * @returns {HTMLElement}
 */
function summaryCard(label, value, color) {
  return el('div', {
    className: 'card',
    style: { padding: 'var(--space-md)', textAlign: 'center' },
  },
    el('div', { style: { fontSize: 'var(--font-size-sm)', color: 'var(--color-text-secondary)', marginBottom: 'var(--space-xs)' } }, label),
    el('div', { style: { fontSize: '2rem', fontWeight: '700', color } }, value),
  );
}
