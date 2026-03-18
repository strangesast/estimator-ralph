/**
 * Workflow stages module for ExcelEstimates.
 * Defines a guided estimation workflow with stage schema, dynamic scope-based
 * stage generation, completion tracking, and workflow sidebar navigation.
 */

import { el } from './ui.js';
import {
  STORES,
  getAllRecords,
  getRecord,
  putRecord,
  deleteRecord,
} from './db.js';

// ===== Types =====

/**
 * @typedef {Object} WorkflowStageTemplate
 * @property {string} code
 * @property {string} label
 * @property {number} display_order
 * @property {boolean} is_scope_based
 * @property {string|null} scope_category
 * @property {string[]} dependencies
 * @property {boolean} is_required
 * @property {string} tooltip
 */

/**
 * @typedef {Object} WorkflowStage
 * @property {string} code - Unique code for this stage instance (e.g., "material-takeoff:scope-id")
 * @property {string} label
 * @property {number} display_order
 * @property {boolean} is_scope_based
 * @property {string|null} scope_category
 * @property {string[]} dependencies
 * @property {boolean} is_required
 * @property {string} tooltip
 * @property {string|null} scopeSelectionId
 * @property {string|null} scopeName
 * @property {boolean} is_completed
 */

/**
 * @typedef {Object} WorkflowStageCompletion
 * @property {string} id
 * @property {string} projectId
 * @property {string} stageCode
 * @property {boolean} is_completed
 * @property {string} createdAt
 * @property {string} updatedAt
 */

/**
 * @typedef {Object} ScopeSelection
 * @property {string} id
 * @property {string} projectId
 * @property {string} scopeDefinitionId
 * @property {boolean} active
 * @property {string[]} activated_template_ids
 * @property {string} createdAt
 * @property {string} updatedAt
 */

// ===== Default Stage Templates =====

/** @type {WorkflowStageTemplate[]} */
const DEFAULT_STAGE_TEMPLATES = [
  {
    code: 'overview',
    label: 'Overview',
    display_order: 1,
    is_scope_based: false,
    scope_category: null,
    dependencies: [],
    is_required: true,
    tooltip: 'Review project details, pinned catalogs, and selected scopes.',
  },
  {
    code: 'scope-definition',
    label: 'Scope Definition',
    display_order: 2,
    is_scope_based: false,
    scope_category: null,
    dependencies: ['overview'],
    is_required: true,
    tooltip: 'Select which scopes of work are included in this project.',
  },
  {
    code: 'scope-configuration',
    label: 'Scope Configuration',
    display_order: 3,
    is_scope_based: true,
    scope_category: null,
    dependencies: ['scope-definition'],
    is_required: true,
    tooltip: 'Configure calculation inputs for this scope.',
  },
  {
    code: 'material-takeoff',
    label: 'Material Takeoff',
    display_order: 4,
    is_scope_based: true,
    scope_category: null,
    dependencies: ['scope-definition'],
    is_required: true,
    tooltip: 'Import takeoff data and assign quantities to this scope.',
  },
  {
    code: 'labor',
    label: 'Labor',
    display_order: 5,
    is_scope_based: true,
    scope_category: null,
    dependencies: ['scope-definition'],
    is_required: true,
    tooltip: 'Configure labor rates and crew assignments for this scope.',
  },
  {
    code: 'equipment-travel',
    label: 'Equipment & Travel',
    display_order: 6,
    is_scope_based: false,
    scope_category: null,
    dependencies: [],
    is_required: false,
    tooltip: 'Add equipment costs and travel expenses for the project.',
  },
  {
    code: 'overhead-profit',
    label: 'Overhead & Profit',
    display_order: 7,
    is_scope_based: false,
    scope_category: null,
    dependencies: ['equipment-travel'],
    is_required: true,
    tooltip: 'Apply overhead and profit markups to the estimate.',
  },
  {
    code: 'tasks',
    label: 'Tasks',
    display_order: 8,
    is_scope_based: false,
    scope_category: null,
    dependencies: ['overview'],
    is_required: false,
    tooltip: 'Track remaining work — auto-generated from workflow stages and manual ad-hoc items.',
  },
  {
    code: 'review',
    label: 'Review',
    display_order: 9,
    is_scope_based: false,
    scope_category: null,
    dependencies: ['overhead-profit'],
    is_required: true,
    tooltip: 'Review the complete estimate before submission.',
  },
];

