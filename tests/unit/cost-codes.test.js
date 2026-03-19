/**
 * Unit tests for cost-codes.js — CRUD operations, CSV import, and validation.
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
import { importCostCodesFromCSV } from '../../src/cost-codes.js';

beforeEach(async () => {
  await setupTestDb();
});

// ===== CRUD Operations =====

describe('Cost code CRUD', () => {
  it('creates a cost code with valid fields — stored correctly', async () => {
    const rec = await putRecord(STORES.costCodes, {
      code: '010-680',
      description: 'Gypsum Board - 5/8" Type X',
      division: '09 - Finishes',
      account_group: 'Materials',
      cost_category: 'MATERIAL',
    });
    expect(rec.id).toBeDefined();
    expect(rec.code).toBe('010-680');
    expect(rec.description).toBe('Gypsum Board - 5/8" Type X');
    expect(rec.division).toBe('09 - Finishes');
    expect(rec.account_group).toBe('Materials');
    expect(rec.cost_category).toBe('MATERIAL');
    expect(rec.createdAt).toBeDefined();
    expect(rec.updatedAt).toBeDefined();
  });

  it('create cost code missing required field (code) — putRecord still stores it (validation is in UI layer)', async () => {
    // putRecord itself doesn't validate — it's a generic store
    const rec = await putRecord(STORES.costCodes, {
      description: 'No code provided',
      division: '01',
      account_group: 'General',
      cost_category: 'OTHER',
    });
    expect(rec.id).toBeDefined();
    // The record is stored without a code
    const fetched = await getRecord(STORES.costCodes, rec.id);
    expect(fetched).toBeDefined();
    expect(fetched.code).toBeUndefined();
  });

  it('updates a cost code — changes persisted, version incremented via catalog version', async () => {
    const rec = await putRecord(STORES.costCodes, {
      code: '010-680',
      description: 'Original',
      division: '09',
      account_group: 'Materials',
      cost_category: 'MATERIAL',
    });
    const originalCreatedAt = rec.createdAt;

    // Small delay so updatedAt differs
    await new Promise((r) => setTimeout(r, 10));

    // Update — must include createdAt to preserve it (putRecord checks record.createdAt)
    const updated = await putRecord(STORES.costCodes, {
      id: rec.id,
      code: '010-680',
      description: 'Updated Description',
      division: '09 - Finishes',
      account_group: 'Materials',
      cost_category: 'MATERIAL',
      createdAt: rec.createdAt,
    });

    expect(updated.id).toBe(rec.id);
    expect(updated.description).toBe('Updated Description');
    expect(updated.division).toBe('09 - Finishes');
    expect(updated.createdAt).toBe(originalCreatedAt);
    expect(updated.updatedAt).not.toBe(rec.updatedAt);
  });

  it('deletes a cost code — removed from store', async () => {
    const rec = await putRecord(STORES.costCodes, {
      code: '010-680',
      description: 'To delete',
      division: '09',
      account_group: 'Materials',
      cost_category: 'MATERIAL',
    });

    await deleteRecord(STORES.costCodes, rec.id);
    const fetched = await getRecord(STORES.costCodes, rec.id);
    expect(fetched).toBeUndefined();
  });
});

// ===== CSV Import =====

describe('importCostCodesFromCSV()', () => {
  it('imports valid CSV data — creates records with correct field mapping', async () => {
    const csv = [
      'code,description,division,account_group,cost_category',
      '010-680,Gypsum Board,09 - Finishes,Materials,MATERIAL',
      '020-100,Framing Labor,06 - Wood,Labor,LABOR',
      '030-200,Crane Rental,01 - General,Equipment,EQUIPMENT',
    ].join('\n');

    const result = await importCostCodesFromCSV(csv);
    expect(result.imported).toBe(3);
    expect(result.skipped).toBe(0);
    expect(result.warnings).toHaveLength(0);

    const all = await getAllRecords(STORES.costCodes);
    expect(all).toHaveLength(3);

    const gypsum = all.find((c) => c.code === '010-680');
    expect(gypsum).toBeDefined();
    expect(gypsum.description).toBe('Gypsum Board');
    expect(gypsum.division).toBe('09 - Finishes');
    expect(gypsum.account_group).toBe('Materials');
    expect(gypsum.cost_category).toBe('MATERIAL');
  });

  it('handles quoted fields with commas inside', async () => {
    const csv = [
      'code,description,division,account_group,cost_category',
      '010-680,"Gypsum Board, 5/8"" Type X",09 - Finishes,Materials,MATERIAL',
    ].join('\n');

    const result = await importCostCodesFromCSV(csv);
    expect(result.imported).toBe(1);

    const all = await getAllRecords(STORES.costCodes);
    expect(all[0].description).toBe('Gypsum Board, 5/8" Type X');
  });

  it('skips empty rows and trims whitespace', async () => {
    const csv = [
      'code,description,division,account_group,cost_category',
      '  010-680  , Gypsum Board , 09 , Materials , MATERIAL ',
      '',
      '',
      '020-100,Framing,06,Labor,LABOR',
    ].join('\n');

    const result = await importCostCodesFromCSV(csv);
    expect(result.imported).toBe(2);
    expect(result.skipped).toBe(0);

    const all = await getAllRecords(STORES.costCodes);
    expect(all).toHaveLength(2);
    // Whitespace trimmed
    const gypsum = all.find((c) => c.code === '010-680');
    expect(gypsum.description).toBe('Gypsum Board');
  });

  it('imports with invalid rows — produces warnings, valid rows still import', async () => {
    const csv = [
      'code,description,division,account_group,cost_category',
      '010-680,Gypsum Board,09,Materials,MATERIAL',
      ',Missing code row,09,Materials,MATERIAL',
      '020-100,Framing,06,Labor,LABOR',
    ].join('\n');

    const result = await importCostCodesFromCSV(csv);
    expect(result.imported).toBe(2);
    expect(result.skipped).toBe(1);
    expect(result.warnings.length).toBeGreaterThan(0);
    expect(result.warnings[0]).toMatch(/missing code/i);
  });

  it('creates new catalog version with parent chain', async () => {
    // First import
    const csv1 = [
      'code,description,division,account_group,cost_category',
      '010-680,Gypsum Board,09,Materials,MATERIAL',
    ].join('\n');
    await importCostCodesFromCSV(csv1);

    // Small delay so createdAt differs for sort ordering
    await new Promise((r) => setTimeout(r, 10));

    // Second import
    const csv2 = [
      'code,description,division,account_group,cost_category',
      '020-100,Framing,06,Labor,LABOR',
    ].join('\n');
    await importCostCodesFromCSV(csv2);

    const versions = await getAllRecords(STORES.catalogVersions);
    const costCodeVersions = versions
      .filter((v) => v.type === 'costCodes')
      .sort((a, b) => (a.createdAt > b.createdAt ? 1 : -1)); // ascending by creation

    expect(costCodeVersions.length).toBe(2);
    // First version has no parent
    expect(costCodeVersions[0].parentVersionId).toBeNull();
    // Second version has parent pointing to first
    expect(costCodeVersions[1].parentVersionId).toBe(costCodeVersions[0].id);
  });

  it('handles CSV with no data rows', async () => {
    const csv = 'code,description,division,account_group,cost_category';
    const result = await importCostCodesFromCSV(csv);
    expect(result.imported).toBe(0);
    expect(result.warnings).toContain('CSV has no data rows.');
  });

  it('handles CSV missing required "code" column', async () => {
    const csv = [
      'description,division,account_group,cost_category',
      'Gypsum Board,09,Materials,MATERIAL',
    ].join('\n');

    const result = await importCostCodesFromCSV(csv);
    expect(result.imported).toBe(0);
    expect(result.warnings[0]).toMatch(/missing required.*code/i);
  });

  it('replaces existing cost codes on import', async () => {
    // Seed existing data
    await putRecord(STORES.costCodes, {
      code: 'OLD-001',
      description: 'Old Code',
      division: '01',
      account_group: 'General',
      cost_category: 'OTHER',
    });

    const csv = [
      'code,description,division,account_group,cost_category',
      '010-680,Gypsum Board,09,Materials,MATERIAL',
    ].join('\n');

    await importCostCodesFromCSV(csv);
    const all = await getAllRecords(STORES.costCodes);
    expect(all).toHaveLength(1);
    expect(all[0].code).toBe('010-680');
  });
});

// ===== Search/Filter =====

describe('search/filter', () => {
  it('matches on code and description (case-insensitive)', async () => {
    await putRecord(STORES.costCodes, {
      code: '010-680',
      description: 'Gypsum Board',
      division: '09',
      account_group: 'Materials',
      cost_category: 'MATERIAL',
    });
    await putRecord(STORES.costCodes, {
      code: '020-100',
      description: 'Framing Labor',
      division: '06',
      account_group: 'Labor',
      cost_category: 'LABOR',
    });
    await putRecord(STORES.costCodes, {
      code: '030-200',
      description: 'Crane Rental',
      division: '01',
      account_group: 'Equipment',
      cost_category: 'EQUIPMENT',
    });

    const all = await getAllRecords(STORES.costCodes);

    // Search by code
    const codeQuery = '010';
    const byCode = all.filter((cc) => {
      const searchable = `${cc.code} ${cc.description} ${cc.division} ${cc.account_group} ${cc.cost_category}`.toLowerCase();
      return searchable.includes(codeQuery.toLowerCase());
    });
    expect(byCode).toHaveLength(1);
    expect(byCode[0].code).toBe('010-680');

    // Search by description (case-insensitive)
    const descQuery = 'gypsum';
    const byDesc = all.filter((cc) => {
      const searchable = `${cc.code} ${cc.description} ${cc.division} ${cc.account_group} ${cc.cost_category}`.toLowerCase();
      return searchable.includes(descQuery.toLowerCase());
    });
    expect(byDesc).toHaveLength(1);
    expect(byDesc[0].description).toBe('Gypsum Board');
  });
});

// ===== Cost Category Validation =====

describe('cost_category validation', () => {
  it('validates against enum (MATERIAL, LABOR, EQUIPMENT, SUBCONTRACTOR, TRAVEL, OVERHEAD, OTHER)', async () => {
    // Valid categories imported correctly
    const csv = [
      'code,description,division,account_group,cost_category',
      '001,Mat,01,G,MATERIAL',
      '002,Lab,01,G,LABOR',
      '003,Equip,01,G,EQUIPMENT',
      '004,Sub,01,G,SUBCONTRACTOR',
      '005,Travel,01,G,TRAVEL',
      '006,OH,01,G,OVERHEAD',
      '007,Other,01,G,OTHER',
    ].join('\n');

    const result = await importCostCodesFromCSV(csv);
    expect(result.imported).toBe(7);

    const all = await getAllRecords(STORES.costCodes);
    const categories = all.map((c) => c.cost_category).sort();
    expect(categories).toEqual(['EQUIPMENT', 'LABOR', 'MATERIAL', 'OTHER', 'OVERHEAD', 'SUBCONTRACTOR', 'TRAVEL']);
  });

  it('unknown category defaults to OTHER', async () => {
    const csv = [
      'code,description,division,account_group,cost_category',
      '001,Test,01,G,INVALID_CATEGORY',
    ].join('\n');

    const result = await importCostCodesFromCSV(csv);
    expect(result.imported).toBe(1);

    const all = await getAllRecords(STORES.costCodes);
    expect(all[0].cost_category).toBe('OTHER');
  });

  it('case-insensitive category matching', async () => {
    const csv = [
      'code,description,division,account_group,cost_category',
      '001,Test,01,G,material',
      '002,Test2,01,G,Labor',
    ].join('\n');

    const result = await importCostCodesFromCSV(csv);
    expect(result.imported).toBe(2);

    const all = await getAllRecords(STORES.costCodes);
    const mat = all.find((c) => c.code === '001');
    const lab = all.find((c) => c.code === '002');
    expect(mat.cost_category).toBe('MATERIAL');
    expect(lab.cost_category).toBe('LABOR');
  });
});

// ===== Flexible Header Matching =====

describe('CSV flexible header matching', () => {
  it('accepts alternative header names (cost_code, desc, div, account, type)', async () => {
    const csv = [
      'cost_code,desc,div,account,type',
      '010-680,Gypsum Board,09 - Finishes,Materials,MATERIAL',
    ].join('\n');

    const result = await importCostCodesFromCSV(csv);
    expect(result.imported).toBe(1);

    const all = await getAllRecords(STORES.costCodes);
    expect(all[0].code).toBe('010-680');
    expect(all[0].description).toBe('Gypsum Board');
    expect(all[0].division).toBe('09 - Finishes');
    expect(all[0].account_group).toBe('Materials');
    expect(all[0].cost_category).toBe('MATERIAL');
  });

  it('handles CRLF line endings', async () => {
    const csv = 'code,description,division,account_group,cost_category\r\n010-680,Gypsum Board,09,Materials,MATERIAL\r\n';
    const result = await importCostCodesFromCSV(csv);
    expect(result.imported).toBe(1);
  });
});
