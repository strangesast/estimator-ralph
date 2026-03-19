/**
 * Scope Configuration — per-scope calculation setup with inputs, takeoff assignment,
 * and explained outputs.
 *
 * Estimators configure named inputs on calculation templates within a scope, assign
 * takeoff partitions, and see outputs with plain-English explanations.
 */

import { el, pageHeader, formatCurrency, formatNumber } from './ui.js';
import {
  STORES,
  getRecord,
  getAllRecords,
  putRecord,
  deleteRecord,
  markNeedsRecalculation,
  logAuditEvent,
} from './db.js';
import { evaluateAll } from './engine.js';
import { setStageCompletion } from './workflow.js';

// ===== Types =====

/**
 * @typedef {import('./engine.js').FormulaDef} FormulaDef
 * @typedef {import('./engine.js').EvaluateAllResult} EvaluateAllResult
 * @typedef {import('./calculation-templates.js').CalculationTemplate} CalculationTemplate
 * @typedef {import('./calculation-templates.js').LineItemRule} LineItemRule
 * @typedef {import('./projects.js').ScopeSelection} ScopeSelection
 */

/**
 * @typedef {Object} ActiveCalculation
 * @property {string} id
 * @property {string} projectId
 * @property {string} scopeSelectionId
 * @property {string} calculationTemplateId
 * @property {Record<string, number>} inputValues
 * @property {Record<string, number>} evaluatedValues
 * @property {Record<string, string>} explanations
 * @property {Record<string, string[]>} takeoffAssignments - input name → partition IDs
 * @property {boolean} needsRecalculation
 * @property {string} [createdAt]
 * @property {string} [updatedAt]
 */

/**
 * @typedef {Object} RecordPartition
 * @property {string} id
 * @property {string} projectId
 * @property {string} takeoffFileId
 * @property {string} scopeSelectionId
 * @property {string} scopeDefinitionId
 * @property {string} scopeName
 * @property {number} recordCount
 */

// ===== Module State =====

/** @type {Set<string>} */
let expandedCalcs = new Set();

/** @type {Set<string>} */
let recalcIndicators = new Set();

// ===== Main Render =====

/**
 * Render the scope configuration page.
 * @param {HTMLElement} container
 * @param {string} projectId
 * @param {string} scopeSelectionId
 */
