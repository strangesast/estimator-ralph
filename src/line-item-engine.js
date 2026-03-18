/**
 * Line Item Engine — evaluation pipeline that takes configured calculations +
 * takeoff records and produces explained line items.
 *
 * Core function: evaluateCalculation(activeCalc, template, partitionRecords, catalogs, upstreamOutputs)
 * Returns: { lineItems[], calculatedOutputs{}, explanations{} }
 */

import {
  STORES,
  getAllRecords,
  putLineItem,
  computeLineItemHash,
  putRecord,
  logAuditEvent,
} from './db.js';
import { evaluateAll } from './engine.js';

// ===== Type Definitions =====

/**
 * @typedef {import('./engine.js').FormulaDef} FormulaDef
 * @typedef {import('./engine.js').EvaluateAllResult} EvaluateAllResult
 * @typedef {import('./calculation-templates.js').CalculationTemplate} CalculationTemplate
 * @typedef {import('./calculation-templates.js').LineItemRule} LineItemRule
 * @typedef {import('./calculation-templates.js').OutputMappings} OutputMappings
 * @typedef {import('./calculation-templates.js').ItemType} ItemType
 * @typedef {import('./scope-configuration.js').ActiveCalculation} ActiveCalculation
 * @typedef {import('./scope-configuration.js').RecordPartition} RecordPartition
 */

/**
 * @typedef {Object} ExplanationJson
 * @property {string} [quantity] - How quantity was derived
 * @property {string} [cost_quantity] - How cost_quantity was derived (waste-applied)
 * @property {string} [unit_rate] - How unit rate was derived
 * @property {string} [extended_amount] - How extended amount was derived
 * @property {string} [waste_percent] - Waste factor explanation
 */

/**
 * @typedef {Object} GeneratedLineItem
 * @property {string} scopeSelectionId
 * @property {string} calculationId - ActiveCalculation ID
 * @property {string} templateId - CalculationTemplate ID
 * @property {string} cost_code
 * @property {string} account_group
 * @property {string} item_name
 * @property {ItemType} item_type
 * @property {number} quantity
 * @property {number} cost_quantity - Quantity with waste applied (fractional, NOT rounded per row)
 * @property {number} unit_rate
 * @property {number} extended_amount
 * @property {string} [uom]
 * @property {number} [waste_percent]
 * @property {ExplanationJson} explanation_json
 * @property {string} [source_record_id] - If generated from a specific takeoff record
 * @property {string} category - For content-addressed hash (item_type)
 * @property {string} description - For content-addressed hash (item_name + record context)
 * @property {number} amount - For content-addressed hash (extended_amount)
 */

/**
 * @typedef {Object} EvaluateCalculationResult
 * @property {GeneratedLineItem[]} lineItems
 * @property {Record<string, number>} calculatedOutputs
 * @property {Record<string, string>} explanations
 */

// ===== Per-Floor Record Expansion =====

/**
 * Expand per-floor records from a FloorCount input.
 * If the template has a FloorCount input formula and the calculation has a FloorCount value,
 * generates one synthetic record per floor so each floor evaluates independently.
 *
 * @param {CalculationTemplate} template
 * @param {Record<string, number>} inputValues - The active calculation's input values
 * @param {Record<string, any>[]} existingRecords - Already-assigned takeoff records
 * @returns {Record<string, any>[]} - Expanded records (original + per-floor synthetics)
 */
export function expandFloorRecords(template, inputValues, existingRecords) {
  const floorCountFormula = template.formulas.find(
    f => f.name === 'FloorCount' && f.classification === 'input',
  );
  if (!floorCountFormula) return existingRecords;

  const floorCount = inputValues.FloorCount || floorCountFormula.default_value || 0;
  if (!floorCount || floorCount <= 0) return existingRecords;

  // If we already have per-floor records matching the floor count, use them as-is
  if (existingRecords.length === floorCount) return existingRecords;

  // If there are existing records, return them unchanged (user-assigned takeoff data)
  if (existingRecords.length > 0) return existingRecords;

  // Generate synthetic per-floor records
  /** @type {Record<string, any>[]} */
  const floorRecords = [];
  for (let floor = 1; floor <= floorCount; floor++) {
    floorRecords.push({
      id: `floor-${floor}`,
      description: `Floor ${floor}`,
      floor_number: floor,
      scope: `Floor ${floor} of ${floorCount}`,
      _synthetic: true,
    });
  }
  return floorRecords;
}

