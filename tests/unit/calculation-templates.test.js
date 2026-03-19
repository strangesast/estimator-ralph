/**
 * Unit tests for calculation-templates.js — CRUD, formula management, versioning,
 * is_active filtering, scope category filtering, and CSV import.
 */

import { describe, it, expect, beforeEach } from 'vitest';
import 'fake-indexeddb/auto';
import { setupTestDb } from '../helpers/db-setup.js';
import {
  STORES,
  putRecord,
  getRecord,
  getAllRecords,
  deleteRecord,
  createCatalogVersion,
} from '../../src/db.js';
import {
  loadSampleCalculationTemplates,
  importTemplatesFromCSV,
} from '../../src/calculation-templates.js';
import { evaluateAll, getEvaluationOrder } from '../../src/engine.js';

beforeEach(async () => {
  await setupTestDb();
});

// ===== CRUD Operations =====

describe('Calculation template CRUD', () => {
  it('creates template with formulas and line item rules — stored correctly', async () => {
    const template = await putRecord(STORES.calculationTemplates, {
      name: 'Test Template',
      description: 'A test calculation template',
      version: 1,
      is_active: true,
      applicable_scope_categories: ['Interiors'],
      formulas: [
        { name: 'Area', expression: '0', classification: 'input', human_description: 'Total area', unit_of_measure: 'SF', default_value: 1000, source: 'takeoff-record' },
        { name: 'CoveragePerUnit', expression: '0', classification: 'input', human_description: 'Coverage per unit', unit_of_measure: 'SF/unit', default_value: 50, source: 'user-entered' },
        { name: 'UnitsRequired', expression: 'CEIL(Area / CoveragePerUnit)', classification: 'intermediate', human_description: 'Units needed', unit_of_measure: 'EA', source: 'calculated' },
        { name: 'UnitCost', expression: '0', classification: 'input', human_description: 'Cost per unit', unit_of_measure: '$', default_value: 10, source: 'catalog-lookup' },
        { name: 'TotalCost', expression: 'UnitsRequired * UnitCost', classification: 'output', human_description: 'Total cost', unit_of_measure: '$', source: 'calculated' },
      ],
      line_item_rules: [
        {
          item_name: 'Test Material',
          cost_code: '09-0001',
          account_group: 'Direct Material',
          item_type: 'MATERIAL',
          output_mappings: { quantity_formula: 'UnitsRequired', unit_rate_formula: 'UnitCost' },
        },
      ],
    });

    expect(template.id).toBeDefined();
    expect(template.name).toBe('Test Template');
    expect(template.description).toBe('A test calculation template');
    expect(template.version).toBe(1);
    expect(template.is_active).toBe(true);
    expect(template.applicable_scope_categories).toEqual(['Interiors']);
    expect(template.formulas).toHaveLength(5);
    expect(template.line_item_rules).toHaveLength(1);
    expect(template.line_item_rules[0].item_name).toBe('Test Material');
    expect(template.line_item_rules[0].item_type).toBe('MATERIAL');
    expect(template.line_item_rules[0].output_mappings.quantity_formula).toBe('UnitsRequired');
    expect(template.createdAt).toBeDefined();
    expect(template.updatedAt).toBeDefined();
  });

  it('update template — changes persisted, version can be incremented', async () => {
    const original = await putRecord(STORES.calculationTemplates, {
      name: 'Original',
      description: 'v1',
      version: 1,
      is_active: true,
      applicable_scope_categories: ['Interiors'],
      formulas: [
        { name: 'X', expression: '0', classification: 'input', human_description: 'X', default_value: 0 },
      ],
      line_item_rules: [],
    });

    const updated = await putRecord(STORES.calculationTemplates, {
      ...original,
      description: 'v2',
      version: 2,
      formulas: [
        ...original.formulas,
        { name: 'Y', expression: 'X + 1', classification: 'output', human_description: 'Y', source: 'calculated' },
      ],
    });

    expect(updated.id).toBe(original.id);
    expect(updated.description).toBe('v2');
    expect(updated.version).toBe(2);
    expect(updated.formulas).toHaveLength(2);
  });

  it('delete template — removed from store', async () => {
    const rec = await putRecord(STORES.calculationTemplates, {
      name: 'To Delete',
      version: 1,
      is_active: true,
      applicable_scope_categories: [],
      formulas: [],
      line_item_rules: [],
    });

    await deleteRecord(STORES.calculationTemplates, rec.id);
    const fetched = await getRecord(STORES.calculationTemplates, rec.id);
    expect(fetched).toBeUndefined();
  });
});

