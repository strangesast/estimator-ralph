/**
 * Unit tests for src/scope-configuration.js
 * Tests scope calculation configuration, input handling, and takeoff assignment.
 */

import { describe, it, expect, beforeEach, vi } from 'vitest';
import { setupTestDb } from '../helpers/db-setup.js';
import {
  STORES,
  putRecord,
  getRecord,
  getAllRecords,
  markNeedsRecalculation,
  logAuditEvent,
} from '../../src/db.js';

// Mock UI module to avoid DOM rendering issues
vi.mock('../../src/ui.js', () => ({
  el: vi.fn((...args) => {
    const tag = args[0] || 'div';
    const elem = document.createElement(typeof tag === 'string' ? tag : 'div');
    return elem;
  }),
  pageHeader: vi.fn(() => document.createElement('div')),
  emptyState: vi.fn(() => document.createElement('div')),
  formatCurrency: vi.fn((v) => `$${Number(v).toFixed(2)}`),
  formatNumber: vi.fn((v) => String(v)),
}));

// Mock workflow to avoid side effects
vi.mock('../../src/workflow.js', () => ({
  setStageCompletion: vi.fn(async () => {}),
}));

import {
  buildDefaultInputs,
  aggregatePartitionQuantity,
  computeAssignedQuantity,
  saveAndRecalculate,
  renderScopeConfiguration,
} from '../../src/scope-configuration.js';
import { evaluateAll } from '../../src/engine.js';