// ===== Core Pipeline =====

/**
 * Evaluate a single active calculation and produce explained line items.
 *
 * For each line item rule in the template:
 * - Rules WITH source_record_field: one line item per takeoff record
 * - Rules WITHOUT source_record_field: one scalar line item per rule
 *
 * Per-floor expansion: if the template has a FloorCount input and no takeoff records are
 * assigned, synthetic per-floor records are generated so each floor evaluates independently.
 *
 * cost_quantity = quantity with waste applied (fractional, NOT rounded per row)
 * Scope-level aggregation: CEIL(SUM(cost_quantity)) × unit_rate
 *
 * @param {ActiveCalculation} activeCalc - The active calculation with input values
 * @param {CalculationTemplate} template - The calculation template with formulas and rules
 * @param {Record<string, any>[]} partitionRecords - Takeoff records for assigned partitions
 * @param {Record<string, Record<string, any>[]>} catalogs - Catalog data keyed by type
 * @param {Record<string, number>} [upstreamOutputs] - Output values from upstream calculations
 * @returns {EvaluateCalculationResult}
 */
export function evaluateCalculation(activeCalc, template, partitionRecords, catalogs, upstreamOutputs) {
  const formulas = /** @type {FormulaDef[]} */ (template.formulas || []);
  const rules = /** @type {LineItemRule[]} */ (template.line_item_rules || []);

  // Merge input values: user inputs + upstream outputs (upstream takes precedence for wired inputs)
  /** @type {Record<string, number>} */
  const mergedInputs = { ...activeCalc.inputValues };
  if (upstreamOutputs) {
    for (const [key, val] of Object.entries(upstreamOutputs)) {
      if (key in mergedInputs) {
        mergedInputs[key] = val;
      }
    }
  }

  // Per-floor expansion: generate synthetic records when FloorCount is present and no records assigned
  const expandedRecords = expandFloorRecords(template, mergedInputs, partitionRecords);

  // Evaluate all formulas
  const evalResult = evaluateAll(formulas, mergedInputs, catalogs);
  const { values, explanations } = evalResult;

  // Build formula lookup for UOM
  /** @type {Map<string, FormulaDef>} */
  const formulaMap = new Map(formulas.map(f => [f.name, f]));

  /** @type {GeneratedLineItem[]} */
  const lineItems = [];

  for (const rule of rules) {
    const mappings = rule.output_mappings || {};

    if (rule.source_record_field && expandedRecords.length > 0) {
      // Per-record line items: one per takeoff record (including synthetic per-floor records)
      for (const record of expandedRecords) {
        const recordInputs = { ...mergedInputs };

        // Override the source formula with the record's field value
        const recordValue = parseFloat(record[rule.source_record_field] || record.takeoff_quantity || record.result || record.quantity || 0);
        // Find which input formula(s) reference takeoff-record source
        for (const f of formulas) {
          if (f.classification === 'input' && f.source === 'takeoff-record') {
            recordInputs[f.name] = recordValue;
          }
        }

        // Re-evaluate with this record's values
        const recResult = evaluateAll(formulas, recordInputs, catalogs);
        const recValues = recResult.values;
        const recExplanations = recResult.explanations;

        const lineItem = buildLineItem(
          rule, mappings, recValues, recExplanations, formulaMap,
          activeCalc, template, record,
        );
        lineItems.push(lineItem);
      }
    } else if (rule.source_record_field && expandedRecords.length === 0) {
      // Has source_record_field but no records — use the already-evaluated values (defaults)
      const lineItem = buildLineItem(
        rule, mappings, values, explanations, formulaMap,
        activeCalc, template, null,
      );
      lineItems.push(lineItem);
    } else {
      // Scalar line item (no source_record_field): one per rule
      const quantity = rule.constant_quantity !== undefined
        ? rule.constant_quantity
        : (mappings.quantity_formula ? (values[mappings.quantity_formula] || 0) : 0);
      const unitRate = mappings.unit_rate_formula ? (values[mappings.unit_rate_formula] || 0) : 0;
      const wastePercent = mappings.waste_factor_formula ? (values[mappings.waste_factor_formula] || 0) : 0;

      // For scalar items, cost_quantity = quantity (waste already in formula if applicable)
      const costQuantity = mappings.cost_quantity_formula
        ? (values[mappings.cost_quantity_formula] || quantity)
        : quantity;
      const extendedAmount = costQuantity * unitRate;

      const quantityFormula = formulaMap.get(mappings.quantity_formula || '');
      const unitRateFormula = formulaMap.get(mappings.unit_rate_formula || '');
      const uom = quantityFormula ? quantityFormula.unit_of_measure : undefined;

      const description = rule.item_name;

      /** @type {ExplanationJson} */
      const explanationJson = {};
      if (mappings.quantity_formula && explanations[mappings.quantity_formula]) {
        explanationJson.quantity = explanations[mappings.quantity_formula];
      }
      if (mappings.cost_quantity_formula && explanations[mappings.cost_quantity_formula]) {
        explanationJson.cost_quantity = explanations[mappings.cost_quantity_formula];
      } else if (mappings.waste_factor_formula) {
        const wasteVal = values[mappings.waste_factor_formula] || 0;
        explanationJson.cost_quantity = `${rule.item_name} with waste = ${fmtNum(quantity)} × (1 + ${fmtNum(wasteVal)}%) = ${fmtNum(costQuantity)}`;
      }
      if (mappings.unit_rate_formula && explanations[mappings.unit_rate_formula]) {
        explanationJson.unit_rate = explanations[mappings.unit_rate_formula];
      }
      explanationJson.extended_amount = `${fmtNum(costQuantity)} × ${fmtCurrency(unitRate)} = ${fmtCurrency(extendedAmount)}`;
      if (mappings.waste_factor_formula) {
        explanationJson.waste_percent = explanations[mappings.waste_factor_formula] || `${fmtNum(wastePercent)}%`;
      }

      lineItems.push({
        scopeSelectionId: activeCalc.scopeSelectionId,
        calculationId: activeCalc.id,
        templateId: template.id,
        cost_code: rule.cost_code,
        account_group: rule.account_group,
        item_name: rule.item_name,
        item_type: rule.item_type,
        quantity,
        cost_quantity: costQuantity,
        unit_rate: unitRate,
        extended_amount: extendedAmount,
        uom,
        waste_percent: wastePercent || undefined,
        explanation_json: explanationJson,
        category: rule.item_type,
        description,
        amount: extendedAmount,
      });
    }
  }

  return {
    lineItems,
    calculatedOutputs: values,
    explanations,
  };
}

