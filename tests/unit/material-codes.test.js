/**
 * Unit tests for material-codes.js — CRUD operations, CSV import, and validation.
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
} from '../../src/db.js';
import { importMaterialCodesFromCSV } from '../../src/material-codes.js';

beforeEach(async () => {
  await setupTestDb();
});

// ===== CRUD Operations =====

describe('Material code CRUD', () => {
  it('creates a material code with valid fields — stored correctly', async () => {
    const rec = await putRecord(STORES.materialCodes, {
      code: 'MAT-0920-001',
      description: 'Gypsum Board - 1/2" Regular',
      unit_cost: 12.50,
      purchase_unit: 'sheet',
      supplier: 'National Gypsum',
      waste_factor_default: 5,
      size: '4x8',
      material_type: 'Regular',
      manufacturer: 'National Gypsum',
    });
    expect(rec.id).toBeDefined();
    expect(rec.code).toBe('MAT-0920-001');
    expect(rec.description).toBe('Gypsum Board - 1/2" Regular');
    expect(rec.unit_cost).toBe(12.50);
    expect(rec.purchase_unit).toBe('sheet');
    expect(rec.supplier).toBe('National Gypsum');
    expect(rec.waste_factor_default).toBe(5);
    expect(rec.size).toBe('4x8');
    expect(rec.material_type).toBe('Regular');
    expect(rec.manufacturer).toBe('National Gypsum');
    expect(rec.createdAt).toBeDefined();
    expect(rec.updatedAt).toBeDefined();
  });

  it('unit_cost stores negative values (no server-side validation — validation is in UI layer)', async () => {
    // putRecord is a generic store — no field-level validation
    const rec = await putRecord(STORES.materialCodes, {
      code: 'MAT-TEST-NEG',
      description: 'Negative cost test',
      unit_cost: -5.00,
      purchase_unit: 'EA',
      supplier: '',
      waste_factor_default: 0,
    });
    expect(rec.id).toBeDefined();
    const fetched = await getRecord(STORES.materialCodes, rec.id);
    expect(fetched.unit_cost).toBe(-5.00);
  });

  it('waste_factor_default accepts 0-100 range', async () => {
    const rec0 = await putRecord(STORES.materialCodes, {
      code: 'MAT-WASTE-0',
      description: 'Zero waste',
      unit_cost: 10,
      purchase_unit: 'EA',
      supplier: '',
      waste_factor_default: 0,
    });
    expect(rec0.waste_factor_default).toBe(0);

    const rec100 = await putRecord(STORES.materialCodes, {
      code: 'MAT-WASTE-100',
      description: 'Max waste',
      unit_cost: 10,
      purchase_unit: 'EA',
      supplier: '',
      waste_factor_default: 100,
    });
    expect(rec100.waste_factor_default).toBe(100);
  });

  it('waste_factor_default stores out-of-range values (no server-side validation)', async () => {
    // putRecord is generic — UI enforces min/max
    const rec = await putRecord(STORES.materialCodes, {
      code: 'MAT-WASTE-OVER',
      description: 'Over 100 waste',
      unit_cost: 10,
      purchase_unit: 'EA',
      supplier: '',
      waste_factor_default: 150,
    });
    expect(rec.waste_factor_default).toBe(150);
  });

  it('updates a material code — changes persisted', async () => {
    const rec = await putRecord(STORES.materialCodes, {
      code: 'MAT-0920-001',
      description: 'Original',
      unit_cost: 10.00,
      purchase_unit: 'sheet',
      supplier: 'Original Supplier',
      waste_factor_default: 5,
    });
    const originalCreatedAt = rec.createdAt;

    await new Promise((r) => setTimeout(r, 10));

    const updated = await putRecord(STORES.materialCodes, {
      id: rec.id,
      code: 'MAT-0920-001',
      description: 'Updated Description',
      unit_cost: 15.00,
      purchase_unit: 'box',
      supplier: 'New Supplier',
      waste_factor_default: 8,
      createdAt: rec.createdAt,
    });

    expect(updated.id).toBe(rec.id);
    expect(updated.description).toBe('Updated Description');
    expect(updated.unit_cost).toBe(15.00);
    expect(updated.purchase_unit).toBe('box');
    expect(updated.supplier).toBe('New Supplier');
    expect(updated.waste_factor_default).toBe(8);
    expect(updated.createdAt).toBe(originalCreatedAt);
    expect(updated.updatedAt).not.toBe(rec.updatedAt);
  });

  it('deletes a material code — removed from store', async () => {
    const rec = await putRecord(STORES.materialCodes, {
      code: 'MAT-0920-001',
      description: 'To delete',
      unit_cost: 10.00,
      purchase_unit: 'sheet',
      supplier: '',
      waste_factor_default: 5,
    });

    await deleteRecord(STORES.materialCodes, rec.id);
    const fetched = await getRecord(STORES.materialCodes, rec.id);
    expect(fetched).toBeUndefined();
  });
});

// ===== CSV Import =====

describe('importMaterialCodesFromCSV()', () => {
  it('imports valid CSV data — correct field mapping', async () => {
    const csv = [
      'code,description,unit_cost,purchase_unit,supplier,waste_factor_default',
      'MAT-0920-001,Gypsum Board 1/2",12.50,sheet,National Gypsum,5',
      'MAT-0510-001,Metal Stud 3-5/8",6.85,EA,ClarkDietrich,5',
      'MAT-0951-001,Ceiling Tile 2x2,2.85,SF,Armstrong,5',
    ].join('\n');

    const result = await importMaterialCodesFromCSV(csv);
    expect(result.imported).toBe(3);
    expect(result.skipped).toBe(0);
    expect(result.warnings).toHaveLength(0);

    const all = await getAllRecords(STORES.materialCodes);
    expect(all).toHaveLength(3);

    const gypsum = all.find((c) => c.code === 'MAT-0920-001');
    expect(gypsum).toBeDefined();
    expect(gypsum.description).toBe('Gypsum Board 1/2"');
    expect(gypsum.unit_cost).toBe(12.50);
    expect(gypsum.purchase_unit).toBe('sheet');
    expect(gypsum.supplier).toBe('National Gypsum');
    expect(gypsum.waste_factor_default).toBe(5);
  });

  it('handles quoted fields with commas and empty rows', async () => {
    const csv = [
      'code,description,unit_cost,purchase_unit,supplier,waste_factor_default',
      'MAT-001,"Gypsum Board, 5/8"" Type X",14.75,sheet,"National Gypsum, Inc.",5',
      '',
      '',
      'MAT-002,Metal Stud,6.85,EA,ClarkDietrich,5',
    ].join('\n');

    const result = await importMaterialCodesFromCSV(csv);
    expect(result.imported).toBe(2);
    expect(result.skipped).toBe(0);

    const all = await getAllRecords(STORES.materialCodes);
    expect(all).toHaveLength(2);

    const gypsum = all.find((c) => c.code === 'MAT-001');
    expect(gypsum.description).toBe('Gypsum Board, 5/8" Type X');
    expect(gypsum.supplier).toBe('National Gypsum, Inc.');
  });

  it('skips rows with missing code — produces warnings', async () => {
    const csv = [
      'code,description,unit_cost,purchase_unit,supplier,waste_factor_default',
      'MAT-001,Valid Code,10.00,EA,Supplier,5',
      ',Missing code,10.00,EA,Supplier,5',
      'MAT-003,Another Valid,8.00,SF,Supplier,3',
    ].join('\n');

    const result = await importMaterialCodesFromCSV(csv);
    expect(result.imported).toBe(2);
    expect(result.skipped).toBe(1);
    expect(result.warnings.length).toBeGreaterThan(0);
    expect(result.warnings[0]).toMatch(/missing code/i);
  });

  it('creates new catalog version with parent chain', async () => {
    const csv1 = [
      'code,description,unit_cost,purchase_unit,supplier,waste_factor_default',
      'MAT-001,First,10.00,EA,Supplier,5',
    ].join('\n');
    await importMaterialCodesFromCSV(csv1);

    await new Promise((r) => setTimeout(r, 10));

    const csv2 = [
      'code,description,unit_cost,purchase_unit,supplier,waste_factor_default',
      'MAT-002,Second,20.00,SF,Supplier2,3',
    ].join('\n');
    await importMaterialCodesFromCSV(csv2);

    const versions = await getAllRecords(STORES.catalogVersions);
    const matVersions = versions
      .filter((v) => v.type === 'materialCodes')
      .sort((a, b) => (a.createdAt > b.createdAt ? 1 : -1));

    expect(matVersions.length).toBe(2);
    expect(matVersions[0].parentVersionId).toBeNull();
    expect(matVersions[1].parentVersionId).toBe(matVersions[0].id);
  });

  it('handles CSV with no data rows', async () => {
    const csv = 'code,description,unit_cost,purchase_unit,supplier,waste_factor_default';
    const result = await importMaterialCodesFromCSV(csv);
    expect(result.imported).toBe(0);
    expect(result.warnings).toContain('CSV has no data rows.');
  });

  it('handles CSV missing required "code" column', async () => {
    const csv = [
      'description,unit_cost,purchase_unit,supplier,waste_factor_default',
      'Gypsum Board,12.50,sheet,National Gypsum,5',
    ].join('\n');

    const result = await importMaterialCodesFromCSV(csv);
    expect(result.imported).toBe(0);
    expect(result.warnings[0]).toMatch(/missing required.*code/i);
  });

  it('replaces existing material codes on import', async () => {
    await putRecord(STORES.materialCodes, {
      code: 'OLD-MAT-001',
      description: 'Old Material',
      unit_cost: 99.99,
      purchase_unit: 'EA',
      supplier: 'Old Supplier',
      waste_factor_default: 10,
    });

    const csv = [
      'code,description,unit_cost,purchase_unit,supplier,waste_factor_default',
      'MAT-NEW-001,New Material,25.00,SF,New Supplier,5',
    ].join('\n');

    await importMaterialCodesFromCSV(csv);
    const all = await getAllRecords(STORES.materialCodes);
    expect(all).toHaveLength(1);
    expect(all[0].code).toBe('MAT-NEW-001');
  });

  it('accepts flexible header names (mat_code, cost, uom, waste)', async () => {
    const csv = [
      'mat_code,name,cost,uom,vendor,waste',
      'MAT-001,Gypsum Board,12.50,sheet,National Gypsum,5',
    ].join('\n');

    const result = await importMaterialCodesFromCSV(csv);
    expect(result.imported).toBe(1);

    const all = await getAllRecords(STORES.materialCodes);
    expect(all[0].code).toBe('MAT-001');
    expect(all[0].description).toBe('Gypsum Board');
    expect(all[0].unit_cost).toBe(12.50);
    expect(all[0].purchase_unit).toBe('sheet');
    expect(all[0].supplier).toBe('National Gypsum');
    expect(all[0].waste_factor_default).toBe(5);
  });

  it('imports optional product spec columns (size, weight, color, material_type, manufacturer)', async () => {
    const csv = [
      'code,description,unit_cost,purchase_unit,supplier,waste_factor_default,size,weight,color,material_type,manufacturer',
      'MAT-001,Gypsum Board,14.75,sheet,National Gypsum,5,4x8,61.7 lb,White,Type X,National Gypsum',
    ].join('\n');

    const result = await importMaterialCodesFromCSV(csv);
    expect(result.imported).toBe(1);

    const all = await getAllRecords(STORES.materialCodes);
    expect(all[0].size).toBe('4x8');
    expect(all[0].weight).toBe('61.7 lb');
    expect(all[0].color).toBe('White');
    expect(all[0].material_type).toBe('Type X');
    expect(all[0].manufacturer).toBe('National Gypsum');
  });

  it('parses currency-formatted unit_cost values', async () => {
    const csv = [
      'code,description,unit_cost,purchase_unit,supplier,waste_factor_default',
      'MAT-001,Expensive Item,$1250.00,EA,Supplier,5',
      'MAT-002,Comma Item,"$1,250.00",EA,Supplier,3',
    ].join('\n');

    const result = await importMaterialCodesFromCSV(csv);
    expect(result.imported).toBe(2);

    const all = await getAllRecords(STORES.materialCodes);
    const item1 = all.find((c) => c.code === 'MAT-001');
    const item2 = all.find((c) => c.code === 'MAT-002');
    expect(item1.unit_cost).toBe(1250.00);
    expect(item2.unit_cost).toBe(1250.00);
  });

  it('handles CRLF line endings', async () => {
    const csv = 'code,description,unit_cost,purchase_unit,supplier,waste_factor_default\r\nMAT-001,Board,10.00,EA,Supplier,5\r\n';
    const result = await importMaterialCodesFromCSV(csv);
    expect(result.imported).toBe(1);
  });
});

// ===== Search/Filter =====

describe('search/filter', () => {
  it('matches on code and description (case-insensitive)', async () => {
    await putRecord(STORES.materialCodes, {
      code: 'MAT-0920-001',
      description: 'Gypsum Board - 1/2" Regular',
      unit_cost: 12.50,
      purchase_unit: 'sheet',
      supplier: 'National Gypsum',
      waste_factor_default: 5,
    });
    await putRecord(STORES.materialCodes, {
      code: 'MAT-0510-001',
      description: 'Metal Stud - 3-5/8" 25ga',
      unit_cost: 6.85,
      purchase_unit: 'EA',
      supplier: 'ClarkDietrich',
      waste_factor_default: 5,
    });

    const all = await getAllRecords(STORES.materialCodes);

    // Search by code
    const byCode = all.filter((mc) => {
      const searchable = `${mc.code} ${mc.description} ${mc.purchase_unit} ${mc.supplier}`.toLowerCase();
      return searchable.includes('0920');
    });
    expect(byCode).toHaveLength(1);
    expect(byCode[0].code).toBe('MAT-0920-001');

    // Search by description (case-insensitive)
    const byDesc = all.filter((mc) => {
      const searchable = `${mc.code} ${mc.description} ${mc.purchase_unit} ${mc.supplier}`.toLowerCase();
      return searchable.includes('gypsum');
    });
    expect(byDesc).toHaveLength(1);
    expect(byDesc[0].description).toBe('Gypsum Board - 1/2" Regular');

    // Search by supplier
    const bySupplier = all.filter((mc) => {
      const searchable = `${mc.code} ${mc.description} ${mc.purchase_unit} ${mc.supplier}`.toLowerCase();
      return searchable.includes('clark');
    });
    expect(bySupplier).toHaveLength(1);
    expect(bySupplier[0].supplier).toBe('ClarkDietrich');
  });
});
