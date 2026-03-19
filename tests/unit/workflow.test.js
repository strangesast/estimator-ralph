/**
 * Unit tests for workflow.js — stage generation, ordering, completion tracking.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { setupTestDb } from '../helpers/db-setup.js';
import {
  generateWorkflowStages,
  arePrerequisitesMet,
  getBlockingMessage,
  loadCompletionMap,
  setStageCompletion,
  getStageRoute,
  getActiveStageCode,
  loadProjectWorkflowStages,
} from '../../src/workflow.js';
import { putRecord, STORES } from '../../src/db.js';

// Helper to create scope selections and definitions
function makeScope(id, name, category = 'General') {
  return {
    selection: {
      id: `sel-${id}`,
      projectId: 'proj-1',
      scopeDefinitionId: `def-${id}`,
      active: true,
      activated_template_ids: [],
    },
    definition: {
      id: `def-${id}`,
      name,
      code: id,
      category,
    },
  };
}

describe('workflow.js', () => {
  // ===== generateWorkflowStages =====
  describe('generateWorkflowStages', () => {
    it('generates default stages in correct order with no scopes', () => {
      const stages = generateWorkflowStages([], [], {});
      const labels = stages.map((s) => s.label);
      // Non-scope-based stages only
      expect(labels).toEqual([
        'Overview',
        'Scope Definition',
        'Equipment & Travel',
        'Overhead & Profit',
        'Tasks',
        'Review',
      ]);
      // display_order is monotonically increasing
      for (let i = 1; i < stages.length; i++) {
        expect(stages[i].display_order).toBeGreaterThan(stages[i - 1].display_order);
      }
    });

    it('generates per-scope stages when a scope is added', () => {
      const s = makeScope('concrete', 'Concrete');
      const stages = generateWorkflowStages([s.selection], [s.definition], {});
      const labels = stages.map((st) => st.label);
      // Should contain scope-based stages for Concrete
      expect(labels).toContain('Scope Configuration - Concrete');
      expect(labels).toContain('Material Takeoff - Concrete');
      expect(labels).toContain('Labor - Concrete');
    });

    it('generates per-scope stages for multiple scopes in order', () => {
      const s1 = makeScope('concrete', 'Concrete');
      const s2 = makeScope('drywall', 'Drywall');
      const stages = generateWorkflowStages(
        [s1.selection, s2.selection],
        [s1.definition, s2.definition],
        {},
      );
      // Scope-based stages should interleave: all scopes for each template type
      const scopeLabels = stages
        .filter((s) => s.is_scope_based)
        .map((s) => s.label);
      // Scope Configuration stages grouped, then Material Takeoff, then Labor
      expect(scopeLabels).toEqual([
        'Scope Configuration - Concrete',
        'Scope Configuration - Drywall',
        'Material Takeoff - Concrete',
        'Material Takeoff - Drywall',
        'Labor - Concrete',
        'Labor - Drywall',
      ]);
    });

    it('removes per-scope stages when a scope is deselected', () => {
      const s1 = makeScope('concrete', 'Concrete');
      const s2 = makeScope('drywall', 'Drywall');

      // With both scopes
      const stagesBoth = generateWorkflowStages(
        [s1.selection, s2.selection],
        [s1.definition, s2.definition],
        {},
      );
      const bothLabels = stagesBoth.map((s) => s.label);
      expect(bothLabels).toContain('Scope Configuration - Drywall');

      // With only concrete (drywall removed)
      const stagesOne = generateWorkflowStages(
        [s1.selection],
        [s1.definition, s2.definition],
        {},
      );
      const oneLabels = stagesOne.map((s) => s.label);
      expect(oneLabels).not.toContain('Scope Configuration - Drywall');
      expect(oneLabels).not.toContain('Material Takeoff - Drywall');
      expect(oneLabels).not.toContain('Labor - Drywall');
      expect(oneLabels).toContain('Scope Configuration - Concrete');
    });

    it('filters out inactive scope selections', () => {
      const s = makeScope('concrete', 'Concrete');
      s.selection.active = false;
      const stages = generateWorkflowStages([s.selection], [s.definition], {});
      const labels = stages.map((st) => st.label);
      expect(labels).not.toContain('Scope Configuration - Concrete');
    });

    it('applies completion map to stages', () => {
      const stages = generateWorkflowStages([], [], {
        overview: true,
        review: false,
      });
      expect(stages.find((s) => s.code === 'overview').is_completed).toBe(true);
      expect(stages.find((s) => s.code === 'review').is_completed).toBe(false);
    });

    it('applies completion map to scope-based stages', () => {
      const s = makeScope('concrete', 'Concrete');
      const stageCode = `scope-configuration:${s.selection.id}`;
      const stages = generateWorkflowStages(
        [s.selection],
        [s.definition],
        { [stageCode]: true },
      );
      const scopeConfig = stages.find((st) => st.code === stageCode);
      expect(scopeConfig.is_completed).toBe(true);
    });

    it('display_order sorts stages correctly including dynamically inserted scope stages', () => {
      const s1 = makeScope('concrete', 'Concrete');
      const s2 = makeScope('drywall', 'Drywall');
      const stages = generateWorkflowStages(
        [s1.selection, s2.selection],
        [s1.definition, s2.definition],
        {},
      );
      // Verify monotonically increasing
      const orders = stages.map((s) => s.display_order);
      for (let i = 1; i < orders.length; i++) {
        expect(orders[i]).toBeGreaterThan(orders[i - 1]);
      }
      // Overview first, Review last
      expect(stages[0].code).toBe('overview');
      expect(stages[stages.length - 1].code).toBe('review');
    });

    it('scope-based stage dependencies are remapped to scope-specific codes', () => {
      const s = makeScope('concrete', 'Concrete');
      const stages = generateWorkflowStages([s.selection], [s.definition], {});
      // scope-configuration depends on scope-definition (non-scope-based), so dep stays as 'scope-definition'
      const scopeConfig = stages.find((st) => st.code === `scope-configuration:${s.selection.id}`);
      expect(scopeConfig.dependencies).toContain('scope-definition');
    });

    it('skips scope selections with no matching definition', () => {
      const sel = {
        id: 'sel-missing',
        projectId: 'proj-1',
        scopeDefinitionId: 'def-nonexistent',
        active: true,
        activated_template_ids: [],
      };
      const stages = generateWorkflowStages([sel], [], {});
      // No scope-based stages should be generated
      expect(stages.filter((s) => s.is_scope_based)).toHaveLength(0);
    });
  });

  // ===== arePrerequisitesMet =====
  describe('arePrerequisitesMet', () => {
    it('returns true for stages with no dependencies', () => {
      const stage = { code: 'overview', dependencies: [], is_completed: false };
      expect(arePrerequisitesMet(stage, [])).toBe(true);
    });

    it('returns true when all dependencies are completed', () => {
      const stages = [
        { code: 'overview', dependencies: [], is_completed: true },
        { code: 'scope-definition', dependencies: ['overview'], is_completed: false },
      ];
      expect(arePrerequisitesMet(stages[1], stages)).toBe(true);
    });

    it('returns false when a dependency is not completed', () => {
      const stages = [
        { code: 'overview', dependencies: [], is_completed: false },
        { code: 'scope-definition', dependencies: ['overview'], is_completed: false },
      ];
      expect(arePrerequisitesMet(stages[1], stages)).toBe(false);
    });

    it('returns true when dependency is missing from stage list (treat as met)', () => {
      const stage = { code: 'review', dependencies: ['nonexistent'], is_completed: false };
      expect(arePrerequisitesMet(stage, [stage])).toBe(true);
    });
  });

  // ===== getBlockingMessage =====
  describe('getBlockingMessage', () => {
    it('returns empty string when no blocking dependencies', () => {
      const stages = [
        { code: 'overview', label: 'Overview', dependencies: [], is_completed: true },
        { code: 'scope-definition', label: 'Scope Definition', dependencies: ['overview'], is_completed: false },
      ];
      expect(getBlockingMessage(stages[1], stages)).toBe('');
    });

    it('returns message naming incomplete dependencies', () => {
      const stages = [
        { code: 'overview', label: 'Overview', dependencies: [], is_completed: false },
        { code: 'scope-definition', label: 'Scope Definition', dependencies: ['overview'], is_completed: false },
      ];
      const msg = getBlockingMessage(stages[1], stages);
      expect(msg).toContain('Overview');
      expect(msg).toContain('Awaiting');
    });
  });

  // ===== Completion persistence (DB tests) =====
  describe('completion persistence', () => {
    beforeEach(async () => {
      await setupTestDb();
    });

    it('setStageCompletion creates completion record', async () => {
      await setStageCompletion('proj-1', 'overview', true);
      const map = await loadCompletionMap('proj-1');
      expect(map['overview']).toBe(true);
    });

    it('setStageCompletion toggles completion off', async () => {
      await setStageCompletion('proj-1', 'overview', true);
      await setStageCompletion('proj-1', 'overview', false);
      const map = await loadCompletionMap('proj-1');
      expect(map['overview']).toBe(false);
    });

    it('loadCompletionMap returns empty object for project with no completions', async () => {
      const map = await loadCompletionMap('nonexistent');
      expect(map).toEqual({});
    });

    it('loadCompletionMap scopes to correct project', async () => {
      await setStageCompletion('proj-1', 'overview', true);
      await setStageCompletion('proj-2', 'overview', false);
      const map1 = await loadCompletionMap('proj-1');
      const map2 = await loadCompletionMap('proj-2');
      expect(map1['overview']).toBe(true);
      expect(map2['overview']).toBe(false);
    });

    it('stage with unmet prerequisites cannot be marked complete via workflow logic', async () => {
      const s = makeScope('concrete', 'Concrete');
      const stages = generateWorkflowStages([s.selection], [s.definition], {});
      // scope-definition depends on overview, which is not completed
      const scopeDef = stages.find((st) => st.code === 'scope-definition');
      expect(arePrerequisitesMet(scopeDef, stages)).toBe(false);
    });

    it('stage with met prerequisites can be completed', async () => {
      await setStageCompletion('proj-1', 'overview', true);
      const completionMap = await loadCompletionMap('proj-1');
      const stages = generateWorkflowStages([], [], completionMap);
      const scopeDef = stages.find((st) => st.code === 'scope-definition');
      expect(arePrerequisitesMet(scopeDef, stages)).toBe(true);
      // Can now mark complete
      await setStageCompletion('proj-1', 'scope-definition', true);
      const updated = await loadCompletionMap('proj-1');
      expect(updated['scope-definition']).toBe(true);
    });
  });

  // ===== loadProjectWorkflowStages (DB tests) =====
  describe('loadProjectWorkflowStages', () => {
    beforeEach(async () => {
      await setupTestDb();
    });

    it('loads stages for project with scope selections', async () => {
      // Seed a scope definition
      await putRecord(STORES.scopeDefinitions, {
        id: 'def-concrete',
        name: 'Concrete',
        code: 'concrete',
        category: 'Structural',
      });
      // Seed a scope selection
      await putRecord(STORES.scopeSelections, {
        id: 'sel-concrete',
        projectId: 'proj-1',
        scopeDefinitionId: 'def-concrete',
        active: true,
        activated_template_ids: [],
      });
      // Mark overview complete
      await setStageCompletion('proj-1', 'overview', true);

      const stages = await loadProjectWorkflowStages('proj-1');
      expect(stages.find((s) => s.code === 'overview').is_completed).toBe(true);
      expect(stages.some((s) => s.label === 'Scope Configuration - Concrete')).toBe(true);
    });

    it('returns only non-scope stages for project with no selections', async () => {
      const stages = await loadProjectWorkflowStages('proj-1');
      expect(stages.every((s) => !s.is_scope_based)).toBe(true);
    });
  });

  // ===== getStageRoute =====
  describe('getStageRoute', () => {
    it('maps known stage codes to correct routes', () => {
      expect(getStageRoute('p1', { code: 'overview', scopeSelectionId: null }))
        .toBe('#/project/p1/overview');
      expect(getStageRoute('p1', { code: 'scope-definition', scopeSelectionId: null }))
        .toBe('#/project/p1/scope-definition');
      expect(getStageRoute('p1', { code: 'scope-configuration:sel-1', scopeSelectionId: 'sel-1' }))
        .toBe('#/project/p1/scope-configuration/sel-1');
      expect(getStageRoute('p1', { code: 'material-takeoff:sel-1', scopeSelectionId: 'sel-1' }))
        .toBe('#/project/p1/material-takeoff/sel-1');
      expect(getStageRoute('p1', { code: 'labor:sel-1', scopeSelectionId: 'sel-1' }))
        .toBe('#/project/p1/labor/sel-1');
      expect(getStageRoute('p1', { code: 'equipment-travel', scopeSelectionId: null }))
        .toBe('#/project/p1/equipment-travel');
      expect(getStageRoute('p1', { code: 'overhead-profit', scopeSelectionId: null }))
        .toBe('#/project/p1/overhead-profit');
      expect(getStageRoute('p1', { code: 'review', scopeSelectionId: null }))
        .toBe('#/project/p1/review');
    });

    it('returns overview route for unknown stage code', () => {
      expect(getStageRoute('p1', { code: 'unknown-stage', scopeSelectionId: null }))
        .toBe('#/project/p1/overview');
    });
  });

  // ===== getActiveStageCode =====
  describe('getActiveStageCode', () => {
    it('maps subpages to stage codes', () => {
      expect(getActiveStageCode('overview', null)).toBe('overview');
      expect(getActiveStageCode('scope-definition', null)).toBe('scope-definition');
      expect(getActiveStageCode('scope-configuration', 'sel-1')).toBe('scope-configuration:sel-1');
      expect(getActiveStageCode('material-takeoff', 'sel-1')).toBe('material-takeoff:sel-1');
      expect(getActiveStageCode('labor', 'sel-1')).toBe('labor:sel-1');
      expect(getActiveStageCode('equipment-travel', null)).toBe('equipment-travel');
      expect(getActiveStageCode('overhead-profit', null)).toBe('overhead-profit');
      expect(getActiveStageCode('tasks', null)).toBe('tasks');
      expect(getActiveStageCode('review', null)).toBe('review');
    });

    it('returns overview for unknown subpage', () => {
      expect(getActiveStageCode('nonexistent', null)).toBe('overview');
    });

    it('maps dashboard/versions/catalog-upgrade to overview', () => {
      expect(getActiveStageCode('dashboard', null)).toBe('overview');
      expect(getActiveStageCode('versions', null)).toBe('overview');
      expect(getActiveStageCode('catalog-upgrade', null)).toBe('overview');
    });

    it('maps proposal to review', () => {
      expect(getActiveStageCode('proposal', null)).toBe('review');
    });
  });
});
