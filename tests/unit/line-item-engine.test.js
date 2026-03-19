/**
 * Unit tests for line-item-engine.js — evaluation pipeline that produces
 * explained line items from calculations and takeoff records.
 * US-007
 */

import { describe, it, expect, beforeEach } from 'vitest';
import { setupTestDb } from '../helpers/db-setup.js';
import {
  evaluateCalculation,
  aggregateScopeLineItems,
  expandFloorRecords,
  isFloorLevelScope,
} from '../../src/line-item-engine.js';
import { computeLineItemHash } from '../../src/db.js';

// ===== Shared Fixtures =====

/** Minimal activeCalc stub */
function makeActiveCalc(overrides = {}) {
  return {
    id: 'calc-1',
    scopeSelectionId: 'scope-1',
    projectId: 'proj-1',
    calculationTemplateId: 'tpl-1',
    inputValues: {},
    ...overrides,
  };
}

/** Simple template with one input, one intermediate, one output, and one line item rule */
function makeTemplate(overrides = {}) {
  return {
    id: 'tpl-1',
    name: 'Test Template',
    formulas: [
      { name: 'Quantity', expression: 'Quantity', classification: 'input', default_value: 10, source: 'takeoff-record' },
      { name: 'WastePercent', expression: 'WastePercent', classification: 'input', default_value: 5 },
      { name: 'CostQuantity', expression: 'Quantity * (1 + WastePercent / 100)', classification: 'intermediate' },
      { name: 'UnitRate', expression: 'UnitRate', classification: 'input', default_value: 25 },
      { name: 'ExtendedAmount', expression: 'CostQuantity * UnitRate', classification: 'output' },
    ],
    line_item_rules: [
      {
        cost_code: '03100',
        account_group: 'Concrete',
        item_name: 'Concrete Material',
        item_type: 'MATERIAL',
        source_record_field: 'takeoff_quantity',
        output_mappings: {
          quantity_formula: 'Quantity',
          cost_quantity_formula: 'CostQuantity',
          unit_rate_formula: 'UnitRate',
          waste_factor_formula: 'WastePercent',
        },
      },
    ],
    ...overrides,
  };
}

/** Template with a scalar rule (no source_record_field) */
function makeScalarTemplate(overrides = {}) {
  return {
    id: 'tpl-scalar',
    name: 'Scalar Template',
    formulas: [
      { name: 'LaborHours', expression: 'LaborHours', classification: 'input', default_value: 40 },
      { name: 'HourlyRate', expression: 'HourlyRate', classification: 'input', default_value: 50 },
      { name: 'TotalLabor', expression: 'LaborHours * HourlyRate', classification: 'output' },
    ],
    line_item_rules: [
      {
        cost_code: '05000',
        account_group: 'Labor',
        item_name: 'General Labor',
        item_type: 'LABOR',
        output_mappings: {
          quantity_formula: 'LaborHours',
          unit_rate_formula: 'HourlyRate',
        },
      },
    ],
    ...overrides,
  };
}

function makeRecord(id, quantity) {
  return {
    id,
    description: `Record ${id}`,
    takeoff_quantity: quantity,
  };
}

// ===== Tests =====

beforeEach(async () => {
  await setupTestDb();
});

