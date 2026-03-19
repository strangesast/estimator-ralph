/**
 * Unit tests for scope-definitions.js — CRUD, CSV import, category filtering, and sample data.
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
  loadSampleScopeDefinitions,
  importScopeDefinitionsFromCSV,
} from '../../src/scope-definitions.js';

beforeEach(async () => {
  await setupTestDb();
});

// ===== CRUD Operations =====

describe('Scope definition CRUD', () => {
  it('creates scope definition with valid fields — stored correctly', async () => {
    const rec = await putRecord(STORES.scopeDefinitions, {
      code: 'gypsum-underlayment',
      name: 'Gypsum Underlayment',
      description: 'Floor underlayment installation',
      category: 'Interiors',
      takeoff_categories: ['flooring', 'underlayment', 'gypsum'],
      default_calculation_templates: ['gypsum-material', 'gypsum-labor'],
      custom_fields: [],
    });
    expect(rec.id).toBeDefined();
    expect(rec.code).toBe('gypsum-underlayment');
    expect(rec.name).toBe('Gypsum Underlayment');
    expect(rec.description).toBe('Floor underlayment installation');
    expect(rec.category).toBe('Interiors');
    expect(rec.takeoff_categories).toEqual(['flooring', 'underlayment', 'gypsum']);
    expect(rec.default_calculation_templates).toEqual(['gypsum-material', 'gypsum-labor']);
    expect(rec.custom_fields).toEqual([]);
    expect(rec.createdAt).toBeDefined();
    expect(rec.updatedAt).toBeDefined();
  });

  it('duplicate code — putRecord stores both (no uniqueness constraint at DB level)', async () => {
    await putRecord(STORES.scopeDefinitions, {
      code: 'gypsum-underlayment',
      name: 'Gypsum Underlayment',
      category: 'Interiors',
    });
    const rec2 = await putRecord(STORES.scopeDefinitions, {
      code: 'gypsum-underlayment',
      name: 'Gypsum Underlayment Copy',
      category: 'Interiors',
    });
    expect(rec2.id).toBeDefined();

    const all = await getAllRecords(STORES.scopeDefinitions);
    const gypsumDefs = all.filter((r) => r.code === 'gypsum-underlayment');
    // Both records exist — no duplicate rejection at DB layer
    expect(gypsumDefs.length).toBe(2);
  });

  it('updates scope definition — changes persisted', async () => {
    const rec = await putRecord(STORES.scopeDefinitions, {
      code: 'metal-framing',
      name: 'Metal Framing',
      description: 'Light-gauge metal stud framing',
      category: 'Structure',
      takeoff_categories: ['framing'],
      default_calculation_templates: ['framing-material'],
    });

    const updated = await putRecord(STORES.scopeDefinitions, {
      id: rec.id,
      code: 'metal-framing',
      name: 'Metal Framing (Updated)',
      description: 'Updated description',
      category: 'Structure',
      takeoff_categories: ['framing', 'metal-stud'],
      default_calculation_templates: ['framing-material', 'framing-labor'],
      createdAt: rec.createdAt,
    });

    expect(updated.id).toBe(rec.id);
    expect(updated.name).toBe('Metal Framing (Updated)');
    expect(updated.description).toBe('Updated description');
    expect(updated.takeoff_categories).toEqual(['framing', 'metal-stud']);
    expect(updated.default_calculation_templates).toEqual(['framing-material', 'framing-labor']);
    expect(updated.createdAt).toBe(rec.createdAt);

    const fetched = await getRecord(STORES.scopeDefinitions, rec.id);
    expect(fetched.name).toBe('Metal Framing (Updated)');
  });

  it('deletes scope definition — removed, no cascading side effects', async () => {
    const rec = await putRecord(STORES.scopeDefinitions, {
      code: 'demolition-interior',
      name: 'Interior Demolition',
      category: 'Demolition',
    });

    // Create a second record to verify it's unaffected
    const rec2 = await putRecord(STORES.scopeDefinitions, {
      code: 'drywall-finishing',
      name: 'Drywall & Finishing',
      category: 'Interiors',
    });

    await deleteRecord(STORES.scopeDefinitions, rec.id);

    const fetched = await getRecord(STORES.scopeDefinitions, rec.id);
    expect(fetched).toBeUndefined();

    // Other record unaffected
    const fetched2 = await getRecord(STORES.scopeDefinitions, rec2.id);
    expect(fetched2).toBeDefined();
    expect(fetched2.code).toBe('drywall-finishing');
  });

  it('default calculation templates — setting and retrieving template list', async () => {
    const templates = ['gypsum-material', 'gypsum-labor', 'gypsum-equipment'];
    const rec = await putRecord(STORES.scopeDefinitions, {
      code: 'gypsum-complex',
      name: 'Gypsum Complex',
      category: 'Interiors',
      default_calculation_templates: templates,
    });

    const fetched = await getRecord(STORES.scopeDefinitions, rec.id);
    expect(fetched.default_calculation_templates).toEqual(templates);
    expect(fetched.default_calculation_templates.length).toBe(3);
  });
});

// ===== Category Filtering =====

describe('Category filtering', () => {
  it('returns correct subsets when filtering by category', async () => {
    await putRecord(STORES.scopeDefinitions, { code: 'gyp', name: 'Gypsum', category: 'Interiors' });
    await putRecord(STORES.scopeDefinitions, { code: 'dry', name: 'Drywall', category: 'Interiors' });
    await putRecord(STORES.scopeDefinitions, { code: 'frm', name: 'Framing', category: 'Structure' });
    await putRecord(STORES.scopeDefinitions, { code: 'dem', name: 'Demo', category: 'Demolition' });
    await putRecord(STORES.scopeDefinitions, { code: 'elec', name: 'Electrical', category: 'Electrical' });

    const all = await getAllRecords(STORES.scopeDefinitions);

    const interiors = all.filter((r) => r.category === 'Interiors');
    expect(interiors.length).toBe(2);
    expect(interiors.map((r) => r.code).sort()).toEqual(['dry', 'gyp']);

    const structure = all.filter((r) => r.category === 'Structure');
    expect(structure.length).toBe(1);
    expect(structure[0].code).toBe('frm');

    const demolition = all.filter((r) => r.category === 'Demolition');
    expect(demolition.length).toBe(1);

    const electrical = all.filter((r) => r.category === 'Electrical');
    expect(electrical.length).toBe(1);

    // No entries in unrepresented category
    const mechanical = all.filter((r) => r.category === 'Mechanical');
    expect(mechanical.length).toBe(0);
  });
});

// ===== Sample Data =====

describe('loadSampleScopeDefinitions', () => {
  it('loads sample scope definitions into the database', async () => {
    await loadSampleScopeDefinitions();

    const all = await getAllRecords(STORES.scopeDefinitions);
    expect(all.length).toBe(8); // 8 sample scope definitions

    // Check some specific ones
    const gypsum = all.find((r) => r.code === 'gypsum-underlayment');
    expect(gypsum).toBeDefined();
    expect(gypsum.name).toBe('Gypsum Underlayment');
    expect(gypsum.category).toBe('Interiors');
    expect(gypsum.takeoff_categories).toEqual(['flooring', 'underlayment', 'gypsum']);
    expect(gypsum.default_calculation_templates).toEqual(['gypsum-material', 'gypsum-labor']);

    const floorSystems = all.find((r) => r.code === 'floor-systems');
    expect(floorSystems).toBeDefined();
    expect(floorSystems.custom_fields.length).toBe(3);
  });

  it('replaces existing scope definitions on reload', async () => {
    await putRecord(STORES.scopeDefinitions, {
      code: 'custom-scope',
      name: 'Custom',
      category: 'General',
    });

    await loadSampleScopeDefinitions();

    const all = await getAllRecords(STORES.scopeDefinitions);
    const custom = all.find((r) => r.code === 'custom-scope');
    expect(custom).toBeUndefined(); // Custom record replaced
    expect(all.length).toBe(8);
  });

  it('creates catalog version after loading sample data', async () => {
    await loadSampleScopeDefinitions();

    const versions = await getAllRecords(STORES.catalogVersions);
    const scopeVersions = versions.filter((v) => v.type === 'scopeDefinitions');
    expect(scopeVersions.length).toBeGreaterThanOrEqual(1);
  });

  it('logs audit event after loading sample data', async () => {
    await loadSampleScopeDefinitions();

    const events = await getAllRecords(STORES.auditLog);
    const importEvent = events.find((e) => e.action === 'imported' && e.entityType === 'scopeDefinitions');
    expect(importEvent).toBeDefined();
    expect(importEvent.diff.count).toBe(8);
  });
});

// ===== CSV Import =====

describe('importScopeDefinitionsFromCSV', () => {
  it('imports valid CSV data — correct field mapping', async () => {
    const csv = [
      'code,name,description,category,takeoff_categories,default_calculation_templates',
      'gyp-under,Gypsum Underlayment,Floor underlayment,Interiors,flooring|underlayment,gypsum-material|gypsum-labor',
      'metal-frm,Metal Framing,Metal stud framing,Structure,framing|metal-stud,framing-material',
    ].join('\n');

    const result = await importScopeDefinitionsFromCSV(csv);
    expect(result.imported).toBe(2);
    expect(result.skipped).toBe(0);
    expect(result.warnings.length).toBe(0);

    const all = await getAllRecords(STORES.scopeDefinitions);
    expect(all.length).toBe(2);

    const gyp = all.find((r) => r.code === 'gyp-under');
    expect(gyp.name).toBe('Gypsum Underlayment');
    expect(gyp.description).toBe('Floor underlayment');
    expect(gyp.category).toBe('Interiors');
    expect(gyp.takeoff_categories).toEqual(['flooring', 'underlayment']);
    expect(gyp.default_calculation_templates).toEqual(['gypsum-material', 'gypsum-labor']);
  });

  it('handles quoted fields with commas', async () => {
    const csv = [
      'code,name,description,category',
      'test-scope,"Scope, Complex","Description with, commas",Interiors',
    ].join('\n');

    const result = await importScopeDefinitionsFromCSV(csv);
    expect(result.imported).toBe(1);

    const all = await getAllRecords(STORES.scopeDefinitions);
    expect(all[0].name).toBe('Scope, Complex');
    expect(all[0].description).toBe('Description with, commas');
  });

  it('skips empty rows', async () => {
    const csv = [
      'code,name,description,category',
      'scope-a,Scope A,Description A,Interiors',
      '',
      '',
      'scope-b,Scope B,Description B,Structure',
    ].join('\n');

    const result = await importScopeDefinitionsFromCSV(csv);
    expect(result.imported).toBe(2);
  });

  it('skips rows with missing code — produces warnings', async () => {
    const csv = [
      'code,name,description,category',
      'scope-a,Scope A,Desc A,Interiors',
      ',Missing Code,Desc B,Structure',
      'scope-c,Scope C,Desc C,Demolition',
    ].join('\n');

    const result = await importScopeDefinitionsFromCSV(csv);
    expect(result.imported).toBe(2);
    expect(result.skipped).toBe(1);
    expect(result.warnings.length).toBe(1);
    expect(result.warnings[0]).toContain('missing code');
  });

  it('CSV with no data rows — returns warning', async () => {
    const csv = 'code,name,description,category';

    const result = await importScopeDefinitionsFromCSV(csv);
    expect(result.imported).toBe(0);
    expect(result.warnings.length).toBe(1);
    expect(result.warnings[0]).toContain('no data');
  });

  it('empty CSV — returns warning', async () => {
    const result = await importScopeDefinitionsFromCSV('');
    expect(result.imported).toBe(0);
    expect(result.warnings[0]).toContain('no data');
  });

  it('missing required "code" column — returns warning', async () => {
    const csv = [
      'name,description,category',
      'Gypsum,Floor underlayment,Interiors',
    ].join('\n');

    const result = await importScopeDefinitionsFromCSV(csv);
    expect(result.imported).toBe(0);
    expect(result.warnings.length).toBe(1);
    expect(result.warnings[0]).toContain('code');
  });

  it('replaces existing scope definitions on import', async () => {
    await putRecord(STORES.scopeDefinitions, {
      code: 'old-scope',
      name: 'Old Scope',
      category: 'General',
    });

    const csv = [
      'code,name,description,category',
      'new-scope,New Scope,New desc,Interiors',
    ].join('\n');

    await importScopeDefinitionsFromCSV(csv);

    const all = await getAllRecords(STORES.scopeDefinitions);
    expect(all.length).toBe(1);
    expect(all[0].code).toBe('new-scope');
  });

  it('creates catalog version with parent chain', async () => {
    const csv1 = [
      'code,name,category',
      'scope-a,Scope A,Interiors',
    ].join('\n');
    await importScopeDefinitionsFromCSV(csv1);

    // Small delay for createdAt ordering
    await new Promise((r) => setTimeout(r, 10));

    const csv2 = [
      'code,name,category',
      'scope-b,Scope B,Structure',
    ].join('\n');
    await importScopeDefinitionsFromCSV(csv2);

    const versions = await getAllRecords(STORES.catalogVersions);
    const scopeVersions = versions
      .filter((v) => v.type === 'scopeDefinitions')
      .sort((a, b) => (a.createdAt > b.createdAt ? 1 : -1));

    expect(scopeVersions.length).toBeGreaterThanOrEqual(2);
    // Second version should reference first as parent
    const v2 = scopeVersions[scopeVersions.length - 1];
    expect(v2.parentVersionId).toBeDefined();
  });

  it('defaults category to General for unknown categories', async () => {
    const csv = [
      'code,name,category',
      'test-scope,Test,UnknownCategory',
    ].join('\n');

    await importScopeDefinitionsFromCSV(csv);

    const all = await getAllRecords(STORES.scopeDefinitions);
    expect(all[0].category).toBe('General');
  });

  it('parses pipe-delimited takeoff categories and templates', async () => {
    const csv = [
      'code,name,category,takeoff_categories,default_calculation_templates',
      'test,Test,Interiors,flooring|gypsum|underlayment,mat-calc|labor-calc|equip-calc',
    ].join('\n');

    await importScopeDefinitionsFromCSV(csv);

    const all = await getAllRecords(STORES.scopeDefinitions);
    expect(all[0].takeoff_categories).toEqual(['flooring', 'gypsum', 'underlayment']);
    expect(all[0].default_calculation_templates).toEqual(['mat-calc', 'labor-calc', 'equip-calc']);
  });

  it('handles alternative header names (scope_code, scope_name)', async () => {
    const csv = [
      'scope_code,scope_name,desc,scope_category',
      'alt-scope,Alt Scope,Alt description,Structure',
    ].join('\n');

    await importScopeDefinitionsFromCSV(csv);

    const all = await getAllRecords(STORES.scopeDefinitions);
    expect(all.length).toBe(1);
    expect(all[0].code).toBe('alt-scope');
    expect(all[0].name).toBe('Alt Scope');
    expect(all[0].description).toBe('Alt description');
    expect(all[0].category).toBe('Structure');
  });

  it('handles CRLF line endings', async () => {
    const csv = 'code,name,category\r\nscope-a,Scope A,Interiors\r\nscope-b,Scope B,Structure\r\n';

    const result = await importScopeDefinitionsFromCSV(csv);
    expect(result.imported).toBe(2);
  });

  it('case-insensitive category matching', async () => {
    const csv = [
      'code,name,category',
      'test-a,Test A,interiors',
      'test-b,Test B,STRUCTURE',
      'test-c,Test C,demolition',
    ].join('\n');

    await importScopeDefinitionsFromCSV(csv);

    const all = await getAllRecords(STORES.scopeDefinitions);
    const cats = all.map((r) => r.category).sort();
    expect(cats).toEqual(['Demolition', 'Interiors', 'Structure']);
  });

  it('logs audit event after import', async () => {
    const csv = [
      'code,name,category',
      'scope-a,Scope A,Interiors',
      'scope-b,Scope B,Structure',
    ].join('\n');

    await importScopeDefinitionsFromCSV(csv);

    const events = await getAllRecords(STORES.auditLog);
    const importEvent = events.find((e) => e.action === 'imported' && e.entityType === 'scopeDefinitions');
    expect(importEvent).toBeDefined();
    expect(importEvent.diff.imported).toBe(2);
  });
});