export async function renderScopeConfiguration(container, projectId, scopeSelectionId) {
  container.innerHTML = '';

  // Load data
  const scopeSelection = /** @type {ScopeSelection|undefined} */ (
    await getRecord(STORES.scopeSelections, scopeSelectionId)
  );
  if (!scopeSelection) {
    container.appendChild(el('div', { className: 'alert alert--warning' }, 'Scope selection not found.'));
    return;
  }

  const scopeDef = await getRecord(STORES.scopeDefinitions, scopeSelection.scopeDefinitionId);
  if (!scopeDef) {
    container.appendChild(el('div', { className: 'alert alert--warning' }, 'Scope definition not found.'));
    return;
  }

  const allTemplates = /** @type {CalculationTemplate[]} */ (
    await getAllRecords(STORES.calculationTemplates)
  );
  const activeTemplates = allTemplates.filter(
    (t) => scopeSelection.activated_template_ids && scopeSelection.activated_template_ids.includes(t.id),
  );

  // Load existing active calculations for this scope
  const allCalcs = /** @type {ActiveCalculation[]} */ (
    await getAllRecords(STORES.activeCalculations)
  );
  const scopeCalcs = allCalcs.filter(
    (c) => c.projectId === projectId && c.scopeSelectionId === scopeSelectionId,
  );

  // Load takeoff partitions and records for this scope
  const allPartitions = /** @type {RecordPartition[]} */ (
    await getAllRecords(STORES.recordPartitions)
  );
  const scopePartitions = allPartitions.filter(
    (p) => p.projectId === projectId && p.scopeSelectionId === scopeSelectionId,
  );
  const allRecords = await getAllRecords(STORES.records);
  const scopeRecords = allRecords.filter((r) => r.scopeSelectionId === scopeSelectionId);

  // Load dependencies
  const allDeps = await getAllRecords(STORES.calculationDependencies);

  // Ensure active calculation records exist for each template
  /** @type {Map<string, ActiveCalculation>} */
  const calcByTemplateId = new Map();
  for (const calc of scopeCalcs) {
    calcByTemplateId.set(calc.calculationTemplateId, calc);
  }

  for (const tpl of activeTemplates) {
    if (!calcByTemplateId.has(tpl.id)) {
      // Create initial active calculation with defaults
      const inputValues = buildDefaultInputs(tpl.formulas);
      const result = evaluateAll(tpl.formulas, inputValues, {});
      const calc = /** @type {ActiveCalculation} */ (
        await putRecord(STORES.activeCalculations, {
          projectId,
          scopeSelectionId,
          calculationTemplateId: tpl.id,
          inputValues,
          evaluatedValues: result.values,
          explanations: result.explanations,
          takeoffAssignments: {},
          needsRecalculation: false,
        })
      );
      calcByTemplateId.set(tpl.id, calc);
    }
  }

  // Header
  container.appendChild(
    pageHeader(
      `${scopeDef.name} — Calculation Setup`,
      'Configure the calculations for this scope. Each calculation has inputs you provide and outputs the system computes. Expand any calculation to see its inputs and results.',
    ),
  );

  // Add calculation button
  const availableTemplates = allTemplates.filter(
    (t) =>
      t.is_active &&
      !calcByTemplateId.has(t.id) &&
      t.applicable_scope_categories &&
      t.applicable_scope_categories.some(
        (cat) => cat.toLowerCase() === (scopeDef.category || '').toLowerCase(),
      ),
  );

  const toolbar = el('div', { className: 'toolbar' },
    el('div', { className: 'toolbar__actions' },
      el('button', {
        className: 'btn btn--primary',
        disabled: availableTemplates.length === 0 ? 'true' : undefined,
        onClick: () => showAddCalculationModal(container, projectId, scopeSelectionId, availableTemplates),
      }, '+ Add Calculation'),
    ),
  );
  container.appendChild(toolbar);

  // Render calculation cards
  if (activeTemplates.length === 0 && calcByTemplateId.size === 0) {
    container.appendChild(
      el('div', { className: 'empty-state card' },
        el('h2', { className: 'empty-state__title' }, 'No calculations configured'),
        el('p', { className: 'empty-state__description' },
          'Add a calculation template to start configuring inputs and seeing outputs for this scope.',
        ),
      ),
    );
    return;
  }

  const cardsContainer = el('div', { className: 'sc-cards' });
  for (const tpl of activeTemplates) {
    const calc = calcByTemplateId.get(tpl.id);
    if (!calc) continue;
    const card = renderCalculationCard(
      tpl, calc, scopePartitions, scopeRecords, allDeps, allTemplates, scopeCalcs,
      container, projectId, scopeSelectionId,
    );
    cardsContainer.appendChild(card);
  }
  container.appendChild(cardsContainer);

  // Mark complete button
  const completeBtn = el('div', { className: 'sc-actions' },
    el('button', {
      className: 'btn btn--primary btn--lg',
      onClick: async () => {
        await setStageCompletion(projectId, `scope-configuration:${scopeSelectionId}`, true);
        await logAuditEvent('stage_completed', 'workflowStageCompletions', scopeSelectionId, null, 'estimator', {
          stage: `scope-configuration:${scopeSelectionId}`,
        });
        // Re-render to show updated state
        await renderScopeConfiguration(container, projectId, scopeSelectionId);
      },
    }, 'Mark as Complete'),
  );
  container.appendChild(completeBtn);
}

// ===== Calculation Card =====

