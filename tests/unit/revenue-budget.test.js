/**
 * Unit tests for revenue-budget.js — proportional revenue allocation.
 */

import { describe, it, expect, beforeEach } from 'vitest';
import { setupTestDb } from '../helpers/db-setup.js';
import { buildRevenueLines, normalizeCostCategory } from '../../src/revenue-budget.js';
import { STORES, putRecord } from '../../src/db.js';

beforeEach(async () => {
  await setupTestDb();
});

// ===== buildRevenueLines =====

describe('buildRevenueLines', () => {
  it('proportional allocation for single scope — line_revenue = line_cost * (scope_price / scope_total_cost)', () => {
    const itemsByScope = {
      scope1: [
        { scopeSelectionId: 'scope1', item_type: 'Material', extended_amount: 600 },
        { scopeSelectionId: 'scope1', item_type: 'Labor', extended_amount: 400 },
      ],
    };
    const scopeNames = { scope1: 'Foundation' };
    const scopeTotalCost = { scope1: 1000 };
    const pricingByScope = { scope1: { proposed_price: 1500 } };

    const lines = buildRevenueLines(itemsByScope, scopeNames, scopeTotalCost, pricingByScope);

    // Labor first (sorted alphabetically), then Material
    const laborLine = lines.find(l => l.cost_category === 'Labor');
    const materialLine = lines.find(l => l.cost_category === 'Material');

    // Revenue = cost * (1500 / 1000) = cost * 1.5
    expect(laborLine.revenue_amount).toBeCloseTo(400 * 1.5, 6);
    expect(materialLine.revenue_amount).toBeCloseTo(600 * 1.5, 6);
  });

  it('proportional allocation with multiple scopes — each scope share correct', () => {
    const itemsByScope = {
      s1: [{ scopeSelectionId: 's1', item_type: 'Material', extended_amount: 3000 }],
      s2: [{ scopeSelectionId: 's2', item_type: 'Material', extended_amount: 7000 }],
    };
    const scopeNames = { s1: 'Alpha', s2: 'Beta' };
    const scopeTotalCost = { s1: 3000, s2: 7000 };
    const pricingByScope = {
      s1: { proposed_price: 4500 },
      s2: { proposed_price: 10500 },
    };

    const lines = buildRevenueLines(itemsByScope, scopeNames, scopeTotalCost, pricingByScope);

    const alphaLine = lines.find(l => l.scopeName === 'Alpha');
    const betaLine = lines.find(l => l.scopeName === 'Beta');

    // s1: 3000 * (4500 / 3000) = 4500
    expect(alphaLine.revenue_amount).toBeCloseTo(4500, 6);
    // s2: 7000 * (10500 / 7000) = 10500
    expect(betaLine.revenue_amount).toBeCloseTo(10500, 6);
  });

  it('GP% = (revenue - cost) / revenue * 100', () => {
    const itemsByScope = {
      s1: [{ scopeSelectionId: 's1', item_type: 'Material', extended_amount: 800 }],
    };
    const scopeNames = { s1: 'Scope A' };
    const scopeTotalCost = { s1: 800 };
    const pricingByScope = { s1: { proposed_price: 1000 } };

    const lines = buildRevenueLines(itemsByScope, scopeNames, scopeTotalCost, pricingByScope);
    const line = lines[0];

    // GP = 1000 - 800 = 200, GP% = 200/1000 * 100 = 20%
    expect(line.gross_profit).toBeCloseTo(200, 6);
    expect(line.gp_percent).toBeCloseTo(20, 6);
  });

  it('zero cost scope — no division by zero, handled gracefully', () => {
    const itemsByScope = {
      s1: [{ scopeSelectionId: 's1', item_type: 'Material', extended_amount: 0 }],
    };
    const scopeNames = { s1: 'Empty Scope' };
    const scopeTotalCost = { s1: 0 };
    const pricingByScope = { s1: { proposed_price: 500 } };

    // Should not throw
    const lines = buildRevenueLines(itemsByScope, scopeNames, scopeTotalCost, pricingByScope);
    expect(lines).toHaveLength(1);
    // ratio = 0 because scopeCost is 0
    expect(lines[0].revenue_amount).toBe(0);
    expect(lines[0].gp_percent).toBe(0);
    expect(Number.isFinite(lines[0].revenue_amount)).toBe(true);
    expect(Number.isFinite(lines[0].gp_percent)).toBe(true);
  });

  it('summary totals match sum of individual rows', () => {
    const itemsByScope = {
      s1: [
        { scopeSelectionId: 's1', item_type: 'Material', extended_amount: 500 },
        { scopeSelectionId: 's1', item_type: 'Labor', extended_amount: 300 },
      ],
      s2: [
        { scopeSelectionId: 's2', item_type: 'Material', extended_amount: 700 },
        { scopeSelectionId: 's2', item_type: 'Equipment', extended_amount: 200 },
      ],
    };
    const scopeNames = { s1: 'Alpha', s2: 'Beta' };
    const scopeTotalCost = { s1: 800, s2: 900 };
    const pricingByScope = {
      s1: { proposed_price: 1200 },
      s2: { proposed_price: 1350 },
    };

    const lines = buildRevenueLines(itemsByScope, scopeNames, scopeTotalCost, pricingByScope);

    const totalCost = lines.reduce((sum, l) => sum + l.cost_amount, 0);
    const totalRevenue = lines.reduce((sum, l) => sum + l.revenue_amount, 0);
    const totalGP = totalRevenue - totalCost;
    const totalGPPct = totalRevenue > 0 ? (totalGP / totalRevenue) * 100 : 0;

    // Verify totals match summing individual lines
    expect(totalCost).toBeCloseTo(500 + 300 + 700 + 200, 6);
    expect(totalRevenue).toBeCloseTo(
      // s1: 500*1.5 + 300*1.5 = 1200, s2: 700*1.5 + 200*1.5 = 1350
      1200 + 1350,
      6,
    );
    expect(totalGP).toBeCloseTo(totalRevenue - totalCost, 6);
    expect(totalGPPct).toBeCloseTo((totalGP / totalRevenue) * 100, 6);
  });

  it('changing proposed_price recalculates all revenue/GP figures', () => {
    const itemsByScope = {
      s1: [
        { scopeSelectionId: 's1', item_type: 'Material', extended_amount: 1000 },
      ],
    };
    const scopeNames = { s1: 'Scope A' };
    const scopeTotalCost = { s1: 1000 };

    // First price
    const pricing1 = { s1: { proposed_price: 1200 } };
    const lines1 = buildRevenueLines(itemsByScope, scopeNames, scopeTotalCost, pricing1);
    expect(lines1[0].revenue_amount).toBeCloseTo(1200, 6);
    expect(lines1[0].gross_profit).toBeCloseTo(200, 6);
    expect(lines1[0].gp_percent).toBeCloseTo((200 / 1200) * 100, 6);

    // Change price
    const pricing2 = { s1: { proposed_price: 2000 } };
    const lines2 = buildRevenueLines(itemsByScope, scopeNames, scopeTotalCost, pricing2);
    expect(lines2[0].revenue_amount).toBeCloseTo(2000, 6);
    expect(lines2[0].gross_profit).toBeCloseTo(1000, 6);
    expect(lines2[0].gp_percent).toBeCloseTo((1000 / 2000) * 100, 6);
  });

  it('no pricing (proposed_price 0) — revenue and GP are zero', () => {
    const itemsByScope = {
      s1: [{ scopeSelectionId: 's1', item_type: 'Material', extended_amount: 500 }],
    };
    const scopeNames = { s1: 'Scope A' };
    const scopeTotalCost = { s1: 500 };
    const pricingByScope = {};

    const lines = buildRevenueLines(itemsByScope, scopeNames, scopeTotalCost, pricingByScope);
    expect(lines[0].revenue_amount).toBe(0);
    expect(lines[0].gross_profit).toBeCloseTo(-500, 6);
    expect(lines[0].gp_percent).toBe(0);
  });

  it('multiple cost categories within a scope are grouped correctly', () => {
    const itemsByScope = {
      s1: [
        { scopeSelectionId: 's1', item_type: 'Material', extended_amount: 100 },
        { scopeSelectionId: 's1', item_type: 'Material', extended_amount: 200 },
        { scopeSelectionId: 's1', item_type: 'Labor', extended_amount: 300 },
      ],
    };
    const scopeNames = { s1: 'Test' };
    const scopeTotalCost = { s1: 600 };
    const pricingByScope = { s1: { proposed_price: 900 } };

    const lines = buildRevenueLines(itemsByScope, scopeNames, scopeTotalCost, pricingByScope);

    expect(lines).toHaveLength(2); // Material grouped, Labor grouped
    const materialLine = lines.find(l => l.cost_category === 'Material');
    const laborLine = lines.find(l => l.cost_category === 'Labor');

    // Material cost: 100 + 200 = 300
    expect(materialLine.cost_amount).toBeCloseTo(300, 6);
    // Revenue: 300 * (900 / 600) = 450
    expect(materialLine.revenue_amount).toBeCloseTo(450, 6);

    // Labor cost: 300
    expect(laborLine.cost_amount).toBeCloseTo(300, 6);
    // Revenue: 300 * (900 / 600) = 450
    expect(laborLine.revenue_amount).toBeCloseTo(450, 6);
  });

  it('scopes are sorted by name', () => {
    const itemsByScope = {
      s2: [{ scopeSelectionId: 's2', item_type: 'Material', extended_amount: 100 }],
      s1: [{ scopeSelectionId: 's1', item_type: 'Material', extended_amount: 100 }],
    };
    const scopeNames = { s1: 'Zebra', s2: 'Alpha' };
    const scopeTotalCost = { s1: 100, s2: 100 };
    const pricingByScope = {
      s1: { proposed_price: 150 },
      s2: { proposed_price: 150 },
    };

    const lines = buildRevenueLines(itemsByScope, scopeNames, scopeTotalCost, pricingByScope);
    expect(lines[0].scopeName).toBe('Alpha');
    expect(lines[1].scopeName).toBe('Zebra');
  });

  it('categories within scope are sorted alphabetically', () => {
    const itemsByScope = {
      s1: [
        { scopeSelectionId: 's1', item_type: 'Travel', extended_amount: 50 },
        { scopeSelectionId: 's1', item_type: 'Equipment', extended_amount: 50 },
        { scopeSelectionId: 's1', item_type: 'Material', extended_amount: 50 },
      ],
    };
    const scopeNames = { s1: 'Test' };
    const scopeTotalCost = { s1: 150 };
    const pricingByScope = { s1: { proposed_price: 200 } };

    const lines = buildRevenueLines(itemsByScope, scopeNames, scopeTotalCost, pricingByScope);
    expect(lines.map(l => l.cost_category)).toEqual(['Equipment', 'Material', 'Travel']);
  });

  it('empty itemsByScope — returns empty array', () => {
    const lines = buildRevenueLines({}, {}, {}, {});
    expect(lines).toEqual([]);
  });

  it('negative GP when price < cost', () => {
    const itemsByScope = {
      s1: [{ scopeSelectionId: 's1', item_type: 'Material', extended_amount: 1000 }],
    };
    const scopeNames = { s1: 'Scope A' };
    const scopeTotalCost = { s1: 1000 };
    const pricingByScope = { s1: { proposed_price: 800 } };

    const lines = buildRevenueLines(itemsByScope, scopeNames, scopeTotalCost, pricingByScope);
    expect(lines[0].gross_profit).toBeCloseTo(-200, 6);
    expect(lines[0].gp_percent).toBeCloseTo((-200 / 800) * 100, 6);
  });
});

