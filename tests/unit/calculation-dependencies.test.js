/**
 * Unit tests — calculation-dependencies.js
 * Tests dependency graph construction, topological evaluation ordering,
 * cycle detection, and downstream traversal.
 */

import { describe, it, expect } from 'vitest';
import {
  buildTemplateDependencyGraph,
  getTemplateEvaluationOrder,
  detectCycle,
  getDownstreamTemplates,
} from '../../src/calculation-dependencies.js';

// ============================================================
// Helpers — create minimal dependency objects
// ============================================================

/**
 * @param {string} upId
 * @param {string} downId
 * @param {string} [outFormula]
 * @param {string} [inFormula]
 * @returns {import('../../src/calculation-dependencies.js').CalculationDependency}
 */
function dep(upId, downId, outFormula = 'Output', inFormula = 'Input') {
  return {
    id: `${upId}->${downId}`,
    upstream_template_id: upId,
    upstream_template_name: `Template ${upId}`,
    upstream_output_formula: outFormula,
    downstream_template_id: downId,
    downstream_template_name: `Template ${downId}`,
    downstream_input_formula: inFormula,
  };
}

// ============================================================
// buildTemplateDependencyGraph
// ============================================================

describe('buildTemplateDependencyGraph', () => {
  it('builds correct dependents and prerequisites for a single dependency', () => {
    const deps = [dep('A', 'B')];
    const { dependents, prerequisites } = buildTemplateDependencyGraph(deps);

    expect(dependents['A']).toContain('B');
    expect(prerequisites['B']).toContain('A');
    // A has no prerequisites, B has no dependents (beyond empty arrays)
    expect(prerequisites['A']).toEqual([]);
    expect(dependents['B']).toEqual([]);
  });

  it('handles multiple dependencies forming a chain A->B->C', () => {
    const deps = [dep('A', 'B'), dep('B', 'C')];
    const { dependents, prerequisites } = buildTemplateDependencyGraph(deps);

    expect(dependents['A']).toContain('B');
    expect(dependents['B']).toContain('C');
    expect(prerequisites['B']).toContain('A');
    expect(prerequisites['C']).toContain('B');
  });

  it('handles fan-out — one upstream feeds multiple downstreams', () => {
    const deps = [dep('A', 'B'), dep('A', 'C')];
    const { dependents } = buildTemplateDependencyGraph(deps);

    expect(dependents['A']).toContain('B');
    expect(dependents['A']).toContain('C');
  });

  it('returns empty graph for no dependencies', () => {
    const { dependents, prerequisites } = buildTemplateDependencyGraph([]);
    expect(dependents).toEqual({});
    expect(prerequisites).toEqual({});
  });
});

// ============================================================
// getTemplateEvaluationOrder
// ============================================================

describe('getTemplateEvaluationOrder', () => {
  it('returns correct topological order for A->B', () => {
    const deps = [dep('A', 'B')];
    const order = getTemplateEvaluationOrder(deps, ['A', 'B']);

    expect(order.indexOf('A')).toBeLessThan(order.indexOf('B'));
  });

  it('returns correct order for three-level chain A->B->C', () => {
    const deps = [dep('A', 'B'), dep('B', 'C')];
    const order = getTemplateEvaluationOrder(deps, ['A', 'B', 'C']);

    expect(order.indexOf('A')).toBeLessThan(order.indexOf('B'));
    expect(order.indexOf('B')).toBeLessThan(order.indexOf('C'));
  });

  it('includes independent templates without dependencies', () => {
    const deps = [dep('A', 'B')];
    const order = getTemplateEvaluationOrder(deps, ['A', 'B', 'X']);

    expect(order).toContain('X');
    expect(order).toHaveLength(3);
  });

  it('handles diamond dependency A->B, A->C, B->D, C->D', () => {
    const deps = [dep('A', 'B'), dep('A', 'C'), dep('B', 'D'), dep('C', 'D')];
    const order = getTemplateEvaluationOrder(deps, ['A', 'B', 'C', 'D']);

    expect(order.indexOf('A')).toBeLessThan(order.indexOf('B'));
    expect(order.indexOf('A')).toBeLessThan(order.indexOf('C'));
    expect(order.indexOf('B')).toBeLessThan(order.indexOf('D'));
    expect(order.indexOf('C')).toBeLessThan(order.indexOf('D'));
  });

  it('throws on cycle A->B->A with descriptive message', () => {
    const deps = [dep('A', 'B'), dep('B', 'A')];

    expect(() => getTemplateEvaluationOrder(deps, ['A', 'B']))
      .toThrow(/[Cc]ircular dependency/);
  });

  it('throws on self-referencing dependency A->A', () => {
    const deps = [dep('A', 'A')];

    expect(() => getTemplateEvaluationOrder(deps, ['A']))
      .toThrow(/[Cc]ircular dependency/);
  });

  it('throws on three-node cycle A->B->C->A', () => {
    const deps = [dep('A', 'B'), dep('B', 'C'), dep('C', 'A')];

    expect(() => getTemplateEvaluationOrder(deps, ['A', 'B', 'C']))
      .toThrow(/[Cc]ircular dependency/);
  });

  it('returns all templates for no dependencies', () => {
    const order = getTemplateEvaluationOrder([], ['A', 'B', 'C']);

    expect(order).toHaveLength(3);
    expect(order).toContain('A');
    expect(order).toContain('B');
    expect(order).toContain('C');
  });
});

// ============================================================
// detectCycle
// ============================================================