/**
 * Render a single calculation card.
 * @param {CalculationTemplate} tpl
 * @param {ActiveCalculation} calc
 * @param {RecordPartition[]} scopePartitions
 * @param {Record<string, any>[]} scopeRecords
 * @param {Record<string, any>[]} allDeps
 * @param {CalculationTemplate[]} allTemplates
 * @param {ActiveCalculation[]} scopeCalcs
 * @param {HTMLElement} pageContainer
 * @param {string} projectId
 * @param {string} scopeSelectionId
 * @returns {HTMLElement}
 */
function renderCalculationCard(
  tpl, calc, scopePartitions, scopeRecords, allDeps, allTemplates, scopeCalcs,
  pageContainer, projectId, scopeSelectionId,
) {
  const inputs = tpl.formulas.filter((f) => f.classification === 'input');
  const intermediates = tpl.formulas.filter((f) => f.classification === 'intermediate');
  const outputs = tpl.formulas.filter((f) => f.classification === 'output');
  const isExpanded = expandedCalcs.has(calc.id);

  // Find upstream dependencies feeding into this template
  const upstreamDeps = allDeps.filter((d) => d.downstream_template_id === tpl.id);
  // Find downstream dependents
  const downstreamDeps = allDeps.filter((d) => d.upstream_template_id === tpl.id);

  const card = el('div', { className: 'sc-card card' });

  // Card header
  const header = el('div', {
    className: 'sc-card__header',
    onClick: () => {
      if (isExpanded) {
        expandedCalcs.delete(calc.id);
      } else {
        expandedCalcs.add(calc.id);
      }
      pageContainer.innerHTML = '';
      renderScopeConfiguration(pageContainer, projectId, scopeSelectionId);
    },
  },
    el('div', { className: 'sc-card__title-row' },
      el('span', { className: 'sc-card__expand-icon' }, isExpanded ? '\u25BC' : '\u25B6'),
      el('h3', { className: 'sc-card__title' }, tpl.name),
      el('span', { className: 'sc-card__version' }, `v${tpl.version}`),
    ),
    el('div', { className: 'sc-card__summary' },
      el('span', { className: 'chip chip--material' }, `${inputs.length} inputs`),
      el('span', { className: 'chip chip--labor' }, `${outputs.length} outputs`),
      calc.needsRecalculation
        ? el('span', { className: 'chip chip--equipment' }, 'Needs recalculation')
        : el('span', {}),
    ),
  );
  card.appendChild(header);

  // Remove button
  const removeBtn = el('button', {
    className: 'btn btn--danger btn--sm sc-card__remove',
    title: 'Remove calculation',
    onClick: async (/** @type {Event} */ e) => {
      e.stopPropagation();
      const hasDownstream = downstreamDeps.length > 0;
      const msg = hasDownstream
        ? `Remove "${tpl.name}"? This calculation has ${downstreamDeps.length} downstream dependent(s). Removing it may affect other calculations.`
        : `Remove "${tpl.name}" from this scope?`;
      if (!confirm(msg)) return;
      await deleteRecord(STORES.activeCalculations, calc.id);
      // Flag downstream for recalculation
      for (const dep of downstreamDeps) {
        const downCalc = scopeCalcs.find((c) => c.calculationTemplateId === dep.downstream_template_id);
        if (downCalc) {
          await markNeedsRecalculation(STORES.activeCalculations, downCalc.id);
        }
      }
      await logAuditEvent('deleted', STORES.activeCalculations, calc.id, null, 'estimator', { templateName: tpl.name });
      expandedCalcs.delete(calc.id);
      pageContainer.innerHTML = '';
      await renderScopeConfiguration(pageContainer, projectId, scopeSelectionId);
    },
  }, '\u00D7');
  header.appendChild(removeBtn);

  if (!isExpanded) return card;

  // Expanded content
  const body = el('div', { className: 'sc-card__body' });

  // ---- Inputs Section ----
  body.appendChild(el('h4', { className: 'sc-section-label' }, 'Inputs'));
  const inputsContainer = el('div', { className: 'sc-inputs' });

  for (const formula of inputs) {
    const upDep = upstreamDeps.find((d) => d.downstream_input_formula === formula.name);
    const inputRow = renderInputRow(
      formula, calc, upDep, scopePartitions, scopeRecords,
      tpl, pageContainer, projectId, scopeSelectionId, allTemplates, scopeCalcs,
    );
    inputsContainer.appendChild(inputRow);
  }
  body.appendChild(inputsContainer);

  // ---- Outputs Section ----
  if (intermediates.length > 0) {
    body.appendChild(el('h4', { className: 'sc-section-label' }, 'Intermediate Values'));
    const intermediateContainer = el('div', { className: 'sc-outputs' });
    for (const formula of intermediates) {
      intermediateContainer.appendChild(renderOutputRow(formula, calc));
    }
    body.appendChild(intermediateContainer);
  }

  body.appendChild(el('h4', { className: 'sc-section-label' }, 'Outputs'));
  const outputsContainer = el('div', { className: 'sc-outputs' });
  for (const formula of outputs) {
    outputsContainer.appendChild(renderOutputRow(formula, calc));
  }
  body.appendChild(outputsContainer);

  card.appendChild(body);
  return card;
}

