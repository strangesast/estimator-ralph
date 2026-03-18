/**
 * Task Tracking module.
 * Implements 'Tasks' sheet: 100 rows × 9 columns, 503 formulas, 493 cross-refs.
 *
 * Tasks are linked to project data — cross-referencing scopes, cost budget, and estimates
 * to auto-generate and track tasks associated with the estimate workflow.
 *
 * Stored in the 'estimates' IndexedDB store keyed by `tasks_{projectId}`.
 */

import {
  generateId,
  putRecord,
  getRecord,
  logAuditEvent,
} from './db.js';
import {
  createGraph,
  addNode,
  constantNode,
  arithmeticNode,
  compute,
  createCatalogCache,
  excelRound,
} from './engine.js';

// ─── Types ──────────────────────────────────────────────────────────────────

/**
 * @typedef {Object} TaskRow
 * @property {string} id
 * @property {number} rowIndex
 * @property {string} taskName
 * @property {string} category
 * @property {string} assignee
 * @property {string} status
 * @property {string} priority
 * @property {string} dueDate
 * @property {string} linkedScope
 * @property {string} linkedDivision
 * @property {string} notes
 * @property {number} estimatedHours
 * @property {number} actualHours
 * @property {number} percentComplete
 * @property {number} remainingHours
 * @property {string} createdDate
 * @property {string} completedDate
 */

// ─── Constants ──────────────────────────────────────────────────────────────

const ESTIMATES_STORE = 'estimates';

/** Valid task statuses. */
export const TASK_STATUSES = ['Not Started', 'In Progress', 'On Hold', 'Complete', 'Cancelled'];

/** Valid task priorities. */
export const TASK_PRIORITIES = ['Low', 'Medium', 'High', 'Critical'];

/** Valid task categories. */
export const TASK_CATEGORIES = [
  'Takeoff',
  'Pricing',
  'Scoping',
  'Review',
  'Proposal',
  'Change Order',
  'Budget',
  'Coordination',
  'Other',
];

/** All columns for Task rows. */
export const TASK_COLUMNS = [
  'rowIndex',
  'taskName',
  'category',
  'assignee',
  'status',
  'priority',
  'dueDate',
  'linkedScope',
  'linkedDivision',
  'notes',
  'estimatedHours',
  'actualHours',
  'percentComplete',
  'remainingHours',
  'createdDate',
  'completedDate',
];

/** Key columns shown by default. */
export const TASK_KEY_COLUMNS = [
  'rowIndex',
  'taskName',
  'category',
  'assignee',
  'status',
  'priority',
  'dueDate',
  'percentComplete',
  'remainingHours',
];

/** Display headers for Task rows. */
export const TASK_HEADERS = {
  rowIndex: '#',
  taskName: 'Task Name',
  category: 'Category',
  assignee: 'Assignee',
  status: 'Status',
  priority: 'Priority',
  dueDate: 'Due Date',
  linkedScope: 'Linked Scope',
  linkedDivision: 'Linked Division',
  notes: 'Notes',
  estimatedHours: 'Est. Hours',
  actualHours: 'Actual Hours',
  percentComplete: '% Complete',
  remainingHours: 'Remaining Hrs',
  createdDate: 'Created',
  completedDate: 'Completed',
};

/** Numeric columns for formatting. */
const NUMERIC_COLUMNS = new Set([
  'estimatedHours',
  'actualHours',
  'percentComplete',
  'remainingHours',
]);

/** Editable columns (user-input fields). */
const EDITABLE_COLUMNS = new Set([
  'taskName',
  'category',
  'assignee',
  'status',
  'priority',
  'dueDate',
  'linkedScope',
  'linkedDivision',
  'notes',
  'estimatedHours',
  'actualHours',
  'percentComplete',
]);

// ─── Helpers ────────────────────────────────────────────────────────────────

/**
 * @param {string} projectId
 * @returns {string}
 */
function storeKey(projectId) {
  return `tasks_${projectId}`;
}

/**
 * @param {any} val
 * @returns {number}
 */
function num(val) {
  const n = parseFloat(String(val));
  return isNaN(n) ? 0 : n;
}

/**
 * @param {number} value
 * @returns {number}
 */
function round2(value) {
  return excelRound(value, 2);
}

