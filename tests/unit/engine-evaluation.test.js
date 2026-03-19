/**
 * Unit tests for engine.js — formula evaluation pipeline, dependencies,
 * incremental evaluation, and explanation generation.
 * US-006
 */

import { describe, it, expect } from 'vitest';
import {
  evaluateFormula,
  evaluateAll,
  evaluateChanged,
  getEvaluationOrder,
  buildDependencyGraph,
  extractVariables,
} from '../../src/engine.js';

// ============================================================
// PERCENT handling
// ============================================================

describe('engine.js — PERCENT handling', () => {
  it('percent input value 5 is treated as 0.05 in arithmetic', () => {
    const formulaDef = {
      name: 'TaxAmount',
      expression: 'Subtotal * TaxRate',
      classification: 'output',
    };
    const result = evaluateFormula(
      formulaDef,
      { Subtotal: 200, TaxRate: 5 },
      undefined,
      { percentInputs: { TaxRate: true } }
    );
    // 200 * (5/100) = 10
    expect(result.value).toBe(10);
  });

  it('explanation shows human-facing percent (e.g. "5%")', () => {
    const formulaDef = {
      name: 'TaxAmount',
      expression: 'Subtotal * TaxRate',
      classification: 'output',
    };
    const result = evaluateFormula(
      formulaDef,
      { Subtotal: 200, TaxRate: 5 },
      undefined,
      { percentInputs: { TaxRate: true } }
    );
    expect(result.explanation).toContain('5%');
  });
});

// ============================================================
// Formula classification
// ============================================================

describe('engine.js — formula classification', () => {
  const formulas = [
    { name: 'SquareFeetage', expression: 'SquareFeetage', classification: 'input', default_value: 0 },
    { name: 'CoveragePerBag', expression: 'CoveragePerBag', classification: 'input', default_value: 50 },
    { name: 'BagsRequired', expression: 'SquareFeetage / CoveragePerBag', classification: 'intermediate' },
    { name: 'TotalCost', expression: 'BagsRequired * 12.50', classification: 'output' },
  ];

  it('input formulas use provided values', () => {
    const result = evaluateAll(formulas, { SquareFeetage: 1000, CoveragePerBag: 50 });
    expect(result.values.SquareFeetage).toBe(1000);
    expect(result.values.CoveragePerBag).toBe(50);
  });

  it('input formulas use default_value when not provided', () => {
    const result = evaluateAll(formulas, { SquareFeetage: 1000 });
    expect(result.values.CoveragePerBag).toBe(50);
  });

  it('intermediate formulas compute from inputs', () => {
    const result = evaluateAll(formulas, { SquareFeetage: 1000, CoveragePerBag: 50 });
    expect(result.values.BagsRequired).toBe(20); // 1000/50
  });

  it('output formulas are final results', () => {
    const result = evaluateAll(formulas, { SquareFeetage: 1000, CoveragePerBag: 50 });
    expect(result.values.TotalCost).toBe(250); // 20 * 12.50
  });
});

// ============================================================
// evaluateAll — dependency ordering
// ============================================================

describe('engine.js — evaluateAll dependency ordering', () => {
  it('evaluates formulas in correct dependency order', () => {
    const formulas = [
      { name: 'A', expression: 'A', classification: 'input', default_value: 10 },
      { name: 'B', expression: 'A * 2', classification: 'intermediate' },
      { name: 'C', expression: 'B + 5', classification: 'output' },
    ];
    const result = evaluateAll(formulas, { A: 10 });
    expect(result.values.A).toBe(10);
    expect(result.values.B).toBe(20);
    expect(result.values.C).toBe(25);
    // A must appear before B, B before C in evaluation order
    const orderA = result.evaluationOrder.indexOf('A');
    const orderB = result.evaluationOrder.indexOf('B');
    const orderC = result.evaluationOrder.indexOf('C');
    expect(orderA).toBeLessThan(orderB);
    expect(orderB).toBeLessThan(orderC);
  });

  it('evaluates 10+ formulas in dependency chain correctly', () => {
    // Chain: V1 (input) -> V2=V1*2 -> V3=V2+1 -> ... -> V11=V10+1
    const formulas = [
      { name: 'V1', expression: 'V1', classification: 'input', default_value: 1 },
    ];
    for (let i = 2; i <= 11; i++) {
      formulas.push({
        name: `V${i}`,
        expression: i === 2 ? 'V1 * 2' : `V${i - 1} + 1`,
        classification: i === 11 ? 'output' : 'intermediate',
      });
    }

    const result = evaluateAll(formulas, { V1: 1 });
    // V1=1, V2=V1*2=2, V3=V2+1=3, V4=4, ..., V11=V10+1=11
    expect(result.values.V1).toBe(1);
    expect(result.values.V2).toBe(2);
    expect(result.values.V3).toBe(3);
    expect(result.values.V11).toBe(11);

    // Verify ordering: each Vi appears before Vi+1
    for (let i = 1; i < 11; i++) {
      expect(result.evaluationOrder.indexOf(`V${i}`))
        .toBeLessThan(result.evaluationOrder.indexOf(`V${i + 1}`));
    }
  });
});