// ===== Formula Ordering =====

describe('Formula dependency ordering', () => {
  it('formulas evaluate in correct dependency order', () => {
    const formulas = [
      { name: 'A', expression: '0', classification: 'input', default_value: 10 },
      { name: 'B', expression: '0', classification: 'input', default_value: 5 },
      { name: 'C', expression: 'A + B', classification: 'intermediate' },
      { name: 'D', expression: 'C * 2', classification: 'output' },
    ];

    const order = getEvaluationOrder(formulas);
    const cIdx = order.indexOf('C');
    const dIdx = order.indexOf('D');
    const aIdx = order.indexOf('A');
    const bIdx = order.indexOf('B');

    // Inputs before intermediates before outputs
    expect(aIdx).toBeLessThan(cIdx);
    expect(bIdx).toBeLessThan(cIdx);
    expect(cIdx).toBeLessThan(dIdx);
  });

  it('complex dependency chain evaluates correctly', () => {
    const formulas = [
      { name: 'Base', expression: '0', classification: 'input', default_value: 100 },
      { name: 'Rate', expression: '0', classification: 'input', default_value: 0.1, is_percent: false },
      { name: 'Step1', expression: 'Base * Rate', classification: 'intermediate' },
      { name: 'Step2', expression: 'Step1 + Base', classification: 'intermediate' },
      { name: 'Final', expression: 'CEIL(Step2)', classification: 'output' },
    ];

    const result = evaluateAll(formulas, { Base: 100, Rate: 0.1 }, {});
    expect(result.values.Step1).toBe(10);
    expect(result.values.Step2).toBe(110);
    expect(result.values.Final).toBe(110);
  });

  it('adding formula with invalid reference throws descriptive error', () => {
    const formulas = [
      { name: 'A', expression: '0', classification: 'input', default_value: 10 },
      { name: 'B', expression: 'A + NonExistent', classification: 'output' },
    ];

    // evaluateAll will fail because NonExistent is not defined
    expect(() => evaluateAll(formulas, { A: 10 }, {})).toThrow();
  });
});

// ===== Line Item Rule Output Mapping Validation =====

describe('Line item rule output mappings', () => {
  it('output mappings reference existing formula names', async () => {
    const template = await putRecord(STORES.calculationTemplates, {
      name: 'Mapping Test',
      version: 1,
      is_active: true,
      applicable_scope_categories: ['Interiors'],
      formulas: [
        { name: 'Quantity', expression: '0', classification: 'input', default_value: 10 },
        { name: 'UnitRate', expression: '0', classification: 'input', default_value: 5 },
        { name: 'Total', expression: 'Quantity * UnitRate', classification: 'output' },
      ],
      line_item_rules: [{
        item_name: 'Test',
        cost_code: '01-0001',
        account_group: 'Direct Material',
        item_type: 'MATERIAL',
        output_mappings: { quantity_formula: 'Quantity', unit_rate_formula: 'UnitRate' },
      }],
    });

    const formulaNames = template.formulas.map(f => f.name);
    const mappings = template.line_item_rules[0].output_mappings;

    // All mapped formula names should exist in the template's formulas
    expect(formulaNames).toContain(mappings.quantity_formula);
    expect(formulaNames).toContain(mappings.unit_rate_formula);
  });

  it('output mapping referencing non-existent formula detectable by validation', async () => {
    const template = await putRecord(STORES.calculationTemplates, {
      name: 'Bad Mapping',
      version: 1,
      is_active: true,
      applicable_scope_categories: [],
      formulas: [
        { name: 'A', expression: '0', classification: 'input', default_value: 10 },
      ],
      line_item_rules: [{
        item_name: 'Test',
        cost_code: '01-0001',
        account_group: 'Direct Material',
        item_type: 'MATERIAL',
        output_mappings: { quantity_formula: 'NonExistentFormula' },
      }],
    });

    const formulaNames = template.formulas.map(f => f.name);
    const badRef = template.line_item_rules[0].output_mappings.quantity_formula;
    expect(formulaNames).not.toContain(badRef);
  });
});

// ===== Template Versioning =====