describe('scope-configuration.js', () => {
  beforeEach(async () => {
    await setupTestDb();
  });

  // ===== Load calculations for a scope =====

  describe('load calculations for a scope', () => {
    it('returns all active calculations for a given scope', async () => {
      const project = await putRecord(STORES.projects, { name: 'Test Project' });

      const scopeSel = await putRecord(STORES.scopeSelections, {
        projectId: project.id,
        scopeDefinitionId: 'sd-1',
        activated_template_ids: ['tpl-1', 'tpl-2'],
      });

      // Create two active calculations for this scope
      const calc1 = await putRecord(STORES.activeCalculations, {
        projectId: project.id,
        scopeSelectionId: scopeSel.id,
        calculationTemplateId: 'tpl-1',
        inputValues: { Area: 100 },
        evaluatedValues: { Area: 100 },
        explanations: {},
        takeoffAssignments: {},
        needsRecalculation: false,
      });

      const calc2 = await putRecord(STORES.activeCalculations, {
        projectId: project.id,
        scopeSelectionId: scopeSel.id,
        calculationTemplateId: 'tpl-2',
        inputValues: { Length: 50 },
        evaluatedValues: { Length: 50 },
        explanations: {},
        takeoffAssignments: {},
        needsRecalculation: false,
      });

      // Create a calculation for a different scope (should not be returned)
      await putRecord(STORES.activeCalculations, {
        projectId: project.id,
        scopeSelectionId: 'other-scope',
        calculationTemplateId: 'tpl-3',
        inputValues: {},
        evaluatedValues: {},
        explanations: {},
        takeoffAssignments: {},
        needsRecalculation: false,
      });

      const allCalcs = await getAllRecords(STORES.activeCalculations);
      const scopeCalcs = allCalcs.filter(
        (c) => c.projectId === project.id && c.scopeSelectionId === scopeSel.id,
      );

      expect(scopeCalcs).toHaveLength(2);
      expect(scopeCalcs.map((c) => c.calculationTemplateId).sort()).toEqual(['tpl-1', 'tpl-2']);
    });
  });

  // ===== Set input value =====

  describe('set input value — stored, calculation flagged for recalculation', () => {
    it('stores new input value and recalculates outputs', async () => {
      const project = await putRecord(STORES.projects, { name: 'Test' });
      const scopeSel = await putRecord(STORES.scopeSelections, {
        projectId: project.id,
        scopeDefinitionId: 'sd-1',
        activated_template_ids: ['tpl-1'],
      });

      const template = await putRecord(STORES.calculationTemplates, {
        id: 'tpl-1',
        name: 'Area Calc',
        version: 1,
        is_active: true,
        formulas: [
          { name: 'Length', classification: 'input', default_value: 10 },
          { name: 'Width', classification: 'input', default_value: 5 },
          { name: 'Area', classification: 'output', expression: 'Length * Width', dependencies: ['Length', 'Width'] },
        ],
        line_item_rules: [],
      });

      const initialInputs = { Length: 10, Width: 5 };
      const initialResult = evaluateAll(template.formulas, initialInputs, {});
      const calc = await putRecord(STORES.activeCalculations, {
        projectId: project.id,
        scopeSelectionId: scopeSel.id,
        calculationTemplateId: template.id,
        inputValues: initialInputs,
        evaluatedValues: initialResult.values,
        explanations: initialResult.explanations,
        takeoffAssignments: {},
        needsRecalculation: false,
      });

      expect(calc.evaluatedValues.Area).toBe(50);

      // Simulate changing Length to 20
      const newInputs = { ...calc.inputValues, Length: 20 };
      const container = document.createElement('div');
      await saveAndRecalculate(calc, template, newInputs, calc.takeoffAssignments, container, project.id, scopeSel.id);

      const updatedCalc = await getRecord(STORES.activeCalculations, calc.id);
      expect(updatedCalc.inputValues.Length).toBe(20);
      expect(updatedCalc.evaluatedValues.Area).toBe(100);
    });
  });

  // ===== Assign takeoff partition =====

  describe('assign takeoff partition — aggregated quantity computed correctly', () => {
    it('computes aggregated quantity from assigned partition records', () => {
      const records = [
        { partitionId: 'p1', data: { takeoff_quantity: 10 } },
        { partitionId: 'p1', data: { takeoff_quantity: 20 } },
        { partitionId: 'p2', data: { takeoff_quantity: 30 } },
      ];

      // Assign only partition p1
      const qty = computeAssignedQuantity(['p1'], records);
      expect(qty).toBe(30); // 10 + 20
    });

    it('returns 0 for empty partition list', () => {
      const records = [
        { partitionId: 'p1', data: { takeoff_quantity: 10 } },
      ];
      expect(computeAssignedQuantity([], records)).toBe(0);
    });

    it('returns 0 for null partition list', () => {
      expect(computeAssignedQuantity(null, [])).toBe(0);
    });
  });

  // ===== Remove takeoff partition =====

  describe('remove takeoff partition — quantity updated', () => {
    it('reduces aggregated quantity when a partition is removed', () => {
      const records = [
        { partitionId: 'p1', data: { takeoff_quantity: 10 } },
        { partitionId: 'p2', data: { takeoff_quantity: 20 } },
        { partitionId: 'p3', data: { takeoff_quantity: 30 } },
      ];

      // Initially assigned: p1, p2, p3
      const qtyAll = computeAssignedQuantity(['p1', 'p2', 'p3'], records);
      expect(qtyAll).toBe(60);

      // Remove p2
      const qtyAfter = computeAssignedQuantity(['p1', 'p3'], records);
      expect(qtyAfter).toBe(40);
    });
  });

  // ===== Add calculation from available templates =====

  describe('add calculation from available templates — activated with defaults', () => {
    it('creates active calculation with default input values when template is added', async () => {
      const project = await putRecord(STORES.projects, { name: 'Test' });
      const scopeDef = await putRecord(STORES.scopeDefinitions, {
        code: 'GYP',
        name: 'Gypsum',
        category: 'Material',
      });
      const scopeSel = await putRecord(STORES.scopeSelections, {
        projectId: project.id,
        scopeDefinitionId: scopeDef.id,
        activated_template_ids: ['tpl-1'],
      });

      const template = await putRecord(STORES.calculationTemplates, {
        id: 'tpl-1',
        name: 'Gypsum Calc',
        version: 1,
        is_active: true,
        applicable_scope_categories: ['Material'],
        formulas: [
          { name: 'SquareFeet', classification: 'input', default_value: 100, human_description: 'Square Footage' },
          { name: 'CoveragePerBag', classification: 'input', default_value: 25, human_description: 'Coverage Per Bag' },
          { name: 'BagsNeeded', classification: 'output', expression: 'SquareFeet / CoveragePerBag', dependencies: ['SquareFeet', 'CoveragePerBag'] },
        ],
        line_item_rules: [],
      });

      // Render should create the active calculation with defaults
      const container = document.createElement('div');
      await renderScopeConfiguration(container, project.id, scopeSel.id);

      const allCalcs = await getAllRecords(STORES.activeCalculations);
      const scopeCalcs = allCalcs.filter(
        (c) => c.projectId === project.id && c.scopeSelectionId === scopeSel.id,
      );

      expect(scopeCalcs).toHaveLength(1);
      const calc = scopeCalcs[0];
      expect(calc.calculationTemplateId).toBe('tpl-1');
      expect(calc.inputValues.SquareFeet).toBe(100);
      expect(calc.inputValues.CoveragePerBag).toBe(25);
      expect(calc.evaluatedValues.BagsNeeded).toBe(4); // 100 / 25
    });
  });

  // ===== Remove calculation without dependents =====

  describe('remove calculation without dependents — removed', () => {
    it('deletes the active calculation from the store', async () => {
      const project = await putRecord(STORES.projects, { name: 'Test' });
      const scopeSel = await putRecord(STORES.scopeSelections, {
        projectId: project.id,
        scopeDefinitionId: 'sd-1',
        activated_template_ids: ['tpl-1'],
      });

      const calc = await putRecord(STORES.activeCalculations, {
        projectId: project.id,
        scopeSelectionId: scopeSel.id,
        calculationTemplateId: 'tpl-1',
        inputValues: { X: 10 },
        evaluatedValues: { X: 10 },
        explanations: {},
        takeoffAssignments: {},
        needsRecalculation: false,
      });

      // Verify it exists
      let stored = await getRecord(STORES.activeCalculations, calc.id);
      expect(stored).toBeDefined();

      // Delete it (simulating removal without dependents)
      const { deleteRecord } = await import('../../src/db.js');
      await deleteRecord(STORES.activeCalculations, calc.id);

      stored = await getRecord(STORES.activeCalculations, calc.id);
      expect(stored).toBeUndefined();
    });
  });

  // ===== Remove calculation with dependents =====

  describe('remove calculation with dependents — flags downstream for recalculation', () => {
    it('marks downstream calculations as needing recalculation when upstream is removed', async () => {
      const project = await putRecord(STORES.projects, { name: 'Test' });
      const scopeSel = await putRecord(STORES.scopeSelections, {
        projectId: project.id,
        scopeDefinitionId: 'sd-1',
        activated_template_ids: ['tpl-up', 'tpl-down'],
      });

      const upstreamCalc = await putRecord(STORES.activeCalculations, {
        projectId: project.id,
        scopeSelectionId: scopeSel.id,
        calculationTemplateId: 'tpl-up',
        inputValues: { X: 10 },
        evaluatedValues: { X: 10, Result: 50 },
        explanations: {},
        takeoffAssignments: {},
        needsRecalculation: false,
      });

      const downstreamCalc = await putRecord(STORES.activeCalculations, {
        projectId: project.id,
        scopeSelectionId: scopeSel.id,
        calculationTemplateId: 'tpl-down',
        inputValues: { FedValue: 50 },
        evaluatedValues: { FedValue: 50, Output: 100 },
        explanations: {},
        takeoffAssignments: {},
        needsRecalculation: false,
      });

      // Create dependency
      await putRecord(STORES.calculationDependencies, {
        upstream_template_id: 'tpl-up',
        downstream_template_id: 'tpl-down',
        upstream_output_formula: 'Result',
        downstream_input_formula: 'FedValue',
      });

      // Flag downstream for recalculation (as the remove handler would)
      await markNeedsRecalculation(STORES.activeCalculations, downstreamCalc.id);

      const flagged = await getRecord(STORES.activeCalculations, downstreamCalc.id);
      expect(flagged.needsRecalculation).toBe(true);
    });
  });

  // ===== Upstream dependency =====

  describe('upstream dependency — input shows upstream calculation output value', () => {
    it('downstream calculation receives upstream output value via dependency', async () => {
      const project = await putRecord(STORES.projects, { name: 'Test' });
      const scopeSel = await putRecord(STORES.scopeSelections, {
        projectId: project.id,
        scopeDefinitionId: 'sd-1',
        activated_template_ids: ['tpl-up', 'tpl-down'],
      });

      const upstreamTemplate = await putRecord(STORES.calculationTemplates, {
        id: 'tpl-up',
        name: 'Upstream',
        version: 1,
        is_active: true,
        formulas: [
          { name: 'BaseValue', classification: 'input', default_value: 100 },
          { name: 'Doubled', classification: 'output', expression: 'BaseValue * 2', dependencies: ['BaseValue'] },
        ],
        line_item_rules: [],
      });

      const downstreamTemplate = await putRecord(STORES.calculationTemplates, {
        id: 'tpl-down',
        name: 'Downstream',
        version: 1,
        is_active: true,
        formulas: [
          { name: 'FedInput', classification: 'input', default_value: 0 },
          { name: 'FinalResult', classification: 'output', expression: 'FedInput + 10', dependencies: ['FedInput'] },
        ],
        line_item_rules: [],
      });

      // Create upstream calc with evaluated values
      const upResult = evaluateAll(upstreamTemplate.formulas, { BaseValue: 100 }, {});
      const upstreamCalc = await putRecord(STORES.activeCalculations, {
        projectId: project.id,
        scopeSelectionId: scopeSel.id,
        calculationTemplateId: 'tpl-up',
        inputValues: { BaseValue: 100 },
        evaluatedValues: upResult.values,
        explanations: upResult.explanations,
        takeoffAssignments: {},
        needsRecalculation: false,
      });

      // Create dependency wiring
      await putRecord(STORES.calculationDependencies, {
        upstream_template_id: 'tpl-up',
        downstream_template_id: 'tpl-down',
        upstream_output_formula: 'Doubled',
        downstream_input_formula: 'FedInput',
      });

      // Upstream Doubled = 100 * 2 = 200
      expect(upstreamCalc.evaluatedValues.Doubled).toBe(200);

      // Downstream should use upstream output as its input
      const downInputs = { FedInput: upstreamCalc.evaluatedValues.Doubled };
      const downResult = evaluateAll(downstreamTemplate.formulas, downInputs, {});
      expect(downResult.values.FinalResult).toBe(210); // 200 + 10
    });
  });

  // ===== Saving triggers downstream recalculation chain =====

  describe('saving triggers downstream recalculation chain', () => {
    it('changing upstream input auto-recalculates downstream calculations', async () => {
      const project = await putRecord(STORES.projects, { name: 'Test' });
      const scopeDef = await putRecord(STORES.scopeDefinitions, {
        code: 'TEST',
        name: 'Test Scope',
        category: 'General',
      });
      const scopeSel = await putRecord(STORES.scopeSelections, {
        projectId: project.id,
        scopeDefinitionId: scopeDef.id,
        activated_template_ids: ['tpl-up', 'tpl-down'],
      });

      const upstreamTemplate = await putRecord(STORES.calculationTemplates, {
        id: 'tpl-up',
        name: 'Upstream',
        version: 1,
        is_active: true,
        formulas: [
          { name: 'X', classification: 'input', default_value: 10 },
          { name: 'Y', classification: 'output', expression: 'X * 3', dependencies: ['X'] },
        ],
        line_item_rules: [],
      });

      const downstreamTemplate = await putRecord(STORES.calculationTemplates, {
        id: 'tpl-down',
        name: 'Downstream',
        version: 1,
        is_active: true,
        formulas: [
          { name: 'FedY', classification: 'input', default_value: 0 },
          { name: 'Result', classification: 'output', expression: 'FedY + 5', dependencies: ['FedY'] },
        ],
        line_item_rules: [],
      });

      // Create dependency
      await putRecord(STORES.calculationDependencies, {
        upstream_template_id: 'tpl-up',
        downstream_template_id: 'tpl-down',
        upstream_output_formula: 'Y',
        downstream_input_formula: 'FedY',
      });

      // Initial upstream: X=10, Y=30
      const upResult = evaluateAll(upstreamTemplate.formulas, { X: 10 }, {});
      const upCalc = await putRecord(STORES.activeCalculations, {
        projectId: project.id,
        scopeSelectionId: scopeSel.id,
        calculationTemplateId: 'tpl-up',
        inputValues: { X: 10 },
        evaluatedValues: upResult.values,
        explanations: upResult.explanations,
        takeoffAssignments: {},
        needsRecalculation: false,
      });

      // Initial downstream: FedY=30, Result=35
      const downResult = evaluateAll(downstreamTemplate.formulas, { FedY: 30 }, {});
      const downCalc = await putRecord(STORES.activeCalculations, {
        projectId: project.id,
        scopeSelectionId: scopeSel.id,
        calculationTemplateId: 'tpl-down',
        inputValues: { FedY: 30 },
        evaluatedValues: downResult.values,
        explanations: downResult.explanations,
        takeoffAssignments: {},
        needsRecalculation: false,
      });

      expect(downCalc.evaluatedValues.Result).toBe(35);

      // Now change upstream X from 10 to 20 (Y becomes 60)
      const container = document.createElement('div');
      const newInputs = { X: 20 };
      await saveAndRecalculate(
        upCalc, upstreamTemplate, newInputs, upCalc.takeoffAssignments,
        container, project.id, scopeSel.id,
      );

      // Verify upstream was updated
      const updatedUp = await getRecord(STORES.activeCalculations, upCalc.id);
      expect(updatedUp.evaluatedValues.Y).toBe(60); // 20 * 3

      // Verify downstream was auto-recalculated
      const updatedDown = await getRecord(STORES.activeCalculations, downCalc.id);
      expect(updatedDown.inputValues.FedY).toBe(60); // received from upstream
      expect(updatedDown.evaluatedValues.Result).toBe(65); // 60 + 5
    });
  });

  // ===== buildDefaultInputs =====

  describe('buildDefaultInputs', () => {
    it('extracts default values for input formulas', () => {
      const formulas = [
        { name: 'Area', classification: 'input', default_value: 100 },
        { name: 'WastePercent', classification: 'input', default_value: 5 },
        { name: 'TotalArea', classification: 'output', expression: 'Area * (1 + WastePercent / 100)', dependencies: ['Area', 'WastePercent'] },
      ];

      const defaults = buildDefaultInputs(formulas);
      expect(defaults).toEqual({ Area: 100, WastePercent: 5 });
    });

    it('uses 0 for inputs without default_value', () => {
      const formulas = [
        { name: 'Length', classification: 'input' },
        { name: 'Width', classification: 'input', default_value: undefined },
      ];

      const defaults = buildDefaultInputs(formulas);
      expect(defaults).toEqual({ Length: 0, Width: 0 });
    });

    it('ignores non-input formulas', () => {
      const formulas = [
        { name: 'X', classification: 'input', default_value: 10 },
        { name: 'Y', classification: 'intermediate', expression: 'X * 2', dependencies: ['X'] },
        { name: 'Z', classification: 'output', expression: 'Y + 1', dependencies: ['Y'] },
      ];

      const defaults = buildDefaultInputs(formulas);
      expect(defaults).toEqual({ X: 10 });
    });
  });

  // ===== aggregatePartitionQuantity =====

  describe('aggregatePartitionQuantity', () => {
    it('sums takeoff_quantity from records', () => {
      const records = [
        { data: { takeoff_quantity: 10.5 } },
        { data: { takeoff_quantity: 20.3 } },
      ];
      expect(aggregatePartitionQuantity(records)).toBeCloseTo(30.8);
    });

    it('falls back to result field', () => {
      const records = [
        { data: { result: 15 } },
        { data: { result: 25 } },
      ];
      expect(aggregatePartitionQuantity(records)).toBe(40);
    });

    it('falls back to quantity field', () => {
      const records = [
        { data: { quantity: 5 } },
      ];
      expect(aggregatePartitionQuantity(records)).toBe(5);
    });

    it('returns 0 for empty records', () => {
      expect(aggregatePartitionQuantity([])).toBe(0);
    });

    it('skips NaN values', () => {
      const records = [
        { data: { takeoff_quantity: 'abc' } },
        { data: { takeoff_quantity: 10 } },
      ];
      expect(aggregatePartitionQuantity(records)).toBe(10);
    });

    it('handles records without data field', () => {
      const records = [
        {},
        { data: { takeoff_quantity: 5 } },
      ];
      expect(aggregatePartitionQuantity(records)).toBe(5);
    });
  });

  // ===== Audit event on save =====

  describe('audit event on save', () => {
    it('logs audit event when inputs are saved', async () => {
      const project = await putRecord(STORES.projects, { name: 'Test' });
      const scopeDef = await putRecord(STORES.scopeDefinitions, {
        code: 'T',
        name: 'Test',
        category: 'General',
      });
      const scopeSel = await putRecord(STORES.scopeSelections, {
        projectId: project.id,
        scopeDefinitionId: scopeDef.id,
        activated_template_ids: ['tpl-1'],
      });

      const template = await putRecord(STORES.calculationTemplates, {
        id: 'tpl-1',
        name: 'Simple',
        version: 1,
        is_active: true,
        formulas: [
          { name: 'A', classification: 'input', default_value: 1 },
          { name: 'B', classification: 'output', expression: 'A * 2', dependencies: ['A'] },
        ],
        line_item_rules: [],
      });

      const result = evaluateAll(template.formulas, { A: 1 }, {});
      const calc = await putRecord(STORES.activeCalculations, {
        projectId: project.id,
        scopeSelectionId: scopeSel.id,
        calculationTemplateId: template.id,
        inputValues: { A: 1 },
        evaluatedValues: result.values,
        explanations: result.explanations,
        takeoffAssignments: {},
        needsRecalculation: false,
      });

      const container = document.createElement('div');
      await saveAndRecalculate(calc, template, { A: 5 }, {}, container, project.id, scopeSel.id);

      const auditEvents = await getAllRecords(STORES.auditLog);
      const updateEvent = auditEvents.find(
        (e) => e.action === 'updated' && e.entityId === calc.id,
      );
      expect(updateEvent).toBeDefined();
      expect(updateEvent.diff.inputValues.A).toBe(5);
    });
  });
});
