/**
 * Unit tests for db.js — catalog versioning, recalculation flags,
 * content-addressed line items, and audit log.
 */

import { describe, it, expect, beforeEach } from 'vitest';
import 'fake-indexeddb/auto';
import { setupTestDb } from '../helpers/db-setup.js';
import {
  createCatalogVersion,
  markNeedsRecalculation,
  clearRecalculation,
  getEntitiesNeedingRecalculation,
  computeLineItemHash,
  putLineItem,
  logAuditEvent,
  putRecord,
  getRecord,
  getAllRecords,
  STORES,
} from '../../src/db.js';

beforeEach(async () => {
  await setupTestDb();
});

// ===== Catalog Versioning =====

describe('createCatalogVersion()', () => {
  it('creates immutable snapshot with correct fields', async () => {
    const data = [{ code: '01-100', description: 'General Requirements' }];
    const version = await createCatalogVersion('costCodes', data, 'testUser', 'Initial import');

    expect(version.id).toBeDefined();
    expect(version.type).toBe('costCodes');
    expect(version.data).toEqual(data);
    expect(version.author).toBe('testUser');
    expect(version.summary).toBe('Initial import');
    expect(version.parentVersionId).toBeNull();
    expect(version.createdAt).toBeDefined();
  });

  it('chains — v2 parentVersionId equals v1 ID', async () => {
    const v1 = await createCatalogVersion('costCodes', [{ code: '01' }], 'user', 'v1');
    const v2 = await createCatalogVersion('costCodes', [{ code: '01' }, { code: '02' }], 'user', 'v2');

    expect(v2.parentVersionId).toBe(v1.id);
  });

  it('maintains separate chains per catalog type', async () => {
    const ccV1 = await createCatalogVersion('costCodes', [], 'user', 'cc v1');
    const mcV1 = await createCatalogVersion('materialCodes', [], 'user', 'mc v1');
    const ccV2 = await createCatalogVersion('costCodes', [{ code: '01' }], 'user', 'cc v2');

    // costCodes v2 should chain to costCodes v1, not materialCodes v1
    expect(ccV2.parentVersionId).toBe(ccV1.id);
    // materialCodes v1 has no parent
    expect(mcV1.parentVersionId).toBeNull();
  });

  it('three-level chain links correctly', async () => {
    const v1 = await createCatalogVersion('wageRates', [], 'user', 'v1');
    const v2 = await createCatalogVersion('wageRates', [{ rate: 25 }], 'user', 'v2');
    const v3 = await createCatalogVersion('wageRates', [{ rate: 30 }], 'user', 'v3');

    expect(v1.parentVersionId).toBeNull();
    expect(v2.parentVersionId).toBe(v1.id);
    expect(v3.parentVersionId).toBe(v2.id);
  });
});

// ===== Recalculation Flags =====

describe('markNeedsRecalculation()', () => {
  it('sets needsRecalculation flag on entity', async () => {
    const rec = await putRecord(STORES.activeCalculations, { name: 'Calc A' });
    await markNeedsRecalculation(STORES.activeCalculations, rec.id);

    const updated = await getRecord(STORES.activeCalculations, rec.id);
    expect(updated.needsRecalculation).toBe(true);
  });

  it('throws for non-existent record', async () => {
    await expect(
      markNeedsRecalculation(STORES.activeCalculations, 'nonexistent'),
    ).rejects.toThrow('Record not found');
  });
});

describe('getEntitiesNeedingRecalculation()', () => {
  it('returns only flagged entities', async () => {
    const a = await putRecord(STORES.activeCalculations, { name: 'A' });
    const b = await putRecord(STORES.activeCalculations, { name: 'B' });
    await putRecord(STORES.activeCalculations, { name: 'C' });

    await markNeedsRecalculation(STORES.activeCalculations, a.id);
    await markNeedsRecalculation(STORES.activeCalculations, b.id);

    const flagged = await getEntitiesNeedingRecalculation(STORES.activeCalculations);
    expect(flagged).toHaveLength(2);
    const names = flagged.map((r) => r.name);
    expect(names).toContain('A');
    expect(names).toContain('B');
  });

  it('returns empty array when nothing needs recalculation', async () => {
    await putRecord(STORES.activeCalculations, { name: 'A' });
    const flagged = await getEntitiesNeedingRecalculation(STORES.activeCalculations);
    expect(flagged).toEqual([]);
  });
});

describe('clearRecalculation()', () => {
  it('clears the flag; entity no longer in flagged list', async () => {
    const rec = await putRecord(STORES.activeCalculations, { name: 'Calc' });
    await markNeedsRecalculation(STORES.activeCalculations, rec.id);

    // Verify it's flagged
    let flagged = await getEntitiesNeedingRecalculation(STORES.activeCalculations);
    expect(flagged).toHaveLength(1);

    // Clear and verify
    await clearRecalculation(STORES.activeCalculations, rec.id);
    flagged = await getEntitiesNeedingRecalculation(STORES.activeCalculations);
    expect(flagged).toHaveLength(0);

    const updated = await getRecord(STORES.activeCalculations, rec.id);
    expect(updated.needsRecalculation).toBe(false);
  });

  it('throws for non-existent record', async () => {
    await expect(
      clearRecalculation(STORES.activeCalculations, 'nonexistent'),
    ).rejects.toThrow('Record not found');
  });
});

// ===== Content-Addressed Line Items =====

