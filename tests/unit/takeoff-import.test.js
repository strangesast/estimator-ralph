/**
 * Unit tests for takeoff-import.js
 * Tests CSV parsing, format detection, scope detection, partition creation, and audit logging.
 */

import { describe, it, expect, beforeEach } from 'vitest';
import { setupTestDb } from '../helpers/db-setup.js';
import {
  parseCSV,
  normalizeHeader,
  parseNumber,
  detectFormat,
  parseItemCostFormat,
  parseConstructConnectFormat,
  detectScopeAssignments,
  storeImportedRecords,
  SAMPLE_ITEM_COST_CSV,
  SAMPLE_CC_CSV,
} from '../../src/takeoff-import.js';
import {
  STORES,
  putRecord,
  getAllRecords,
  markNeedsRecalculation,
} from '../../src/db.js';

// ===== CSV Parsing =====

describe('parseCSV', () => {
  it('parses simple CSV with headers and data rows', () => {
    const csv = 'a,b,c\n1,2,3\n4,5,6';
    const rows = parseCSV(csv);
    expect(rows).toEqual([['a', 'b', 'c'], ['1', '2', '3'], ['4', '5', '6']]);
  });

  it('handles quoted fields containing commas', () => {
    const csv = 'name,desc\n"Smith, John","A ""quoted"" value"';
    const rows = parseCSV(csv);
    expect(rows[1][0]).toBe('Smith, John');
    expect(rows[1][1]).toBe('A "quoted" value');
  });

  it('skips empty rows', () => {
    const csv = 'a,b\n\n1,2\n\n3,4\n';
    const rows = parseCSV(csv);
    expect(rows).toEqual([['a', 'b'], ['1', '2'], ['3', '4']]);
  });

  it('handles CRLF line endings', () => {
    const csv = 'a,b\r\n1,2\r\n3,4';
    const rows = parseCSV(csv);
    expect(rows).toEqual([['a', 'b'], ['1', '2'], ['3', '4']]);
  });

  it('returns empty array for empty string', () => {
    expect(parseCSV('')).toEqual([]);
  });

  it('returns empty array for string with only whitespace rows', () => {
    expect(parseCSV('\n\n\n')).toEqual([]);
  });
});

describe('normalizeHeader', () => {
  it('lowercases and replaces spaces/dashes/underscores with underscores', () => {
    expect(normalizeHeader('Area Designation 1')).toBe('area_designation_1');
    expect(normalizeHeader('Bid-Area-Tier-1')).toBe('bid_area_tier_1');
    expect(normalizeHeader('  Unit Cost  ')).toBe('unit_cost');
  });
});

describe('parseNumber', () => {
  it('strips $ and commas', () => {
    expect(parseNumber('$1,234.56')).toBe(1234.56);
  });

  it('returns fallback for empty/null/undefined', () => {
    expect(parseNumber('', 0)).toBe(0);
    expect(parseNumber(null, 99)).toBe(99);
    expect(parseNumber(undefined, -1)).toBe(-1);
  });

  it('returns fallback for non-numeric string', () => {
    expect(parseNumber('abc', 0)).toBe(0);
  });
});

// ===== Format Detection =====

describe('detectFormat', () => {
  it('detects item-cost format from headers', () => {
    const headers = ['Scope', 'Accounting Code', 'Item Name', 'Unit Cost'];
    expect(detectFormat(headers)).toBe('item-cost');
  });

  it('detects construct-connect format from headers', () => {
    const headers = ['No.', 'Bid Area Tier 1', 'Takeoff Item', 'Bid Total'];
    expect(detectFormat(headers)).toBe('construct-connect');
  });

  it('returns null for unrecognized headers', () => {
    const headers = ['Foo', 'Bar', 'Baz'];
    expect(detectFormat(headers)).toBeNull();
  });

  it('detects item-cost with alternate header names', () => {
    const headers = ['Scope', 'Acct Code', 'ItemName'];
    expect(detectFormat(headers)).toBe('item-cost');
  });

  it('detects construct-connect with alternate header names', () => {
    const headers = ['TakeoffItem', 'BidTotal'];
    expect(detectFormat(headers)).toBe('construct-connect');
  });
});

// ===== Item-Cost CSV Parsing =====

