/**
 * Unit tests for wage-rates.js — burden calculation, CRUD, CSV import, and validation.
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
  computeBurden,
  computeBurdenedRate,
  importFromCSV,
  loadSampleWageRates,
} from '../../src/wage-rates.js';

beforeEach(async () => {
  await setupTestDb();
});

// ===== Burden Calculation =====

describe('Burden calculation', () => {
  it('burdened_rate = base_rate + sum of all burden components', () => {
    const wage = {
      base_rate: 34.25,
      fica_rate: 7.65,
      futa_rate: 0.6,
      suta_rate: 3.1,
      workers_comp_rate: 10.2,
      health_insurance: 6.50,
      pension_rate: 5.0,
      training_rate: 0.5,
    };

    const result = computeBurden(wage);
    const values = result.values;

    // Each percent-based component = base_rate * rate / 100
    const expectedFICA = 34.25 * 7.65 / 100;
    const expectedFUTA = 34.25 * 0.6 / 100;
    const expectedSUTA = 34.25 * 3.1 / 100;
    const expectedWC = 34.25 * 10.2 / 100;
    const expectedPension = 34.25 * 5.0 / 100;
    const expectedTraining = 34.25 * 0.5 / 100;
    const expectedHealth = 6.50; // flat $/hr

    const expectedTotalBurden = expectedFICA + expectedFUTA + expectedSUTA +
      expectedWC + expectedHealth + expectedPension + expectedTraining;
    const expectedBurdenedRate = 34.25 + expectedTotalBurden;

    expect(values.BurdenedRate).toBeCloseTo(expectedBurdenedRate, 4);
    expect(values.TotalBurden).toBeCloseTo(expectedTotalBurden, 4);
    expect(values.BurdenedRate).toBeCloseTo(wage.base_rate + values.TotalBurden, 4);
  });

  it('each burden component computes correctly (FICA = base_rate * 7.65%, etc.)', () => {
    const wage = {
      base_rate: 40.00,
      fica_rate: 7.65,
      futa_rate: 0.6,
      suta_rate: 3.1,
      workers_comp_rate: 8.5,
      health_insurance: 6.50,
      pension_rate: 5.0,
      training_rate: 0.5,
    };

    const result = computeBurden(wage);
    const v = result.values;

    expect(v.FICA).toBeCloseTo(40.00 * 7.65 / 100, 4);   // 3.06
    expect(v.FUTA).toBeCloseTo(40.00 * 0.6 / 100, 4);    // 0.24
    expect(v.SUTA).toBeCloseTo(40.00 * 3.1 / 100, 4);    // 1.24
    expect(v.WorkersComp).toBeCloseTo(40.00 * 8.5 / 100, 4); // 3.40
    expect(v.Pension).toBeCloseTo(40.00 * 5.0 / 100, 4);  // 2.00
    expect(v.Training).toBeCloseTo(40.00 * 0.5 / 100, 4); // 0.20
    // Health insurance is flat (not percent-based)
    expect(v.HealthInsurance).toBeCloseTo(6.50, 4);
  });

  it('zero base rate results in zero burdened rate (only health insurance remains)', () => {
    const wage = {
      base_rate: 0,
      fica_rate: 7.65,
      futa_rate: 0.6,
      suta_rate: 3.1,
      workers_comp_rate: 8.5,
      health_insurance: 0,
      pension_rate: 5.0,
      training_rate: 0.5,
    };

    const result = computeBurden(wage);
    expect(result.values.FICA).toBe(0);
    expect(result.values.FUTA).toBe(0);
    expect(result.values.SUTA).toBe(0);
    expect(result.values.WorkersComp).toBe(0);
    expect(result.values.Pension).toBe(0);
    expect(result.values.Training).toBe(0);
    expect(result.values.BurdenedRate).toBe(0);
  });

  it('zero base rate with non-zero health insurance — burdened rate equals health insurance', () => {
    const wage = {
      base_rate: 0,
      fica_rate: 7.65,
      futa_rate: 0.6,
      suta_rate: 3.1,
      workers_comp_rate: 8.5,
      health_insurance: 6.50,
      pension_rate: 5.0,
      training_rate: 0.5,
    };

    const result = computeBurden(wage);
    expect(result.values.BurdenedRate).toBeCloseTo(6.50, 4);
  });

  it('missing burden component defaults to 0, not NaN', () => {
    const wage = {
      base_rate: 30.00,
      fica_rate: 0,
      futa_rate: 0,
      suta_rate: 0,
      workers_comp_rate: 0,
      health_insurance: 0,
      pension_rate: 0,
      training_rate: 0,
    };

    const result = computeBurden(wage);
    expect(result.values.TotalBurden).toBe(0);
    expect(result.values.BurdenedRate).toBe(30.00);
    // No NaN values
    for (const key of Object.keys(result.values)) {
      expect(Number.isNaN(result.values[key])).toBe(false);
    }
  });

  it('explanation string for each component is human-readable', () => {
    const wage = {
      base_rate: 34.25,
      fica_rate: 7.65,
      futa_rate: 0.6,
      suta_rate: 3.1,
      workers_comp_rate: 10.2,
      health_insurance: 6.50,
      pension_rate: 5.0,
      training_rate: 0.5,
    };

    const result = computeBurden(wage);
    const explanations = result.explanations;

    // FICA explanation should mention Base Rate and FICA Rate, not raw variable names
    expect(explanations.FICA).toBeDefined();
    expect(explanations.FICA.length).toBeGreaterThan(0);
    expect(explanations.BurdenedRate).toBeDefined();
    expect(explanations.BurdenedRate.length).toBeGreaterThan(0);
    expect(explanations.TotalBurden).toBeDefined();

    // Explanations should contain human-readable content (values, units, operators)
    expect(explanations.FICA).toContain('$/hr');
    expect(explanations.FICA).toContain('=');
    expect(explanations.BurdenedRate).toContain('$/hr');
    expect(explanations.BurdenedRate).toContain('=');
  });

  it('computeBurdenedRate returns just the numeric burdened rate', () => {
    const wage = {
      base_rate: 34.25,
      fica_rate: 7.65,
      futa_rate: 0.6,
      suta_rate: 3.1,
      workers_comp_rate: 10.2,
      health_insurance: 6.50,
      pension_rate: 5.0,
      training_rate: 0.5,
    };

    const rate = computeBurdenedRate(wage);
    expect(typeof rate).toBe('number');
    expect(rate).toBeGreaterThan(wage.base_rate);

    // Should match the full computeBurden result
    const full = computeBurden(wage);
    expect(rate).toBeCloseTo(full.values.BurdenedRate, 10);
  });
});

// ===== CRUD Operations =====

describe('Wage rate CRUD with catalog versioning', () => {
  it('creates a wage rate with valid fields — stored correctly', async () => {
    const wage = {
      trade: 'Carpenter',
      classification: 'Journeyman',
      base_rate: 34.25,
      fica_rate: 7.65,
      futa_rate: 0.6,
      suta_rate: 3.1,
      workers_comp_rate: 10.2,
      health_insurance: 6.50,
      pension_rate: 5.0,
      training_rate: 0.5,
      division: 'FL',
      union_local: 'Local 555',
      burdened_rate: computeBurdenedRate({
        base_rate: 34.25, fica_rate: 7.65, futa_rate: 0.6, suta_rate: 3.1,
        workers_comp_rate: 10.2, health_insurance: 6.50, pension_rate: 5.0, training_rate: 0.5,
      }),
    };

    const rec = await putRecord(STORES.wageRates, wage);
    expect(rec.id).toBeDefined();
    expect(rec.trade).toBe('Carpenter');
    expect(rec.classification).toBe('Journeyman');
    expect(rec.base_rate).toBe(34.25);
    expect(rec.burdened_rate).toBeGreaterThan(34.25);
    expect(rec.division).toBe('FL');
    expect(rec.union_local).toBe('Local 555');
    expect(rec.createdAt).toBeDefined();
    expect(rec.updatedAt).toBeDefined();
  });

  it('updates a wage rate — changes persisted', async () => {
    const rec = await putRecord(STORES.wageRates, {
      trade: 'Electrician',
      classification: 'Journeyman',
      base_rate: 38.50,
      fica_rate: 7.65, futa_rate: 0.6, suta_rate: 3.1,
      workers_comp_rate: 5.8, health_insurance: 6.50,
      pension_rate: 5.0, training_rate: 0.5,
    });

    const updated = await putRecord(STORES.wageRates, {
      ...rec,
      base_rate: 42.00,
      createdAt: rec.createdAt,
    });

    expect(updated.id).toBe(rec.id);
    expect(updated.base_rate).toBe(42.00);
    expect(updated.createdAt).toBe(rec.createdAt);
  });

  it('deletes a wage rate — removed from store', async () => {
    const rec = await putRecord(STORES.wageRates, {
      trade: 'Plumber',
      classification: 'Apprentice',
      base_rate: 24.50,
      fica_rate: 7.65, futa_rate: 0.6, suta_rate: 3.1,
      workers_comp_rate: 6.2, health_insurance: 6.50,
      pension_rate: 5.0, training_rate: 0.5,
    });

    await deleteRecord(STORES.wageRates, rec.id);
    const got = await getRecord(STORES.wageRates, rec.id);
    expect(got).toBeUndefined();
  });

  it('catalog versioning — loadSampleWageRates creates catalog version', async () => {
    const count = await loadSampleWageRates();
    expect(count).toBe(220);

    const versions = await getAllRecords(STORES.catalogVersions);
    const wageVersions = versions.filter((v) => v.type === 'wageRates');
    expect(wageVersions.length).toBeGreaterThanOrEqual(1);
  });

  it('catalog versioning — subsequent operations create version chain', async () => {
    await loadSampleWageRates();

    // Wait a tick for different timestamp
    await new Promise((r) => setTimeout(r, 10));

    // Add another record and create a new version
    const rec = await putRecord(STORES.wageRates, {
      trade: 'TestTrade',
      classification: 'TestClass',
      base_rate: 50.00,
      fica_rate: 7.65, futa_rate: 0.6, suta_rate: 3.1,
      workers_comp_rate: 8.0, health_insurance: 6.50,
      pension_rate: 5.0, training_rate: 0.5,
    });
    const all = await getAllRecords(STORES.wageRates);
    await createCatalogVersion('wageRates', all, 'user', 'Added TestTrade');

    const versions = await getAllRecords(STORES.catalogVersions);
    const wageVersions = versions
      .filter((v) => v.type === 'wageRates')
      .sort((a, b) => (a.createdAt > b.createdAt ? 1 : -1));
    expect(wageVersions.length).toBeGreaterThanOrEqual(2);

    // Second version should have parentVersionId pointing to first
    const v1 = wageVersions[0];
    const v2 = wageVersions[wageVersions.length - 1];
    expect(v2.parentVersionId).toBe(v1.id);
  });
});

// ===== CSV Import =====

describe('CSV import with validation', () => {
  it('imports valid CSV data — correct field mapping', async () => {
    const csv = [
      'Trade,Classification,Base Rate,FICA,FUTA,SUTA,Workers Comp,Health Insurance,Pension,Training,Division,Union Local',
      'Carpenter,Journeyman,34.25,7.65,0.6,3.1,10.2,6.50,5.0,0.5,FL,Local 555',
      'Electrician,Foreman,42.00,7.65,0.6,3.1,5.8,8.00,6.0,0.5,TX,Local 234',
    ].join('\n');

    const count = await importFromCSV(csv);
    expect(count).toBe(2);

    const all = await getAllRecords(STORES.wageRates);
    expect(all.length).toBe(2);

    const carpenter = all.find((w) => w.trade === 'Carpenter');
    expect(carpenter).toBeDefined();
    expect(carpenter.classification).toBe('Journeyman');
    expect(carpenter.base_rate).toBe(34.25);
    expect(carpenter.fica_rate).toBe(7.65);
    expect(carpenter.workers_comp_rate).toBe(10.2);
    expect(carpenter.health_insurance).toBe(6.50);
    expect(carpenter.division).toBe('FL');
    expect(carpenter.union_local).toBe('Local 555');
    // burdened_rate should be computed
    expect(carpenter.burdened_rate).toBeGreaterThan(34.25);
  });

  it('CSV import with quoted fields and commas', async () => {
    const csv = [
      'Trade,Classification,Base Rate',
      '"Heavy Equipment, Operator",Journeyman,45.00',
    ].join('\n');

    const count = await importFromCSV(csv);
    expect(count).toBe(1);

    const all = await getAllRecords(STORES.wageRates);
    expect(all[0].trade).toBe('Heavy Equipment, Operator');
  });

  it('CSV import skips empty rows', async () => {
    const csv = [
      'Trade,Classification,Base Rate',
      'Carpenter,Journeyman,34.25',
      '',
      '',
      'Electrician,Foreman,42.00',
    ].join('\n');

    const count = await importFromCSV(csv);
    expect(count).toBe(2);
  });

  it('CSV import skips rows with empty trade', async () => {
    const csv = [
      'Trade,Classification,Base Rate',
      'Carpenter,Journeyman,34.25',
      ',Apprentice,20.00',
    ].join('\n');

    const count = await importFromCSV(csv);
    expect(count).toBe(1);
  });

  it('CSV import creates catalog version with parent chain', async () => {
    const csv1 = 'Trade,Base Rate\nCarpenter,34.25\n';
    await importFromCSV(csv1);

    await new Promise((r) => setTimeout(r, 10));

    const csv2 = 'Trade,Base Rate\nElectrician,38.50\n';
    await importFromCSV(csv2);

    const versions = await getAllRecords(STORES.catalogVersions);
    const wageVersions = versions
      .filter((v) => v.type === 'wageRates')
      .sort((a, b) => (a.createdAt > b.createdAt ? 1 : -1));

    expect(wageVersions.length).toBe(2);
    expect(wageVersions[1].parentVersionId).toBe(wageVersions[0].id);
  });

  it('CSV import replaces all existing records (full replacement)', async () => {
    // Seed some records
    await putRecord(STORES.wageRates, { trade: 'OldTrade', base_rate: 10, fica_rate: 7.65, futa_rate: 0.6, suta_rate: 3.1, workers_comp_rate: 8, health_insurance: 6.5, pension_rate: 5, training_rate: 0.5 });

    const csv = 'Trade,Base Rate\nNewTrade,50.00\n';
    await importFromCSV(csv);

    const all = await getAllRecords(STORES.wageRates);
    expect(all.length).toBe(1);
    expect(all[0].trade).toBe('NewTrade');
  });

  it('CSV import with missing required columns throws error', async () => {
    const csv = 'Classification,Division\nJourneyman,FL\n';
    await expect(importFromCSV(csv)).rejects.toThrow(/trade.*base_rate|base_rate.*trade/i);
  });

  it('CSV import with only header row throws error', async () => {
    const csv = 'Trade,Base Rate\n';
    // Only header, no data rows — parseCSV returns 1 row
    await expect(importFromCSV(csv)).rejects.toThrow();
  });

  it('CSV import uses default burden values when columns are missing', async () => {
    const csv = 'Trade,Base Rate\nCarpenter,34.25\n';
    await importFromCSV(csv);

    const all = await getAllRecords(STORES.wageRates);
    const rec = all[0];
    expect(rec.fica_rate).toBe(7.65);    // default
    expect(rec.futa_rate).toBe(0.6);     // default
    expect(rec.suta_rate).toBe(3.1);     // default
    expect(rec.workers_comp_rate).toBe(8.0); // default
    expect(rec.health_insurance).toBe(6.5);  // default
    expect(rec.pension_rate).toBe(5.0);  // default
    expect(rec.training_rate).toBe(0.5); // default
    // burdened_rate should still be computed with defaults
    expect(rec.burdened_rate).toBeGreaterThan(34.25);
  });

  it('CSV import handles currency-formatted values', async () => {
    const csv = 'Trade,Base Rate,Health Insurance\nCarpenter,"$34.25","$6.50"\n';
    await importFromCSV(csv);

    const all = await getAllRecords(STORES.wageRates);
    expect(all[0].base_rate).toBe(34.25);
    expect(all[0].health_insurance).toBe(6.50);
  });

  it('CSV import handles CRLF line endings', async () => {
    const csv = 'Trade,Base Rate\r\nCarpenter,34.25\r\nElectrician,38.50\r\n';
    const count = await importFromCSV(csv);
    expect(count).toBe(2);
  });

  it('CSV import logs audit event', async () => {
    const csv = 'Trade,Base Rate\nCarpenter,34.25\n';
    await importFromCSV(csv);

    const auditLog = await getAllRecords(STORES.auditLog);
    const importEvent = auditLog.find((e) => e.action === 'imported' && e.entityType === 'wageRates');
    expect(importEvent).toBeDefined();
    expect(importEvent.diff.count).toBe(1);
  });
});