// ===== Stage Generation =====

/**
 * Generate concrete workflow stages for a project based on active scope selections.
 * Non-scope-based stages appear once; scope-based stages are duplicated per active scope.
 * @param {ScopeSelection[]} selections
 * @param {Array<{id: string, name: string, code: string, category: string}>} scopeDefs
 * @param {Record<string, boolean>} completionMap - Maps stage code to completion state
 * @returns {WorkflowStage[]}
 */
export function generateWorkflowStages(selections, scopeDefs, completionMap) {
  const activeSelections = selections.filter((s) => s.active);
  /** @type {WorkflowStage[]} */
  const stages = [];
  let orderCounter = 0;

  for (const template of DEFAULT_STAGE_TEMPLATES) {
    if (template.is_scope_based) {
      // Generate one stage per active scope
      for (const sel of activeSelections) {
        const def = scopeDefs.find((d) => d.id === sel.scopeDefinitionId);
        if (!def) continue;
        const stageCode = `${template.code}:${sel.id}`;
        // Remap dependencies to scope-specific codes where applicable
        const deps = template.dependencies.map((dep) => {
          const depTemplate = DEFAULT_STAGE_TEMPLATES.find((t) => t.code === dep);
          if (depTemplate && depTemplate.is_scope_based) {
            return `${dep}:${sel.id}`;
          }
          return dep;
        });

        orderCounter++;
        stages.push({
          code: stageCode,
          label: `${template.label} - ${def.name}`,
          display_order: orderCounter,
          is_scope_based: true,
          scope_category: def.category,
          dependencies: deps,
          is_required: template.is_required,
          tooltip: template.tooltip,
          scopeSelectionId: sel.id,
          scopeName: def.name,
          is_completed: completionMap[stageCode] === true,
        });
      }
    } else {
      orderCounter++;
      stages.push({
        code: template.code,
        label: template.label,
        display_order: orderCounter,
        is_scope_based: false,
        scope_category: template.scope_category,
        dependencies: template.dependencies,
        is_required: template.is_required,
        tooltip: template.tooltip,
        scopeSelectionId: null,
        scopeName: null,
        is_completed: completionMap[template.code] === true,
      });
    }
  }

  return stages;
}

/**
 * Check if all prerequisite stages are completed.
 * @param {WorkflowStage} stage
 * @param {WorkflowStage[]} allStages
 * @returns {boolean}
 */
export function arePrerequisitesMet(stage, allStages) {
  if (stage.dependencies.length === 0) return true;
  return stage.dependencies.every((depCode) => {
    const depStage = allStages.find((s) => s.code === depCode);
    return depStage ? depStage.is_completed : true; // missing dep = met
  });
}

/**
 * Get a human-readable message for what's blocking a stage.
 * @param {WorkflowStage} stage
 * @param {WorkflowStage[]} allStages
 * @returns {string}
 */
export function getBlockingMessage(stage, allStages) {
  const missing = stage.dependencies.filter((depCode) => {
    const depStage = allStages.find((s) => s.code === depCode);
    return depStage && !depStage.is_completed;
  });
  if (missing.length === 0) return '';
  const labels = missing.map((code) => {
    const s = allStages.find((st) => st.code === code);
    return s ? s.label : code;
  });
  return `Awaiting: ${labels.join(', ')}`;
}

// ===== Completion Persistence =====

/**
 * Load completion map for a project.
 * @param {string} projectId
 * @returns {Promise<Record<string, boolean>>}
 */
export async function loadCompletionMap(projectId) {
  const all = /** @type {WorkflowStageCompletion[]} */ (
    await getAllRecords(STORES.workflowStageCompletions)
  );
  /** @type {Record<string, boolean>} */
  const map = {};
  for (const rec of all) {
    if (rec.projectId === projectId) {
      map[rec.stageCode] = rec.is_completed;
    }
  }
  return map;
}

