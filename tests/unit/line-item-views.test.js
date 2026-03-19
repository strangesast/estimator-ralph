/**
 * Unit tests for line-item-views.js — grouping, filtering, scope subtotals, and value classification.
 * Tests the data/logic layer, not DOM rendering details.
 */

import { describe, it, expect, beforeEach } from 'vitest';
import { setupTestDb } from '../helpers/db-setup.js';
import { putRecord, STORES } from '../../src/db.js';
import {
  renderLineItemView,
  VIEW_CONFIGS,
  classifyValueType,
  getExplanationForField,
} from '../../src/line-item-views.js';

// ===== Helper to create a DOM container =====
function createContainer() {
  const div = document.createElement('div');
  document.body.appendChild(div);
  return div;
}

// ===== Helpers to create test data =====
async function createProject(id = 'proj-1') {
  await putRecord(STORES.projects, {
    id,
    name: 'Test Project',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  });
  return id;
}

async function createScopeSelection(id, projectId, scopeDefId, active = true) {
  await putRecord(STORES.scopeSelections, {
    id,
    projectId,
    scopeDefinitionId: scopeDefId,
    active,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  });
}

async function createScopeDefinition(id, name, category = 'General') {
  await putRecord(STORES.scopeDefinitions, {
    id,
    code: name.toUpperCase().replace(/\s/g, '-'),
    name,
    category,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  });
}

function makeLineItem(overrides = {}) {
  return {
    id: `li-${Math.random().toString(36).slice(2)}`,
    projectId: 'proj-1',
    scopeSelectionId: 'scope-sel-1',
    calculationId: 'calc-1',
    templateId: 'tmpl-1',
    cost_code: '03-100',
    account_group: 'Concrete',
    item_name: 'Concrete Foundation',
    item_type: 'material',
    category: 'material',
    quantity: 100,
    cost_quantity: 105,
    unit_rate: 12.50,
    extended_amount: 1312.50,
    waste_percent: 5,
    uom: 'CY',
    description: 'Concrete Foundation',
    amount: 1312.50,
    hash: 'abc12345',
    explanation_json: {
      quantity: '100 CY from takeoff records',
      cost_quantity: '100 × (1 + 5%) = 105 CY',
      unit_rate: '$12.50/CY (from Catalog: Material Codes)',
      waste_percent: '5% (user-entered)',
      extended_amount: 'CEIL(105) × $12.50 = $1,312.50',
    },
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    ...overrides,
  };
}

async function seedLineItem(overrides = {}) {
  const li = makeLineItem(overrides);
  await putRecord(STORES.lineItems, li);
  return li;
}

// ===== Tests =====