describe('parseItemCostFormat', () => {
  it('parses valid item-cost CSV with correct field mapping for all columns', () => {
    const rows = parseCSV(SAMPLE_ITEM_COST_CSV);
    const result = parseItemCostFormat(rows);

    expect(result.parsedRows.length).toBe(23);
    expect(result.warnings.length).toBe(0);

    // Check first row field mapping
    const first = result.parsedRows[0].data;
    expect(first.scope).toBe('Gypsum Underlayment');
    expect(first.area_designation_1).toBe('Level 1');
    expect(first.area_designation_2).toBe('Lobby');
    expect(first.area_designation_3).toBe('Zone A');
    expect(first.accounting_code).toBe('09-2100');
    expect(first.item_name).toBe('Gypsum Self-Leveling Underlayment');
    expect(first.cost_type).toBe('MATERIAL');
    expect(first.unit_cost).toBe(5.25);
    expect(first.takeoff_quantity).toBe(1200);
    expect(first.purchase_unit).toBe('SF');
    expect(first.extended_cost).toBe(6300);
    expect(first.measured_quantity).toBe(1200);
    expect(first.takeoff_unit).toBe('SF');
    expect(first.plan_name).toBe('Floor Plan L1');
    expect(first.item_description).toBe('Self-leveling gypsum pour');
    expect(first.takeoff_name).toBe('L1 Lobby Underlayment');
  });

  it('sets detectedScope from scope column', () => {
    const rows = parseCSV(SAMPLE_ITEM_COST_CSV);
    const result = parseItemCostFormat(rows);
    expect(result.parsedRows[0].detectedScope).toBe('Gypsum Underlayment');
    expect(result.parsedRows[6].detectedScope).toBe('Metal Framing');
  });

  it('generates warnings for missing scope field', () => {
    const csv = 'Scope,Item Name,Unit Cost\n,Widget,$10.00';
    const rows = parseCSV(csv);
    const result = parseItemCostFormat(rows);
    expect(result.parsedRows.length).toBe(1);
    expect(result.warnings.some(w => w.includes('missing scope'))).toBe(true);
  });

  it('generates warnings for non-numeric unit cost', () => {
    const csv = 'Scope,Item Name,Unit Cost\nTestScope,Widget,abc';
    const rows = parseCSV(csv);
    const result = parseItemCostFormat(rows);
    expect(result.warnings.some(w => w.includes('non-numeric unit cost'))).toBe(true);
  });

  it('generates warnings for non-numeric takeoff quantity', () => {
    const csv = 'Scope,Item Name,Takeoff Quantity\nTestScope,Widget,xyz';
    const rows = parseCSV(csv);
    const result = parseItemCostFormat(rows);
    expect(result.warnings.some(w => w.includes('non-numeric takeoff quantity'))).toBe(true);
  });

  it('skips rows with no item name and no scope', () => {
    const csv = 'Scope,Item Name,Unit Cost\n,,$10.00\nTestScope,Widget,$5.00';
    const rows = parseCSV(csv);
    const result = parseItemCostFormat(rows);
    expect(result.parsedRows.length).toBe(1);
    expect(result.parsedRows[0].data.item_name).toBe('Widget');
    expect(result.warnings.some(w => w.includes('skipped'))).toBe(true);
  });

  it('handles CSV with quoted fields containing commas', () => {
    const csv = 'Scope,Item Name,Item Description,Unit Cost\nDrywall,"Compound, Joint","Multi-purpose, all-areas",$0.35';
    const rows = parseCSV(csv);
    const result = parseItemCostFormat(rows);
    expect(result.parsedRows[0].data.item_name).toBe('Compound, Joint');
    expect(result.parsedRows[0].data.item_description).toBe('Multi-purpose, all-areas');
  });

  it('handles currency-formatted cost values', () => {
    const csv = 'Scope,Item Name,Unit Cost,Extended Cost\nTest,Widget,"$1,234.56","$12,345.60"';
    const rows = parseCSV(csv);
    const result = parseItemCostFormat(rows);
    expect(result.parsedRows[0].data.unit_cost).toBe(1234.56);
    expect(result.parsedRows[0].data.extended_cost).toBe(12345.60);
  });
});

// ===== Construct Connect CSV Parsing =====