/**
 * Toggle completion for a workflow stage.
 * @param {string} projectId
 * @param {string} stageCode
 * @param {boolean} completed
 * @returns {Promise<void>}
 */
export async function setStageCompletion(projectId, stageCode, completed) {
  const all = /** @type {WorkflowStageCompletion[]} */ (
    await getAllRecords(STORES.workflowStageCompletions)
  );
  const existing = all.find((r) => r.projectId === projectId && r.stageCode === stageCode);
  if (existing) {
    await putRecord(STORES.workflowStageCompletions, {
      ...existing,
      is_completed: completed,
    });
  } else {
    await putRecord(STORES.workflowStageCompletions, {
      projectId,
      stageCode,
      is_completed: completed,
    });
  }
}

// ===== Route Mapping =====

/**
 * Get the hash route for a workflow stage.
 * @param {string} projectId
 * @param {WorkflowStage} stage
 * @returns {string}
 */
export function getStageRoute(projectId, stage) {
  const baseCode = stage.code.split(':')[0];
  switch (baseCode) {
    case 'overview':
      return `#/project/${projectId}/overview`;
    case 'scope-definition':
      return `#/project/${projectId}/scope-definition`;
    case 'scope-configuration':
      return `#/project/${projectId}/scope-configuration/${stage.scopeSelectionId}`;
    case 'material-takeoff':
      return `#/project/${projectId}/material-takeoff/${stage.scopeSelectionId}`;
    case 'labor':
      return `#/project/${projectId}/labor/${stage.scopeSelectionId}`;
    case 'equipment-travel':
      return `#/project/${projectId}/equipment-travel`;
    case 'overhead-profit':
      return `#/project/${projectId}/overhead-profit`;
    case 'tasks':
      return `#/project/${projectId}/tasks`;
    case 'review':
      return `#/project/${projectId}/review`;
    default:
      return `#/project/${projectId}/overview`;
  }
}

// ===== Workflow Sidebar Rendering =====

/**
 * Render the workflow sidebar for a project.
 * @param {string} projectId
 * @param {WorkflowStage[]} stages
 * @param {string} activeStageCode - Currently active stage code
 * @returns {HTMLElement}
 */
export function renderWorkflowSidebar(projectId, stages, activeStageCode) {
  const sidebar = el('nav', { className: 'wf-sidebar' },
    el('div', { className: 'wf-sidebar__header' },
      el('h3', { className: 'wf-sidebar__title' }, 'Workflow'),
      el('p', { className: 'wf-sidebar__hint' },
        'Complete each step in order. Some steps depend on earlier ones \u2014 the system will tell you if prerequisites are missing.',
      ),
    ),
  );

  const list = el('ul', { className: 'wf-sidebar__list' });

  // Track which scope-based stage groups we've started
  /** @type {string|null} */
  let currentScopeGroup = null;
  /** @type {HTMLElement|null} */
  let scopeGroupEl = null;

  for (const stage of stages) {
    const prereqsMet = arePrerequisitesMet(stage, stages);
    const blockMsg = getBlockingMessage(stage, stages);
    const isActive = stage.code === activeStageCode;
    const route = getStageRoute(projectId, stage);

    if (stage.is_scope_based) {
      const baseCode = stage.code.split(':')[0];
      // Group scope-based stages under their base code header
      if (currentScopeGroup !== baseCode) {
        currentScopeGroup = baseCode;
        const groupLabel = DEFAULT_STAGE_TEMPLATES.find((t) => t.code === baseCode)?.label || baseCode;
        const groupHeader = el('li', { className: 'wf-sidebar__group-header' }, groupLabel);
        list.appendChild(groupHeader);
        scopeGroupEl = el('ul', { className: 'wf-sidebar__sublist' });
        list.appendChild(el('li', {}, scopeGroupEl));
      }

      const item = renderStageItem(stage, isActive, prereqsMet, blockMsg, route);
      if (scopeGroupEl) {
        scopeGroupEl.appendChild(item);
      }
    } else {
      currentScopeGroup = null;
      scopeGroupEl = null;
      const item = renderStageItem(stage, isActive, prereqsMet, blockMsg, route);
      list.appendChild(item);
    }
  }

  sidebar.appendChild(list);
  return sidebar;
}