describe('line-item-views', () => {
  let container;

  beforeEach(async () => {
    await setupTestDb();
    container = createContainer();
  });

  // ===== classifyValueType =====
  describe('classifyValueType', () => {
    it('classifies catalog lookup values', () => {
      const expl = { unit_rate: '$12.50/CY (from catalog: Material Codes)' };
      expect(classifyValueType('unit_rate', expl)).toBe('catalog-lookup');
    });

    it('classifies LOOKUP keyword as catalog', () => {
      const expl = { unit_rate: 'LOOKUP(material_codes, code)' };
      expect(classifyValueType('unit_rate', expl)).toBe('catalog-lookup');
    });

    it('classifies takeoff-derived values', () => {
      const expl = { quantity: '100 CY from takeoff records' };
      expect(classifyValueType('quantity', expl)).toBe('takeoff-derived');
    });

    it('classifies record-based as takeoff-derived', () => {
      const expl = { quantity: 'per record value' };
      expect(classifyValueType('quantity', expl)).toBe('takeoff-derived');
    });

    it('classifies calculated values with equals sign', () => {
      const expl = { cost_quantity: '100 × 1.05 = 105' };
      expect(classifyValueType('cost_quantity', expl)).toBe('calculated');
    });

    it('classifies CEIL as calculated', () => {
      const expl = { extended_amount: 'CEIL(105) × $12.50' };
      expect(classifyValueType('extended_amount', expl)).toBe('calculated');
    });

    it('classifies multiplication symbol as calculated', () => {
      const expl = { cost_quantity: '100 × 1.05' };
      expect(classifyValueType('cost_quantity', expl)).toBe('calculated');
    });

    it('classifies plain values as user-entered', () => {
      const expl = { waste_percent: '5%' };
      expect(classifyValueType('waste_percent', expl)).toBe('user-entered');
    });

    it('handles missing field gracefully', () => {
      const expl = {};
      expect(classifyValueType('unknown_field', expl)).toBe('user-entered');
    });
  });

  // ===== getExplanationForField =====
  describe('getExplanationForField', () => {
    const explanationJson = {
      quantity: 'qty explanation',
      unit_rate: 'rate explanation',
      extended_amount: 'ext explanation',
      waste_percent: 'waste explanation',
      cost_quantity: 'cq explanation',
    };

    it('maps qty to quantity', () => {
      expect(getExplanationForField('qty', explanationJson)).toBe('qty explanation');
    });

    it('maps rate to unit_rate', () => {
      expect(getExplanationForField('rate', explanationJson)).toBe('rate explanation');
    });

    it('maps ext to extended_amount', () => {
      expect(getExplanationForField('ext', explanationJson)).toBe('ext explanation');
    });

    it('maps waste to waste_percent', () => {
      expect(getExplanationForField('waste', explanationJson)).toBe('waste explanation');
    });

    it('maps cq to cost_quantity', () => {
      expect(getExplanationForField('cq', explanationJson)).toBe('cq explanation');
    });

    it('returns empty string for unknown field', () => {
      expect(getExplanationForField('unknown', explanationJson)).toBe('');
    });

    it('returns empty string for null explanationJson', () => {
      expect(getExplanationForField('qty', null)).toBe('');
    });

    it('returns empty string for undefined explanationJson', () => {
      expect(getExplanationForField('qty', undefined)).toBe('');
    });
  });

  // ===== VIEW_CONFIGS =====
  describe('VIEW_CONFIGS', () => {
    it('has material-takeoff config', () => {
      const config = VIEW_CONFIGS['material-takeoff'];
      expect(config).toBeDefined();
      expect(config.itemTypes).toEqual(['material']);
      expect(config.title).toBe('Material Costs');
    });

    it('has labor config', () => {
      const config = VIEW_CONFIGS.labor;
      expect(config).toBeDefined();
      expect(config.itemTypes).toEqual(['labor']);
      expect(config.title).toBe('Labor Costs');
    });

    it('has equipment config with equipment and travel types', () => {
      const config = VIEW_CONFIGS.equipment;
      expect(config).toBeDefined();
      expect(config.itemTypes).toEqual(['equipment', 'travel']);
      expect(config.title).toBe('Equipment & Travel Costs');
    });

    it('each config has required fields', () => {
      for (const [key, config] of Object.entries(VIEW_CONFIGS)) {
        expect(config.title).toBeTruthy();
        expect(config.headerDescription).toBeTruthy();
        expect(config.emptyTitle).toBeTruthy();
        expect(config.emptyDescription).toBeTruthy();
        expect(Array.isArray(config.itemTypes)).toBe(true);
        expect(config.itemTypes.length).toBeGreaterThan(0);
      }
    });
  });

  // ===== renderLineItemView: grouping by scope =====
  describe('group line items by scope', () => {
    it('groups items under correct scope headers', async () => {
      const projectId = await createProject();
      await createScopeDefinition('sd-1', 'Concrete');
      await createScopeDefinition('sd-2', 'Masonry');
      await createScopeSelection('scope-sel-1', projectId, 'sd-1');
      await createScopeSelection('scope-sel-2', projectId, 'sd-2');

      await seedLineItem({ scopeSelectionId: 'scope-sel-1', item_name: 'Foundation', extended_amount: 1000 });
      await seedLineItem({ scopeSelectionId: 'scope-sel-2', item_name: 'Block Wall', extended_amount: 2000 });

      await renderLineItemView(container, projectId, 'material-takeoff');

      const scopeHeaders = container.querySelectorAll('.li-scope__title');
      const scopeNames = Array.from(scopeHeaders).map((h) => h.textContent);
      expect(scopeNames).toContain('Concrete');
      expect(scopeNames).toContain('Masonry');
    });

    it('shows scope subtotals', async () => {
      const projectId = await createProject();
      await createScopeDefinition('sd-1', 'Concrete');
      await createScopeSelection('scope-sel-1', projectId, 'sd-1');

      await seedLineItem({ scopeSelectionId: 'scope-sel-1', extended_amount: 500 });
      await seedLineItem({ scopeSelectionId: 'scope-sel-1', extended_amount: 700, item_name: 'Rebar', cost_code: '03-200' });

      await renderLineItemView(container, projectId, 'material-takeoff');

      const scopeTotal = container.querySelector('.li-scope__total');
      expect(scopeTotal).toBeTruthy();
      // The scope total shows the aggregated total from aggregateScopeLineItems
      expect(scopeTotal.textContent).toBeTruthy();
    });
  });

  // ===== renderLineItemView: grouping by cost code within scope =====
  describe('group by cost code within scope', () => {
    it('renders cost code group headers', async () => {
      const projectId = await createProject();
      await createScopeDefinition('sd-1', 'Concrete');
      await createScopeSelection('scope-sel-1', projectId, 'sd-1');

      await seedLineItem({ cost_code: '03-100', item_name: 'Foundation' });
      await seedLineItem({ cost_code: '03-200', item_name: 'Rebar' });

      await renderLineItemView(container, projectId, 'material-takeoff');

      const ccHeaders = container.querySelectorAll('.li-table__cc-header');
      const ccTexts = Array.from(ccHeaders).map((h) => h.textContent);
      expect(ccTexts.some((t) => t.includes('03-100'))).toBe(true);
      expect(ccTexts.some((t) => t.includes('03-200'))).toBe(true);
    });
  });

  // ===== Scope subtotal calculation with scope-level rounding =====
  describe('scope subtotal with scope-level rounding', () => {
    it('applies CEIL to summed cost_quantity across records', async () => {
      const projectId = await createProject();
      await createScopeDefinition('sd-1', 'Concrete');
      await createScopeSelection('scope-sel-1', projectId, 'sd-1');

      // Three items with fractional cost_quantity that share the same grouping key
      await seedLineItem({
        item_name: 'Bags', cost_code: '03-100', cost_quantity: 10.1,
        quantity: 10, unit_rate: 5, extended_amount: 50.50,
      });
      await seedLineItem({
        item_name: 'Bags', cost_code: '03-100', cost_quantity: 10.2,
        quantity: 10, unit_rate: 5, extended_amount: 51.00,
      });
      await seedLineItem({
        item_name: 'Bags', cost_code: '03-100', cost_quantity: 10.3,
        quantity: 10, unit_rate: 5, extended_amount: 51.50,
      });

      await renderLineItemView(container, projectId, 'material-takeoff');

      // The aggregation row should show CEIL(30.6) = 31 in the quantity column
      const aggRows = container.querySelectorAll('.li-table__agg-row');
      expect(aggRows.length).toBe(1); // All three group into one aggregation

      // Check the quantity cell (4th td in the row)
      const cells = aggRows[0].querySelectorAll('td');
      const qtyCell = cells[3]; // Qty column
      expect(qtyCell.textContent).toBe('31'); // CEIL(30.6) = 31
    });
  });

  // ===== Filter by item_type =====
  describe('filter by item_type', () => {
    beforeEach(async () => {
      const projectId = await createProject();
      await createScopeDefinition('sd-1', 'General');
      await createScopeSelection('scope-sel-1', projectId, 'sd-1');

      // Seed one of each type
      await seedLineItem({ item_type: 'material', category: 'material', item_name: 'Concrete' });
      await seedLineItem({ item_type: 'labor', category: 'labor', item_name: 'Carpenter' });
      await seedLineItem({ item_type: 'equipment', category: 'equipment', item_name: 'Crane' });
      await seedLineItem({ item_type: 'travel', category: 'travel', item_name: 'Mileage' });
    });

    it('material-takeoff shows only material items', async () => {
      await renderLineItemView(container, 'proj-1', 'material-takeoff');
      const aggRows = container.querySelectorAll('.li-table__agg-row');
      expect(aggRows.length).toBe(1);
      expect(aggRows[0].textContent).toContain('Concrete');
    });

    it('labor view shows only labor items', async () => {
      await renderLineItemView(container, 'proj-1', 'labor');
      const aggRows = container.querySelectorAll('.li-table__agg-row');
      expect(aggRows.length).toBe(1);
      expect(aggRows[0].textContent).toContain('Carpenter');
    });

    it('equipment view shows equipment and travel items', async () => {
      await renderLineItemView(container, 'proj-1', 'equipment');
      const aggRows = container.querySelectorAll('.li-table__agg-row');
      expect(aggRows.length).toBe(2);
      const text = Array.from(aggRows).map((r) => r.textContent).join(' ');
      expect(text).toContain('Crane');
      expect(text).toContain('Mileage');
    });
  });

  // ===== Column visibility toggle =====
  describe('column visibility toggle', () => {
    it('starts with basic columns (no waste/cost qty/uom)', async () => {
      const projectId = await createProject();
      await createScopeDefinition('sd-1', 'Concrete');
      await createScopeSelection('scope-sel-1', projectId, 'sd-1');
      await seedLineItem();

      await renderLineItemView(container, projectId, 'material-takeoff');

      const headers = container.querySelectorAll('th');
      const headerTexts = Array.from(headers).map((h) => h.textContent);
      expect(headerTexts).toContain('Item Name');
      expect(headerTexts).toContain('Extended');
      expect(headerTexts).not.toContain('Waste %');
      expect(headerTexts).not.toContain('Cost Qty');
      expect(headerTexts).not.toContain('UOM');
    });

    it('shows additional columns after toggle', async () => {
      const projectId = await createProject();
      await createScopeDefinition('sd-1', 'Concrete');
      await createScopeSelection('scope-sel-1', projectId, 'sd-1');
      await seedLineItem();

      await renderLineItemView(container, projectId, 'material-takeoff');

      // Find and click the toggle checkbox
      const toggle = container.querySelector('.li-toggle-input');
      expect(toggle).toBeTruthy();
      toggle.checked = true;
      toggle.dispatchEvent(new Event('change'));

      // Wait for re-render
      await new Promise((r) => setTimeout(r, 10));

      const headers = container.querySelectorAll('th');
      const headerTexts = Array.from(headers).map((h) => h.textContent);
      expect(headerTexts).toContain('Waste %');
      expect(headerTexts).toContain('Cost Qty');
      expect(headerTexts).toContain('UOM');
    });
  });

  // ===== Empty state =====
  describe('empty state', () => {
    it('shows empty state when no line items exist', async () => {
      const projectId = await createProject();

      await renderLineItemView(container, projectId, 'material-takeoff');

      const emptyEl = container.querySelector('.empty-state');
      expect(emptyEl).toBeTruthy();
      expect(emptyEl.textContent).toContain('No material line items');
    });

    it('shows labor empty state for labor view', async () => {
      const projectId = await createProject();

      await renderLineItemView(container, projectId, 'labor');

      const emptyEl = container.querySelector('.empty-state');
      expect(emptyEl).toBeTruthy();
      expect(emptyEl.textContent).toContain('No labor line items');
    });

    it('shows equipment empty state for equipment view', async () => {
      const projectId = await createProject();

      await renderLineItemView(container, projectId, 'equipment');

      const emptyEl = container.querySelector('.empty-state');
      expect(emptyEl).toBeTruthy();
      expect(emptyEl.textContent).toContain('No equipment or travel line items');
    });

    it('shows unknown view error for invalid view type', async () => {
      const projectId = await createProject();

      await renderLineItemView(container, projectId, 'invalid-type');

      const emptyEl = container.querySelector('.empty-state');
      expect(emptyEl).toBeTruthy();
      expect(emptyEl.textContent).toContain('Unknown view');
    });

    it('shows project not found for missing project', async () => {
      await renderLineItemView(container, 'nonexistent-id', 'material-takeoff');

      const emptyEl = container.querySelector('.empty-state');
      expect(emptyEl).toBeTruthy();
      expect(emptyEl.textContent).toContain('Project not found');
    });
  });
});
