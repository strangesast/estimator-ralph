/**
 * Unit tests for dashboard.js — cost aggregation, scope totals, percentages, recalculation status.
 */

import { describe, it, expect, beforeEach } from 'vitest';
import { setupTestDb } from '../helpers/db-setup.js';
import { loadDashboardData, normalizeCostCategory } from '../../src/dashboard.js';
import { STORES, putRecord } from '../../src/db.js';

beforeEach(async () => {
  await setupTestDb();
});

// ===== normalizeCostCategory =====

describe('normalizeCostCategory', () => {
  it('normalizes "material" to "Material"', () => {
    expect(normalizeCostCategory('material')).toBe('Material');
    expect(normalizeCostCategory('Material')).toBe('Material');
    expect(normalizeCostCategory('MATERIAL')).toBe('Material');
  });

  it('normalizes "labor" to "Labor"', () => {
    expect(normalizeCostCategory('labor')).toBe('Labor');
    expect(normalizeCostCategory('Labor')).toBe('Labor');
  });

  it('normalizes "equipment" to "Equipment"', () => {
    expect(normalizeCostCategory('equipment')).toBe('Equipment');
    expect(normalizeCostCategory('Equipment')).toBe('Equipment');
  });

  it('normalizes "subcontractor" and "sub" to "Subcontractor"', () => {
    expect(normalizeCostCategory('subcontractor')).toBe('Subcontractor');
    expect(normalizeCostCategory('sub')).toBe('Subcontractor');
    expect(normalizeCostCategory('Subcontractor')).toBe('Subcontractor');
  });

  it('normalizes "travel" to "Travel"', () => {
    expect(normalizeCostCategory('travel')).toBe('Travel');
  });

  it('normalizes "overhead" and "oh" to "Overhead"', () => {
    expect(normalizeCostCategory('overhead')).toBe('Overhead');
    expect(normalizeCostCategory('oh')).toBe('Overhead');
  });

  it('returns original value for unknown types', () => {
    expect(normalizeCostCategory('Custom')).toBe('Custom');
  });

  it('returns "Other" for null/undefined/empty', () => {
    expect(normalizeCostCategory(null)).toBe('Other');
    expect(normalizeCostCategory(undefined)).toBe('Other');
    expect(normalizeCostCategory('')).toBe('Other');
  });
});

// ===== loadDashboardData =====