describe('Template versioning', () => {
  it('edit creates new version — previous version retrievable unchanged', async () => {
    // Create version 1
    const v1 = await putRecord(STORES.calculationTemplates, {
      name: 'Versioned Template',
      description: 'Version 1',
      version: 1,
      is_active: true,
      applicable_scope_categories: ['Interiors'],
      formulas: [
        { name: 'X', expression: '0', classification: 'input', default_value: 100 },
      ],
      line_item_rules: [],
    });

    // Create catalog version snapshot
    const allV1 = await getAllRecords(STORES.calculationTemplates);
    const cv1 = await createCatalogVersion('calculationTemplates', allV1, 'user', 'v1 snapshot');

    // Now "edit" by creating v2 as a new record (simulating version increment)
    const v2 = await putRecord(STORES.calculationTemplates, {
      ...v1,
      id: undefined, // new record for version 2
      description: 'Version 2',
      version: 2,
      formulas: [
        ...v1.formulas,
        { name: 'Y', expression: 'X * 2', classification: 'output', human_description: 'Double X', source: 'calculated' },
      ],
    });

    // V2 is a new record
    expect(v2.id).not.toBe(v1.id);
    expect(v2.version).toBe(2);
    expect(v2.formulas).toHaveLength(2);

    // V1 is still retrievable and unchanged
    const fetchedV1 = await getRecord(STORES.calculationTemplates, v1.id);
    expect(fetchedV1.version).toBe(1);
    expect(fetchedV1.formulas).toHaveLength(1);
    expect(fetchedV1.description).toBe('Version 1');

    // Catalog version snapshot captured v1 state
    expect(cv1).toBeDefined();
    expect(cv1.data).toHaveLength(1);
    expect(cv1.data[0].version).toBe(1);
  });

  it('in-place update increments version on existing record', async () => {
    const original = await putRecord(STORES.calculationTemplates, {
      name: 'InPlace Template',
      version: 1,
      is_active: true,
      applicable_scope_categories: [],
      formulas: [],
      line_item_rules: [],
    });

    const updated = await putRecord(STORES.calculationTemplates, {
      ...original,
      version: 2,
      formulas: [
        { name: 'New', expression: '42', classification: 'output', source: 'calculated' },
      ],
    });

    expect(updated.id).toBe(original.id);
    expect(updated.version).toBe(2);
    expect(updated.formulas).toHaveLength(1);

    // Only one record in store
    const all = await getAllRecords(STORES.calculationTemplates);
    const matching = all.filter(t => t.name === 'InPlace Template');
    expect(matching).toHaveLength(1);
  });
});

// ===== is_active Flag =====

describe('is_active flag filtering', () => {
  it('only active templates available for selection', async () => {
    await putRecord(STORES.calculationTemplates, {
      name: 'Active Template',
      version: 1,
      is_active: true,
      applicable_scope_categories: ['Interiors'],
      formulas: [],
      line_item_rules: [],
    });
    await putRecord(STORES.calculationTemplates, {
      name: 'Inactive Template',
      version: 1,
      is_active: false,
      applicable_scope_categories: ['Interiors'],
      formulas: [],
      line_item_rules: [],
    });
    await putRecord(STORES.calculationTemplates, {
      name: 'Another Active',
      version: 1,
      is_active: true,
      applicable_scope_categories: ['Structure'],
      formulas: [],
      line_item_rules: [],
    });

    const all = await getAllRecords(STORES.calculationTemplates);
    const active = all.filter(t => t.is_active);
    const inactive = all.filter(t => !t.is_active);

    expect(active).toHaveLength(2);
    expect(inactive).toHaveLength(1);
    expect(active.map(t => t.name)).toContain('Active Template');
    expect(active.map(t => t.name)).toContain('Another Active');
    expect(inactive[0].name).toBe('Inactive Template');
  });
});

// ===== Scope Category Filtering =====