describe('parseConstructConnectFormat', () => {
  it('parses valid Construct Connect CSV with correct field mapping', () => {
    const rows = parseCSV(SAMPLE_CC_CSV);
    const result = parseConstructConnectFormat(rows);

    expect(result.parsedRows.length).toBe(14);
    expect(result.warnings.length).toBe(0);

    const first = result.parsedRows[0].data;
    expect(first.no).toBe('1');
    expect(first.notes).toBe('');
    expect(first.bid_area_tier_1).toBe('Gypsum Underlayment');
    expect(first.bid_area_tier_2).toBe('Level 1');
    expect(first.takeoff_item).toBe('Self-Leveling Underlayment');
    expect(first.result).toBe(2050);
    expect(first.uom).toBe('SF');
    expect(first.bid_total).toBe(10762.50);
    expect(first.subtotal).toBe(10762.50);
  });

  it('uses bid_area_tier_1 as detectedScope', () => {
    const rows = parseCSV(SAMPLE_CC_CSV);
    const result = parseConstructConnectFormat(rows);
    expect(result.parsedRows[0].detectedScope).toBe('Gypsum Underlayment');
    expect(result.parsedRows[3].detectedScope).toBe('Metal Framing');
  });

  it('skips rows with no takeoff item and no bid area', () => {
    const csv = 'No.,Bid Area Tier 1,Takeoff Item,Bid Total\n1,,,$100\n2,Metal Framing,Studs,$500';
    const rows = parseCSV(csv);
    const result = parseConstructConnectFormat(rows);
    expect(result.parsedRows.length).toBe(1);
    expect(result.parsedRows[0].data.bid_area_tier_1).toBe('Metal Framing');
  });

  it('generates warning for non-numeric bid total', () => {
    const csv = 'Bid Area Tier 1,Takeoff Item,Bid Total\nFraming,Studs,abc';
    const rows = parseCSV(csv);
    const result = parseConstructConnectFormat(rows);
    expect(result.warnings.some(w => w.includes('non-numeric bid total'))).toBe(true);
  });

  it('generates warning for missing bid area', () => {
    const csv = 'Bid Area Tier 1,Takeoff Item,Bid Total\n,Studs,$500';
    const rows = parseCSV(csv);
    const result = parseConstructConnectFormat(rows);
    expect(result.warnings.some(w => w.includes('missing bid area'))).toBe(true);
  });
});

// ===== Scope Detection =====