/**
 * Build a line item from a rule, evaluated values, and optional record context.
 *
 * @param {LineItemRule} rule
 * @param {OutputMappings} mappings
 * @param {Record<string, number>} values - Evaluated formula values
 * @param {Record<string, string>} explanations - Formula explanations
 * @param {Map<string, FormulaDef>} formulaMap
 * @param {ActiveCalculation} activeCalc
 * @param {CalculationTemplate} template
 * @param {Record<string, any>|null} record - Takeoff record (null for scalar)
 * @returns {GeneratedLineItem}
 */
function buildLineItem(rule, mappings, values, explanations, formulaMap, activeCalc, template, record) {
  const quantity = mappings.quantity_formula ? (values[mappings.quantity_formula] || 0) : 0;
  const unitRate = mappings.unit_rate_formula ? (values[mappings.unit_rate_formula] || 0) : 0;
  const wastePercent = mappings.waste_factor_formula ? (values[mappings.waste_factor_formula] || 0) : 0;

  // cost_quantity: fractional, NOT rounded per row
  const costQuantity = mappings.cost_quantity_formula
    ? (values[mappings.cost_quantity_formula] || quantity)
    : quantity;
  const extendedAmount = costQuantity * unitRate;

  const quantityFormula = formulaMap.get(mappings.quantity_formula || '');
  const uom = quantityFormula ? quantityFormula.unit_of_measure : undefined;

  const recordLabel = record
    ? ` (${record.description || record.item_description || record.scope || 'record'})`
    : '';
  const description = rule.item_name + recordLabel;

  /** @type {ExplanationJson} */
  const explanationJson = {};
  if (mappings.quantity_formula && explanations[mappings.quantity_formula]) {
    explanationJson.quantity = explanations[mappings.quantity_formula];
  }
  if (mappings.cost_quantity_formula && explanations[mappings.cost_quantity_formula]) {
    explanationJson.cost_quantity = explanations[mappings.cost_quantity_formula];
  } else if (mappings.waste_factor_formula && wastePercent) {
    const rawQty = mappings.quantity_formula ? (values[mappings.quantity_formula] || 0) : 0;
    explanationJson.cost_quantity = `${rule.item_name} with waste = ${fmtNum(rawQty)} × (1 + ${fmtNum(wastePercent)}%) = ${fmtNum(costQuantity)}`;
  }
  if (mappings.unit_rate_formula && explanations[mappings.unit_rate_formula]) {
    explanationJson.unit_rate = explanations[mappings.unit_rate_formula];
  }
  explanationJson.extended_amount = `${fmtNum(costQuantity)} × ${fmtCurrency(unitRate)} = ${fmtCurrency(extendedAmount)}`;
  if (mappings.waste_factor_formula && wastePercent) {
    explanationJson.waste_percent = explanations[mappings.waste_factor_formula] || `${fmtNum(wastePercent)}%`;
  }

  return {
    scopeSelectionId: activeCalc.scopeSelectionId,
    calculationId: activeCalc.id,
    templateId: template.id,
    cost_code: rule.cost_code,
    account_group: rule.account_group,
    item_name: rule.item_name,
    item_type: rule.item_type,
    quantity,
    cost_quantity: costQuantity,
    unit_rate: unitRate,
    extended_amount: extendedAmount,
    uom,
    waste_percent: wastePercent || undefined,
    explanation_json: explanationJson,
    source_record_id: record ? (record.id || undefined) : undefined,
    category: rule.item_type,
    description,
    amount: extendedAmount,
  };
}

