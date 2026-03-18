/**
 * Task tracking module for ExcelEstimates.
 * Provides task management for estimates — auto-generated from incomplete workflow stages
 * and manual ad-hoc task creation, with filtering by status and scope.
 */

import { el, pageHeader, emptyState } from './ui.js';
import {
  STORES,
  getAllRecords,
  putRecord,
  deleteRecord,
  logAuditEvent,
  generateId,
} from './db.js';
import { loadProjectWorkflowStages } from './workflow.js';

// ===== Types =====

/**
 * @typedef {Object} Task
 * @property {string} id
 * @property {string} projectId
 * @property {string} title
 * @property {string} [description]
 * @property {'todo'|'in_progress'|'done'} status
 * @property {'low'|'medium'|'high'} priority
 * @property {string} [assigned_to]
 * @property {string} [due_date]
 * @property {string|null} [linked_scope] - scope selection ID, if task is scope-specific
 * @property {'manual'|'auto'} source - Whether user-created or auto-generated from workflow
 * @property {string} [stageCode] - Workflow stage code for auto-generated tasks
 * @property {string} createdAt
 * @property {string} updatedAt
 */

// ===== Data Access =====

/**
 * Get all tasks for a project, sorted by priority (high first) then creation date.
 * @param {string} projectId
 * @returns {Promise<Task[]>}
 */
async function getProjectTasks(projectId) {
  const all = /** @type {Task[]} */ (await getAllRecords(STORES.tasks));
  const priorityOrder = { high: 0, medium: 1, low: 2 };
  return all
    .filter((t) => t.projectId === projectId)
    .sort((a, b) => {
      const pa = priorityOrder[a.priority] ?? 1;
      const pb = priorityOrder[b.priority] ?? 1;
      if (pa !== pb) return pa - pb;
      return a.createdAt > b.createdAt ? -1 : 1;
    });
}

/**
 * Generate auto-tasks from incomplete required workflow stages.
 * Returns synthetic task objects (not persisted) for display alongside manual tasks.
 * @param {string} projectId
 * @returns {Promise<Task[]>}
 */
async function generateWorkflowTasks(projectId) {
  const stages = await loadProjectWorkflowStages(projectId);
  /** @type {Task[]} */
  const autoTasks = [];
  const now = new Date().toISOString();

  for (const stage of stages) {
    if (stage.is_required && !stage.is_completed) {
      autoTasks.push({
        id: `auto-${stage.code}`,
        projectId,
        title: `Complete: ${stage.label}`,
        description: stage.tooltip,
        status: 'todo',
        priority: 'medium',
        linked_scope: stage.scopeSelectionId,
        source: 'auto',
        stageCode: stage.code,
        createdAt: now,
        updatedAt: now,
      });
    }
  }

  return autoTasks;
}

// ===== Rendering =====

/**
 * Render the tasks page for a project.
 * @param {HTMLElement} container
 * @param {string} projectId
 */