// ===== Input Row =====

/**
 * Render an input formula row with either a numeric field or takeoff partition picker.
 * @param {FormulaDef} formula
 * @param {ActiveCalculation} calc
 * @param {Record<string, any>|undefined} upstreamDep
 * @param {RecordPartition[]} scopePartitions
 * @param {Record<string, any>[]} scopeRecords
 * @param {CalculationTemplate} tpl
 * @param {HTMLElement} pageContainer
 * @param {string} projectId
 * @param {string} scopeSelectionId
 * @param {CalculationTemplate[]} allTemplates
 * @param {ActiveCalculation[]} scopeCalcs
 * @returns {HTMLElement}
 */
function renderInputRow(
  formula, calc, upstreamDep, scopePartitions, scopeRecords,
  tpl, pageContainer, projectId, scopeSelectionId, allTemplates, scopeCalcs,
) {
  const row = el('div', { className: 'sc-input-row' });
  const currentValue = calc.inputValues[formula.name] ?? formula.default_value ?? 0;
  const unitLabel = formula.is_percent ? '%' : (formula.unit_of_measure || '');

  // Label
  const label = el('label', { className: 'sc-input-row__label' },
    el('span', { className: 'sc-input-row__name' }, formula.human_description || formula.name),
    unitLabel ? el('span', { className: 'sc-input-row__unit' }, `(${unitLabel})`) : el('span', {}),
  );
  row.appendChild(label);

  // Hint based on formula source
  if (formula.human_description && formula.human_description !== formula.name) {
    const hint = el('span', { className: 'sc-input-row__hint' }, formula.name);
    row.appendChild(hint);
  }

  // If fed by upstream dependency
  if (upstreamDep) {
    const upTpl = allTemplates.find((t) => t.id === upstreamDep.upstream_template_id);
    const upCalc = scopeCalcs.find((c) => c.calculationTemplateId === upstreamDep.upstream_template_id);
    const upValue = upCalc ? (upCalc.evaluatedValues[upstreamDep.upstream_output_formula] ?? 'N/A') : 'N/A';
    const upName = upTpl ? upTpl.name : 'Unknown';

    row.appendChild(
      el('div', { className: 'sc-input-row__upstream' },
        el('span', { className: 'sc-input-row__upstream-label' },
          `Fed by ${upName} \u2192 ${upstreamDep.upstream_output_formula}`,
        ),
        el('span', { className: 'sc-input-row__upstream-value' },
          typeof upValue === 'number' ? formatNumber(upValue) : String(upValue),
        ),
      ),
    );
    return row;
  }

  // If source is takeoff-record, show partition picker
  if (formula.source === 'takeoff-record' && scopePartitions.length > 0) {
    const assignments = calc.takeoffAssignments || {};
    const assignedPartitions = assignments[formula.name] || [];

    const pickerContainer = el('div', { className: 'sc-takeoff-picker' });

    for (const partition of scopePartitions) {
      const isChecked = assignedPartitions.includes(partition.id);
      const partitionRecords = scopeRecords.filter((r) => r.partitionId === partition.id);
      const aggregated = aggregatePartitionQuantity(partitionRecords);

      const checkbox = el('label', { className: 'sc-takeoff-picker__item' },
        el('input', {
          type: 'checkbox',
          checked: isChecked ? 'true' : undefined,
          onChange: async (/** @type {Event} */ e) => {
            const target = /** @type {HTMLInputElement} */ (e.target);
            const newAssignments = { ...calc.takeoffAssignments };
            const current = newAssignments[formula.name] || [];
            if (target.checked) {
              newAssignments[formula.name] = [...current, partition.id];
            } else {
              newAssignments[formula.name] = current.filter((/** @type {string} */ id) => id !== partition.id);
            }
            // Recalculate aggregated quantity
            const newValue = computeAssignedQuantity(newAssignments[formula.name] || [], scopeRecords);
            const newInputs = { ...calc.inputValues, [formula.name]: newValue };
            await saveAndRecalculate(calc, tpl, newInputs, newAssignments, pageContainer, projectId, scopeSelectionId);
          },
        }),
        el('span', { className: 'sc-takeoff-picker__name' }, partition.scopeName || `Partition ${partition.id.slice(0, 8)}`),
        el('span', { className: 'sc-takeoff-picker__count' }, `${partition.recordCount} records`),
        el('span', { className: 'sc-takeoff-picker__qty' }, `Qty: ${formatNumber(aggregated)}`),
      );
      pickerContainer.appendChild(checkbox);
    }

    row.appendChild(pickerContainer);

    // Show aggregated quantity from selected partitions
    const assignedQty = computeAssignedQuantity(assignedPartitions, scopeRecords);
    row.appendChild(
      el('div', { className: 'sc-input-row__aggregated' },
        `Aggregated quantity: ${formatNumber(assignedQty)} ${unitLabel}`,
      ),
    );

    return row;
  }

  // Default: numeric input field
  const inputId = `input-${calc.id}-${formula.name}`;
  const input = el('input', {
    className: 'form-input sc-input-row__field',
    type: 'number',
    id: inputId,
    value: String(currentValue),
    step: formula.is_percent ? '0.1' : 'any',
  });

  // Recalculated indicator
  const indicator = el('span', {
    className: `sc-recalc-indicator ${recalcIndicators.has(`${calc.id}:${formula.name}`) ? 'sc-recalc-indicator--visible' : ''}`,
  }, 'recalculated');

  input.addEventListener('change', async (e) => {
    const target = /** @type {HTMLInputElement} */ (e.target);
    const newValue = parseFloat(target.value) || 0;
    const newInputs = { ...calc.inputValues, [formula.name]: newValue };
    await saveAndRecalculate(calc, tpl, newInputs, calc.takeoffAssignments, pageContainer, projectId, scopeSelectionId);
  });

  const fieldWrapper = el('div', { className: 'sc-input-row__field-wrapper' },
    input,
    unitLabel ? el('span', { className: 'sc-input-row__field-unit' }, unitLabel) : el('span', {}),
    indicator,
  );
  row.appendChild(fieldWrapper);

  return row;
}