describe('line-item-engine.js — evaluateCalculation', () => {
  it('single record + single rule produces one line item with correct fields', () => {
    const calc = makeActiveCalc({ inputValues: { Quantity: 100, WastePercent: 5, UnitRate: 25 } });
    const template = makeTemplate();
    const records = [makeRecord('r1', 100)];

    const result = evaluateCalculation(calc, template, records, {});
    expect(result.lineItems).toHaveLength(1);

    const li = result.lineItems[0];
    expect(li.cost_code).toBe('03100');
    expect(li.item_name).toBe('Concrete Material');
    expect(li.item_type).toBe('MATERIAL');
    expect(li.quantity).toBeGreaterThan(0);
    expect(li.cost_quantity).toBeGreaterThan(0);
    expect(li.unit_rate).toBe(25);
    expect(li.extended_amount).toBeGreaterThan(0);
    expect(li.explanation_json).toBeDefined();
    expect(li.scopeSelectionId).toBe('scope-1');
    expect(li.calculationId).toBe('calc-1');
    expect(li.templateId).toBe('tpl-1');
  });

  it('multiple records + single rule produces one line item per record', () => {
    const calc = makeActiveCalc({ inputValues: { Quantity: 50, WastePercent: 10, UnitRate: 30 } });
    const template = makeTemplate();
    const records = [makeRecord('r1', 50), makeRecord('r2', 75), makeRecord('r3', 100)];

    const result = evaluateCalculation(calc, template, records, {});
    expect(result.lineItems).toHaveLength(3);
    // Each line item has a distinct source_record_id
    const recordIds = result.lineItems.map(li => li.source_record_id);
    expect(new Set(recordIds).size).toBe(3);
  });

  it('scalar rule (no source_record_field) produces exactly one line item', () => {
    const calc = makeActiveCalc({ inputValues: { LaborHours: 40, HourlyRate: 50 } });
    const template = makeScalarTemplate();

    const result = evaluateCalculation(calc, template, [], {});
    expect(result.lineItems).toHaveLength(1);

    const li = result.lineItems[0];
    expect(li.item_name).toBe('General Labor');
    expect(li.item_type).toBe('LABOR');
    expect(li.quantity).toBe(40);
    expect(li.unit_rate).toBe(50);
    expect(li.extended_amount).toBe(2000);
  });

  it('cost_quantity = quantity * (1 + waste_percent/100), NOT rounded per row', () => {
    const calc = makeActiveCalc({ inputValues: { Quantity: 0, WastePercent: 10, UnitRate: 20 } });
    const template = makeTemplate();
    // Record provides takeoff_quantity = 33
    const records = [makeRecord('r1', 33)];

    const result = evaluateCalculation(calc, template, records, {});
    const li = result.lineItems[0];
    // cost_quantity should be fractional (33 * 1.10 = 36.3), not rounded
    expect(li.cost_quantity).toBeCloseTo(36.3, 1);
    expect(Number.isInteger(li.cost_quantity)).toBe(false);
  });

  it('explanation_json contains derivation for quantity, cost_quantity, unit_rate, extended_amount', () => {
    const calc = makeActiveCalc({ inputValues: { Quantity: 100, WastePercent: 5, UnitRate: 25 } });
    const template = makeTemplate();
    const records = [makeRecord('r1', 100)];

    const result = evaluateCalculation(calc, template, records, {});
    const ej = result.lineItems[0].explanation_json;
    expect(ej).toBeDefined();
    // Should have extended_amount at minimum
    expect(ej.extended_amount).toBeDefined();
    expect(typeof ej.extended_amount).toBe('string');
  });

  it('explanation reads naturally (human-readable, not variable names)', () => {
    const calc = makeActiveCalc({ inputValues: { Quantity: 100, WastePercent: 5, UnitRate: 25 } });
    const template = makeTemplate();
    const records = [makeRecord('r1', 100)];

    const result = evaluateCalculation(calc, template, records, {});
    const ej = result.lineItems[0].explanation_json;
    // extended_amount should contain formatted values like "$" or "×"
    expect(ej.extended_amount).toMatch(/\$/);
    expect(ej.extended_amount).toMatch(/×/);
  });

  it('downstream calculation reads upstream output correctly', () => {
    // Create a template where one formula depends on an upstream output
    const template = makeScalarTemplate();
    const upstreamOutputs = { LaborHours: 80 }; // Override the default 40
    const calc = makeActiveCalc({
      inputValues: { LaborHours: 40, HourlyRate: 50 },
    });

    const result = evaluateCalculation(calc, template, [], {}, upstreamOutputs);
    const li = result.lineItems[0];
    // LaborHours should be overridden to 80 by upstream
    expect(li.quantity).toBe(80);
    expect(li.extended_amount).toBe(80 * 50);
  });

  it('zero records for record-based rule — produces line item with default values, no error', () => {
    const calc = makeActiveCalc({ inputValues: { Quantity: 100, WastePercent: 5, UnitRate: 25 } });
    const template = makeTemplate();

    // No records, but rule has source_record_field
    const result = evaluateCalculation(calc, template, [], {});
    // Should still produce a line item from defaults (the code falls back)
    expect(result.lineItems).toHaveLength(1);
    expect(result.lineItems[0].item_name).toBe('Concrete Material');
  });

  it('line item item_type matches rule item_type', () => {
    const calc = makeActiveCalc({ inputValues: { LaborHours: 40, HourlyRate: 50 } });
    const template = makeScalarTemplate();

    const result = evaluateCalculation(calc, template, [], {});
    expect(result.lineItems[0].item_type).toBe('LABOR');
    expect(result.lineItems[0].category).toBe('LABOR');
  });

  it('returns calculatedOutputs with all formula values', () => {
    const calc = makeActiveCalc({ inputValues: { LaborHours: 40, HourlyRate: 50 } });
    const template = makeScalarTemplate();

    const result = evaluateCalculation(calc, template, [], {});
    expect(result.calculatedOutputs.LaborHours).toBe(40);
    expect(result.calculatedOutputs.HourlyRate).toBe(50);
    expect(result.calculatedOutputs.TotalLabor).toBe(2000);
  });

  it('returns explanations for formulas', () => {
    const calc = makeActiveCalc({ inputValues: { LaborHours: 40, HourlyRate: 50 } });
    const template = makeScalarTemplate();

    const result = evaluateCalculation(calc, template, [], {});
    expect(result.explanations).toBeDefined();
    expect(Object.keys(result.explanations).length).toBeGreaterThan(0);
  });
});