describe('detectScopeAssignments', () => {
  const scopeDefs = [
    { id: 'sd1', code: 'GYP', name: 'Gypsum Underlayment', category: 'Flooring', takeoff_categories: ['gypsum', 'underlayment'] },
    { id: 'sd2', code: 'MF', name: 'Metal Framing', category: 'Structural', takeoff_categories: ['framing', 'metal'] },
    { id: 'sd3', code: 'ACT', name: 'Acoustical Ceilings', category: 'Ceilings', takeoff_categories: ['acoustical', 'ceiling'] },
  ];

  const selections = [
    { id: 'sel1', projectId: 'p1', scopeDefinitionId: 'sd1', active: true, activated_template_ids: [] },
    { id: 'sel2', projectId: 'p1', scopeDefinitionId: 'sd2', active: true, activated_template_ids: [] },
    { id: 'sel3', projectId: 'p1', scopeDefinitionId: 'sd3', active: true, activated_template_ids: [] },
  ];

  it('matches records to scope definitions by scope field (name match)', () => {
    const parsedRows = [
      { data: {}, warnings: [], detectedScope: 'Gypsum Underlayment' },
      { data: {}, warnings: [], detectedScope: 'Gypsum Underlayment' },
      { data: {}, warnings: [], detectedScope: 'Metal Framing' },
    ];
    const assignments = detectScopeAssignments(parsedRows, selections, scopeDefs);
    const gypsum = assignments.find(a => a.scopeName === 'Gypsum Underlayment');
    const metal = assignments.find(a => a.scopeName === 'Metal Framing');
    expect(gypsum).toBeDefined();
    expect(gypsum.rowIndices.length).toBe(2);
    expect(metal).toBeDefined();
    expect(metal.rowIndices.length).toBe(1);
  });

  it('matches records by takeoff_categories (partial match)', () => {
    const parsedRows = [
      { data: {}, warnings: [], detectedScope: 'ceiling' },
    ];
    const assignments = detectScopeAssignments(parsedRows, selections, scopeDefs);
    const ceiling = assignments.find(a => a.scopeDefinitionId === 'sd3');
    expect(ceiling).toBeDefined();
    expect(ceiling.rowIndices).toEqual([0]);
  });

  it('matches records by scope code', () => {
    const parsedRows = [
      { data: {}, warnings: [], detectedScope: 'MF' },
    ];
    const assignments = detectScopeAssignments(parsedRows, selections, scopeDefs);
    const metal = assignments.find(a => a.scopeDefinitionId === 'sd2');
    expect(metal).toBeDefined();
    expect(metal.rowIndices).toEqual([0]);
  });

  it('puts unmatched rows in Unassigned bucket', () => {
    const parsedRows = [
      { data: {}, warnings: [], detectedScope: 'Unknown Scope XYZ' },
    ];
    const assignments = detectScopeAssignments(parsedRows, selections, scopeDefs);
    const unassigned = assignments.find(a => a.scopeSelectionId === '__unassigned__');
    expect(unassigned).toBeDefined();
    expect(unassigned.rowIndices).toEqual([0]);
  });

  it('puts rows with null detectedScope in Unassigned bucket', () => {
    const parsedRows = [
      { data: {}, warnings: [], detectedScope: null },
    ];
    const assignments = detectScopeAssignments(parsedRows, selections, scopeDefs);
    const unassigned = assignments.find(a => a.scopeSelectionId === '__unassigned__');
    expect(unassigned).toBeDefined();
  });

  it('skips inactive selections', () => {
    const inactiveSelections = [
      { id: 'sel1', projectId: 'p1', scopeDefinitionId: 'sd1', active: false, activated_template_ids: [] },
    ];
    const parsedRows = [
      { data: {}, warnings: [], detectedScope: 'Gypsum Underlayment' },
    ];
    const assignments = detectScopeAssignments(parsedRows, inactiveSelections, scopeDefs);
    expect(assignments.every(a => a.scopeSelectionId === '__unassigned__')).toBe(true);
  });

  it('merges rows with same scope into single assignment', () => {
    const parsedRows = [
      { data: {}, warnings: [], detectedScope: 'Gypsum Underlayment' },
      { data: {}, warnings: [], detectedScope: 'gypsum underlayment' },
    ];
    const assignments = detectScopeAssignments(parsedRows, selections, scopeDefs);
    const gypsum = assignments.find(a => a.scopeName === 'Gypsum Underlayment');
    expect(gypsum.rowIndices.length).toBe(2);
  });
});

// ===== Partition Creation and Import Storage =====

