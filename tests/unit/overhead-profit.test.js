/**
 * Unit tests for overhead-profit.js — overhead, profit, contingency markup calculations.
 */

import { describe, it, expect, beforeEach } from 'vitest';
import { setupTestDb } from '../helpers/db-setup.js';
import {
  computeOverheadProfit,
  buildSummaryText,
  normalizeCostCategory,
  renderOverheadProfit,
} from '../../src/overhead-profit.js';
import { STORES, putRecord, getAllRecords, markNeedsRecalculation, getRecord } from '../../src/db.js';

beforeEach(async () => {
  await setupTestDb();
});

// ===== computeOverheadProfit =====

describe('computeOverheadProfit', () => {
  it('overhead_amount = direct_cost_subtotal * overhead_rate / 100', () => {
    const result = computeOverheadProfit(100000, 12, 0, 0);
    expect(result.overheadAmount).toBe(12000);
  });

  it('profit_amount = (direct_cost_subtotal + overhead_amount) * profit_rate / 100', () => {
    const result = computeOverheadProfit(100000, 12, 10, 0);
    // overhead = 12000, subtotalWithOverhead = 112000
    // profit = 112000 * 0.10 = 11200
    expect(result.overheadAmount).toBe(12000);
    expect(result.profitAmount).toBe(11200);
  });

  it('contingency_amount when rate is set', () => {
    const result = computeOverheadProfit(100000, 12, 10, 5);
    // overhead = 12000, subtotalWithOverhead = 112000
    // profit = 11200, subtotalWithProfit = 123200
    // contingency = 123200 * 0.05 = 6160
    expect(result.contingencyAmount).toBe(6160);
  });

  it('zero rates — amounts are zero, grand total equals direct costs', () => {
    const result = computeOverheadProfit(50000, 0, 0, 0);
    expect(result.overheadAmount).toBe(0);
    expect(result.profitAmount).toBe(0);
    expect(result.contingencyAmount).toBe(0);
    expect(result.grandTotal).toBe(50000);
  });

  it('100% overhead rate — overhead equals direct costs', () => {
    const result = computeOverheadProfit(50000, 100, 0, 0);
    expect(result.overheadAmount).toBe(50000);
    expect(result.grandTotal).toBe(100000);
  });

  it('100% profit rate — profit equals (direct + overhead)', () => {
    const result = computeOverheadProfit(50000, 0, 100, 0);
    // profit = 50000 * 1.0 = 50000
    expect(result.profitAmount).toBe(50000);
    expect(result.grandTotal).toBe(100000);
  });

  it('100% overhead + 100% profit — correct doubling behavior', () => {
    const result = computeOverheadProfit(50000, 100, 100, 0);
    // overhead = 50000, subtotalWithOverhead = 100000
    // profit = 100000, subtotalWithProfit = 200000
    expect(result.overheadAmount).toBe(50000);
    expect(result.profitAmount).toBe(100000);
    expect(result.grandTotal).toBe(200000);
  });

  it('grand total = direct + overhead + profit + contingency', () => {
    const result = computeOverheadProfit(65000, 15, 10, 3);
    const expected = 65000 + result.overheadAmount + result.profitAmount + result.contingencyAmount;
    expect(result.grandTotal).toBeCloseTo(expected, 10);
  });

  it('contingency is zero when contingency rate is zero', () => {
    const result = computeOverheadProfit(80000, 10, 8, 0);
    expect(result.contingencyAmount).toBe(0);
  });

  it('decimal rates produce correct values', () => {
    const result = computeOverheadProfit(100000, 12.5, 8.75, 2.5);
    expect(result.overheadAmount).toBe(12500);
    // subtotalWithOverhead = 112500
    expect(result.profitAmount).toBe(112500 * 0.0875);
    // subtotalWithProfit = 112500 + 9843.75 = 122343.75
    const subtotalWithProfit = 112500 + result.profitAmount;
    expect(result.contingencyAmount).toBeCloseTo(subtotalWithProfit * 0.025, 10);
  });

  it('zero direct cost — all amounts are zero', () => {
    const result = computeOverheadProfit(0, 15, 10, 5);
    expect(result.overheadAmount).toBe(0);
    expect(result.profitAmount).toBe(0);
    expect(result.contingencyAmount).toBe(0);
    expect(result.grandTotal).toBe(0);
  });
});

// ===== buildSummaryText =====

describe('buildSummaryText', () => {
  it('explanation string reads naturally with all rates', () => {
    const text = buildSummaryText(65000, 12, 7800, 10, 7280, 5, 4004, 84084);
    expect(text).toContain('Direct Costs:');
    expect(text).toContain('Overhead');
    expect(text).toContain('Profit');
    expect(text).toContain('Contingency');
    expect(text).toContain('Grand Total:');
    expect(text).toContain('=');
  });

  it('omits overhead when rate is zero', () => {
    const text = buildSummaryText(50000, 0, 0, 10, 5000, 0, 0, 55000);
    expect(text).not.toContain('Overhead');
    expect(text).toContain('Profit');
  });

  it('omits contingency when rate is zero', () => {
    const text = buildSummaryText(50000, 10, 5000, 10, 5500, 0, 0, 60500);
    expect(text).not.toContain('Contingency');
  });

  it('only direct costs when all rates are zero', () => {
    const text = buildSummaryText(50000, 0, 0, 0, 0, 0, 0, 50000);
    expect(text).toContain('Direct Costs:');
    expect(text).toContain('Grand Total:');
    expect(text).not.toContain('Overhead');
    expect(text).not.toContain('Profit');
    expect(text).not.toContain('Contingency');
  });
});

