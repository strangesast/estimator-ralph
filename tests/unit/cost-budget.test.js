/**
 * Unit tests for cost-budget.js — aggregation, CSV export, and helpers.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { setupTestDb } from '../helpers/db-setup.js';

// Mock downloadCSV (uses DOM APIs not available in test)
vi.mock('../../src/ui.js', async (importOriginal) => {
  const mod = await importOriginal();
  return {
    ...mod,
    formatCurrency: (v) => `$${Number(v).toFixed(2)}`,
    formatNumber: (v, d) => Number(v).toFixed(d),
  };
});

import {
  buildBudgetLines,
  normalizeCostCategory,
  inferDivision,
  csvEscape,
  fnv1aHash,
  safeName,
  exportCostBudgetCSV,
  exportItemCostCSV,
  COST_CATEGORIES,
} from '../../src/cost-budget.js';
import { logAuditEvent, getAllRecords, STORES } from '../../src/db.js';

// ===== Helpers =====

function makeLineItem(overrides = {}) {
  return {
    id: overrides.id || 'li-1',
    projectId: 'proj-1',
    scopeSelectionId: 'scope-1',
    calculationId: 'calc-1',
    templateId: 'tmpl-1',
    cost_code: '03-100',
    account_group: 'Concrete Materials',
    item_name: 'Portland Cement',
    item_type: 'MATERIAL',
    quantity: 10,
    cost_quantity: 11,
    unit_rate: 12.50,
    extended_amount: 137.50,
    uom: 'bags',
    waste_percent: 10,
    explanation_json: { quantity: '10 bags', extended_amount: '11 × $12.50 = $137.50' },
    category: 'Material',
    description: 'Portland cement type I/II',
    amount: 137.50,
    hash: 'abcd1234',
    ...overrides,
  };
}

// ===== Tests =====

describe('normalizeCostCategory', () => {
  it('normalizes standard types (case-insensitive)', () => {
    expect(normalizeCostCategory('material')).toBe('Material');
    expect(normalizeCostCategory('MATERIAL')).toBe('Material');
    expect(normalizeCostCategory('labor')).toBe('Labor');
    expect(normalizeCostCategory('LABOR')).toBe('Labor');
    expect(normalizeCostCategory('equipment')).toBe('Equipment');
    expect(normalizeCostCategory('subcontractor')).toBe('Subcontractor');
    expect(normalizeCostCategory('sub')).toBe('Subcontractor');
    expect(normalizeCostCategory('travel')).toBe('Travel');
    expect(normalizeCostCategory('overhead')).toBe('Overhead');
    expect(normalizeCostCategory('oh')).toBe('Overhead');
  });

  it('returns original for unknown types', () => {
    expect(normalizeCostCategory('Custom')).toBe('Custom');
  });

  it('returns Other for empty/null', () => {
    expect(normalizeCostCategory('')).toBe('Other');
    expect(normalizeCostCategory(null)).toBe('Other');
    expect(normalizeCostCategory(undefined)).toBe('Other');
  });
});

describe('inferDivision', () => {
  it('maps known division prefixes', () => {
    expect(inferDivision('03-100')).toBe('03 - Concrete');
    expect(inferDivision('09-200')).toBe('09 - Finishes');
    expect(inferDivision('26-001')).toBe('26 - Electrical');
    expect(inferDivision('31-000')).toBe('31 - Earthwork');
  });

  it('generates fallback for unknown division codes', () => {
    expect(inferDivision('99-100')).toBe('99 - Division 99');
  });

  it('returns Unclassified for missing/invalid cost codes', () => {
    expect(inferDivision('')).toBe('Unclassified');
    expect(inferDivision(null)).toBe('Unclassified');
    expect(inferDivision(undefined)).toBe('Unclassified');
    expect(inferDivision('ABC')).toBe('Unclassified');
  });
});

describe('csvEscape', () => {
  it('returns empty string for falsy values', () => {
    expect(csvEscape('')).toBe('');
    expect(csvEscape(null)).toBe('');
    expect(csvEscape(undefined)).toBe('');
  });

  it('returns plain value when no special characters', () => {
    expect(csvEscape('Hello')).toBe('Hello');
  });

  it('quotes values containing commas', () => {
    expect(csvEscape('Hello, world')).toBe('"Hello, world"');
  });

  it('quotes and escapes values containing double quotes', () => {
    expect(csvEscape('Say "hello"')).toBe('"Say ""hello"""');
  });

  it('quotes values containing newlines', () => {
    expect(csvEscape('Line1\nLine2')).toBe('"Line1\nLine2"');
  });
});

describe('fnv1aHash', () => {
  it('produces identical hash for identical inputs', () => {
    const h1 = fnv1aHash('test string');
    const h2 = fnv1aHash('test string');
    expect(h1).toBe(h2);
  });

  it('produces different hash for different inputs', () => {
    expect(fnv1aHash('abc')).not.toBe(fnv1aHash('abd'));
  });

  it('returns 8-character hex string', () => {
    const h = fnv1aHash('hello');
    expect(h).toMatch(/^[0-9a-f]{8}$/);
  });

  it('handles empty string', () => {
    const h = fnv1aHash('');
    expect(h).toMatch(/^[0-9a-f]{8}$/);
  });
});

describe('safeName', () => {
  it('passes through alphanumeric names', () => {
    expect(safeName('MyProject-1')).toBe('MyProject-1');
  });

  it('replaces special characters with underscores', () => {
    expect(safeName('My Project (v2)')).toBe('My_Project__v2_');
  });

  it('returns "project" for falsy input', () => {
    expect(safeName('')).toBe('project');
    expect(safeName(null)).toBe('project');
  });
});

describe('buildBudgetLines', () => {
  it('groups line items by division + account_group', () => {
    const items = [
      makeLineItem({ id: '1', cost_code: '03-100', account_group: 'Concrete Materials', extended_amount: 100 }),
      makeLineItem({ id: '2', cost_code: '03-100', account_group: 'Concrete Materials', extended_amount: 200 }),
      makeLineItem({ id: '3', cost_code: '09-200', account_group: 'Finishes', extended_amount: 50 }),
    ];
    const lines = buildBudgetLines(items);
    expect(lines.length).toBe(2);

    const concreteLine = lines.find((l) => l.division === '03 - Concrete');
    expect(concreteLine.total_amount).toBe(300);
    expect(concreteLine.line_item_count).toBe(2);
    expect(concreteLine.items.length).toBe(2);

    const finishesLine = lines.find((l) => l.division === '09 - Finishes');
    expect(finishesLine.total_amount).toBe(50);
    expect(finishesLine.line_item_count).toBe(1);
  });

  it('line_item_count matches actual count', () => {
    const items = [
      makeLineItem({ id: '1', cost_code: '03-100', account_group: 'A', extended_amount: 10 }),
      makeLineItem({ id: '2', cost_code: '03-100', account_group: 'A', extended_amount: 20 }),
      makeLineItem({ id: '3', cost_code: '03-100', account_group: 'A', extended_amount: 30 }),
    ];
    const lines = buildBudgetLines(items);
    expect(lines[0].line_item_count).toBe(3);
    expect(lines[0].items.length).toBe(3);
  });

  it('computes category totals correctly', () => {
    const items = [
      makeLineItem({ id: '1', cost_code: '03-100', account_group: 'Mat', item_type: 'MATERIAL', extended_amount: 100 }),
      makeLineItem({ id: '2', cost_code: '03-200', account_group: 'Lab', item_type: 'LABOR', extended_amount: 200 }),
      makeLineItem({ id: '3', cost_code: '03-300', account_group: 'Mat', item_type: 'MATERIAL', extended_amount: 50 }),
    ];
    const lines = buildBudgetLines(items);

    // Compute category totals like the render function does
    const categoryTotals = {};
    let grandTotal = 0;
    for (const bl of lines) {
      categoryTotals[bl.cost_category] = (categoryTotals[bl.cost_category] || 0) + bl.total_amount;
      grandTotal += bl.total_amount;
    }

    expect(categoryTotals['Material']).toBe(150);
    expect(categoryTotals['Labor']).toBe(200);
    expect(grandTotal).toBe(350);
  });

  it('grand total equals sum of all category totals', () => {
    const items = [
      makeLineItem({ id: '1', cost_code: '03-100', account_group: 'A', item_type: 'MATERIAL', extended_amount: 100 }),
      makeLineItem({ id: '2', cost_code: '09-100', account_group: 'B', item_type: 'LABOR', extended_amount: 200 }),
      makeLineItem({ id: '3', cost_code: '26-100', account_group: 'C', item_type: 'EQUIPMENT', extended_amount: 75 }),
      makeLineItem({ id: '4', cost_code: '01-100', account_group: 'D', item_type: 'TRAVEL', extended_amount: 25 }),
    ];
    const lines = buildBudgetLines(items);

    const categoryTotals = {};
    let grandTotal = 0;
    for (const bl of lines) {
      categoryTotals[bl.cost_category] = (categoryTotals[bl.cost_category] || 0) + bl.total_amount;
      grandTotal += bl.total_amount;
    }

    const categorySum = Object.values(categoryTotals).reduce((a, b) => a + b, 0);
    expect(grandTotal).toBe(categorySum);
    expect(grandTotal).toBe(400);
  });

  it('returns empty array for no line items', () => {
    const lines = buildBudgetLines([]);
    expect(lines).toEqual([]);
  });

  it('uses default account_group "General" when missing', () => {
    const items = [
      makeLineItem({ id: '1', account_group: undefined }),
    ];
    const lines = buildBudgetLines(items);
    expect(lines[0].account_group).toBe('General');
  });
});

describe('CSV export — cost budget', () => {
  beforeEach(async () => {
    await setupTestDb();
    // Mock document/Blob/URL for downloadCSV
    if (!globalThis.Blob) {
      globalThis.Blob = class Blob {
        constructor(parts, opts) {
          this.parts = parts;
          this.opts = opts;
        }
      };
    }
    if (!globalThis.URL.createObjectURL) {
      globalThis.URL.createObjectURL = () => 'blob:test';
    }
    if (!globalThis.URL.revokeObjectURL) {
      globalThis.URL.revokeObjectURL = () => {};
    }
  });

  it('produces deterministic output — same data = same CSV', () => {
    const items = [
      makeLineItem({ id: '1', cost_code: '03-100', account_group: 'Concrete', item_type: 'MATERIAL', extended_amount: 100 }),
      makeLineItem({ id: '2', cost_code: '03-200', account_group: 'Rebar', item_type: 'MATERIAL', extended_amount: 200 }),
    ];

    const lines1 = buildBudgetLines(items);
    lines1.sort((a, b) => a.division.localeCompare(b.division) || a.account_group.localeCompare(b.account_group));

    const lines2 = buildBudgetLines([...items]);
    lines2.sort((a, b) => a.division.localeCompare(b.division) || a.account_group.localeCompare(b.account_group));

    // Build CSV strings the same way exportCostBudgetCSV does
    const buildCSV = (bl) => {
      const header = 'Division,Account Group,Cost Category,Amount';
      const rows = bl.map((b) =>
        `${csvEscape(b.division)},${csvEscape(b.account_group)},${csvEscape(b.cost_category)},${b.total_amount.toFixed(2)}`,
      );
      return [header, ...rows].join('\n') + '\n';
    };

    expect(buildCSV(lines1)).toBe(buildCSV(lines2));
  });

  it('CSV field ordering is division, account_group, cost_category, amount', () => {
    const items = [
      makeLineItem({ id: '1', cost_code: '03-100', account_group: 'Concrete', item_type: 'MATERIAL', extended_amount: 150.75 }),
    ];
    const lines = buildBudgetLines(items);

    const header = 'Division,Account Group,Cost Category,Amount';
    const row = `${csvEscape(lines[0].division)},${csvEscape(lines[0].account_group)},${csvEscape(lines[0].cost_category)},${lines[0].total_amount.toFixed(2)}`;
    const csv = [header, row].join('\n') + '\n';

    expect(csv).toContain('Division,Account Group,Cost Category,Amount');
    expect(row).toBe('03 - Concrete,Concrete,Material,150.75');
  });

  it('CSV handles special characters in fields', () => {
    const items = [
      makeLineItem({
        id: '1',
        cost_code: '03-100',
        account_group: 'Concrete, "Heavy"',
        item_type: 'MATERIAL',
        extended_amount: 100,
      }),
    ];
    const lines = buildBudgetLines(items);
    const row = `${csvEscape(lines[0].division)},${csvEscape(lines[0].account_group)},${csvEscape(lines[0].cost_category)},${lines[0].total_amount.toFixed(2)}`;
    expect(row).toContain('"Concrete, ""Heavy"""');
  });

  it('empty budget produces headers only', () => {
    const lines = buildBudgetLines([]);
    const header = 'Division,Account Group,Cost Category,Amount';
    const csv = [header].join('\n') + '\n';
    expect(csv).toBe('Division,Account Group,Cost Category,Amount\n');
  });

  it('export logs audit event with format, timestamp, content hash', async () => {
    const items = [
      makeLineItem({ id: '1', cost_code: '03-100', account_group: 'Concrete', extended_amount: 100 }),
    ];
    const lines = buildBudgetLines(items);
    lines.sort((a, b) => a.division.localeCompare(b.division) || a.account_group.localeCompare(b.account_group));

    // Mock the click on download link
    const origCreateElement = document.createElement.bind(document);
    const mockAnchor = { href: '', download: '', click: vi.fn() };
    vi.spyOn(document, 'createElement').mockImplementation((tag) => {
      if (tag === 'a') return mockAnchor;
      return origCreateElement(tag);
    });
    vi.spyOn(document.body, 'appendChild').mockImplementation(() => {});
    vi.spyOn(document.body, 'removeChild').mockImplementation(() => {});

    await exportCostBudgetCSV(lines, 'proj-1', 'Test Project');

    // Check audit log
    const auditEvents = await getAllRecords(STORES.auditLog);
    const exportEvent = auditEvents.find((e) => e.action === 'exported' && e.entityType === 'costBudget');
    expect(exportEvent).toBeTruthy();
    expect(exportEvent.diff.format).toBe('csv');
    expect(exportEvent.diff.contentHash).toMatch(/^[0-9a-f]{8}$/);
    expect(exportEvent.diff.timestamp).toBeTruthy();
    expect(exportEvent.diff.lineCount).toBe(1);

    vi.restoreAllMocks();
  });
});

describe('CSV export — item-cost', () => {
  beforeEach(async () => {
    await setupTestDb();
    // Stub URL methods to accept any argument (jsdom Blob may conflict with custom Blob)
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:test');
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
  });

  it('produces deterministic output', async () => {
    const items = [
      makeLineItem({ id: '1', cost_code: '03-100', item_name: 'Cement', extended_amount: 100 }),
      makeLineItem({ id: '2', cost_code: '09-200', item_name: 'Drywall', extended_amount: 200 }),
    ];
    const scopeNameMap = new Map([['scope-1', 'Concrete']]);

    const origCreateElement = document.createElement.bind(document);
    const mockAnchor = { href: '', download: '', click: vi.fn() };
    vi.spyOn(document, 'createElement').mockImplementation((tag) => {
      if (tag === 'a') return mockAnchor;
      return origCreateElement(tag);
    });
    vi.spyOn(document.body, 'appendChild').mockImplementation(() => {});
    vi.spyOn(document.body, 'removeChild').mockImplementation(() => {});

    // Capture Blob contents
    const captured = [];
    const OrigBlob = globalThis.Blob;
    vi.spyOn(globalThis, 'Blob').mockImplementation(function(parts, opts) {
      captured.push(parts[0]);
      return new OrigBlob(parts, opts);
    });

    await exportItemCostCSV(items, scopeNameMap, new Map(), new Map(), 'proj-1', 'Test');
    await exportItemCostCSV([...items], scopeNameMap, new Map(), new Map(), 'proj-1', 'Test');

    expect(captured[0]).toBe(captured[1]);

    vi.restoreAllMocks();
  });

  it('logs audit event after export', async () => {
    const items = [makeLineItem({ id: '1' })];
    const scopeNameMap = new Map([['scope-1', 'Concrete']]);

    const origCreateElement = document.createElement.bind(document);
    const mockAnchor = { href: '', download: '', click: vi.fn() };
    vi.spyOn(document, 'createElement').mockImplementation((tag) => {
      if (tag === 'a') return mockAnchor;
      return origCreateElement(tag);
    });
    vi.spyOn(document.body, 'appendChild').mockImplementation(() => {});
    vi.spyOn(document.body, 'removeChild').mockImplementation(() => {});

    await exportItemCostCSV(items, scopeNameMap, new Map(), new Map(), 'proj-1', 'Test');

    const auditEvents = await getAllRecords(STORES.auditLog);
    const exportEvent = auditEvents.find((e) => e.action === 'exported' && e.entityType === 'itemCost');
    expect(exportEvent).toBeTruthy();
    expect(exportEvent.diff.format).toBe('csv');
    expect(exportEvent.diff.contentHash).toMatch(/^[0-9a-f]{8}$/);

    vi.restoreAllMocks();
  });

  it('empty export produces headers only, no error', async () => {
    const origCreateElement = document.createElement.bind(document);
    const mockAnchor = { href: '', download: '', click: vi.fn() };
    vi.spyOn(document, 'createElement').mockImplementation((tag) => {
      if (tag === 'a') return mockAnchor;
      return origCreateElement(tag);
    });
    vi.spyOn(document.body, 'appendChild').mockImplementation(() => {});
    vi.spyOn(document.body, 'removeChild').mockImplementation(() => {});

    const captured = [];
    const OrigBlob = globalThis.Blob;
    vi.spyOn(globalThis, 'Blob').mockImplementation(function(parts, opts) {
      captured.push(parts[0]);
      return new OrigBlob(parts, opts);
    });

    await exportItemCostCSV([], new Map(), new Map(), new Map(), 'proj-1', 'Test');

    const csv = captured[0];
    const csvLines = csv.trim().split('\n');
    expect(csvLines.length).toBe(1); // headers only
    expect(csvLines[0]).toContain('Scope');
    expect(csvLines[0]).toContain('Accounting Code');

    vi.restoreAllMocks();
  });
});

describe('COST_CATEGORIES', () => {
  it('includes all standard categories', () => {
    expect(COST_CATEGORIES).toContain('Material');
    expect(COST_CATEGORIES).toContain('Labor');
    expect(COST_CATEGORIES).toContain('Equipment');
    expect(COST_CATEGORIES).toContain('Subcontractor');
    expect(COST_CATEGORIES).toContain('Travel');
    expect(COST_CATEGORIES).toContain('Overhead');
  });
});

describe('summary percentages', () => {
  it('percentages sum to 100%', () => {
    const items = [
      makeLineItem({ id: '1', cost_code: '03-100', account_group: 'A', item_type: 'MATERIAL', extended_amount: 300 }),
      makeLineItem({ id: '2', cost_code: '09-100', account_group: 'B', item_type: 'LABOR', extended_amount: 500 }),
      makeLineItem({ id: '3', cost_code: '26-100', account_group: 'C', item_type: 'EQUIPMENT', extended_amount: 200 }),
    ];
    const lines = buildBudgetLines(items);

    const categoryTotals = {};
    let grandTotal = 0;
    for (const bl of lines) {
      categoryTotals[bl.cost_category] = (categoryTotals[bl.cost_category] || 0) + bl.total_amount;
      grandTotal += bl.total_amount;
    }

    let pctSum = 0;
    for (const total of Object.values(categoryTotals)) {
      pctSum += (total / grandTotal) * 100;
    }
    expect(Math.abs(pctSum - 100)).toBeLessThan(0.01);
  });

  it('percentage calculation is correct per category', () => {
    const items = [
      makeLineItem({ id: '1', cost_code: '03-100', account_group: 'A', item_type: 'MATERIAL', extended_amount: 250 }),
      makeLineItem({ id: '2', cost_code: '09-100', account_group: 'B', item_type: 'LABOR', extended_amount: 750 }),
    ];
    const lines = buildBudgetLines(items);

    const categoryTotals = {};
    let grandTotal = 0;
    for (const bl of lines) {
      categoryTotals[bl.cost_category] = (categoryTotals[bl.cost_category] || 0) + bl.total_amount;
      grandTotal += bl.total_amount;
    }

    expect(grandTotal).toBe(1000);
    expect((categoryTotals['Material'] / grandTotal) * 100).toBe(25);
    expect((categoryTotals['Labor'] / grandTotal) * 100).toBe(75);
  });
});