// ===== normalizeCostCategory =====

describe('normalizeCostCategory', () => {
  it('normalizes standard types case-insensitively', () => {
    expect(normalizeCostCategory('material')).toBe('Material');
    expect(normalizeCostCategory('MATERIAL')).toBe('Material');
    expect(normalizeCostCategory('Material')).toBe('Material');
    expect(normalizeCostCategory('labor')).toBe('Labor');
    expect(normalizeCostCategory('LABOR')).toBe('Labor');
    expect(normalizeCostCategory('equipment')).toBe('Equipment');
    expect(normalizeCostCategory('travel')).toBe('Travel');
  });

  it('normalizes subcontractor aliases', () => {
    expect(normalizeCostCategory('subcontractor')).toBe('Subcontractor');
    expect(normalizeCostCategory('sub')).toBe('Subcontractor');
    expect(normalizeCostCategory('SUB')).toBe('Subcontractor');
  });

  it('normalizes overhead aliases', () => {
    expect(normalizeCostCategory('overhead')).toBe('Overhead');
    expect(normalizeCostCategory('oh')).toBe('Overhead');
    expect(normalizeCostCategory('OH')).toBe('Overhead');
  });

  it('returns original value for unknown types', () => {
    expect(normalizeCostCategory('Custom')).toBe('Custom');
    expect(normalizeCostCategory('xyz')).toBe('xyz');
  });

  it('returns Other for null/undefined/empty', () => {
    expect(normalizeCostCategory(null)).toBe('Other');
    expect(normalizeCostCategory(undefined)).toBe('Other');
    expect(normalizeCostCategory('')).toBe('Other');
  });
});