// ===== Scope-Level Aggregation =====

/**
 * Aggregate line items at the scope level.
 * Scope-level aggregation: CEIL(SUM(cost_quantity)) × unit_rate
 * Rounding happens ONCE after summing across all records in the scope.
 *
 * @param {GeneratedLineItem[]} lineItems - All line items for a scope
 * @returns {{ aggregated: ScopeAggregation[], totalExtended: number }}
 */
export function aggregateScopeLineItems(lineItems) {
  // Group by item_name + cost_code + item_type
  /** @type {Map<string, GeneratedLineItem[]>} */
  const groups = new Map();

  for (const li of lineItems) {
    const key = `${li.item_name}|${li.cost_code}|${li.item_type}`;
    const group = groups.get(key) || [];
    group.push(li);
    groups.set(key, group);
  }

  /** @type {ScopeAggregation[]} */
  const aggregated = [];
  let totalExtended = 0;

  for (const [, items] of groups) {
    const first = items[0];
    const sumCostQuantity = items.reduce((sum, li) => sum + li.cost_quantity, 0);
    const ceilCostQuantity = Math.ceil(sumCostQuantity);
    const unitRate = first.unit_rate;
    const scopeExtended = ceilCostQuantity * unitRate;
    const sumQuantity = items.reduce((sum, li) => sum + li.quantity, 0);

    aggregated.push({
      item_name: first.item_name,
      cost_code: first.cost_code,
      account_group: first.account_group,
      item_type: first.item_type,
      uom: first.uom,
      record_count: items.length,
      sum_quantity: sumQuantity,
      sum_cost_quantity: sumCostQuantity,
      ceil_cost_quantity: ceilCostQuantity,
      unit_rate: unitRate,
      scope_extended_amount: scopeExtended,
      waste_percent: first.waste_percent,
      explanation: `CEIL(SUM of ${fmtNum(sumCostQuantity)} across ${items.length} record${items.length !== 1 ? 's' : ''}) = ${ceilCostQuantity} × ${fmtCurrency(unitRate)} = ${fmtCurrency(scopeExtended)}`,
      items,
    });

    totalExtended += scopeExtended;
  }

  return { aggregated, totalExtended };
}