// ===== Output Row =====

/**
 * Render an output or intermediate formula row with value and explanation.
 * @param {FormulaDef} formula
 * @param {ActiveCalculation} calc
 * @returns {HTMLElement}
 */
function renderOutputRow(formula, calc) {
  const value = calc.evaluatedValues[formula.name] ?? 0;
  const explanation = calc.explanations[formula.name] || '';
  const unitLabel = formula.is_percent ? '%' : (formula.unit_of_measure || '');
  const wasRecalculated = recalcIndicators.has(`${calc.id}:${formula.name}`);

  const formattedValue = unitLabel === '$'
    ? formatCurrency(value)
    : `${formatNumber(value)} ${unitLabel}`;

  const row = el('div', { className: `sc-output-row ${wasRecalculated ? 'sc-output-row--recalculated' : ''}` },
    el('div', { className: 'sc-output-row__header' },
      el('span', { className: 'sc-output-row__name' }, formula.human_description || formula.name),
      el('span', { className: 'sc-output-row__value' }, formattedValue),
      wasRecalculated
        ? el('span', { className: 'sc-recalc-indicator sc-recalc-indicator--visible' }, 'recalculated')
        : el('span', {}),
    ),
    explanation
      ? el('div', { className: 'sc-output-row__explanation' }, explanation)
      : el('span', {}),
  );
  return row;
}