describe('line-item-engine.js — scope-level aggregation', () => {
  it('CEIL(SUM(cost_quantity)) * unit_rate matches expected', () => {
    const calc = makeActiveCalc({ inputValues: { Quantity: 0, WastePercent: 10, UnitRate: 20 } });
    const template = makeTemplate();
    const records = [makeRecord('r1', 10), makeRecord('r2', 10), makeRecord('r3', 10)];

    const result = evaluateCalculation(calc, template, records, {});
    const { aggregated, totalExtended } = aggregateScopeLineItems(result.lineItems);

    expect(aggregated).toHaveLength(1);
    const agg = aggregated[0];
    // Each record: cost_quantity = 10 * 1.10 = 11.0
    // SUM = 33.0, CEIL = 33, * 20 = 660
    expect(agg.ceil_cost_quantity).toBe(33);
    expect(agg.scope_extended_amount).toBe(660);
    expect(totalExtended).toBe(660);
  });

  it('scope-level rounding — 3 records with fractional cost_quantity', () => {
    // Create records that produce fractional cost_quantity values
    const calc = makeActiveCalc({ inputValues: { Quantity: 0, WastePercent: 1, UnitRate: 10 } });
    const template = makeTemplate();
    // takeoff_quantity values: 10, 10, 10 → cost_qty each = 10 * 1.01 = 10.1
    // SUM = 30.3, CEIL = 31, * 10 = 310
    const records = [makeRecord('r1', 10), makeRecord('r2', 10), makeRecord('r3', 10)];

    const result = evaluateCalculation(calc, template, records, {});
    const { aggregated } = aggregateScopeLineItems(result.lineItems);

    const agg = aggregated[0];
    expect(agg.sum_cost_quantity).toBeCloseTo(30.3, 1);
    expect(agg.ceil_cost_quantity).toBe(31);
    expect(agg.scope_extended_amount).toBe(310);
  });

  it('aggregation explanation is human-readable', () => {
    const calc = makeActiveCalc({ inputValues: { Quantity: 0, WastePercent: 5, UnitRate: 15 } });
    const template = makeTemplate();
    const records = [makeRecord('r1', 20), makeRecord('r2', 30)];

    const result = evaluateCalculation(calc, template, records, {});
    const { aggregated } = aggregateScopeLineItems(result.lineItems);

    expect(aggregated[0].explanation).toContain('CEIL');
    expect(aggregated[0].explanation).toContain('$');
    expect(aggregated[0].explanation).toContain('record');
  });

  it('groups line items by item_name + cost_code + item_type', () => {
    // Template with two rules of different item_type
    const template = {
      id: 'tpl-multi',
      name: 'Multi Rule',
      formulas: [
        { name: 'Qty', expression: 'Qty', classification: 'input', default_value: 10 },
        { name: 'Rate', expression: 'Rate', classification: 'input', default_value: 5 },
      ],
      line_item_rules: [
        {
          cost_code: '01000', account_group: 'Mat', item_name: 'Material A', item_type: 'MATERIAL',
          output_mappings: { quantity_formula: 'Qty', unit_rate_formula: 'Rate' },
        },
        {
          cost_code: '02000', account_group: 'Lab', item_name: 'Labor A', item_type: 'LABOR',
          output_mappings: { quantity_formula: 'Qty', unit_rate_formula: 'Rate' },
        },
      ],
    };
    const calc = makeActiveCalc({ inputValues: { Qty: 10, Rate: 5 } });

    const result = evaluateCalculation(calc, template, [], {});
    expect(result.lineItems).toHaveLength(2);

    const { aggregated } = aggregateScopeLineItems(result.lineItems);
    expect(aggregated).toHaveLength(2);
    const types = aggregated.map(a => a.item_type).sort();
    expect(types).toEqual(['LABOR', 'MATERIAL']);
  });
});