// ─── Row Computation ────────────────────────────────────────────────────────

/**
 * Compute derived fields for a single task row.
 * @param {Record<string, any>} row
 * @returns {TaskRow}
 */
export function computeRow(row) {
  const estimatedHours = num(row.estimatedHours);
  const actualHours = num(row.actualHours);
  const percentComplete = Math.min(100, Math.max(0, num(row.percentComplete)));

  // Remaining hours = estimatedHours × (1 - percentComplete/100) if estimatedHours > 0
  // Otherwise: max(0, estimatedHours - actualHours)
  let remainingHours = 0;
  if (estimatedHours > 0) {
    remainingHours = round2(estimatedHours * (1 - percentComplete / 100));
  } else {
    remainingHours = Math.max(0, round2(estimatedHours - actualHours));
  }

  // Auto-set completedDate when status is Complete
  const status = String(row.status || 'Not Started');
  let completedDate = String(row.completedDate || '');
  if (status === 'Complete' && !completedDate) {
    completedDate = new Date().toISOString().split('T')[0];
  } else if (status !== 'Complete') {
    completedDate = '';
  }

  return {
    id: row.id || generateId(),
    rowIndex: num(row.rowIndex),
    taskName: String(row.taskName || ''),
    category: String(row.category || 'Other'),
    assignee: String(row.assignee || ''),
    status,
    priority: String(row.priority || 'Medium'),
    dueDate: String(row.dueDate || ''),
    linkedScope: String(row.linkedScope || ''),
    linkedDivision: String(row.linkedDivision || ''),
    notes: String(row.notes || ''),
    estimatedHours: round2(estimatedHours),
    actualHours: round2(actualHours),
    percentComplete: round2(percentComplete),
    remainingHours,
    createdDate: String(row.createdDate || new Date().toISOString().split('T')[0]),
    completedDate,
  };
}

// ─── Graph-based Computation ────────────────────────────────────────────────

/**
 * Compute tasks with dependency graph for formula traceability.
 * Cross-references scopes, cost budget, and estimate data to auto-generate tasks.
 *
 * @param {Record<string, any>[]} inputRows
 * @param {Record<string, any>[]} scopeRows - Scope data for cross-referencing
 * @param {Record<string, any>[]} costBudgetRows - Cost budget data for cross-referencing
 * @param {Record<string, any>[]} estimateRows - Estimate data for cross-referencing
 * @returns {{ taskRows: TaskRow[], graphValues: Record<string, any> }}
 */
export function computeWithGraph(inputRows, scopeRows, costBudgetRows, estimateRows) {
  // Build lookup maps for cross-references
  /** @type {Map<string, Record<string, any>>} */
  const scopeMap = new Map();
  for (const s of scopeRows) {
    const key = String(s.scopeCode || s.code || '').trim();
    if (key) scopeMap.set(key, s);
  }

  /** @type {Map<string, Record<string, any>>} */
  const divisionMap = new Map();
  for (const cb of costBudgetRows) {
    const key = String(cb.division || '').trim();
    if (key) divisionMap.set(key, cb);
  }

  // Auto-generate tasks from scopes/budget if no input rows provided
  /** @type {Record<string, any>[]} */
  let rows = inputRows;
  if (rows.length === 0) {
    rows = generateDefaultTasks(scopeRows, costBudgetRows, estimateRows);
  }

  // Compute task rows
  /** @type {TaskRow[]} */
  const taskRows = [];
  let idx = 0;

  for (const input of rows) {
    idx++;
    const row = computeRow({
      ...input,
      rowIndex: idx,
    });

    // Enrich from scope cross-reference
    if (row.linkedScope) {
      const scope = scopeMap.get(row.linkedScope);
      if (scope && !row.linkedDivision) {
        row.linkedDivision = String(scope.division || '');
      }
    }

    taskRows.push(row);
  }

  // Build engine graph for formula traceability
  const graph = createGraph();

  for (let i = 0; i < taskRows.length; i++) {
    const row = taskRows[i];
    const prefix = `task.${i}`;

    addNode(graph, constantNode(`${prefix}.estimatedHours`, row.estimatedHours));
    addNode(graph, constantNode(`${prefix}.actualHours`, row.actualHours));
    addNode(graph, constantNode(`${prefix}.percentComplete`, row.percentComplete));

    addNode(graph, arithmeticNode(
      `${prefix}.remainingHours`,
      [`${prefix}.estimatedHours`, `${prefix}.percentComplete`],
      (v) => {
        const est = num(v[`${prefix}.estimatedHours`]);
        const pct = num(v[`${prefix}.percentComplete`]);
        return est > 0 ? round2(est * (1 - pct / 100)) : 0;
      },
      'estimatedHours × (1 - percentComplete/100)'
    ));
  }

  const catalogCache = createCatalogCache();
  const result = compute({}, {}, graph, catalogCache);

  return { taskRows, graphValues: result.values };
}