// ===== Save & Recalculate =====

/**
 * Save updated input values, re-evaluate formulas, and re-render.
 * @param {ActiveCalculation} calc
 * @param {CalculationTemplate} tpl
 * @param {Record<string, number>} newInputs
 * @param {Record<string, string[]>} takeoffAssignments
 * @param {HTMLElement} pageContainer
 * @param {string} projectId
 * @param {string} scopeSelectionId
 */
async function saveAndRecalculate(calc, tpl, newInputs, takeoffAssignments, pageContainer, projectId, scopeSelectionId) {
  const oldValues = { ...calc.evaluatedValues };
  const result = evaluateAll(tpl.formulas, newInputs, {});

  // Track which outputs changed for visual indicator
  recalcIndicators = new Set();
  for (const name of Object.keys(result.values)) {
    if (oldValues[name] !== result.values[name]) {
      recalcIndicators.add(`${calc.id}:${name}`);
    }
  }

  await putRecord(STORES.activeCalculations, {
    ...calc,
    inputValues: newInputs,
    evaluatedValues: result.values,
    explanations: result.explanations,
    takeoffAssignments: takeoffAssignments || calc.takeoffAssignments,
    needsRecalculation: false,
  });

  // Flag downstream calculations for recalculation
  const allDeps = await getAllRecords(STORES.calculationDependencies);
  const downstreamDeps = allDeps.filter((d) => d.upstream_template_id === tpl.id);
  const allCalcs = /** @type {ActiveCalculation[]} */ (await getAllRecords(STORES.activeCalculations));
  const scopeCalcs = allCalcs.filter((c) => c.projectId === projectId && c.scopeSelectionId === scopeSelectionId);

  for (const dep of downstreamDeps) {
    const downCalc = scopeCalcs.find((c) => c.calculationTemplateId === dep.downstream_template_id);
    if (downCalc) {
      // Auto-update the downstream input with the new upstream output value
      const upstreamValue = result.values[dep.upstream_output_formula];
      if (upstreamValue !== undefined) {
        const downTpl = /** @type {CalculationTemplate[]} */ (await getAllRecords(STORES.calculationTemplates))
          .find((t) => t.id === dep.downstream_template_id);
        if (downTpl) {
          const downInputs = { ...downCalc.inputValues, [dep.downstream_input_formula]: upstreamValue };
          const downResult = evaluateAll(downTpl.formulas, downInputs, {});
          await putRecord(STORES.activeCalculations, {
            ...downCalc,
            inputValues: downInputs,
            evaluatedValues: downResult.values,
            explanations: downResult.explanations,
            needsRecalculation: false,
          });
        }
      }
    }
  }

  await logAuditEvent('updated', STORES.activeCalculations, calc.id, null, 'estimator', {
    inputValues: newInputs,
  });

  // Clear recalc indicators after a short delay (visual feedback)
  setTimeout(() => {
    recalcIndicators = new Set();
  }, 3000);

  // Re-render
  pageContainer.innerHTML = '';
  await renderScopeConfiguration(pageContainer, projectId, scopeSelectionId);
}

// ===== Helpers =====

/**
 * Build default input values from formula definitions.
 * @param {FormulaDef[]} formulas
 * @returns {Record<string, number>}
 */