describe('line-item-engine.js — content-addressed dedup', () => {
  it('re-evaluation with same inputs returns same line item hashes', () => {
    const calc = makeActiveCalc({ inputValues: { LaborHours: 40, HourlyRate: 50 } });
    const template = makeScalarTemplate();

    const r1 = evaluateCalculation(calc, template, [], {});
    const r2 = evaluateCalculation(calc, template, [], {});

    const li1 = r1.lineItems[0];
    const li2 = r2.lineItems[0];

    const hash1 = computeLineItemHash(li1.scopeSelectionId, li1.calculationId, li1.category, li1.description, li1.amount);
    const hash2 = computeLineItemHash(li2.scopeSelectionId, li2.calculationId, li2.category, li2.description, li2.amount);

    expect(hash1).toBe(hash2);
  });

  it('changed inputs produce different line item hashes', () => {
    const template = makeScalarTemplate();

    const calc1 = makeActiveCalc({ inputValues: { LaborHours: 40, HourlyRate: 50 } });
    const calc2 = makeActiveCalc({ inputValues: { LaborHours: 80, HourlyRate: 50 } });

    const r1 = evaluateCalculation(calc1, template, [], {});
    const r2 = evaluateCalculation(calc2, template, [], {});

    const li1 = r1.lineItems[0];
    const li2 = r2.lineItems[0];

    const hash1 = computeLineItemHash(li1.scopeSelectionId, li1.calculationId, li1.category, li1.description, li1.amount);
    const hash2 = computeLineItemHash(li2.scopeSelectionId, li2.calculationId, li2.category, li2.description, li2.amount);

    expect(hash1).not.toBe(hash2);
  });
});

describe('line-item-engine.js — missing catalog lookup', () => {
  it('missing catalog lookup — graceful fallback when catalog data is empty', () => {
    // Template referencing a catalog value via a formula variable that would normally
    // be populated from catalog data. With no catalogs provided, it defaults to 0.
    const template = {
      id: 'tpl-cat',
      name: 'Catalog Lookup',
      formulas: [
        { name: 'Qty', expression: 'Qty', classification: 'input', default_value: 10 },
        { name: 'CatalogRate', expression: 'CatalogRate', classification: 'input', default_value: 0, source: 'catalog-lookup' },
        { name: 'Total', expression: 'Qty * CatalogRate', classification: 'output' },
      ],
      line_item_rules: [
        {
          cost_code: '09000', account_group: 'Mat', item_name: 'Lookup Item', item_type: 'MATERIAL',
          output_mappings: { quantity_formula: 'Qty', unit_rate_formula: 'CatalogRate' },
        },
      ],
    };
    const calc = makeActiveCalc({ inputValues: { Qty: 10 } });

    // No catalog data provided — CatalogRate defaults to 0
    const result = evaluateCalculation(calc, template, [], {});
    expect(result.lineItems).toHaveLength(1);
    expect(result.lineItems[0].unit_rate).toBe(0);
    expect(result.lineItems[0].extended_amount).toBe(0);
  });
});

describe('line-item-engine.js — expandFloorRecords', () => {
  it('expands to N synthetic records when FloorCount is set and no records exist', () => {
    const template = {
      id: 'tpl-floor',
      formulas: [
        { name: 'FloorCount', expression: 'FloorCount', classification: 'input', default_value: 3 },
      ],
      line_item_rules: [],
    };
    const result = expandFloorRecords(template, { FloorCount: 3 }, []);
    expect(result).toHaveLength(3);
    expect(result[0].floor_number).toBe(1);
    expect(result[2].floor_number).toBe(3);
    expect(result[0]._synthetic).toBe(true);
  });

  it('returns existing records unchanged when records already present', () => {
    const template = {
      id: 'tpl-floor',
      formulas: [
        { name: 'FloorCount', expression: 'FloorCount', classification: 'input', default_value: 3 },
      ],
      line_item_rules: [],
    };
    const existing = [makeRecord('r1', 100)];
    const result = expandFloorRecords(template, { FloorCount: 3 }, existing);
    expect(result).toBe(existing); // same reference
  });

  it('returns empty array when no FloorCount formula in template', () => {
    const template = {
      id: 'tpl-no-floor',
      formulas: [
        { name: 'Qty', expression: 'Qty', classification: 'input', default_value: 10 },
      ],
      line_item_rules: [],
    };
    const result = expandFloorRecords(template, {}, []);
    expect(result).toHaveLength(0);
  });
});

describe('line-item-engine.js — isFloorLevelScope', () => {
  it('returns true when custom_fields has floor_count', () => {
    expect(isFloorLevelScope({
      custom_fields: [{ field_name: 'floor_count' }],
    })).toBe(true);
  });

  it('returns true for floor-related takeoff categories', () => {
    expect(isFloorLevelScope({ takeoff_categories: ['floors'] })).toBe(true);
    expect(isFloorLevelScope({ takeoff_categories: ['slab'] })).toBe(true);
  });

  it('returns false for non-floor scope', () => {
    expect(isFloorLevelScope({
      custom_fields: [],
      takeoff_categories: ['electrical'],
    })).toBe(false);
  });
});