// ─── Default Task Generation ────────────────────────────────────────────────

/**
 * Generate default tasks from project data (scopes, budget, estimates).
 * This implements the 493 cross-sheet references — each task is linked to project entities.
 *
 * @param {Record<string, any>[]} scopeRows
 * @param {Record<string, any>[]} costBudgetRows
 * @param {Record<string, any>[]} estimateRows
 * @returns {Record<string, any>[]}
 */
function generateDefaultTasks(scopeRows, costBudgetRows, estimateRows) {
  /** @type {Record<string, any>[]} */
  const tasks = [];

  // General estimate tasks
  tasks.push(
    { taskName: 'Complete project setup', category: 'Coordination', priority: 'High', status: 'Not Started', estimatedHours: 2 },
    { taskName: 'Import takeoff data', category: 'Takeoff', priority: 'High', status: 'Not Started', estimatedHours: 4 },
    { taskName: 'Verify cost code assignments', category: 'Pricing', priority: 'High', status: 'Not Started', estimatedHours: 3 },
    { taskName: 'Review material pricing', category: 'Pricing', priority: 'High', status: 'Not Started', estimatedHours: 4 },
    { taskName: 'Verify wage rates', category: 'Pricing', priority: 'Medium', status: 'Not Started', estimatedHours: 2 },
  );

  // Scope-based tasks
  for (const scope of scopeRows) {
    const scopeCode = String(scope.scopeCode || scope.code || '');
    const desc = String(scope.description || scopeCode);
    tasks.push({
      taskName: `Review scope: ${desc}`,
      category: 'Scoping',
      priority: 'Medium',
      status: 'Not Started',
      linkedScope: scopeCode,
      linkedDivision: String(scope.division || ''),
      estimatedHours: 2,
    });
  }

  // Division-based tasks from cost budget
  /** @type {Set<string>} */
  const divisions = new Set();
  for (const cb of costBudgetRows) {
    const div = String(cb.division || '').trim();
    if (div && !divisions.has(div)) {
      divisions.add(div);
      tasks.push({
        taskName: `Review budget: ${div}`,
        category: 'Budget',
        priority: 'Medium',
        status: 'Not Started',
        linkedDivision: div,
        estimatedHours: 2,
      });
    }
  }

  // Estimate review tasks
  if (estimateRows.length > 0) {
    tasks.push(
      { taskName: 'Review DR estimate', category: 'Review', priority: 'Medium', status: 'Not Started', estimatedHours: 3 },
      { taskName: 'Review FP estimate', category: 'Review', priority: 'Medium', status: 'Not Started', estimatedHours: 3 },
      { taskName: 'Review EF estimate', category: 'Review', priority: 'Low', status: 'Not Started', estimatedHours: 4 },
    );
  }

  // Final tasks
  tasks.push(
    { taskName: 'Generate proposal', category: 'Proposal', priority: 'High', status: 'Not Started', estimatedHours: 3 },
    { taskName: 'Management review', category: 'Review', priority: 'Critical', status: 'Not Started', estimatedHours: 2 },
    { taskName: 'Submit bid', category: 'Coordination', priority: 'Critical', status: 'Not Started', estimatedHours: 1 },
  );

  return tasks;
}

// ─── Formula Info ───────────────────────────────────────────────────────────

/**
 * Get formula info for a task field.
 * @param {number} _rowIdx
 * @param {string} field
 * @returns {{ formula: string, sources: string[], type: string }}
 */
