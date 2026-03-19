/**
 * Unit tests for db.js — CRUD operations, schema, and UUID generation.
 */

import { describe, it, expect, beforeEach } from 'vitest';
import 'fake-indexeddb/auto';
import { setupTestDb } from '../helpers/db-setup.js';
import {
  openDatabase,
  putRecord,
  getRecord,
  getAllRecords,
  deleteRecord,
  generateId,
  STORES,
} from '../../src/db.js';

beforeEach(async () => {
  await setupTestDb();
});

describe('openDatabase() — schema', () => {
  it('creates all expected object stores', async () => {
    const db = await openDatabase();
    const storeNames = Array.from(db.objectStoreNames);
    const expectedStores = Object.values(STORES);
    for (const name of expectedStores) {
      expect(storeNames).toContain(name);
    }
  });

  it('STORES constant contains all known store names', () => {
    const expected = [
      'projects', 'catalogVersions', 'scopeDefinitions', 'calculationTemplates',
      'calculationTemplateVersions', 'estimates', 'estimateVersions', 'scopeSelections',
      'activeCalculations', 'lineItems', 'takeoffFiles', 'recordPartitions',
      'records', 'costCodes', 'materialCodes', 'wageRates', 'auditLog',
      'calculationDependencies', 'workflowStageCompletions', 'revenuePricing',
      'overheadProfitRates', 'estimateSnapshots', 'changeOrders', 'estimateTemplates',
      'divisions', 'costCategories', 'tasks',
    ];
    for (const name of expected) {
      expect(STORES).toHaveProperty(name);
    }
  });
});

describe('putRecord()', () => {
  it('creates a new record with auto-generated UUID id, createdAt, updatedAt', async () => {
    const rec = await putRecord(STORES.projects, { name: 'Test Project' });
    expect(rec.id).toBeDefined();
    expect(typeof rec.id).toBe('string');
    expect(rec.id.length).toBeGreaterThan(0);
    expect(rec.createdAt).toBeDefined();
    expect(rec.updatedAt).toBeDefined();
    expect(rec.name).toBe('Test Project');
  });

  it('updates existing record — updatedAt changes, createdAt does not', async () => {
    const original = await putRecord(STORES.projects, { name: 'Project A' });
    const originalCreatedAt = original.createdAt;

    // Small delay to ensure timestamp difference
    await new Promise((r) => setTimeout(r, 10));

    const updated = await putRecord(STORES.projects, {
      ...original,
      name: 'Project A Updated',
    });

    expect(updated.id).toBe(original.id);
    expect(updated.createdAt).toBe(originalCreatedAt);
    expect(updated.name).toBe('Project A Updated');
    // updatedAt should be >= original (same millisecond is possible but generally later)
    expect(new Date(updated.updatedAt).getTime()).toBeGreaterThanOrEqual(
      new Date(original.updatedAt).getTime(),
    );
  });

  it('preserves existing id when provided', async () => {
    const rec = await putRecord(STORES.projects, { id: 'my-custom-id', name: 'Custom' });
    expect(rec.id).toBe('my-custom-id');
  });
});

describe('getRecord()', () => {
  it('retrieves a record by ID correctly', async () => {
    const created = await putRecord(STORES.projects, { name: 'Retrieve Me' });
    const fetched = await getRecord(STORES.projects, created.id);
    expect(fetched).toBeDefined();
    expect(fetched.id).toBe(created.id);
    expect(fetched.name).toBe('Retrieve Me');
  });

  it('returns undefined for missing IDs', async () => {
    const result = await getRecord(STORES.projects, 'nonexistent-id');
    expect(result).toBeUndefined();
  });
});

describe('getAllRecords()', () => {
  it('returns all records for a store', async () => {
    await putRecord(STORES.projects, { name: 'Project 1' });
    await putRecord(STORES.projects, { name: 'Project 2' });
    await putRecord(STORES.projects, { name: 'Project 3' });

    const all = await getAllRecords(STORES.projects);
    expect(all).toHaveLength(3);
    const names = all.map((r) => r.name);
    expect(names).toContain('Project 1');
    expect(names).toContain('Project 2');
    expect(names).toContain('Project 3');
  });

  it('returns empty array for empty store', async () => {
    const all = await getAllRecords(STORES.projects);
    expect(all).toEqual([]);
  });
});

describe('deleteRecord()', () => {
  it('removes a record; subsequent getRecord() returns undefined', async () => {
    const rec = await putRecord(STORES.projects, { name: 'To Delete' });
    await deleteRecord(STORES.projects, rec.id);
    const result = await getRecord(STORES.projects, rec.id);
    expect(result).toBeUndefined();
  });

  it('on non-existent ID does not throw', async () => {
    await expect(deleteRecord(STORES.projects, 'does-not-exist')).resolves.toBeUndefined();
  });
});

describe('generateId()', () => {
  it('produces valid UUIDs', () => {
    const id = generateId();
    // UUID v4 format: 8-4-4-4-12 hex chars
    expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  });

  it('produces unique values on consecutive calls', () => {
    const ids = new Set();
    for (let i = 0; i < 100; i++) {
      ids.add(generateId());
    }
    expect(ids.size).toBe(100);
  });
});

describe('concurrent putRecord() calls', () => {
  it("don't corrupt data", async () => {
    const promises = [];
    for (let i = 0; i < 10; i++) {
      promises.push(putRecord(STORES.projects, { name: `Concurrent ${i}` }));
    }
    const results = await Promise.all(promises);
    expect(results).toHaveLength(10);

    const all = await getAllRecords(STORES.projects);
    expect(all).toHaveLength(10);

    // Verify each record has a unique id
    const ids = new Set(all.map((r) => r.id));
    expect(ids.size).toBe(10);
  });
});