function buildDefaultInputs(formulas) {
  /** @type {Record<string, number>} */
  const inputs = {};
  for (const f of formulas) {
    if (f.classification === 'input') {
      inputs[f.name] = f.default_value ?? 0;
    }
  }
  return inputs;
}

/**
 * Aggregate numeric quantity from takeoff records in a partition.
 * Sums takeoff_quantity field (common in item-cost format).
 * @param {Record<string, any>[]} records
 * @returns {number}
 */
function aggregatePartitionQuantity(records) {
  let total = 0;
  for (const r of records) {
    const data = r.data || {};
    const qty = parseFloat(data.takeoff_quantity || data.result || data.quantity || 0);
    if (!isNaN(qty)) total += qty;
  }
  return total;
}

/**
 * Compute total quantity from assigned partition IDs.
 * @param {string[]} partitionIds
 * @param {Record<string, any>[]} scopeRecords
 * @returns {number}
 */
function computeAssignedQuantity(partitionIds, scopeRecords) {
  if (!partitionIds || partitionIds.length === 0) return 0;
  const assignedRecords = scopeRecords.filter((r) => partitionIds.includes(r.partitionId));
  return aggregatePartitionQuantity(assignedRecords);
}

// ===== Add Calculation Modal =====

/**
 * Show modal to add a new calculation template to this scope.
 * @param {HTMLElement} pageContainer
 * @param {string} projectId
 * @param {string} scopeSelectionId
 * @param {CalculationTemplate[]} availableTemplates
 */
function showAddCalculationModal(pageContainer, projectId, scopeSelectionId, availableTemplates) {
  const overlay = el('div', { className: 'modal-overlay' });

  const modal = el('div', { className: 'modal' },
    el('div', { className: 'modal__header' },
      el('h2', { className: 'modal__title' }, 'Add Calculation'),
      el('button', {
        className: 'modal__close',
        onClick: () => overlay.remove(),
      }, '\u00D7'),
    ),
    el('div', { className: 'modal__body' },
      el('p', {}, 'Select a calculation template to add to this scope:'),
      ...availableTemplates.map((tpl) =>
        el('div', { className: 'sc-add-tpl-item' },
          el('div', { className: 'sc-add-tpl-item__info' },
            el('strong', {}, tpl.name),
            el('p', { className: 'sc-add-tpl-item__desc' }, tpl.description || 'No description'),
            el('span', { className: 'chip chip--material' },
              `${tpl.formulas.filter((f) => f.classification === 'input').length} inputs`,
            ),
            el('span', { className: 'chip chip--labor' },
              `${tpl.formulas.filter((f) => f.classification === 'output').length} outputs`,
            ),
          ),
          el('button', {
            className: 'btn btn--primary btn--sm',
            onClick: async () => {
              // Add template to scope selection
              const scopeSelection = /** @type {ScopeSelection} */ (
                await getRecord(STORES.scopeSelections, scopeSelectionId)
              );
              if (scopeSelection) {
                const updatedIds = [...(scopeSelection.activated_template_ids || []), tpl.id];
                await putRecord(STORES.scopeSelections, {
                  ...scopeSelection,
                  activated_template_ids: updatedIds,
                });
              }
              await logAuditEvent('calculation_added', STORES.activeCalculations, tpl.id, null, 'estimator', {
                templateName: tpl.name,
                scopeSelectionId,
              });
              overlay.remove();
              pageContainer.innerHTML = '';
              await renderScopeConfiguration(pageContainer, projectId, scopeSelectionId);
            },
          }, 'Add'),
        ),
      ),
      availableTemplates.length === 0
        ? el('p', { className: 'sc-add-tpl-empty' }, 'No additional templates available for this scope category.')
        : el('span', {}),
    ),
  );

  overlay.appendChild(modal);
  pageContainer.appendChild(overlay);
}

// ===== Exports for testing =====
export {
  buildDefaultInputs,
  aggregatePartitionQuantity,
  computeAssignedQuantity,
  saveAndRecalculate,
};