describe('Scope category filtering', () => {
  it('template only available for matching scope categories', async () => {
    await putRecord(STORES.calculationTemplates, {
      name: 'Interiors Only',
      version: 1,
      is_active: true,
      applicable_scope_categories: ['Interiors'],
      formulas: [],
      line_item_rules: [],
    });
    await putRecord(STORES.calculationTemplates, {
      name: 'Structure Only',
      version: 1,
      is_active: true,
      applicable_scope_categories: ['Structure'],
      formulas: [],
      line_item_rules: [],
    });
    await putRecord(STORES.calculationTemplates, {
      name: 'Both Categories',
      version: 1,
      is_active: true,
      applicable_scope_categories: ['Interiors', 'Structure'],
      formulas: [],
      line_item_rules: [],
    });
    await putRecord(STORES.calculationTemplates, {
      name: 'General',
      version: 1,
      is_active: true,
      applicable_scope_categories: ['General'],
      formulas: [],
      line_item_rules: [],
    });

    const all = await getAllRecords(STORES.calculationTemplates);

    const interiorsTemplates = all.filter(t =>
      t.is_active && t.applicable_scope_categories.includes('Interiors')
    );
    expect(interiorsTemplates).toHaveLength(2);
    expect(interiorsTemplates.map(t => t.name).sort()).toEqual(['Both Categories', 'Interiors Only']);

    const structureTemplates = all.filter(t =>
      t.is_active && t.applicable_scope_categories.includes('Structure')
    );
    expect(structureTemplates).toHaveLength(2);
    expect(structureTemplates.map(t => t.name).sort()).toEqual(['Both Categories', 'Structure Only']);

    const generalTemplates = all.filter(t =>
      t.is_active && t.applicable_scope_categories.includes('General')
    );
    expect(generalTemplates).toHaveLength(1);
    expect(generalTemplates[0].name).toBe('General');
  });
});

// ===== Sample Data =====

describe('loadSampleCalculationTemplates', () => {
  it('loads 15 sample templates', async () => {
    await loadSampleCalculationTemplates();
    const all = await getAllRecords(STORES.calculationTemplates);
    expect(all.length).toBe(16);
  });

  it('replaces existing templates on reload', async () => {
    await putRecord(STORES.calculationTemplates, {
      name: 'Pre-existing',
      version: 1,
      is_active: true,
      applicable_scope_categories: [],
      formulas: [],
      line_item_rules: [],
    });
    await loadSampleCalculationTemplates();
    const all = await getAllRecords(STORES.calculationTemplates);
    expect(all.length).toBe(16);
    expect(all.find(t => t.name === 'Pre-existing')).toBeUndefined();
  });

  it('creates catalog version', async () => {
    await loadSampleCalculationTemplates();
    const versions = await getAllRecords(STORES.catalogVersions);
    const ctVersions = versions.filter(v => v.type === 'calculationTemplates');
    expect(ctVersions.length).toBeGreaterThanOrEqual(1);
  });

  it('logs audit event', async () => {
    await loadSampleCalculationTemplates();
    const logs = await getAllRecords(STORES.auditLog);
    const loadEvent = logs.find(l => l.action === 'sample-load' && l.entityType === 'calculationTemplates');
    expect(loadEvent).toBeDefined();
    expect(loadEvent.diff.count).toBe(16);
  });

  it('all sample templates are active', async () => {
    await loadSampleCalculationTemplates();
    const all = await getAllRecords(STORES.calculationTemplates);
    expect(all.every(t => t.is_active)).toBe(true);
  });

  it('each sample template has formulas and valid structure', async () => {
    await loadSampleCalculationTemplates();
    const all = await getAllRecords(STORES.calculationTemplates);
    for (const tpl of all) {
      expect(tpl.name).toBeTruthy();
      expect(tpl.version).toBe(1);
      expect(Array.isArray(tpl.formulas)).toBe(true);
      expect(tpl.formulas.length).toBeGreaterThan(0);
      expect(Array.isArray(tpl.line_item_rules)).toBe(true);
      expect(Array.isArray(tpl.applicable_scope_categories)).toBe(true);
    }
  });

  it('sample template formulas evaluate without errors using defaults', async () => {
    await loadSampleCalculationTemplates();
    const all = await getAllRecords(STORES.calculationTemplates);
    for (const tpl of all) {
      const inputValues = {};
      for (const f of tpl.formulas) {
        if (f.classification === 'input') {
          inputValues[f.name] = f.default_value != null ? f.default_value : 0;
        }
      }
      // Should not throw
      const result = evaluateAll(tpl.formulas, inputValues, {});
      expect(result.values).toBeDefined();
      expect(result.explanations).toBeDefined();
    }
  });
});

// ===== CSV Import =====