export async function renderTasks(container, projectId) {
  container.innerHTML = '';

  const header = pageHeader(
    'Tasks',
    'Track work remaining on this estimate. Workflow tasks are auto-generated from incomplete stages.',
  );
  container.appendChild(header);

  // Toolbar: filters + add button
  const toolbar = el('div', { className: 'toolbar' });

  // Status filter
  const statusFilter = el('select', {
    className: 'toolbar__filter',
    onChange: () => rerender(),
  },
    el('option', { value: 'all' }, 'All Statuses'),
    el('option', { value: 'todo' }, 'To Do'),
    el('option', { value: 'in_progress' }, 'In Progress'),
    el('option', { value: 'done' }, 'Done'),
  );

  // Scope filter
  const scopeFilter = el('select', {
    className: 'toolbar__filter',
    onChange: () => rerender(),
  },
    el('option', { value: 'all' }, 'All Scopes'),
  );

  // Load scope selections for filter
  const allSelections = /** @type {Array<{id: string, projectId: string, scopeDefinitionId: string, active: boolean}>} */ (
    await getAllRecords(STORES.scopeSelections)
  );
  const projectSelections = allSelections.filter((s) => s.projectId === projectId && s.active);
  const scopeDefs = /** @type {Array<{id: string, name: string}>} */ (
    await getAllRecords(STORES.scopeDefinitions)
  );

  for (const sel of projectSelections) {
    const def = scopeDefs.find((d) => d.id === sel.scopeDefinitionId);
    if (def) {
      scopeFilter.appendChild(el('option', { value: sel.id }, def.name));
    }
  }

  // Add task button
  const addBtn = el('button', {
    className: 'btn btn--primary',
    onClick: () => showTaskModal(projectId, null, projectSelections, scopeDefs),
  }, '+ New Task');

  const filterGroup = el('div', { className: 'toolbar__search' }, statusFilter, scopeFilter);
  const actionGroup = el('div', { className: 'toolbar__actions' }, addBtn);
  toolbar.appendChild(filterGroup);
  toolbar.appendChild(actionGroup);
  container.appendChild(toolbar);

  // Task list container
  const listContainer = el('div', { className: 'task-list' });
  container.appendChild(listContainer);

  // Modal overlay
  const modalOverlay = el('div', { className: 'modal-overlay', style: { display: 'none' } });
  container.appendChild(modalOverlay);

  /** Render/re-render the task list based on current filters */
  async function rerender() {
    listContainer.innerHTML = '';
    const selectedStatus = /** @type {HTMLSelectElement} */ (statusFilter).value;
    const selectedScope = /** @type {HTMLSelectElement} */ (scopeFilter).value;

    // Gather manual + auto tasks
    const manualTasks = await getProjectTasks(projectId);
    const autoTasks = await generateWorkflowTasks(projectId);

    // Filter out auto-tasks that duplicate existing manual tasks for the same stage
    const manualStageCodes = new Set(manualTasks.filter((t) => t.stageCode).map((t) => t.stageCode));
    const filteredAutoTasks = autoTasks.filter((t) => !manualStageCodes.has(t.stageCode));

    let allTasks = [...manualTasks, ...filteredAutoTasks];

    // Apply status filter
    if (selectedStatus !== 'all') {
      allTasks = allTasks.filter((t) => t.status === selectedStatus);
    }

    // Apply scope filter
    if (selectedScope !== 'all') {
      allTasks = allTasks.filter((t) => t.linked_scope === selectedScope);
    }

    if (allTasks.length === 0) {
      listContainer.appendChild(
        emptyState('No tasks found', 'All workflow stages are complete, or no tasks match your filter.'),
      );
      return;
    }

    // Summary counts
    const todoCount = allTasks.filter((t) => t.status === 'todo').length;
    const inProgressCount = allTasks.filter((t) => t.status === 'in_progress').length;
    const doneCount = allTasks.filter((t) => t.status === 'done').length;

    const summary = el('div', { className: 'task-summary' },
      el('span', { className: 'task-summary__badge task-summary__badge--todo' }, `To Do: ${todoCount}`),
      el('span', { className: 'task-summary__badge task-summary__badge--in-progress' }, `In Progress: ${inProgressCount}`),
      el('span', { className: 'task-summary__badge task-summary__badge--done' }, `Done: ${doneCount}`),
    );
    listContainer.appendChild(summary);

    // Render each task card
    for (const task of allTasks) {
      listContainer.appendChild(renderTaskCard(task, projectId, projectSelections, scopeDefs));
    }
  }

  /**
   * Render a single task card.
   * @param {Task} task
   * @param {string} projId
   * @param {Array<{id: string, scopeDefinitionId: string}>} selections
   * @param {Array<{id: string, name: string}>} defs
   * @returns {HTMLElement}
   */
  function renderTaskCard(task, projId, selections, defs) {
    const statusClass = `task-card--${task.status}`;
    const priorityClass = `task-card--priority-${task.priority}`;
    const sourceLabel = task.source === 'auto' ? 'Workflow' : 'Manual';

    // Resolve scope name
    let scopeLabel = '';
    if (task.linked_scope) {
      const sel = selections.find((s) => s.id === task.linked_scope);
      if (sel) {
        const def = defs.find((d) => d.id === sel.scopeDefinitionId);
        if (def) scopeLabel = def.name;
      }
    }

    const card = el('div', { className: `task-card ${statusClass} ${priorityClass}` },
      el('div', { className: 'task-card__header' },
        el('span', { className: `task-card__priority chip chip--${task.priority}` }, task.priority),
        el('span', { className: 'task-card__source' }, sourceLabel),
      ),
      el('div', { className: 'task-card__body' },
        el('h3', { className: 'task-card__title' }, task.title),
        task.description
          ? el('p', { className: 'task-card__desc' }, task.description)
          : el('span'),
      ),
      el('div', { className: 'task-card__meta' },
        scopeLabel
          ? el('span', { className: 'task-card__scope chip chip--scope' }, scopeLabel)
          : el('span'),
        task.assigned_to
          ? el('span', { className: 'task-card__assignee' }, task.assigned_to)
          : el('span'),
        task.due_date
          ? el('span', { className: 'task-card__due' }, `Due: ${task.due_date}`)
          : el('span'),
      ),
      el('div', { className: 'task-card__actions' },
        renderStatusButtons(task, projId),
      ),
    );

    return card;
  }

  /**
   * Render status transition buttons for a task.
   * @param {Task} task
   * @param {string} projId
   * @returns {HTMLElement}
   */
  function renderStatusButtons(task, projId) {
    const actions = el('div', { className: 'task-card__btn-group' });

    if (task.source === 'auto') {
      // Auto tasks show a link to the stage
      const stageCode = task.stageCode || '';
      const baseCode = stageCode.split(':')[0];
      const scopeParam = stageCode.includes(':') ? stageCode.split(':')[1] : '';
      let href = `#/project/${projId}/${baseCode}`;
      if (scopeParam) href += `/${scopeParam}`;

      actions.appendChild(
        el('a', { className: 'btn btn--small', href }, 'Go to Stage'),
      );
      return actions;
    }

    // Manual task status transitions
    if (task.status === 'todo') {
      actions.appendChild(
        el('button', {
          className: 'btn btn--small',
          onClick: () => updateTaskStatus(task, 'in_progress'),
        }, 'Start'),
      );
    }
    if (task.status === 'in_progress') {
      actions.appendChild(
        el('button', {
          className: 'btn btn--small btn--primary',
          onClick: () => updateTaskStatus(task, 'done'),
        }, 'Done'),
      );
      actions.appendChild(
        el('button', {
          className: 'btn btn--small',
          onClick: () => updateTaskStatus(task, 'todo'),
        }, 'Back to Todo'),
      );
    }
    if (task.status === 'done') {
      actions.appendChild(
        el('button', {
          className: 'btn btn--small',
          onClick: () => updateTaskStatus(task, 'todo'),
        }, 'Reopen'),
      );
    }

    // Edit and delete for manual tasks
    actions.appendChild(
      el('button', {
        className: 'btn btn--small',
        onClick: () => showTaskModal(projId, task, projectSelections, scopeDefs),
      }, 'Edit'),
    );
    actions.appendChild(
      el('button', {
        className: 'btn btn--small btn--danger',
        onClick: () => confirmDeleteTask(task),
      }, 'Delete'),
    );

    return actions;
  }

  /**
   * Update a task's status and re-render.
   * @param {Task} task
   * @param {'todo'|'in_progress'|'done'} newStatus
   */
  async function updateTaskStatus(task, newStatus) {
    await putRecord(STORES.tasks, { ...task, status: newStatus });
    await logAuditEvent('status_change', 'task', task.id, '', '', {
      from: task.status,
      to: newStatus,
    });
    await rerender();
  }

  /**
   * Confirm and delete a task.
   * @param {Task} task
   */
  async function confirmDeleteTask(task) {
    if (!confirm(`Delete task "${task.title}"?`)) return;
    await deleteRecord(STORES.tasks, task.id);
    await logAuditEvent('deleted', 'task', task.id, '', '', { title: task.title });
    await rerender();
  }

  /**
   * Show the create/edit task modal.
   * @param {string} projId
   * @param {Task|null} existing
   * @param {Array<{id: string, scopeDefinitionId: string}>} selections
   * @param {Array<{id: string, name: string}>} defs
   */
  function showTaskModal(projId, existing, selections, defs) {
    modalOverlay.innerHTML = '';
    modalOverlay.style.display = 'flex';

    const isEdit = existing !== null;
    const title = isEdit ? 'Edit Task' : 'New Task';

    const titleInput = el('input', {
      className: 'form-control',
      type: 'text',
      value: existing ? existing.title : '',
      placeholder: 'Task title',
    });

    const descInput = el('textarea', {
      className: 'form-control',
      placeholder: 'Description (optional)',
      rows: '3',
    });
    if (existing && existing.description) {
      /** @type {HTMLTextAreaElement} */ (descInput).value = existing.description;
    }

    const statusSelect = el('select', { className: 'form-control' },
      el('option', { value: 'todo' }, 'To Do'),
      el('option', { value: 'in_progress' }, 'In Progress'),
      el('option', { value: 'done' }, 'Done'),
    );
    if (existing) {
      /** @type {HTMLSelectElement} */ (statusSelect).value = existing.status;
    }

    const prioritySelect = el('select', { className: 'form-control' },
      el('option', { value: 'low' }, 'Low'),
      el('option', { value: 'medium' }, 'Medium'),
      el('option', { value: 'high' }, 'High'),
    );
    if (existing) {
      /** @type {HTMLSelectElement} */ (prioritySelect).value = existing.priority;
    } else {
      /** @type {HTMLSelectElement} */ (prioritySelect).value = 'medium';
    }

    const assignedInput = el('input', {
      className: 'form-control',
      type: 'text',
      value: existing && existing.assigned_to ? existing.assigned_to : '',
      placeholder: 'Assigned to (optional)',
    });

    const dueDateInput = el('input', {
      className: 'form-control',
      type: 'date',
      value: existing && existing.due_date ? existing.due_date : '',
    });

    const scopeSelect = el('select', { className: 'form-control' },
      el('option', { value: '' }, 'No linked scope'),
    );
    for (const sel of selections) {
      const def = defs.find((d) => d.id === sel.scopeDefinitionId);
      if (def) {
        scopeSelect.appendChild(el('option', { value: sel.id }, def.name));
      }
    }
    if (existing && existing.linked_scope) {
      /** @type {HTMLSelectElement} */ (scopeSelect).value = existing.linked_scope;
    }

    const saveBtn = el('button', {
      className: 'btn btn--primary',
      onClick: async () => {
        const titleVal = /** @type {HTMLInputElement} */ (titleInput).value.trim();
        if (!titleVal) {
          alert('Title is required.');
          return;
        }

        const taskData = {
          id: existing ? existing.id : generateId(),
          projectId: projId,
          title: titleVal,
          description: /** @type {HTMLTextAreaElement} */ (descInput).value.trim() || undefined,
          status: /** @type {HTMLSelectElement} */ (statusSelect).value,
          priority: /** @type {HTMLSelectElement} */ (prioritySelect).value,
          assigned_to: /** @type {HTMLInputElement} */ (assignedInput).value.trim() || undefined,
          due_date: /** @type {HTMLInputElement} */ (dueDateInput).value || undefined,
          linked_scope: /** @type {HTMLSelectElement} */ (scopeSelect).value || null,
          source: /** @type {'manual'} */ ('manual'),
          createdAt: existing ? existing.createdAt : new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        };

        await putRecord(STORES.tasks, taskData);
        await logAuditEvent(isEdit ? 'updated' : 'created', 'task', taskData.id, '', '', {
          title: taskData.title,
        });
        closeModal();
        await rerender();
      },
    }, isEdit ? 'Save' : 'Create');

    const cancelBtn = el('button', {
      className: 'btn',
      onClick: () => closeModal(),
    }, 'Cancel');

    const modal = el('div', { className: 'modal' },
      el('h2', { className: 'modal__title' }, title),
      el('div', { className: 'form-group' },
        el('label', { className: 'form-label' }, 'Title'),
        titleInput,
      ),
      el('div', { className: 'form-group' },
        el('label', { className: 'form-label' }, 'Description'),
        descInput,
      ),
      el('div', { className: 'form-row' },
        el('div', { className: 'form-group' },
          el('label', { className: 'form-label' }, 'Status'),
          statusSelect,
        ),
        el('div', { className: 'form-group' },
          el('label', { className: 'form-label' }, 'Priority'),
          prioritySelect,
        ),
      ),
      el('div', { className: 'form-row' },
        el('div', { className: 'form-group' },
          el('label', { className: 'form-label' }, 'Assigned To'),
          assignedInput,
        ),
        el('div', { className: 'form-group' },
          el('label', { className: 'form-label' }, 'Due Date'),
          dueDateInput,
        ),
      ),
      el('div', { className: 'form-group' },
        el('label', { className: 'form-label' }, 'Linked Scope'),
        scopeSelect,
      ),
      el('div', { className: 'modal__actions' },
        cancelBtn,
        saveBtn,
      ),
    );

    modalOverlay.appendChild(modal);
  }

  /** Close the modal. */
  function closeModal() {
    modalOverlay.style.display = 'none';
    modalOverlay.innerHTML = '';
  }

  // Initial render
  await rerender();
}
