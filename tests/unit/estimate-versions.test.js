/**
 * Unit tests for estimate-versions.js
 * Tests estimate versioning, snapshot creation, immutability, and version management.
 */

import { describe, it, expect, beforeEach, vi } from 'vitest';
import { setupTestDb } from '../helpers/db-setup.js';
import { STORES, putRecord, getRecord, getAllRecords } from '../../src/db.js';

// Mock version-diff.js and catalog-upgrade.js to avoid pulling in their deps
vi.mock('../../src/version-diff.js', () => ({
  recomputeVersion: vi.fn(),
  diffVersions: vi.fn(),
  renderRecomputeResult: vi.fn(),
  renderDiffResult: vi.fn(),
}));

vi.mock('../../src/catalog-upgrade.js', () => ({
  hasAvailableUpgrades: vi.fn().mockResolvedValue(false),
}));

vi.mock('../../src/estimate-templates.js', () => ({
  createEstimateTemplate: vi.fn(),
}));

const {
  createEstimateVersion,
  captureEstimateState,
  getProjectVersions,
  getWorkingVersion,
  computeSnapshotSummary,
  formatTimestamp,
} = await import('../../src/estimate-versions.js');

describe('estimate-versions', () => {
  let projectId;

  beforeEach(async () => {
    await setupTestDb();

    // Create a project
    const project = await putRecord(STORES.projects, {
      name: 'Test Project',
      estimator: 'Jane Doe',
      pinned_catalog_versions: {
        costCodes: 'cc-v1',
        materialCodes: 'mc-v1',
        wageRates: 'wr-v1',
      },
    });
    projectId = project.id;

    // Create initial draft version (v0.1) — simulates what createProject does
    await putRecord(STORES.estimateVersions, {
      projectId,
      version: '0.1',
      status: 'draft',
      name: 'Working Draft',
      isWorking: true,
    });
  });

  // ===== captureEstimateState =====

  describe('captureEstimateState', () => {
    it('captures complete state snapshot with all data types', async () => {
      // Seed scope selection
      const sel = await putRecord(STORES.scopeSelections, {
        projectId,
        scopeDefinitionId: 'sd-1',
        active: true,
      });

      // Seed active calculation linked to scope selection
      await putRecord(STORES.activeCalculations, {
        scopeSelectionId: sel.id,
        templateId: 'tmpl-1',
        inputValues: { qty: 10 },
      });

      // Seed line item linked to scope selection
      await putRecord(STORES.lineItems, {
        scopeSelectionId: sel.id,
        item_name: 'Concrete',
        extended_amount: 5000,
      });

      // Seed calc template
      await putRecord(STORES.calculationTemplates, {
        id: 'tmpl-1',
        name: 'Material Calc',
        formulas: [],
      });

      // Seed overhead/profit rates
      await putRecord(STORES.overheadProfitRates, {
        projectId,
        overhead_rate: 10,
        profit_rate: 8,
      });

      // Seed revenue pricing
      await putRecord(STORES.revenuePricing, {
        projectId,
        scopeId: sel.id,
        proposed_price: 7000,
      });

      // Seed workflow completions
      await putRecord(STORES.workflowStageCompletions, {
        projectId,
        stageCode: 'scope-definition',
        is_completed: true,
      });

      const state = await captureEstimateState(projectId);

      expect(state.scopeSelections).toHaveLength(1);
      expect(state.scopeSelections[0].scopeDefinitionId).toBe('sd-1');
      expect(state.activeCalculations).toHaveLength(1);
      expect(state.lineItems).toHaveLength(1);
      expect(state.lineItems[0].item_name).toBe('Concrete');
      expect(state.pinnedCatalogVersions).toEqual({
        costCodes: 'cc-v1',
        materialCodes: 'mc-v1',
        wageRates: 'wr-v1',
      });
      expect(state.calculationTemplates).toHaveLength(1);
      expect(state.overheadProfitRates).toHaveLength(1);
      expect(state.revenuePricing).toHaveLength(1);
      expect(state.workflowCompletions).toHaveLength(1);
    });

    it('filters data to only include project-specific records', async () => {
      // Create another project's data
      const otherProject = await putRecord(STORES.projects, { name: 'Other' });
      await putRecord(STORES.scopeSelections, {
        projectId: otherProject.id,
        scopeDefinitionId: 'sd-other',
        active: true,
      });
      await putRecord(STORES.overheadProfitRates, {
        projectId: otherProject.id,
        overhead_rate: 20,
      });

      // Create this project's data
      await putRecord(STORES.scopeSelections, {
        projectId,
        scopeDefinitionId: 'sd-mine',
        active: true,
      });

      const state = await captureEstimateState(projectId);
      expect(state.scopeSelections).toHaveLength(1);
      expect(state.scopeSelections[0].scopeDefinitionId).toBe('sd-mine');
      expect(state.overheadProfitRates).toHaveLength(0);
    });

    it('returns empty arrays when no data exists', async () => {
      const state = await captureEstimateState(projectId);
      expect(state.scopeSelections).toEqual([]);
      expect(state.activeCalculations).toEqual([]);
      expect(state.lineItems).toEqual([]);
      expect(state.calculationTemplates).toEqual([]);
      expect(state.overheadProfitRates).toEqual([]);
      expect(state.revenuePricing).toEqual([]);
      expect(state.workflowCompletions).toEqual([]);
    });
  });

  // ===== createEstimateVersion =====

  describe('createEstimateVersion', () => {
    it('creates a version with correct metadata', async () => {
      const version = await createEstimateVersion(
        projectId,
        'Original Bid',
        'Jane Doe',
        'Initial estimate submission',
      );

      expect(version.projectId).toBe(projectId);
      expect(version.name).toBe('Original Bid');
      expect(version.author).toBe('Jane Doe');
      expect(version.summary).toBe('Initial estimate submission');
      expect(version.status).toBe('final');
      expect(version.isWorking).toBe(false);
      expect(version.version).toBe('1.0');
      expect(version.snapshotId).toBeTruthy();
      expect(version.createdAt).toBeTruthy();
    });

    it('captures complete state snapshot', async () => {
      // Seed some data
      const sel = await putRecord(STORES.scopeSelections, {
        projectId,
        scopeDefinitionId: 'sd-1',
        active: true,
      });
      await putRecord(STORES.lineItems, {
        scopeSelectionId: sel.id,
        item_name: 'Rebar',
        extended_amount: 3000,
      });

      const version = await createEstimateVersion(projectId, 'V1', 'Author', 'Summary');

      // Retrieve the snapshot
      const snapshot = await getRecord(STORES.estimateSnapshots, version.snapshotId);
      expect(snapshot).toBeTruthy();
      expect(snapshot.data.scopeSelections).toHaveLength(1);
      expect(snapshot.data.lineItems).toHaveLength(1);
      expect(snapshot.data.lineItems[0].item_name).toBe('Rebar');
      expect(snapshot.data.pinnedCatalogVersions).toEqual({
        costCodes: 'cc-v1',
        materialCodes: 'mc-v1',
        wageRates: 'wr-v1',
      });
    });

    it('previous version data unchanged after creation', async () => {
      // Create first version
      const sel = await putRecord(STORES.scopeSelections, {
        projectId,
        scopeDefinitionId: 'sd-1',
        active: true,
      });
      await putRecord(STORES.lineItems, {
        scopeSelectionId: sel.id,
        item_name: 'Steel',
        extended_amount: 2000,
      });

      const v1 = await createEstimateVersion(projectId, 'V1', 'Author', 'First version');

      // Modify data
      await putRecord(STORES.lineItems, {
        scopeSelectionId: sel.id,
        item_name: 'Additional Steel',
        extended_amount: 5000,
      });

      // Create second version
      const v2 = await createEstimateVersion(projectId, 'V2', 'Author', 'Second version');

      // V1 snapshot should be unchanged
      const snap1 = await getRecord(STORES.estimateSnapshots, v1.snapshotId);
      expect(snap1.data.lineItems).toHaveLength(1);
      expect(snap1.data.lineItems[0].item_name).toBe('Steel');

      // V2 snapshot should have both items
      const snap2 = await getRecord(STORES.estimateSnapshots, v2.snapshotId);
      expect(snap2.data.lineItems).toHaveLength(2);
    });

    it('pins current catalog versions and template versions', async () => {
      const sel = await putRecord(STORES.scopeSelections, {
        projectId,
        scopeDefinitionId: 'sd-1',
        active: true,
      });
      const tmpl = await putRecord(STORES.calculationTemplates, {
        name: 'Test Template',
        formulas: [{ name: 'qty', expression: '10' }],
      });
      await putRecord(STORES.activeCalculations, {
        scopeSelectionId: sel.id,
        templateId: tmpl.id,
      });

      const version = await createEstimateVersion(projectId, 'V1', 'Author', 'Summary');
      const snapshot = await getRecord(STORES.estimateSnapshots, version.snapshotId);

      // Catalog versions pinned
      expect(snapshot.data.pinnedCatalogVersions.costCodes).toBe('cc-v1');
      expect(snapshot.data.pinnedCatalogVersions.materialCodes).toBe('mc-v1');
      expect(snapshot.data.pinnedCatalogVersions.wageRates).toBe('wr-v1');

      // Template versions captured
      expect(snapshot.data.calculationTemplates).toHaveLength(1);
      expect(snapshot.data.calculationTemplates[0].name).toBe('Test Template');
    });

    it('increments version number correctly', async () => {
      const v1 = await createEstimateVersion(projectId, 'V1', 'A', 'S');
      expect(v1.version).toBe('1.0');

      const v2 = await createEstimateVersion(projectId, 'V2', 'A', 'S');
      expect(v2.version).toBe('2.0');

      const v3 = await createEstimateVersion(projectId, 'V3', 'A', 'S');
      expect(v3.version).toBe('3.0');
    });

    it('links to parent version via parentVersionId', async () => {
      const v1 = await createEstimateVersion(projectId, 'V1', 'A', 'S');

      // v1's parent should be an existing version (the draft)
      expect(v1.parentVersionId).toBeTruthy();

      // Verify the parent exists
      const parent = await getRecord(STORES.estimateVersions, v1.parentVersionId);
      expect(parent).toBeTruthy();
      expect(parent.projectId).toBe(projectId);

      const v2 = await createEstimateVersion(projectId, 'V2', 'A', 'S');
      // v2's parent is one of the existing versions (most recent by createdAt)
      expect(v2.parentVersionId).toBeTruthy();
      const parent2 = await getRecord(STORES.estimateVersions, v2.parentVersionId);
      expect(parent2).toBeTruthy();
      expect(parent2.projectId).toBe(projectId);
    });

    it('logs audit event', async () => {
      const version = await createEstimateVersion(projectId, 'Bid V1', 'Jane', 'Initial bid');

      const events = await getAllRecords(STORES.auditLog);
      const versionEvent = events.find(
        (e) => e.action === 'version_created' && e.entityId === version.id,
      );
      expect(versionEvent).toBeTruthy();
      expect(versionEvent.diff.versionName).toBe('Bid V1');
      expect(versionEvent.diff.version).toBe('1.0');
      expect(versionEvent.diff.summary).toBe('Initial bid');
    });

    it('marks new version as non-working (final)', async () => {
      const version = await createEstimateVersion(projectId, 'V1', 'A', 'S');

      expect(version.isWorking).toBe(false);
      expect(version.status).toBe('final');

      // The new version should not be the working version
      const allVersions = await getAllRecords(STORES.estimateVersions);
      const projectVersions = allVersions.filter((v) => v.projectId === projectId);
      const finalVersions = projectVersions.filter((v) => v.status === 'final');
      expect(finalVersions).toHaveLength(1);
      expect(finalVersions[0].id).toBe(version.id);
    });
  });

  // ===== Working version vs historical version =====

  describe('working version editability', () => {
    it('working version can be modified — inputs editable', async () => {
      const working = await getWorkingVersion(projectId);
      expect(working).toBeTruthy();
      expect(working.isWorking || working.status === 'draft').toBe(true);

      // Simulate editing: add data to the project
      const sel = await putRecord(STORES.scopeSelections, {
        projectId,
        scopeDefinitionId: 'sd-1',
        active: true,
      });
      expect(sel.id).toBeTruthy();

      // Can add line items
      const li = await putRecord(STORES.lineItems, {
        scopeSelectionId: sel.id,
        item_name: 'New Item',
        extended_amount: 1000,
      });
      expect(li.id).toBeTruthy();

      // Data persists
      const retrieved = await getRecord(STORES.lineItems, li.id);
      expect(retrieved.item_name).toBe('New Item');
    });

    it('historical version snapshot is read-only — data is immutable', async () => {
      // Seed data and create version
      const sel = await putRecord(STORES.scopeSelections, {
        projectId,
        scopeDefinitionId: 'sd-1',
        active: true,
      });
      await putRecord(STORES.lineItems, {
        scopeSelectionId: sel.id,
        item_name: 'Original',
        extended_amount: 1000,
      });

      const version = await createEstimateVersion(projectId, 'V1', 'Author', 'Snapshot');
      const snapshot = await getRecord(STORES.estimateSnapshots, version.snapshotId);

      // The snapshot data object is a plain JS object — it's immutable by convention
      // (the version is marked as 'final', not 'draft')
      expect(version.status).toBe('final');
      expect(version.isWorking).toBe(false);

      // Snapshot data reflects the state at time of creation
      const originalData = JSON.parse(JSON.stringify(snapshot.data));

      // Modify live data
      await putRecord(STORES.lineItems, {
        scopeSelectionId: sel.id,
        item_name: 'Added Later',
        extended_amount: 9999,
      });

      // Re-read snapshot — unchanged
      const snapshotAfter = await getRecord(STORES.estimateSnapshots, version.snapshotId);
      expect(snapshotAfter.data.lineItems).toEqual(originalData.lineItems);
      expect(snapshotAfter.data.lineItems).toHaveLength(1);
      expect(snapshotAfter.data.lineItems[0].item_name).toBe('Original');
    });
  });

  // ===== getProjectVersions =====

  describe('getProjectVersions', () => {
    it('returns all versions for project sorted by creation date', async () => {
      // Initial draft already exists
      await createEstimateVersion(projectId, 'V1', 'A', 'S');
      await createEstimateVersion(projectId, 'V2', 'A', 'S');

      const versions = await getProjectVersions(projectId);
      expect(versions.length).toBeGreaterThanOrEqual(3); // draft + v1 + v2

      // Should contain all created versions
      const versionNumbers = versions.map((v) => v.version);
      expect(versionNumbers).toContain('0.1');
      expect(versionNumbers).toContain('1.0');
      expect(versionNumbers).toContain('2.0');

      // Sorted by createdAt descending — verify timestamps are non-increasing
      for (let i = 1; i < versions.length; i++) {
        expect(versions[i - 1].createdAt >= versions[i].createdAt).toBe(true);
      }
    });

    it('filters by project — other project versions excluded', async () => {
      const otherProject = await putRecord(STORES.projects, { name: 'Other' });
      await putRecord(STORES.estimateVersions, {
        projectId: otherProject.id,
        version: '0.1',
        status: 'draft',
        isWorking: true,
      });

      const versions = await getProjectVersions(projectId);
      expect(versions.every((v) => v.projectId === projectId)).toBe(true);
    });

    it('returns empty array for unknown project', async () => {
      const versions = await getProjectVersions('nonexistent-id');
      expect(versions).toEqual([]);
    });
  });

  // ===== getWorkingVersion =====

  describe('getWorkingVersion', () => {
    it('returns the working version', async () => {
      const working = await getWorkingVersion(projectId);
      expect(working).toBeTruthy();
      expect(working.isWorking).toBe(true);
      expect(working.version).toBe('0.1');
    });

    it('falls back to draft status if no isWorking flag', async () => {
      // Clear isWorking from the draft
      const all = await getAllRecords(STORES.estimateVersions);
      const draft = all.find((v) => v.projectId === projectId && v.isWorking);
      if (draft) {
        await putRecord(STORES.estimateVersions, { ...draft, isWorking: false });
      }

      const working = await getWorkingVersion(projectId);
      expect(working).toBeTruthy();
      expect(working.status).toBe('draft');
    });

    it('returns null for project with no versions', async () => {
      const working = await getWorkingVersion('nonexistent-id');
      expect(working).toBeNull();
    });
  });

  // ===== Version metadata =====

  describe('version metadata', () => {
    it('name, author, timestamp are correct', async () => {
      const before = new Date().toISOString();
      const version = await createEstimateVersion(
        projectId,
        'Budget Revision',
        'John Smith',
        'Updated pricing',
      );
      const after = new Date().toISOString();

      expect(version.name).toBe('Budget Revision');
      expect(version.author).toBe('John Smith');
      expect(version.createdAt).toBeTruthy();
      expect(version.createdAt >= before).toBe(true);
      expect(version.createdAt <= after).toBe(true);
    });
  });

  // ===== computeSnapshotSummary =====

  describe('computeSnapshotSummary', () => {
    it('formats summary with counts', () => {
      const data = {
        scopeSelections: [{ active: true }, { active: true }, { active: false }],
        activeCalculations: [{ id: 1 }, { id: 2 }],
        lineItems: [{ id: 1 }, { id: 2 }, { id: 3 }],
      };
      expect(computeSnapshotSummary(data)).toBe('2 scopes, 2 calculations, 3 line items');
    });

    it('handles empty/missing data', () => {
      expect(computeSnapshotSummary({})).toBe('0 scopes, 0 calculations, 0 line items');
    });
  });

  // ===== formatTimestamp =====

  describe('formatTimestamp', () => {
    it('formats valid date string', () => {
      const result = formatTimestamp('2025-06-15T10:30:00.000Z');
      expect(result).toBeTruthy();
      expect(result.length).toBeGreaterThan(0);
      // Should contain the year
      expect(result).toContain('2025');
    });

    it('returns empty string for empty input', () => {
      expect(formatTimestamp('')).toBe('');
    });

    it('returns raw string for invalid date', () => {
      expect(formatTimestamp('not-a-date')).toBe('not-a-date');
    });
  });
});