describe('loadDashboardData', () => {
  const PROJECT_ID = 'proj-1';

  /** Helper to seed a line item */
  async function seedLineItem(overrides = {}) {
    return putRecord(STORES.lineItems, {
      projectId: PROJECT_ID,
      item_type: 'Material',
      extended_amount: 1000,
      quantity: 10,
      unit_rate: 100,
      cost_code: '03-100',
      item_name: 'Test Item',
      scopeSelectionId: 'sel-1',
      ...overrides,
    });
  }

  /** Helper to seed a scope selection */
  async function seedScopeSelection(overrides = {}) {
    return putRecord(STORES.scopeSelections, {
      id: 'sel-1',
      projectId: PROJECT_ID,
      scopeDefinitionId: 'sd-1',
      active: true,
      ...overrides,
    });
  }

  /** Helper to seed a scope definition */
  async function seedScopeDef(overrides = {}) {
    return putRecord(STORES.scopeDefinitions, {
      id: 'sd-1',
      name: 'Concrete',
      ...overrides,
    });
  }

  describe('aggregate costs by category', () => {
    it('totals line items by normalized category', async () => {
      await seedLineItem({ item_type: 'Material', extended_amount: 5000 });
      await seedLineItem({ item_type: 'Material', extended_amount: 3000 });
      await seedLineItem({ item_type: 'Labor', extended_amount: 2000 });

      const data = await loadDashboardData(PROJECT_ID);

      expect(data.categoryTotals['Material']).toBe(8000);
      expect(data.categoryTotals['Labor']).toBe(2000);
    });

    it('handles mixed case item_type correctly', async () => {
      await seedLineItem({ item_type: 'material', extended_amount: 1000 });
      await seedLineItem({ item_type: 'MATERIAL', extended_amount: 2000 });

      const data = await loadDashboardData(PROJECT_ID);

      expect(data.categoryTotals['Material']).toBe(3000);
    });

    it('directCostSubtotal equals sum of all line items', async () => {
      await seedLineItem({ item_type: 'Material', extended_amount: 5000 });
      await seedLineItem({ item_type: 'Labor', extended_amount: 3000 });
      await seedLineItem({ item_type: 'Equipment', extended_amount: 2000 });

      const data = await loadDashboardData(PROJECT_ID);

      expect(data.directCostSubtotal).toBe(10000);
    });

    it('only includes line items for the given projectId', async () => {
      await seedLineItem({ projectId: PROJECT_ID, extended_amount: 5000 });
      await seedLineItem({ projectId: 'other-proj', extended_amount: 9999 });

      const data = await loadDashboardData(PROJECT_ID);

      expect(data.directCostSubtotal).toBe(5000);
      expect(data.projectItems).toHaveLength(1);
    });
  });

  describe('aggregate costs by scope', () => {
    it('computes per-scope totals correctly', async () => {
      await seedScopeDef({ id: 'sd-1', name: 'Concrete' });
      await seedScopeDef({ id: 'sd-2', name: 'Steel' });
      await seedScopeSelection({ id: 'sel-1', scopeDefinitionId: 'sd-1' });
      await seedScopeSelection({ id: 'sel-2', scopeDefinitionId: 'sd-2' });
      await seedLineItem({ scopeSelectionId: 'sel-1', extended_amount: 5000 });
      await seedLineItem({ scopeSelectionId: 'sel-1', extended_amount: 3000 });
      await seedLineItem({ scopeSelectionId: 'sel-2', extended_amount: 2000 });

      const data = await loadDashboardData(PROJECT_ID);

      expect(data.scopeTotals['sel-1']).toBe(8000);
      expect(data.scopeTotals['sel-2']).toBe(2000);
      expect(data.scopeNames['sel-1']).toBe('Concrete');
      expect(data.scopeNames['sel-2']).toBe('Steel');
    });

    it('excludes inactive scope selections', async () => {
      await seedScopeDef({ id: 'sd-1', name: 'Concrete' });
      await seedScopeSelection({ id: 'sel-1', active: true });
      await seedScopeSelection({ id: 'sel-inactive', active: false, scopeDefinitionId: 'sd-1' });
      await seedLineItem({ scopeSelectionId: 'sel-1', extended_amount: 5000 });
      await seedLineItem({ scopeSelectionId: 'sel-inactive', extended_amount: 3000 });

      const data = await loadDashboardData(PROJECT_ID);

      expect(data.scopeTotals['sel-1']).toBe(5000);
      expect(data.scopeTotals['sel-inactive']).toBeUndefined();
    });
  });

  describe('grand total calculation', () => {
    it('grand total equals direct costs when no overhead/profit rates', async () => {
      await seedLineItem({ extended_amount: 10000 });

      const data = await loadDashboardData(PROJECT_ID);

      expect(data.grandTotal).toBe(10000);
      expect(data.overheadAmount).toBe(0);
      expect(data.profitAmount).toBe(0);
      expect(data.contingencyAmount).toBe(0);
    });

    it('grand total includes overhead, profit, and contingency', async () => {
      await seedLineItem({ extended_amount: 100000 });
      await putRecord(STORES.overheadProfitRates, {
        projectId: PROJECT_ID,
        overhead_rate: 10,
        profit_rate: 10,
        contingency_rate: 5,
      });

      const data = await loadDashboardData(PROJECT_ID);

      // overhead = 100000 * 10% = 10000
      const expectedOverhead = 10000;
      // profit = (100000 + 10000) * 10% = 11000
      const expectedProfit = 11000;
      // contingency = (100000 + 10000 + 11000) * 5% = 6050
      const expectedContingency = 6050;
      const expectedGrand = 100000 + expectedOverhead + expectedProfit + expectedContingency;

      expect(data.overheadAmount).toBe(expectedOverhead);
      expect(data.profitAmount).toBe(expectedProfit);
      expect(data.contingencyAmount).toBe(expectedContingency);
      expect(data.grandTotal).toBe(expectedGrand);
    });

    it('grand total matches sum of all components', async () => {
      await seedLineItem({ item_type: 'Material', extended_amount: 50000 });
      await seedLineItem({ item_type: 'Labor', extended_amount: 30000 });
      await seedLineItem({ item_type: 'Equipment', extended_amount: 20000 });
      await putRecord(STORES.overheadProfitRates, {
        projectId: PROJECT_ID,
        overhead_rate: 12,
        profit_rate: 8,
        contingency_rate: 3,
      });

      const data = await loadDashboardData(PROJECT_ID);

      const sumCategories = Object.values(data.categoryTotals).reduce((s, v) => s + v, 0);
      expect(sumCategories).toBe(data.directCostSubtotal);
      expect(data.grandTotal).toBe(
        data.directCostSubtotal + data.overheadAmount + data.profitAmount + data.contingencyAmount,
      );
    });
  });

  describe('percentage calculation per category', () => {
    it('percentages sum to 100%', async () => {
      await seedLineItem({ item_type: 'Material', extended_amount: 5000 });
      await seedLineItem({ item_type: 'Labor', extended_amount: 3000 });
      await seedLineItem({ item_type: 'Equipment', extended_amount: 2000 });

      const data = await loadDashboardData(PROJECT_ID);

      const total = data.directCostSubtotal;
      let pctSum = 0;
      for (const cat of Object.keys(data.categoryTotals)) {
        pctSum += (data.categoryTotals[cat] / total) * 100;
      }
      expect(pctSum).toBeCloseTo(100, 5);
    });

    it('per-category percentage is correct', async () => {
      await seedLineItem({ item_type: 'Material', extended_amount: 6000 });
      await seedLineItem({ item_type: 'Labor', extended_amount: 4000 });

      const data = await loadDashboardData(PROJECT_ID);

      const total = data.directCostSubtotal;
      expect((data.categoryTotals['Material'] / total) * 100).toBeCloseTo(60, 5);
      expect((data.categoryTotals['Labor'] / total) * 100).toBeCloseTo(40, 5);
    });
  });

  describe('empty estimate', () => {
    it('returns all totals as zero with no errors', async () => {
      const data = await loadDashboardData(PROJECT_ID);

      expect(data.directCostSubtotal).toBe(0);
      expect(data.grandTotal).toBe(0);
      expect(data.overheadAmount).toBe(0);
      expect(data.profitAmount).toBe(0);
      expect(data.contingencyAmount).toBe(0);
      expect(data.projectItems).toHaveLength(0);
      expect(Object.keys(data.categoryTotals)).toHaveLength(0);
      expect(Object.keys(data.scopeTotals)).toHaveLength(0);
    });

    it('returns default estimate version when no estimates exist', async () => {
      const data = await loadDashboardData(PROJECT_ID);
      expect(data.estimateVersion).toBe('v0.1');
    });
  });

  describe('recalculation status', () => {
    it('returns hasRecalcPending false when no calculations need recalculation', async () => {
      await putRecord(STORES.activeCalculations, {
        projectId: PROJECT_ID,
        needsRecalculation: false,
      });

      const data = await loadDashboardData(PROJECT_ID);
      expect(data.hasRecalcPending).toBe(false);
    });

    it('returns hasRecalcPending true when any calculation needs recalculation', async () => {
      await putRecord(STORES.activeCalculations, {
        projectId: PROJECT_ID,
        needsRecalculation: false,
      });
      await putRecord(STORES.activeCalculations, {
        projectId: PROJECT_ID,
        needsRecalculation: true,
      });

      const data = await loadDashboardData(PROJECT_ID);
      expect(data.hasRecalcPending).toBe(true);
    });

    it('ignores calculations from other projects', async () => {
      await putRecord(STORES.activeCalculations, {
        projectId: 'other-proj',
        needsRecalculation: true,
      });

      const data = await loadDashboardData(PROJECT_ID);
      expect(data.hasRecalcPending).toBe(false);
    });
  });

  describe('allStagesComplete', () => {
    it('returns false when no line items exist', async () => {
      const data = await loadDashboardData(PROJECT_ID);
      expect(data.allStagesComplete).toBe(false);
    });

    it('returns false when required stages are not completed', async () => {
      await seedScopeSelection();
      await seedLineItem();

      const data = await loadDashboardData(PROJECT_ID);
      expect(data.allStagesComplete).toBe(false);
    });

    it('returns true when required stages are completed and has selections and items', async () => {
      await seedScopeDef();
      await seedScopeSelection();
      await seedLineItem();

      // Mark required stages as complete
      await putRecord(STORES.workflowStageCompletions, {
        projectId: PROJECT_ID,
        stageCode: 'scope-definition',
        completed: true,
      });
      await putRecord(STORES.workflowStageCompletions, {
        projectId: PROJECT_ID,
        stageCode: 'overhead-profit',
        completed: true,
      });

      const data = await loadDashboardData(PROJECT_ID);
      expect(data.allStagesComplete).toBe(true);
    });

    it('returns false when no scope selections exist', async () => {
      await seedLineItem();
      await putRecord(STORES.workflowStageCompletions, {
        projectId: PROJECT_ID,
        stageCode: 'scope-definition',
        completed: true,
      });
      await putRecord(STORES.workflowStageCompletions, {
        projectId: PROJECT_ID,
        stageCode: 'overhead-profit',
        completed: true,
      });

      const data = await loadDashboardData(PROJECT_ID);
      expect(data.allStagesComplete).toBe(false);
    });
  });

  describe('estimate version', () => {
    it('returns latest version from estimate versions', async () => {
      await putRecord(STORES.estimateVersions, {
        projectId: PROJECT_ID,
        version: 'v1.0',
        createdAt: '2026-01-01T00:00:00Z',
      });
      await putRecord(STORES.estimateVersions, {
        projectId: PROJECT_ID,
        version: 'v2.0',
        createdAt: '2026-02-01T00:00:00Z',
      });

      const data = await loadDashboardData(PROJECT_ID);
      expect(data.estimateVersion).toBe('v2.0');
    });

    it('returns v0.1 when estimate has no version field', async () => {
      await putRecord(STORES.estimateVersions, {
        projectId: PROJECT_ID,
        createdAt: '2026-01-01T00:00:00Z',
      });

      const data = await loadDashboardData(PROJECT_ID);
      expect(data.estimateVersion).toBe('v0.1');
    });
  });
});