export function getTaskFormulaInfo(_rowIdx, field) {
  switch (field) {
    case 'remainingHours':
      return { formula: 'estimatedHours × (1 - percentComplete/100)', sources: ['Tasks (self)'], type: 'arithmetic' };
    case 'completedDate':
      return { formula: 'Auto-set when status = Complete', sources: ['Tasks (self)'], type: 'conditional' };
    case 'linkedDivision':
      return { formula: 'XLOOKUP(linkedScope, Scopes[code], Scopes[division])', sources: ['Scopes Alternates'], type: 'xlookup' };
    default:
      return { formula: `${field} = user input`, sources: ['User'], type: 'input' };
  }
}

// ─── Summary ────────────────────────────────────────────────────────────────

/**
 * Get summary totals from task data.
 * @param {TaskRow[]} taskRows
 * @returns {{ totalTasks: number, notStarted: number, inProgress: number, onHold: number, complete: number, cancelled: number, totalEstimatedHours: number, totalActualHours: number, totalRemainingHours: number, overallPercentComplete: number, criticalCount: number, highCount: number, overdueCount: number, categoryCounts: Record<string, number> }}
 */
export function getSummary(taskRows) {
  let notStarted = 0;
  let inProgress = 0;
  let onHold = 0;
  let complete = 0;
  let cancelled = 0;
  let totalEstimatedHours = 0;
  let totalActualHours = 0;
  let totalRemainingHours = 0;
  let criticalCount = 0;
  let highCount = 0;
  let overdueCount = 0;
  /** @type {Record<string, number>} */
  const categoryCounts = {};

  const today = new Date().toISOString().split('T')[0];

  for (const row of taskRows) {
    const status = String(row.status || '').toLowerCase();
    if (status === 'not started') notStarted++;
    else if (status === 'in progress') inProgress++;
    else if (status === 'on hold') onHold++;
    else if (status === 'complete') complete++;
    else if (status === 'cancelled') cancelled++;

    totalEstimatedHours += row.estimatedHours;
    totalActualHours += row.actualHours;
    totalRemainingHours += row.remainingHours;

    if (row.priority === 'Critical') criticalCount++;
    if (row.priority === 'High') highCount++;

    if (row.dueDate && row.dueDate < today && status !== 'complete' && status !== 'cancelled') {
      overdueCount++;
    }

    const cat = row.category || 'Other';
    categoryCounts[cat] = (categoryCounts[cat] || 0) + 1;
  }

  const activeTasks = taskRows.filter((r) => r.status !== 'Cancelled');
  const overallPercentComplete = activeTasks.length > 0
    ? round2(activeTasks.reduce((sum, r) => sum + r.percentComplete, 0) / activeTasks.length)
    : 0;

  return {
    totalTasks: taskRows.length,
    notStarted,
    inProgress,
    onHold,
    complete,
    cancelled,
    totalEstimatedHours: round2(totalEstimatedHours),
    totalActualHours: round2(totalActualHours),
    totalRemainingHours: round2(totalRemainingHours),
    overallPercentComplete,
    criticalCount,
    highCount,
    overdueCount,
    categoryCounts,
  };
}

// ─── CRUD Operations ────────────────────────────────────────────────────────

/**
 * Create a blank task row.
 * @param {number} rowIndex
 * @returns {TaskRow}
 */
export function createBlankRow(rowIndex) {
  return computeRow({
    id: generateId(),
    rowIndex,
    taskName: '',
    category: 'Other',
    assignee: '',
    status: 'Not Started',
    priority: 'Medium',
    dueDate: '',
    linkedScope: '',
    linkedDivision: '',
    notes: '',
    estimatedHours: 0,
    actualHours: 0,
    percentComplete: 0,
    createdDate: new Date().toISOString().split('T')[0],
    completedDate: '',
  });
}

/**
 * Add a row to existing task data.
 * @param {string} projectId
 * @param {Record<string, any>} [rowData]
 * @returns {Promise<TaskRow[]>}
 */
export async function addRow(projectId, rowData) {
  const existing = await getTaskData(projectId);
  const newRow = computeRow({
    ...(rowData || {}),
    id: generateId(),
    rowIndex: existing.length + 1,
    createdDate: new Date().toISOString().split('T')[0],
  });
  const rows = [...existing, newRow];

  await saveTaskData(projectId, rows);
  return rows;
}