describe('computeLineItemHash()', () => {
  it('produces identical hash for identical inputs', () => {
    const h1 = computeLineItemHash('s1', 'c1', 'MATERIAL', 'Drywall', 100);
    const h2 = computeLineItemHash('s1', 'c1', 'MATERIAL', 'Drywall', 100);
    expect(h1).toBe(h2);
  });

  it('produces different hash when scopeId changes', () => {
    const h1 = computeLineItemHash('s1', 'c1', 'MATERIAL', 'Drywall', 100);
    const h2 = computeLineItemHash('s2', 'c1', 'MATERIAL', 'Drywall', 100);
    expect(h1).not.toBe(h2);
  });

  it('produces different hash when calculationId changes', () => {
    const h1 = computeLineItemHash('s1', 'c1', 'MATERIAL', 'Drywall', 100);
    const h2 = computeLineItemHash('s1', 'c2', 'MATERIAL', 'Drywall', 100);
    expect(h1).not.toBe(h2);
  });

  it('produces different hash when category changes', () => {
    const h1 = computeLineItemHash('s1', 'c1', 'MATERIAL', 'Drywall', 100);
    const h2 = computeLineItemHash('s1', 'c1', 'LABOR', 'Drywall', 100);
    expect(h1).not.toBe(h2);
  });

  it('produces different hash when description changes', () => {
    const h1 = computeLineItemHash('s1', 'c1', 'MATERIAL', 'Drywall', 100);
    const h2 = computeLineItemHash('s1', 'c1', 'MATERIAL', 'Plywood', 100);
    expect(h1).not.toBe(h2);
  });

  it('produces different hash when amount changes', () => {
    const h1 = computeLineItemHash('s1', 'c1', 'MATERIAL', 'Drywall', 100);
    const h2 = computeLineItemHash('s1', 'c1', 'MATERIAL', 'Drywall', 200);
    expect(h1).not.toBe(h2);
  });

  it('returns an 8-character hex string', () => {
    const hash = computeLineItemHash('s1', 'c1', 'MAT', 'Item', 50);
    expect(hash).toMatch(/^[0-9a-f]{8}$/);
  });
});

describe('putLineItem()', () => {
  it('deduplicates — inserting identical line item returns existing record', async () => {
    const item = {
      scopeId: 's1',
      calculationId: 'c1',
      category: 'MATERIAL',
      description: 'Drywall Sheets',
      amount: 1500,
    };

    const first = await putLineItem(item);
    const second = await putLineItem({ ...item });

    expect(second.id).toBe(first.id);
    expect(second.hash).toBe(first.hash);

    // Only one record in the store
    const all = await getAllRecords(STORES.lineItems);
    expect(all).toHaveLength(1);
  });

  it('with different data creates new record', async () => {
    const item1 = {
      scopeId: 's1',
      calculationId: 'c1',
      category: 'MATERIAL',
      description: 'Drywall',
      amount: 1500,
    };
    const item2 = {
      scopeId: 's1',
      calculationId: 'c1',
      category: 'MATERIAL',
      description: 'Plywood',
      amount: 2000,
    };

    const first = await putLineItem(item1);
    const second = await putLineItem(item2);

    expect(second.id).not.toBe(first.id);
    expect(second.hash).not.toBe(first.hash);

    const all = await getAllRecords(STORES.lineItems);
    expect(all).toHaveLength(2);
  });

  it('stores hash on the record', async () => {
    const item = {
      scopeId: 's1',
      calculationId: 'c1',
      category: 'LABOR',
      description: 'Installation',
      amount: 800,
    };

    const result = await putLineItem(item);
    expect(result.hash).toBeDefined();
    expect(result.hash).toMatch(/^[0-9a-f]{8}$/);

    // Hash matches computed value
    const expectedHash = computeLineItemHash('s1', 'c1', 'LABOR', 'Installation', 800);
    expect(result.hash).toBe(expectedHash);
  });
});

// ===== Audit Log =====

describe('logAuditEvent()', () => {
  it('creates append-only record with correct fields', async () => {
    const entry = await logAuditEvent(
      'created',
      'projects',
      'proj-123',
      null,
      'testUser',
      { name: 'New Project' },
    );

    expect(entry.id).toBeDefined();
    expect(entry.action).toBe('created');
    expect(entry.entityType).toBe('projects');
    expect(entry.entityId).toBe('proj-123');
    expect(entry.versionId).toBeNull();
    expect(entry.userId).toBe('testUser');
    expect(entry.diff).toEqual({ name: 'New Project' });
    expect(entry.createdAt).toBeDefined();
  });

  it('creates multiple events — all persisted', async () => {
    await logAuditEvent('created', 'projects', 'p1', null, 'user', null);
    await logAuditEvent('updated', 'projects', 'p1', null, 'user', { name: 'changed' });
    await logAuditEvent('deleted', 'projects', 'p1', null, 'user', null);

    const all = await getAllRecords(STORES.auditLog);
    expect(all).toHaveLength(3);
    const actions = all.map((e) => e.action);
    expect(actions).toContain('created');
    expect(actions).toContain('updated');
    expect(actions).toContain('deleted');
  });

  it('records version id when provided', async () => {
    const entry = await logAuditEvent(
      'created',
      'estimateVersions',
      'ev-1',
      'ver-001',
      'user',
      null,
    );
    expect(entry.versionId).toBe('ver-001');
  });

  it('records structured diff with old and new values', async () => {
    const diff = {
      old: { overhead_rate: 10 },
      new: { overhead_rate: 15 },
    };
    const entry = await logAuditEvent('updated', 'overheadProfitRates', 'opr-1', null, 'user', diff);
    expect(entry.diff.old.overhead_rate).toBe(10);
    expect(entry.diff.new.overhead_rate).toBe(15);
  });
});