describe('storeImportedRecords', () => {
  beforeEach(async () => {
    await setupTestDb();
  });

  it('creates partitions grouped by scope assignment', async () => {
    const takeoffFile = await putRecord(STORES.takeoffFiles, {
      projectId: 'p1',
      scopeSelectionId: 'sel1',
      filename: 'test.csv',
      format: 'item-cost',
      rowCount: 3,
      warnings: [],
    });

    const assignments = [
      { scopeSelectionId: 'sel1', scopeDefinitionId: 'sd1', scopeName: 'Scope A', rowIndices: [0, 1] },
      { scopeSelectionId: 'sel2', scopeDefinitionId: 'sd2', scopeName: 'Scope B', rowIndices: [2] },
    ];
    const parsedRows = [
      { data: { item_name: 'A1' }, warnings: [], detectedScope: 'Scope A' },
      { data: { item_name: 'A2' }, warnings: [], detectedScope: 'Scope A' },
      { data: { item_name: 'B1' }, warnings: [], detectedScope: 'Scope B' },
    ];

    const { partitions, totalRecords } = await storeImportedRecords('p1', 'sel1', takeoffFile, assignments, parsedRows);

    expect(partitions.length).toBe(2);
    expect(totalRecords).toBe(3);

    const partition1 = partitions.find(p => p.scopeName === 'Scope A');
    expect(partition1.recordCount).toBe(2);

    const partition2 = partitions.find(p => p.scopeName === 'Scope B');
    expect(partition2.recordCount).toBe(1);
  });

  it('stores individual records with correct partition IDs', async () => {
    const takeoffFile = await putRecord(STORES.takeoffFiles, {
      projectId: 'p1',
      scopeSelectionId: 'sel1',
      filename: 'test.csv',
      format: 'item-cost',
      rowCount: 2,
      warnings: [],
    });

    const assignments = [
      { scopeSelectionId: 'sel1', scopeDefinitionId: 'sd1', scopeName: 'Scope A', rowIndices: [0, 1] },
    ];
    const parsedRows = [
      { data: { item_name: 'Widget', unit_cost: 10 }, warnings: [], detectedScope: 'Scope A' },
      { data: { item_name: 'Gadget', unit_cost: 20 }, warnings: [], detectedScope: 'Scope A' },
    ];

    const { partitions } = await storeImportedRecords('p1', 'sel1', takeoffFile, assignments, parsedRows);
    const allRecords = await getAllRecords(STORES.records);
    const scopeRecords = allRecords.filter(r => r.projectId === 'p1');

    expect(scopeRecords.length).toBe(2);
    expect(scopeRecords.every(r => r.partitionId === partitions[0].id)).toBe(true);
    expect(scopeRecords.map(r => r.data.item_name).sort()).toEqual(['Gadget', 'Widget']);
  });

  it('skips unassigned rows', async () => {
    const takeoffFile = await putRecord(STORES.takeoffFiles, {
      projectId: 'p1',
      scopeSelectionId: 'sel1',
      filename: 'test.csv',
      format: 'item-cost',
      rowCount: 2,
      warnings: [],
    });

    const assignments = [
      { scopeSelectionId: '__unassigned__', scopeDefinitionId: '', scopeName: 'Unassigned', rowIndices: [0] },
      { scopeSelectionId: 'sel1', scopeDefinitionId: 'sd1', scopeName: 'Scope A', rowIndices: [1] },
    ];
    const parsedRows = [
      { data: { item_name: 'Orphan' }, warnings: [], detectedScope: null },
      { data: { item_name: 'Assigned' }, warnings: [], detectedScope: 'Scope A' },
    ];

    const { partitions, totalRecords } = await storeImportedRecords('p1', 'sel1', takeoffFile, assignments, parsedRows);
    expect(partitions.length).toBe(1);
    expect(totalRecords).toBe(1);
  });

  it('flags active calculations for recalculation after import', async () => {
    // Create an active calculation for the scope
    const calc = await putRecord(STORES.activeCalculations, {
      projectId: 'p1',
      scopeSelectionId: 'sel1',
      templateId: 'tmpl1',
      name: 'Test Calc',
    });

    const takeoffFile = await putRecord(STORES.takeoffFiles, {
      projectId: 'p1',
      scopeSelectionId: 'sel1',
      filename: 'test.csv',
      format: 'item-cost',
      rowCount: 1,
      warnings: [],
    });

    const assignments = [
      { scopeSelectionId: 'sel1', scopeDefinitionId: 'sd1', scopeName: 'Scope A', rowIndices: [0] },
    ];
    const parsedRows = [
      { data: { item_name: 'Widget' }, warnings: [], detectedScope: 'Scope A' },
    ];

    await storeImportedRecords('p1', 'sel1', takeoffFile, assignments, parsedRows);

    // Check that the calculation was flagged
    const allCalcs = await getAllRecords(STORES.activeCalculations);
    const updated = allCalcs.find(c => c.id === calc.id);
    expect(updated.needsRecalculation).toBe(true);
  });
});

// ===== Audit Event Logging (via storeImportedRecords + performImport pattern) =====