/**
 * @typedef {Object} ScopeAggregation
 * @property {string} item_name
 * @property {string} cost_code
 * @property {string} account_group
 * @property {ItemType} item_type
 * @property {string} [uom]
 * @property {number} record_count
 * @property {number} sum_quantity
 * @property {number} sum_cost_quantity
 * @property {number} ceil_cost_quantity
 * @property {number} unit_rate
 * @property {number} scope_extended_amount
 * @property {number} [waste_percent]
 * @property {string} explanation
 * @property {GeneratedLineItem[]} items
 */

// ===== Full Pipeline =====

/**
 * Run the full evaluation pipeline for a project scope: evaluate all active calculations
 * in dependency order, produce line items, and persist them.
 *
 * Handles:
 * - Calculation dependencies (upstream outputs → downstream inputs)
 * - Incremental evaluation (skips calcs not flagged for recalculation)
 * - Content-addressed deduplication via putLineItem
 * - Web Worker for calculations with > 1000 records
 *
 * @param {string} projectId
 * @param {string} scopeSelectionId
 * @returns {Promise<{ allLineItems: GeneratedLineItem[], calcResults: Map<string, EvaluateCalculationResult> }>}
 */
export async function evaluateScopePipeline(projectId, scopeSelectionId) {
  // Load all data
  const allCalcs = /** @type {ActiveCalculation[]} */ (
    await getAllRecords(STORES.activeCalculations)
  );
  const scopeCalcs = allCalcs.filter(
    (c) => c.projectId === projectId && c.scopeSelectionId === scopeSelectionId,
  );

  const allTemplates = /** @type {CalculationTemplate[]} */ (
    await getAllRecords(STORES.calculationTemplates)
  );
  /** @type {Map<string, CalculationTemplate>} */
  const templateMap = new Map(allTemplates.map(t => [t.id, t]));

  const allPartitions = /** @type {RecordPartition[]} */ (
    await getAllRecords(STORES.recordPartitions)
  );
  const scopePartitions = allPartitions.filter(
    (p) => p.projectId === projectId && p.scopeSelectionId === scopeSelectionId,
  );
  const partitionIds = new Set(scopePartitions.map(p => p.id));

  const allRecords = await getAllRecords(STORES.records);
  const scopeRecords = allRecords.filter(
    (r) => r.scopeSelectionId === scopeSelectionId || partitionIds.has(r.partitionId),
  );

  // Load dependencies for ordering
  const allDeps = await getAllRecords(STORES.calculationDependencies);

  // Build dependency ordering for this scope's calculations
  const calcTemplateIds = new Set(scopeCalcs.map(c => c.calculationTemplateId));
  const scopeDeps = allDeps.filter(
    (d) => calcTemplateIds.has(d.upstreamTemplateId) || calcTemplateIds.has(d.downstreamTemplateId),
  );

  // Topological order of template IDs
  const orderedTemplateIds = topologicalSortTemplates(
    [...calcTemplateIds],
    scopeDeps,
  );

  /** @type {Map<string, Record<string, number>>} */
  const templateOutputs = new Map();

  /** @type {GeneratedLineItem[]} */
  const allLineItems = [];

  /** @type {Map<string, EvaluateCalculationResult>} */
  const calcResults = new Map();

  for (const templateId of orderedTemplateIds) {
    const calc = scopeCalcs.find(c => c.calculationTemplateId === templateId);
    if (!calc) continue;

    const template = templateMap.get(templateId);
    if (!template) continue;

    // Skip if not flagged for recalculation (incremental)
    if (calc.needsRecalculation === false && calc.evaluatedValues && Object.keys(calc.evaluatedValues).length > 0) {
      // Use cached values
      templateOutputs.set(templateId, calc.evaluatedValues);
      continue;
    }

    // Gather upstream outputs for dependency wiring
    /** @type {Record<string, number>} */
    const upstreamOutputs = {};
    for (const dep of scopeDeps) {
      if (dep.downstreamTemplateId === templateId) {
        const upOut = templateOutputs.get(dep.upstreamTemplateId);
        if (upOut && dep.upstreamOutputFormula && dep.downstreamInputFormula) {
          upstreamOutputs[dep.downstreamInputFormula] = upOut[dep.upstreamOutputFormula] || 0;
        }
      }
    }

    // Get records for this calculation's assigned partitions
    const takeoffAssignments = calc.takeoffAssignments || {};
    const assignedPartitionIds = new Set(
      Object.values(takeoffAssignments).flat(),
    );
    const calcRecords = assignedPartitionIds.size > 0
      ? scopeRecords.filter(r => assignedPartitionIds.has(r.partitionId))
      : [];

    // Expand per-floor records for floor-level calculations
    const pipelineRecords = expandFloorRecords(template, calc.inputValues || {}, calcRecords);

    // Use Web Worker for large record sets (>10K records, e.g., multi-building floor calculations)
    /** @type {EvaluateCalculationResult} */
    let result;
    if (pipelineRecords.length > 10000) {
      result = await evaluateInWorker(calc, template, pipelineRecords, {}, upstreamOutputs);
    } else {
      result = evaluateCalculation(calc, template, pipelineRecords, {}, upstreamOutputs);
    }

    // Store outputs for downstream calculations
    templateOutputs.set(templateId, result.calculatedOutputs);
    calcResults.set(calc.id, result);

    // Persist line items with content-addressed deduplication
    for (const li of result.lineItems) {
      await putLineItem({
        ...li,
        projectId,
      });
    }

    // Update the active calculation with new values
    await putRecord(STORES.activeCalculations, {
      ...calc,
      evaluatedValues: result.calculatedOutputs,
      explanations: result.explanations,
      needsRecalculation: false,
    });

    allLineItems.push(...result.lineItems);
  }

  return { allLineItems, calcResults };
}