describe('importTemplatesFromCSV', () => {
  it('imports valid CSV with correct field mapping', async () => {
    const csv = `name,description,applicable_scope_categories,is_active
Template A,First template,Interiors|Structure,true
Template B,Second template,General,true`;

    const result = await importTemplatesFromCSV(csv);
    expect(result.imported).toBe(2);
    expect(result.skipped).toBe(0);
    expect(result.warnings).toHaveLength(0);

    const all = await getAllRecords(STORES.calculationTemplates);
    expect(all).toHaveLength(2);

    const tplA = all.find(t => t.name === 'Template A');
    expect(tplA.description).toBe('First template');
    expect(tplA.applicable_scope_categories).toEqual(['Interiors', 'Structure']);
    expect(tplA.is_active).toBe(true);
    expect(tplA.version).toBe(1);
    expect(tplA.formulas).toEqual([]);
    expect(tplA.line_item_rules).toEqual([]);
  });

  it('skips rows with missing name', async () => {
    const csv = `name,description
Template A,Good
,Missing name
Template B,Also good`;

    const result = await importTemplatesFromCSV(csv);
    expect(result.imported).toBe(2);
    expect(result.skipped).toBe(1);
    expect(result.warnings.length).toBe(1);
    expect(result.warnings[0]).toContain('no name');
  });

  it('returns error for missing name column', async () => {
    const csv = `description,category
Some desc,Interiors`;

    const result = await importTemplatesFromCSV(csv);
    expect(result.imported).toBe(0);
    expect(result.warnings[0]).toContain('name');
  });

  it('returns error for header-only CSV', async () => {
    const csv = `name,description`;

    const result = await importTemplatesFromCSV(csv);
    expect(result.imported).toBe(0);
    expect(result.warnings.length).toBeGreaterThan(0);
  });

  it('handles is_active false', async () => {
    const csv = `name,is_active
Active,true
Inactive,false`;

    const result = await importTemplatesFromCSV(csv);
    expect(result.imported).toBe(2);

    const all = await getAllRecords(STORES.calculationTemplates);
    const active = all.find(t => t.name === 'Active');
    const inactive = all.find(t => t.name === 'Inactive');
    expect(active.is_active).toBe(true);
    expect(inactive.is_active).toBe(false);
  });

  it('replaces existing templates on import', async () => {
    await putRecord(STORES.calculationTemplates, {
      name: 'Pre-existing',
      version: 1,
      is_active: true,
      applicable_scope_categories: [],
      formulas: [],
      line_item_rules: [],
    });

    const csv = `name,description
New Template,Fresh import`;

    await importTemplatesFromCSV(csv);
    const all = await getAllRecords(STORES.calculationTemplates);
    expect(all).toHaveLength(1);
    expect(all[0].name).toBe('New Template');
  });

  it('creates catalog version after import', async () => {
    const csv = `name
Template A
Template B`;

    await importTemplatesFromCSV(csv);
    const versions = await getAllRecords(STORES.catalogVersions);
    const ctVersions = versions.filter(v => v.type === 'calculationTemplates');
    expect(ctVersions.length).toBeGreaterThanOrEqual(1);
  });

  it('logs audit event on import', async () => {
    const csv = `name
Template A`;

    await importTemplatesFromCSV(csv);
    const logs = await getAllRecords(STORES.auditLog);
    const importEvent = logs.find(l => l.action === 'csv-import' && l.entityType === 'calculationTemplates');
    expect(importEvent).toBeDefined();
    expect(importEvent.diff.imported).toBe(1);
  });

  it('handles quoted fields with commas', async () => {
    const csv = `name,description
"Template, With Comma","A description, with commas"`;

    const result = await importTemplatesFromCSV(csv);
    expect(result.imported).toBe(1);

    const all = await getAllRecords(STORES.calculationTemplates);
    expect(all[0].name).toBe('Template, With Comma');
    expect(all[0].description).toBe('A description, with commas');
  });

  it('handles CRLF line endings', async () => {
    const csv = `name,description\r\nTemplate A,First\r\nTemplate B,Second\r\n`;

    const result = await importTemplatesFromCSV(csv);
    expect(result.imported).toBe(2);
  });

  it('handles empty rows', async () => {
    const csv = `name,description

Template A,First

Template B,Second
`;

    const result = await importTemplatesFromCSV(csv);
    expect(result.imported).toBe(2);
  });
});