describe('audit event logging', () => {
  beforeEach(async () => {
    await setupTestDb();
  });

  it('storeImportedRecords creates records that can be audited', async () => {
    const takeoffFile = await putRecord(STORES.takeoffFiles, {
      projectId: 'p1',
      scopeSelectionId: 'sel1',
      filename: 'audit-test.csv',
      format: 'item-cost',
      rowCount: 2,
      warnings: ['Row 3: warning'],
    });

    const assignments = [
      { scopeSelectionId: 'sel1', scopeDefinitionId: 'sd1', scopeName: 'Scope A', rowIndices: [0, 1] },
    ];
    const parsedRows = [
      { data: { item_name: 'A' }, warnings: [], detectedScope: 'Scope A' },
      { data: { item_name: 'B' }, warnings: [], detectedScope: 'Scope A' },
    ];

    const { totalRecords } = await storeImportedRecords('p1', 'sel1', takeoffFile, assignments, parsedRows);
    expect(totalRecords).toBe(2);

    // The audit event is logged by performImport (UI function), not storeImportedRecords directly.
    // Verify we can log an audit event with the expected shape.
    const { logAuditEvent } = await import('../../src/db.js');
    await logAuditEvent('imported', 'takeoffFiles', takeoffFile.id, null, 'estimator', {
      filename: 'audit-test.csv',
      format: 'item-cost',
      rowCount: totalRecords,
      scopeAssignments: { 'Scope A': 2 },
      warningCount: 1,
    });

    const auditLogs = await getAllRecords(STORES.auditLog);
    const importEvent = auditLogs.find(e => e.action === 'imported' && e.entityType === 'takeoffFiles');
    expect(importEvent).toBeDefined();
    expect(importEvent.diff.filename).toBe('audit-test.csv');
    expect(importEvent.diff.rowCount).toBe(2);
    expect(importEvent.diff.scopeAssignments['Scope A']).toBe(2);
    expect(importEvent.diff.warningCount).toBe(1);
  });
});

// ===== Empty / Headers-only CSV =====

describe('empty and headers-only CSV', () => {
  it('empty CSV — parseCSV returns empty array', () => {
    const rows = parseCSV('');
    expect(rows.length).toBe(0);
  });

  it('CSV with only headers (no data rows) — parseCSV returns single row', () => {
    const csv = 'Scope,Item Name,Unit Cost';
    const rows = parseCSV(csv);
    expect(rows.length).toBe(1);
    // processCSVText checks rawRows.length < 2 and alerts
  });

  it('headers-only item-cost CSV returns zero parsed rows', () => {
    const csv = 'Scope,Item Name,Unit Cost';
    const rows = parseCSV(csv);
    const result = parseItemCostFormat(rows);
    expect(result.parsedRows.length).toBe(0);
    expect(result.warnings.length).toBe(0);
  });

  it('headers-only construct-connect CSV returns zero parsed rows', () => {
    const csv = 'Bid Area Tier 1,Takeoff Item,Bid Total';
    const rows = parseCSV(csv);
    const result = parseConstructConnectFormat(rows);
    expect(result.parsedRows.length).toBe(0);
    expect(result.warnings.length).toBe(0);
  });
});

// ===== Sample CSV data validation =====

describe('sample CSV data', () => {
  it('SAMPLE_ITEM_COST_CSV has 23 data rows', () => {
    const rows = parseCSV(SAMPLE_ITEM_COST_CSV);
    // First row is header
    expect(rows.length).toBe(24);
    const result = parseItemCostFormat(rows);
    expect(result.parsedRows.length).toBe(23);
  });

  it('SAMPLE_CC_CSV has 14 data rows', () => {
    const rows = parseCSV(SAMPLE_CC_CSV);
    expect(rows.length).toBe(15);
    const result = parseConstructConnectFormat(rows);
    expect(result.parsedRows.length).toBe(14);
  });

  it('SAMPLE_ITEM_COST_CSV covers multiple scopes', () => {
    const rows = parseCSV(SAMPLE_ITEM_COST_CSV);
    const result = parseItemCostFormat(rows);
    const scopes = [...new Set(result.parsedRows.map(r => r.data.scope))];
    expect(scopes.length).toBeGreaterThanOrEqual(5);
    expect(scopes).toContain('Gypsum Underlayment');
    expect(scopes).toContain('Metal Framing');
    expect(scopes).toContain('Acoustical Ceilings');
    expect(scopes).toContain('Interior Demolition');
    expect(scopes).toContain('Drywall & Finishing');
  });

  it('SAMPLE_CC_CSV covers multiple scopes via bid_area_tier_1', () => {
    const rows = parseCSV(SAMPLE_CC_CSV);
    const result = parseConstructConnectFormat(rows);
    const scopes = [...new Set(result.parsedRows.map(r => r.data.bid_area_tier_1))];
    expect(scopes.length).toBeGreaterThanOrEqual(4);
  });
});