// ===== normalizeCostCategory =====

describe('normalizeCostCategory', () => {
  it('normalizes standard types case-insensitively', () => {
    expect(normalizeCostCategory('material')).toBe('Material');
    expect(normalizeCostCategory('LABOR')).toBe('Labor');
    expect(normalizeCostCategory('Equipment')).toBe('Equipment');
    expect(normalizeCostCategory('travel')).toBe('Travel');
  });

  it('maps subcontractor aliases', () => {
    expect(normalizeCostCategory('subcontractor')).toBe('Subcontractor');
    expect(normalizeCostCategory('sub')).toBe('Subcontractor');
  });

  it('maps overhead aliases', () => {
    expect(normalizeCostCategory('overhead')).toBe('Overhead');
    expect(normalizeCostCategory('oh')).toBe('Overhead');
  });

  it('returns original or Other for unknown types', () => {
    expect(normalizeCostCategory('Custom')).toBe('Custom');
    expect(normalizeCostCategory('')).toBe('Other');
    expect(normalizeCostCategory(null)).toBe('Other');
    expect(normalizeCostCategory(undefined)).toBe('Other');
  });
});

// ===== renderOverheadProfit — rate saving and recalculation flagging =====

describe('renderOverheadProfit — rate saving and recalculation flagging', () => {
  it('changing rate flags dependent budgets for recalculation', async () => {
    const projectId = 'proj-op-1';

    // Create project
    await putRecord(STORES.projects, {
      id: projectId,
      name: 'Test Project',
    });

    // Create line items so the view doesn't show empty state
    await putRecord(STORES.lineItems, {
      id: 'li-1',
      projectId,
      item_type: 'Material',
      extended_amount: 50000,
      cost_code: '03-100',
      item_name: 'Concrete',
    });
    await putRecord(STORES.lineItems, {
      id: 'li-2',
      projectId,
      item_type: 'Labor',
      extended_amount: 30000,
      cost_code: '03-200',
      item_name: 'Labor',
    });

    // markNeedsRecalculation uses entityType as store name and id as record ID.
    // overhead-profit.js calls markNeedsRecalculation('costBudget', projectId) and
    // markNeedsRecalculation('revenueBudget', projectId). These aren't real stores,
    // so we need to put records in those "stores" — but they don't exist in the schema.
    // Instead, verify the behavior by mocking markNeedsRecalculation.
    const { vi } = await import('vitest');
    const dbModule = await import('../../src/db.js');
    const markSpy = vi.spyOn(dbModule, 'markNeedsRecalculation').mockResolvedValue(undefined);

    // Render the view
    const container = document.createElement('div');
    await renderOverheadProfit(container, projectId);

    // Set overhead rate
    const overheadInput = /** @type {HTMLInputElement} */ (container.querySelector('#op-overhead-rate'));
    const profitInput = /** @type {HTMLInputElement} */ (container.querySelector('#op-profit-rate'));
    const contingencyInput = /** @type {HTMLInputElement} */ (container.querySelector('#op-contingency-rate'));
    expect(overheadInput).not.toBeNull();
    expect(profitInput).not.toBeNull();

    // Enter rates
    overheadInput.value = '12';
    profitInput.value = '10';
    contingencyInput.value = '5';

    // Click Apply
    const applyBtn = container.querySelector('.btn--primary');
    applyBtn.click();

    // Wait for async save
    await new Promise((r) => setTimeout(r, 100));

    // Verify markNeedsRecalculation was called for dependent budgets
    expect(markSpy).toHaveBeenCalledWith('costBudget', projectId);
    expect(markSpy).toHaveBeenCalledWith('revenueBudget', projectId);

    // Verify rates were saved
    const allRates = await getAllRecords(STORES.overheadProfitRates);
    const saved = allRates.find((r) => r.projectId === projectId);
    expect(saved).toBeDefined();
    expect(saved.overhead_rate).toBe(12);
    expect(saved.profit_rate).toBe(10);
    expect(saved.contingency_rate).toBe(5);

    // Verify audit log entry
    const auditEvents = await getAllRecords(STORES.auditLog);
    const opEvent = auditEvents.find(
      (e) => e.action === 'updated' && e.entityType === 'overheadProfitRates',
    );
    expect(opEvent).toBeDefined();
    expect(opEvent.diff.overhead_rate).toBe(12);

    markSpy.mockRestore();
  });

  it('explanation strings in breakdown table read naturally', async () => {
    const projectId = 'proj-op-2';

    await putRecord(STORES.projects, {
      id: projectId,
      name: 'Explanation Test',
    });

    await putRecord(STORES.lineItems, {
      id: 'li-expl-1',
      projectId,
      item_type: 'Material',
      extended_amount: 100000,
    });

    // Pre-set rates so breakdown rows render
    await putRecord(STORES.overheadProfitRates, {
      id: 'rates-expl',
      projectId,
      overhead_rate: 15,
      profit_rate: 10,
      contingency_rate: 5,
    });

    const container = document.createElement('div');
    await renderOverheadProfit(container, projectId);

    // The summary text should read naturally
    const summaryDesc = container.querySelector('.op-summary__desc');
    expect(summaryDesc).not.toBeNull();
    const text = summaryDesc.textContent;
    expect(text).toContain('Direct Costs');
    expect(text).toContain('Overhead');
    expect(text).toContain('Profit');
    expect(text).toContain('Contingency');
    expect(text).toContain('Grand Total');
  });
});