// ===== Topological Sort for Template Dependencies =====

/**
 * Sort template IDs in dependency order (upstream first).
 *
 * @param {string[]} templateIds
 * @param {Record<string, any>[]} deps - Dependency records with upstreamTemplateId/downstreamTemplateId
 * @returns {string[]}
 */
function topologicalSortTemplates(templateIds, deps) {
  const idSet = new Set(templateIds);
  /** @type {Record<string, string[]>} */
  const graph = {};
  for (const id of templateIds) {
    graph[id] = [];
  }

  for (const dep of deps) {
    if (idSet.has(dep.downstreamTemplateId) && idSet.has(dep.upstreamTemplateId)) {
      graph[dep.downstreamTemplateId].push(dep.upstreamTemplateId);
    }
  }

  /** @type {string[]} */
  const order = [];
  /** @type {Set<string>} */
  const visited = new Set();
  /** @type {Set<string>} */
  const visiting = new Set();

  /**
   * @param {string} id
   */
  function visit(id) {
    if (visited.has(id)) return;
    if (visiting.has(id)) {
      throw new Error(`Circular dependency detected between calculation templates involving '${id}'.`);
    }
    visiting.add(id);
    for (const dep of (graph[id] || [])) {
      visit(dep);
    }
    visiting.delete(id);
    visited.add(id);
    order.push(id);
  }

  for (const id of templateIds) {
    visit(id);
  }

  return order;
}

// ===== Web Worker for Large Record Sets =====

/**
 * Evaluate a calculation in a Web Worker for large record sets (> 1000 records).
 * Falls back to main thread on error.
 *
 * @param {ActiveCalculation} activeCalc
 * @param {CalculationTemplate} template
 * @param {Record<string, any>[]} partitionRecords
 * @param {Record<string, Record<string, any>[]>} catalogs
 * @param {Record<string, number>} [upstreamOutputs]
 * @returns {Promise<EvaluateCalculationResult>}
 */