/**
 * Render a single stage list item.
 * @param {WorkflowStage} stage
 * @param {boolean} isActive
 * @param {boolean} prereqsMet
 * @param {string} blockMsg
 * @param {string} route
 * @returns {HTMLElement}
 */
function renderStageItem(stage, isActive, prereqsMet, blockMsg, route) {
  const statusClass = stage.is_completed
    ? 'wf-sidebar__item--completed'
    : !prereqsMet
      ? 'wf-sidebar__item--blocked'
      : '';
  const activeClass = isActive ? 'wf-sidebar__item--active' : '';

  const statusIcon = stage.is_completed
    ? '\u2713' // checkmark
    : !prereqsMet
      ? '\u26A0' // warning
      : '\u25CB'; // circle

  const tooltipText = !prereqsMet && blockMsg
    ? blockMsg
    : stage.tooltip;

  const displayLabel = stage.is_scope_based && stage.scopeName
    ? stage.scopeName
    : stage.label;

  const item = el('li', {
    className: `wf-sidebar__item ${statusClass} ${activeClass}`.trim(),
    title: tooltipText,
  },
    el('a', {
      className: 'wf-sidebar__link',
      href: prereqsMet ? route : 'javascript:void(0)',
      onClick: /** @param {Event} e */ (e) => {
        if (!prereqsMet) {
          e.preventDefault();
          alert(blockMsg || 'Prerequisites not met.');
        }
      },
    },
      el('span', { className: 'wf-sidebar__status-icon' }, statusIcon),
      el('span', { className: 'wf-sidebar__label' }, displayLabel),
    ),
  );

  return item;
}

/**
 * Build the workflow-wrapped layout for a project page.
 * Renders the workflow sidebar on the left and content area on the right.
 * @param {string} projectId
 * @param {WorkflowStage[]} stages
 * @param {string} activeStageCode
 * @param {HTMLElement} content - The page content to display
 * @returns {HTMLElement}
 */
export function buildWorkflowLayout(projectId, stages, activeStageCode, content) {
  const sidebarEl = renderWorkflowSidebar(projectId, stages, activeStageCode);
  const layout = el('div', { className: 'wf-layout' },
    sidebarEl,
    el('div', { className: 'wf-content' }, content),
  );
  return layout;
}

/**
 * Load all data needed for the workflow sidebar and generate stages.
 * @param {string} projectId
 * @returns {Promise<WorkflowStage[]>}
 */
export async function loadProjectWorkflowStages(projectId) {
  const allSelections = /** @type {ScopeSelection[]} */ (
    await getAllRecords(STORES.scopeSelections)
  );
  const selections = allSelections.filter((s) => s.projectId === projectId);

  const scopeDefs = /** @type {Array<{id: string, name: string, code: string, category: string}>} */ (
    await getAllRecords(STORES.scopeDefinitions)
  );

  const completionMap = await loadCompletionMap(projectId);

  return generateWorkflowStages(selections, scopeDefs, completionMap);
}

/**
 * Determine the active stage code from the current route.
 * @param {string} subpage
 * @param {string|null} scopeParam - scope selection ID from route, if any
 * @returns {string}
 */
export function getActiveStageCode(subpage, scopeParam) {
  switch (subpage) {
    case 'overview':
      return 'overview';
    case 'scope-definition':
      return 'scope-definition';
    case 'scope-configuration':
      return scopeParam ? `scope-configuration:${scopeParam}` : 'scope-configuration';
    case 'material-takeoff':
      return scopeParam ? `material-takeoff:${scopeParam}` : 'material-takeoff';
    case 'labor':
      return scopeParam ? `labor:${scopeParam}` : 'labor';
    case 'equipment-travel':
      return 'equipment-travel';
    case 'overhead-profit':
      return 'overhead-profit';
    case 'dashboard':
      return 'overview';
    case 'versions':
      return 'overview';
    case 'catalog-upgrade':
      return 'overview';
    case 'proposal':
      return 'review';
    case 'change-orders':
      return 'overview';
    case 'tasks':
      return 'tasks';
    case 'review':
      return 'review';
    default:
      return 'overview';
  }
}