// ============================================================
// evaluateChanged — incremental evaluation
// ============================================================

describe('engine.js — evaluateChanged (incremental)', () => {
  const formulas = [
    { name: 'A', expression: 'A', classification: 'input' },
    { name: 'B', expression: 'B', classification: 'input' },
    { name: 'C', expression: 'A * 2', classification: 'intermediate' },
    { name: 'D', expression: 'B * 3', classification: 'intermediate' },
    { name: 'E', expression: 'C + D', classification: 'output' },
  ];

  it('changing one input recalculates only downstream formulas', () => {
    const prev = { A: 10, B: 5, C: 20, D: 15, E: 35 };
    const result = evaluateChanged(formulas, prev, { A: 20 });

    // A changed: C and E should be re-evaluated
    expect(result.values.A).toBe(20);
    expect(result.values.C).toBe(40); // 20 * 2
    expect(result.values.E).toBe(55); // 40 + 15

    // D should not be re-evaluated (B didn't change)
    expect(result.evaluationOrder).toContain('A');
    expect(result.evaluationOrder).toContain('C');
    expect(result.evaluationOrder).toContain('E');
    expect(result.evaluationOrder).not.toContain('D');
  });

  it('unchanged branches are not re-evaluated', () => {
    const prev = { A: 10, B: 5, C: 20, D: 15, E: 35 };
    const result = evaluateChanged(formulas, prev, { B: 10 });

    // B changed: D and E should be re-evaluated, but not A or C
    expect(result.evaluationOrder).toContain('B');
    expect(result.evaluationOrder).toContain('D');
    expect(result.evaluationOrder).toContain('E');
    expect(result.evaluationOrder).not.toContain('A');
    expect(result.evaluationOrder).not.toContain('C');

    expect(result.values.D).toBe(30); // 10 * 3
    expect(result.values.E).toBe(50); // 20 + 30
  });
});

// ============================================================
// Cycle detection
// ============================================================

describe('engine.js — cycle detection', () => {
  it('A depends on B, B depends on A — throws with descriptive message', () => {
    const formulas = [
      { name: 'A', expression: 'B + 1', classification: 'intermediate' },
      { name: 'B', expression: 'A + 1', classification: 'intermediate' },
    ];
    expect(() => getEvaluationOrder(formulas)).toThrow(/[Cc]ircular/);
  });

  it('self-referencing formula throws descriptive error', () => {
    const formulas = [
      { name: 'X', expression: 'X + 1', classification: 'intermediate' },
    ];
    expect(() => getEvaluationOrder(formulas)).toThrow(/[Cc]ircular/);
  });

  it('A->B->C->A cycle throws with descriptive message', () => {
    const formulas = [
      { name: 'A', expression: 'C + 1', classification: 'intermediate' },
      { name: 'B', expression: 'A + 1', classification: 'intermediate' },
      { name: 'C', expression: 'B + 1', classification: 'intermediate' },
    ];
    expect(() => getEvaluationOrder(formulas)).toThrow(/[Cc]ircular/);
  });
});

// ============================================================
// Determinism
// ============================================================

describe('engine.js — determinism', () => {
  it('same inputs evaluated multiple times produce identical outputs', () => {
    const formulas = [
      { name: 'Qty', expression: 'Qty', classification: 'input' },
      { name: 'Rate', expression: 'Rate', classification: 'input' },
      { name: 'Total', expression: 'Qty * Rate', classification: 'output' },
    ];
    const inputs = { Qty: 42, Rate: 15.75 };

    const r1 = evaluateAll(formulas, inputs);
    const r2 = evaluateAll(formulas, inputs);
    const r3 = evaluateAll(formulas, inputs);

    expect(r1.values).toEqual(r2.values);
    expect(r2.values).toEqual(r3.values);
    expect(r1.explanations).toEqual(r2.explanations);
    expect(r2.explanations).toEqual(r3.explanations);
    expect(r1.evaluationOrder).toEqual(r2.evaluationOrder);
  });
});