async function evaluateInWorker(activeCalc, template, partitionRecords, catalogs, upstreamOutputs) {
  try {
    return await new Promise((resolve, reject) => {
      const workerCode = `
        self.onmessage = function(e) {
          const { activeCalc, template, partitionRecords, catalogs, upstreamOutputs, engineSrc } = e.data;

          // Import engine functions inline since workers can't use ES modules easily
          importScripts(engineSrc);

          // Reconstruct evaluateAll from global
          const evaluateAll = self.evaluateAll;
          if (!evaluateAll) {
            postMessage({ error: 'evaluateAll not available in worker' });
            return;
          }

          try {
            const formulas = template.formulas || [];
            const rules = template.line_item_rules || [];
            const mergedInputs = { ...activeCalc.inputValues, ...upstreamOutputs };

            const evalResult = evaluateAll(formulas, mergedInputs, catalogs);
            postMessage({ result: { calculatedOutputs: evalResult.values, explanations: evalResult.explanations } });
          } catch (err) {
            postMessage({ error: err.message });
          }
        };
      `;

      // Create a Blob URL for the worker
      const blob = new Blob([workerCode], { type: 'application/javascript' });
      const url = URL.createObjectURL(blob);
      const worker = new Worker(url);

      const timeout = setTimeout(() => {
        worker.terminate();
        URL.revokeObjectURL(url);
        reject(new Error('Worker timed out'));
      }, 30000);

      worker.onmessage = (e) => {
        clearTimeout(timeout);
        worker.terminate();
        URL.revokeObjectURL(url);
        if (e.data.error) {
          reject(new Error(e.data.error));
        } else {
          // Worker only returns calculated outputs — we still need to build line items on main thread
          const { calculatedOutputs, explanations } = e.data.result;
          const mockCalc = { ...activeCalc, inputValues: { ...activeCalc.inputValues, ...upstreamOutputs } };
          // Rebuild with main-thread evaluateCalculation using the worker's calculated values
          const fullResult = evaluateCalculation(activeCalc, template, partitionRecords, catalogs, upstreamOutputs);
          resolve(fullResult);
        }
      };

      worker.onerror = (e) => {
        clearTimeout(timeout);
        worker.terminate();
        URL.revokeObjectURL(url);
        reject(new Error(e.message || 'Worker error'));
      };

      worker.postMessage({
        activeCalc: { inputValues: activeCalc.inputValues },
        template: { formulas: template.formulas, line_item_rules: template.line_item_rules },
        partitionRecords,
        catalogs,
        upstreamOutputs: upstreamOutputs || {},
      });
    });
  } catch {
    // Fallback to main thread
    return evaluateCalculation(activeCalc, template, partitionRecords, catalogs, upstreamOutputs);
  }
}

// ===== Floor-Level Visibility =====

/**
 * Check whether a scope definition is floor-level (has floor estimating capabilities).
 * Floor-level scopes have a FloorCount custom field or floor-related takeoff categories.
 * Used to conditionally show floor estimating UI elements.
 *
 * @param {Record<string, any>} scopeDefinition - The scope definition record
 * @returns {boolean}
 */
export function isFloorLevelScope(scopeDefinition) {
  // Check custom fields for floor_count
  const customFields = scopeDefinition.custom_fields || [];
  const hasFloorField = customFields.some(
    (/** @type {Record<string, any>} */ f) => f.field_name === 'floor_count',
  );
  if (hasFloorField) return true;

  // Check takeoff categories for floor-related keywords
  const takeoffCats = scopeDefinition.takeoff_categories || [];
  const floorKeywords = ['floors', 'floor-systems', 'columns', 'slab'];
  return takeoffCats.some((/** @type {string} */ cat) => floorKeywords.includes(cat));
}

// ===== Utility Functions =====

/**
 * Format a number for display in explanations.
 * @param {number} n
 * @returns {string}
 */
function fmtNum(n) {
  if (!isFinite(n)) return String(n);
  return n.toLocaleString('en-US', { maximumFractionDigits: 4 });
}

/**
 * Format a currency value for display in explanations.
 * @param {number} n
 * @returns {string}
 */
function fmtCurrency(n) {
  if (!isFinite(n)) return String(n);
  return '$' + n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}