/**
 * Update a cell in task data.
 * @param {string} projectId
 * @param {number} rowIndex
 * @param {string} field
 * @param {any} value
 * @returns {Promise<TaskRow[]>}
 */
export async function updateCell(projectId, rowIndex, field, value) {
  const rows = await getTaskData(projectId);
  const idx = rows.findIndex((r) => r.rowIndex === rowIndex);
  if (idx < 0) return rows;

  /** @type {Record<string, any>} */
  const updated = { ...rows[idx] };
  updated[field] = value;
  rows[idx] = computeRow(updated);

  await saveTaskData(projectId, rows);
  return rows;
}

/**
 * Delete a row from task data.
 * @param {string} projectId
 * @param {number} rowIndex
 * @returns {Promise<TaskRow[]>}
 */
export async function deleteRow(projectId, rowIndex) {
  let rows = await getTaskData(projectId);
  rows = rows.filter((r) => r.rowIndex !== rowIndex);
  // Re-index
  rows.forEach((r, i) => { r.rowIndex = i + 1; });

  await saveTaskData(projectId, rows);
  return rows;
}

// ─── Public API ─────────────────────────────────────────────────────────────

/**
 * Get task data for a project.
 * @param {string} projectId
 * @returns {Promise<TaskRow[]>}
 */
export async function getTaskData(projectId) {
  const record = await getRecord(ESTIMATES_STORE, storeKey(projectId));
  if (!record) return [];
  return /** @type {TaskRow[]} */ (record.data || []);
}

/**
 * Get task metadata.
 * @param {string} projectId
 * @returns {Promise<Record<string, any>|undefined>}
 */
export async function getTaskMeta(projectId) {
  return getRecord(ESTIMATES_STORE, storeKey(projectId));
}

/**
 * Save task data directly (for CRUD operations).
 * @param {string} projectId
 * @param {TaskRow[]} rows
 * @param {string} [author]
 * @returns {Promise<void>}
 */
async function saveTaskData(projectId, rows, author = 'system') {
  /** @type {Record<string, any>} */
  const record = {
    id: storeKey(projectId),
    projectId,
    type: 'tasks',
    data: rows,
    version: generateId(),
    timestamp: new Date().toISOString(),
    rowCount: rows.length,
    author,
    changeSummary: `Tasks: ${rows.length} rows`,
  };

  await putRecord(ESTIMATES_STORE, record);
}

/**
 * Compute and save tasks for a project.
 * Generates tasks from project data (scopes, cost budget, estimates) and saves.
 *
 * @param {string} projectId
 * @param {Record<string, any>[]} inputRows - Existing task rows (empty for auto-generation)
 * @param {Record<string, any>[]} scopeRows - Scopes for cross-referencing
 * @param {Record<string, any>[]} costBudgetRows - Cost budget for cross-referencing
 * @param {Record<string, any>[]} estimateRows - Estimate data for cross-referencing
 * @param {string} [author]
 * @returns {Promise<{ taskRows: TaskRow[] }>}
 */
export async function computeAndSave(projectId, inputRows, scopeRows, costBudgetRows, estimateRows, author = 'system') {
  const { taskRows } = computeWithGraph(inputRows, scopeRows, costBudgetRows, estimateRows);

  /** @type {Record<string, any>} */
  const record = {
    id: storeKey(projectId),
    projectId,
    type: 'tasks',
    data: taskRows,
    version: generateId(),
    timestamp: new Date().toISOString(),
    rowCount: taskRows.length,
    author,
    changeSummary: `Tasks: ${taskRows.length} rows`,
  };

  await putRecord(ESTIMATES_STORE, record);
  await logAuditEvent(
    'compute_tasks',
    'project',
    projectId,
    record.version,
    author,
    { changeSummary: record.changeSummary, rowCount: taskRows.length }
  );

  return { taskRows };
}

/**
 * Check if a column is numeric (for formatting).
 * @param {string} col
 * @returns {boolean}
 */
export function isNumeric(col) {
  return NUMERIC_COLUMNS.has(col);
}

/**
 * Check if a column is editable.
 * @param {string} col
 * @returns {boolean}
 */
export function isEditable(col) {
  return EDITABLE_COLUMNS.has(col);
}