describe('detectCycle', () => {
  it('detects cycle when adding A->B would create B->A->B loop', () => {
    // Existing: B->A. Proposed: A upstream, B downstream (A->B) => cycle
    const existing = [dep('B', 'A')];
    const result = detectCycle(existing, 'A', 'B');

    expect(result.hasCycle).toBe(true);
    expect(result.cyclePath.length).toBeGreaterThan(0);
  });

  it('detects cycle A->B->C->A', () => {
    // Existing: A->B, B->C. Proposed: C upstream, A downstream (C->A) => cycle
    const existing = [dep('A', 'B'), dep('B', 'C')];
    const result = detectCycle(existing, 'C', 'A');

    expect(result.hasCycle).toBe(true);
    expect(result.cyclePath.length).toBeGreaterThan(0);
  });

  it('returns no cycle for valid new dependency', () => {
    const existing = [dep('A', 'B')];
    const result = detectCycle(existing, 'B', 'C');

    expect(result.hasCycle).toBe(false);
    expect(result.cyclePath).toEqual([]);
  });

  it('returns no cycle when adding to empty graph', () => {
    const result = detectCycle([], 'A', 'B');

    expect(result.hasCycle).toBe(false);
    expect(result.cyclePath).toEqual([]);
  });

  it('detects self-referencing dependency', () => {
    const result = detectCycle([], 'A', 'A');

    expect(result.hasCycle).toBe(true);
  });

  it('cycle path includes the involved template IDs', () => {
    const existing = [dep('B', 'A')];
    const result = detectCycle(existing, 'A', 'B');

    expect(result.hasCycle).toBe(true);
    // Path should mention at least A and B
    const pathSet = new Set(result.cyclePath);
    expect(pathSet.has('A') || pathSet.has('B')).toBe(true);
  });
});

// ============================================================
// getDownstreamTemplates
// ============================================================

describe('getDownstreamTemplates', () => {
  it('returns direct downstream dependent', () => {
    const deps = [dep('A', 'B')];
    const result = getDownstreamTemplates(deps, 'A');

    expect(result).toContain('B');
  });

  it('returns transitive downstream dependents A->B->C', () => {
    const deps = [dep('A', 'B'), dep('B', 'C')];
    const result = getDownstreamTemplates(deps, 'A');

    expect(result).toContain('B');
    expect(result).toContain('C');
  });

  it('returns all downstream in fan-out A->B, A->C', () => {
    const deps = [dep('A', 'B'), dep('A', 'C')];
    const result = getDownstreamTemplates(deps, 'A');

    expect(result).toContain('B');
    expect(result).toContain('C');
  });

  it('returns empty for template with no dependents', () => {
    const deps = [dep('A', 'B')];
    const result = getDownstreamTemplates(deps, 'B');

    expect(result).toEqual([]);
  });

  it('returns empty for unknown template ID', () => {
    const deps = [dep('A', 'B')];
    const result = getDownstreamTemplates(deps, 'X');

    expect(result).toEqual([]);
  });

  it('does not include the source template itself', () => {
    const deps = [dep('A', 'B'), dep('B', 'C')];
    const result = getDownstreamTemplates(deps, 'A');

    expect(result).not.toContain('A');
  });

  it('handles diamond graph without duplicates', () => {
    const deps = [dep('A', 'B'), dep('A', 'C'), dep('B', 'D'), dep('C', 'D')];
    const result = getDownstreamTemplates(deps, 'A');

    expect(result).toContain('B');
    expect(result).toContain('C');
    expect(result).toContain('D');
    // D should only appear once
    expect(result.filter(id => id === 'D')).toHaveLength(1);
  });

  it('upstream change flags all downstream dependents for recalculation', () => {
    // Three-level: A->B->C, A->D
    const deps = [dep('A', 'B'), dep('B', 'C'), dep('A', 'D')];
    const downstream = getDownstreamTemplates(deps, 'A');

    // All of B, C, D should be flagged
    expect(downstream).toContain('B');
    expect(downstream).toContain('C');
    expect(downstream).toContain('D');
    expect(downstream).toHaveLength(3);
  });
});

// ============================================================
// Integration: independent calculations have no false dependencies
// ============================================================

describe('independent calculations', () => {
  it('have no false dependencies between them', () => {
    // A->B and C->D are independent chains
    const deps = [dep('A', 'B'), dep('C', 'D')];
    const { dependents, prerequisites } = buildTemplateDependencyGraph(deps);

    // A's dependents should not include C or D
    expect(dependents['A']).not.toContain('C');
    expect(dependents['A']).not.toContain('D');

    // C's dependents should not include A or B
    expect(dependents['C']).not.toContain('A');
    expect(dependents['C']).not.toContain('B');

    // Downstream of A should only be B
    const downA = getDownstreamTemplates(deps, 'A');
    expect(downA).toEqual(['B']);

    // Downstream of C should only be D
    const downC = getDownstreamTemplates(deps, 'C');
    expect(downC).toEqual(['D']);
  });

  it('evaluation order keeps independent chains separate', () => {
    const deps = [dep('A', 'B'), dep('C', 'D')];
    const order = getTemplateEvaluationOrder(deps, ['A', 'B', 'C', 'D']);

    // A before B, C before D — but no constraint between A/C or B/D
    expect(order.indexOf('A')).toBeLessThan(order.indexOf('B'));
    expect(order.indexOf('C')).toBeLessThan(order.indexOf('D'));
  });
});