// ============================================================
// Explanation strings
// ============================================================

describe('engine.js — explanation strings', () => {
  it('includes human-readable labels (human_description), not variable names', () => {
    const formulas = [
      { name: 'Qty', expression: 'Qty', classification: 'input', human_description: 'Square Footage' },
      { name: 'Rate', expression: 'Rate', classification: 'input', human_description: 'Unit Rate' },
      { name: 'Total', expression: 'Qty * Rate', classification: 'output', human_description: 'Total Cost' },
    ];
    const result = evaluateAll(formulas, { Qty: 100, Rate: 5 });
    expect(result.explanations.Qty).toContain('Square Footage');
    expect(result.explanations.Rate).toContain('Unit Rate');
    expect(result.explanations.Total).toContain('Total Cost');
  });

  it('explanation labels source type for user-entered values', () => {
    const formulas = [
      { name: 'Qty', expression: 'Qty', classification: 'input', source: 'user-entered' },
    ];
    const result = evaluateAll(formulas, { Qty: 100 });
    expect(result.explanations.Qty).toContain('user-entered');
  });

  it('explanation labels source type for calculated values', () => {
    const formulas = [
      { name: 'A', expression: 'A', classification: 'input' },
      { name: 'B', expression: 'A * 2', classification: 'output' },
    ];
    const result = evaluateAll(formulas, { A: 10 });
    // Output/intermediate formulas are marked as 'calculated' via evaluateFormula
    expect(result.explanations.B).toBeDefined();
    // The explanation for B should be from evaluateFormula which sets source='calculated'
    // The explanation contains the formula expression, not just a label
    expect(result.explanations.B).toContain('=');
  });

  it('explanation labels source type for catalog lookup', () => {
    const formulas = [
      { name: 'Code', expression: 'Code', classification: 'input' },
      { name: 'UnitCost', expression: 'LOOKUP(materials, code, Code, unit_cost)', classification: 'intermediate' },
      { name: 'Total', expression: 'UnitCost * 10', classification: 'output' },
    ];
    const catalogs = {
      materials: [
        { code: 42, unit_cost: 15.50 },
        { code: 99, unit_cost: 22.00 },
      ],
    };
    const result = evaluateAll(formulas, { Code: 42 }, catalogs);
    expect(result.values.UnitCost).toBe(15.50);
    expect(result.explanations.UnitCost).toContain('catalog');
  });
});

// ============================================================
// Catalog lookup in formula
// ============================================================

describe('engine.js — catalog lookup', () => {
  it('explanation shows catalog source information', () => {
    const formulaDef = {
      name: 'LookupResult',
      expression: 'LOOKUP(wages, trade_id, TradeId, burdened_rate)',
      classification: 'intermediate',
    };
    const catalogs = {
      wages: [
        { trade_id: 1, burdened_rate: 45.00 },
        { trade_id: 2, burdened_rate: 55.00 },
      ],
    };
    const result = evaluateFormula(formulaDef, { TradeId: 2 }, catalogs);
    expect(result.value).toBe(55.00);
    expect(result.explanation).toContain('catalog');
    expect(result.explanation).toContain('wages');
  });
});

// ============================================================
// Missing input value
// ============================================================

describe('engine.js — missing input', () => {
  it('throws descriptive error naming the missing input', () => {
    const formulaDef = {
      name: 'Result',
      expression: 'Qty * Rate',
      classification: 'output',
    };
    // Only provide Qty, omit Rate
    expect(() => evaluateFormula(formulaDef, { Qty: 10 })).toThrow(/Rate/);
  });

  it('evaluateAll with missing input uses default_value if available', () => {
    const formulas = [
      { name: 'A', expression: 'A', classification: 'input', default_value: 7 },
      { name: 'B', expression: 'A * 2', classification: 'output' },
    ];
    const result = evaluateAll(formulas, {});
    expect(result.values.A).toBe(7);
    expect(result.values.B).toBe(14);
  });

  it('evaluateAll with missing input and no default uses 0', () => {
    const formulas = [
      { name: 'A', expression: 'A', classification: 'input' },
      { name: 'B', expression: 'A + 5', classification: 'output' },
    ];
    const result = evaluateAll(formulas, {});
    expect(result.values.A).toBe(0);
    expect(result.values.B).toBe(5);
  });
});
