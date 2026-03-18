/**
 * Calculation Dependencies — wiring outputs to downstream inputs.
 *
 * Configurers wire one calculation template's output formula to another's input formula
 * so that multi-step cost flows are modeled (e.g., Material → Tax, Labor → Burden Split).
 *
 * Upstream outputs are scalar (aggregated across all records). Per-record chaining is
 * not supported in v1.
 */

import { STORES, putRecord, getAllRecords, deleteRecord, getRecord, generateId } from './db.js';
import { el, pageHeader, emptyState } from './ui.js';

// ============================================================
// Type Definitions
// ============================================================

/**
 * @typedef {Object} CalculationDependency
 * @property {string} id
 * @property {string} upstream_template_id - Source calculation template
 * @property {string} upstream_template_name - Display name of upstream template
 * @property {string} upstream_output_formula - Output formula name in upstream template
 * @property {string} downstream_template_id - Target calculation template
 * @property {string} downstream_template_name - Display name of downstream template
 * @property {string} downstream_input_formula - Input formula name in downstream template
 * @property {string} [description] - Optional human-readable description
 * @property {string} [createdAt]
 * @property {string} [updatedAt]
 */

/**
 * @typedef {import('./calculation-templates.js').CalculationTemplate} CalculationTemplate
 */

/**
 * @typedef {import('./engine.js').FormulaDef} FormulaDef
 */

// ============================================================
// Sample Dependencies
// ============================================================

/**
 * Build sample dependency wirings based on existing templates.
 * Called after templates are loaded to create realistic connections.
 * @param {CalculationTemplate[]} templates
 * @returns {CalculationDependency[]}
 */
function buildSampleDependencies(templates) {
  /** @type {CalculationDependency[]} */
  const deps = [];

  const gypsumTpl = templates.find(t => t.name === 'Gypsum Cladding');
  const framingTpl = templates.find(t => t.name === 'Metal Framing');
  const ceilingTpl = templates.find(t => t.name === 'Acoustical Ceilings');
  const paintTpl = templates.find(t => t.name === 'Interior Paint');

  // Gypsum → Paint (material cost feeds downstream markup)
  if (gypsumTpl && paintTpl) {
    const gypsumOutput = gypsumTpl.formulas.find(f => f.classification === 'output' && f.name === 'MaterialCost');
    const paintInput = paintTpl.formulas.find(f => f.classification === 'input' && f.name === 'WallArea');
    if (gypsumOutput && paintInput) {
      deps.push({
        id: '',
        upstream_template_id: gypsumTpl.id,
        upstream_template_name: gypsumTpl.name,
        upstream_output_formula: gypsumOutput.name,
        downstream_template_id: paintTpl.id,
        downstream_template_name: paintTpl.name,
        downstream_input_formula: paintInput.name,
        description: 'Gypsum board area drives paint wall area',
      });
    }
  }

  // Framing → Gypsum (framing LF feeds gypsum area estimate)
  if (framingTpl && gypsumTpl) {
    const framingOutput = framingTpl.formulas.find(f => f.classification === 'output' && f.name === 'MaterialCost');
    const gypsumInput = gypsumTpl.formulas.find(f => f.classification === 'input' && f.name === 'SquareFeetage');
    if (framingOutput && gypsumInput) {
      deps.push({
        id: '',
        upstream_template_id: framingTpl.id,
        upstream_template_name: framingTpl.name,
        upstream_output_formula: framingOutput.name,
        downstream_template_id: gypsumTpl.id,
        downstream_template_name: gypsumTpl.name,
        downstream_input_formula: gypsumInput.name,
        description: 'Framing material cost feeds gypsum calculation',
      });
    }
  }

  // Ceilings → Paint (ceiling area feeds paint scope)
  if (ceilingTpl && paintTpl) {
    const ceilingOutput = ceilingTpl.formulas.find(f => f.classification === 'output' && f.name === 'MaterialCost');
    const paintInput = paintTpl.formulas.find(f => f.classification === 'input' && f.name === 'WallArea');
    // Avoid duplicate downstream input
    if (ceilingOutput && paintInput && !deps.some(d => d.downstream_template_id === paintTpl.id && d.downstream_input_formula === paintInput.name)) {
      deps.push({
        id: '',
        upstream_template_id: ceilingTpl.id,
        upstream_template_name: ceilingTpl.name,
        upstream_output_formula: ceilingOutput.name,
        downstream_template_id: paintTpl.id,
        downstream_template_name: paintTpl.name,
        downstream_input_formula: 'CoatsRequired',
        description: 'Ceiling area influences paint coats required',
      });
    }
  }

  // Floor Slab Area → Sound Mat (floor area feeds sound mat installation)
  const floorSlabTpl = templates.find(t => t.name === 'Floor Slab Area');
  const soundMatTpl = templates.find(t => t.name === 'Sound Mat');
  if (floorSlabTpl && soundMatTpl) {
    const slabAreaOutput = floorSlabTpl.formulas.find(f => f.classification === 'output' && f.name === 'TotalAreaSF');
    const matAreaInput = soundMatTpl.formulas.find(f => f.classification === 'input' && f.name === 'FloorArea');
    if (slabAreaOutput && matAreaInput) {
      deps.push({
        id: '',
        upstream_template_id: floorSlabTpl.id,
        upstream_template_name: floorSlabTpl.name,
        upstream_output_formula: slabAreaOutput.name,
        downstream_template_id: soundMatTpl.id,
        downstream_template_name: soundMatTpl.name,
        downstream_input_formula: matAreaInput.name,
        description: 'Floor slab total area feeds sound mat floor area input',
      });
    }
  }

  return deps;
}

// ============================================================
// Dependency Graph Logic
// ============================================================

/**
 * Build a dependency graph across calculation templates.
 * @param {CalculationDependency[]} dependencies
 * @returns {{ dependents: Record<string, string[]>, prerequisites: Record<string, string[]> }}
 */
export function buildTemplateDependencyGraph(dependencies) {
  /** @type {Record<string, string[]>} */
  const dependents = {};
  /** @type {Record<string, string[]>} */
  const prerequisites = {};

  for (const dep of dependencies) {
    const up = dep.upstream_template_id;
    const down = dep.downstream_template_id;

    if (!dependents[up]) dependents[up] = [];
    if (!dependents[down]) dependents[down] = [];
    if (!prerequisites[up]) prerequisites[up] = [];
    if (!prerequisites[down]) prerequisites[down] = [];

    dependents[up].push(down);
    prerequisites[down].push(up);
  }

  return { dependents, prerequisites };
}

/**
 * Topological sort of calculation template IDs by dependency order.
 * Returns template IDs in evaluation-safe order (prerequisites first).
 * Throws on cycles with a descriptive error.
 *
 * @param {CalculationDependency[]} dependencies - All wired dependencies
 * @param {string[]} templateIds - All template IDs to include in ordering
 * @returns {string[]} Template IDs in evaluation order
 */
export function getTemplateEvaluationOrder(dependencies, templateIds) {
  const { prerequisites } = buildTemplateDependencyGraph(dependencies);

  /** @type {string[]} */
  const order = [];
  /** @type {Set<string>} */
  const visited = new Set();
  /** @type {Set<string>} */
  const visiting = new Set();

  /** @param {string} id */
  function visit(id) {
    if (visited.has(id)) return;
    if (visiting.has(id)) {
      throw new Error(
        `Circular dependency detected involving calculation template '${id}'. ` +
        'Check that templates do not reference each other in a loop.'
      );
    }
    visiting.add(id);
    const deps = prerequisites[id] || [];
    for (const dep of deps) {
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

/**
 * Detect if adding a dependency would create a cycle.
 * @param {CalculationDependency[]} existingDeps - Current dependencies
 * @param {string} upstreamId - Proposed upstream template ID
 * @param {string} downstreamId - Proposed downstream template ID
 * @returns {{ hasCycle: boolean, cyclePath: string[] }}
 */
export function detectCycle(existingDeps, upstreamId, downstreamId) {
  // Create a temporary deps list with the proposed addition
  const testDeps = [...existingDeps, {
    id: '__test__',
    upstream_template_id: upstreamId,
    upstream_template_name: '',
    upstream_output_formula: '',
    downstream_template_id: downstreamId,
    downstream_template_name: '',
    downstream_input_formula: '',
  }];

  const { dependents } = buildTemplateDependencyGraph(testDeps);

  // BFS from downstreamId through dependents — if we reach upstreamId, there's a cycle
  /** @type {string[]} */
  const queue = [downstreamId];
  /** @type {Set<string>} */
  const seen = new Set([downstreamId]);
  /** @type {Record<string, string>} */
  const parent = {};

  while (queue.length > 0) {
    const current = /** @type {string} */ (queue.shift());
    const next = dependents[current] || [];
    for (const n of next) {
      if (n === upstreamId) {
        // Found cycle — reconstruct path
        /** @type {string[]} */
        const path = [upstreamId, current];
        let p = current;
        while (parent[p]) {
          path.push(parent[p]);
          p = parent[p];
        }
        path.reverse();
        return { hasCycle: true, cyclePath: path };
      }
      if (!seen.has(n)) {
        seen.add(n);
        parent[n] = current;
        queue.push(n);
      }
    }
  }

  return { hasCycle: false, cyclePath: [] };
}

/**
 * Get all downstream template IDs that depend on a given template (transitively).
 * Used for recalculation flagging.
 * @param {CalculationDependency[]} dependencies
 * @param {string} templateId
 * @returns {string[]}
 */
export function getDownstreamTemplates(dependencies, templateId) {
  const { dependents } = buildTemplateDependencyGraph(dependencies);

  /** @type {string[]} */
  const result = [];
  /** @type {Set<string>} */
  const visited = new Set();

  /** @param {string} id */
  function traverse(id) {
    const next = dependents[id] || [];
    for (const n of next) {
      if (!visited.has(n)) {
        visited.add(n);
        result.push(n);
        traverse(n);
      }
    }
  }

  traverse(templateId);
  return result;
}

// ============================================================
// UI — Render
// ============================================================

/**
 * Render the Calculation Dependencies page.
 * @param {HTMLElement} container
 */
export async function renderCalculationDependencies(container) {
  container.appendChild(
    pageHeader(
      'Calculation Dependencies',
      'Wire calculation template outputs to downstream inputs. This lets you model multi-step cost flows — for example, a material cost calculation feeding into a tax calculation, or labor costs flowing into a burden split.',
    ),
  );

  /** @type {CalculationDependency[]} */
  let dependencies = /** @type {CalculationDependency[]} */ (await getAllRecords(STORES.calculationDependencies));
  /** @type {CalculationTemplate[]} */
  let templates = /** @type {CalculationTemplate[]} */ (await getAllRecords(STORES.calculationTemplates));

  const contentArea = el('div', { className: 'dep-content' });
  container.appendChild(contentArea);

  async function refresh() {
    dependencies = /** @type {CalculationDependency[]} */ (await getAllRecords(STORES.calculationDependencies));
    templates = /** @type {CalculationTemplate[]} */ (await getAllRecords(STORES.calculationTemplates));
    contentArea.innerHTML = '';
    renderContent();
  }

  function renderContent() {
    if (templates.length === 0) {
      contentArea.appendChild(
        emptyState(
          'No calculation templates',
          'Create calculation templates first, then come back here to wire their outputs to downstream inputs.',
          el('a', { className: 'btn btn--primary', href: '#/calculation-templates' }, 'Go to Templates'),
        ),
      );
      return;
    }

    // Toolbar
    const toolbar = el('div', { className: 'toolbar' },
      el('div', { className: 'toolbar__search' }),
      el('div', { className: 'toolbar__actions' },
        el('button', { className: 'btn btn--secondary', onClick: () => loadSampleDeps() }, 'Load Sample Dependencies'),
        el('button', { className: 'btn btn--primary', onClick: () => showAddDependencyModal() }, '+ Add Dependency'),
      ),
    );
    contentArea.appendChild(toolbar);

    // Flow Diagram
    const diagramSection = el('div', { className: 'dep-diagram-section' },
      el('h2', { className: 'dep-diagram-section__title' },
        'Dependency Flow Diagram',
        el('span', { className: 'dep-diagram-section__info', title: 'This diagram shows how calculation templates connect. Arrows point from upstream outputs to downstream inputs. When an upstream value changes, all downstream dependents are flagged for recalculation.' }, ' \u24d8'),
      ),
    );
    contentArea.appendChild(diagramSection);
    renderFlowDiagram(diagramSection, templates, dependencies);

    // Dependency List
    const listSection = el('div', { className: 'dep-list-section' },
      el('h2', { className: 'dep-list-section__title' }, 'Wired Dependencies'),
    );
    contentArea.appendChild(listSection);

    if (dependencies.length === 0) {
      listSection.appendChild(
        emptyState(
          'No dependencies wired',
          'Add a dependency to connect one template\'s output to another template\'s input. This enables multi-step cost flows like Material → Tax or Labor → Burden Split.',
          el('button', { className: 'btn btn--primary', onClick: () => showAddDependencyModal() }, '+ Add Dependency'),
        ),
      );
    } else {
      const table = el('table', { className: 'dep-table' },
        el('thead', {},
          el('tr', {},
            el('th', {}, 'Upstream Template'),
            el('th', {}, 'Output Formula'),
            el('th', {}, ''),
            el('th', {}, 'Downstream Template'),
            el('th', {}, 'Input Formula'),
            el('th', {}, 'Description'),
            el('th', {}, 'Actions'),
          ),
        ),
      );
      const tbody = el('tbody', {});
      for (const dep of dependencies) {
        tbody.appendChild(
          el('tr', {},
            el('td', {}, dep.upstream_template_name || dep.upstream_template_id),
            el('td', { className: 'dep-table__formula' }, dep.upstream_output_formula),
            el('td', { className: 'dep-table__arrow' }, '\u2192'),
            el('td', {}, dep.downstream_template_name || dep.downstream_template_id),
            el('td', { className: 'dep-table__formula' }, dep.downstream_input_formula),
            el('td', {}, dep.description || ''),
            el('td', {},
              el('button', {
                className: 'btn btn--sm btn--danger',
                onClick: async () => {
                  if (confirm(`Remove dependency: ${dep.upstream_template_name} → ${dep.downstream_template_name}?`)) {
                    await deleteRecord(STORES.calculationDependencies, dep.id);
                    await refresh();
                  }
                },
              }, 'Remove'),
            ),
          ),
        );
      }
      table.appendChild(tbody);
      listSection.appendChild(table);
    }
  }

  // ------ Add Dependency Modal ------

  function showAddDependencyModal() {
    const overlay = el('div', { className: 'modal-overlay' });

    // Separate templates with outputs vs inputs
    const upstreamCandidates = templates.filter(t => t.formulas.some(f => f.classification === 'output'));
    const downstreamCandidates = templates.filter(t => t.formulas.some(f => f.classification === 'input'));

    const upstreamSelect = /** @type {HTMLSelectElement} */ (el('select', { className: 'form-control', id: 'dep-upstream' },
      el('option', { value: '' }, '-- Select upstream template --'),
      ...upstreamCandidates.map(t => el('option', { value: t.id }, t.name)),
    ));

    const outputFormulaSelect = /** @type {HTMLSelectElement} */ (el('select', { className: 'form-control', id: 'dep-output-formula' },
      el('option', { value: '' }, '-- Select output formula --'),
    ));

    const downstreamSelect = /** @type {HTMLSelectElement} */ (el('select', { className: 'form-control', id: 'dep-downstream' },
      el('option', { value: '' }, '-- Select downstream template --'),
      ...downstreamCandidates.map(t => el('option', { value: t.id }, t.name)),
    ));

    const inputFormulaSelect = /** @type {HTMLSelectElement} */ (el('select', { className: 'form-control', id: 'dep-input-formula' },
      el('option', { value: '' }, '-- Select input formula --'),
    ));

    const descriptionInput = /** @type {HTMLInputElement} */ (el('input', {
      className: 'form-control',
      type: 'text',
      placeholder: 'e.g., Material cost feeds tax calculation',
      id: 'dep-description',
    }));

    const errorDiv = el('div', { className: 'dep-modal__error' });

    // Update output formulas when upstream changes
    upstreamSelect.addEventListener('change', () => {
      outputFormulaSelect.innerHTML = '';
      outputFormulaSelect.appendChild(el('option', { value: '' }, '-- Select output formula --'));
      const tpl = templates.find(t => t.id === upstreamSelect.value);
      if (tpl) {
        const outputs = tpl.formulas.filter(f => f.classification === 'output');
        for (const f of outputs) {
          outputFormulaSelect.appendChild(el('option', { value: f.name }, `${f.name} (${f.human_description || f.unit_of_measure || ''})`));
        }
      }
    });

    // Update input formulas when downstream changes
    downstreamSelect.addEventListener('change', () => {
      inputFormulaSelect.innerHTML = '';
      inputFormulaSelect.appendChild(el('option', { value: '' }, '-- Select input formula --'));
      const tpl = templates.find(t => t.id === downstreamSelect.value);
      if (tpl) {
        const inputs = tpl.formulas.filter(f => f.classification === 'input');
        for (const f of inputs) {
          inputFormulaSelect.appendChild(el('option', { value: f.name }, `${f.name} (${f.human_description || f.unit_of_measure || ''})`));
        }
      }
    });

    const modal = el('div', { className: 'modal dep-modal' },
      el('div', { className: 'modal__header' },
        el('h2', {}, 'Add Calculation Dependency'),
        el('button', { className: 'modal__close', onClick: closeModal }, '\u00d7'),
      ),
      el('div', { className: 'modal__body' },
        el('p', { className: 'dep-modal__hint' },
          'Wire an upstream template\'s output formula to feed a downstream template\'s input formula. ' +
          'When the upstream recalculates, all downstream dependents will be flagged for recalculation.',
        ),
        errorDiv,
        el('div', { className: 'form-group' },
          el('label', {}, 'Upstream Template (source)'),
          upstreamSelect,
        ),
        el('div', { className: 'form-group' },
          el('label', {}, 'Output Formula'),
          outputFormulaSelect,
        ),
        el('div', { className: 'dep-modal__arrow-divider' }, '\u2b07 feeds \u2b07'),
        el('div', { className: 'form-group' },
          el('label', {}, 'Downstream Template (target)'),
          downstreamSelect,
        ),
        el('div', { className: 'form-group' },
          el('label', {}, 'Input Formula'),
          inputFormulaSelect,
        ),
        el('div', { className: 'form-group' },
          el('label', {}, 'Description (optional)'),
          descriptionInput,
        ),
      ),
      el('div', { className: 'modal__footer' },
        el('button', { className: 'btn btn--secondary', onClick: closeModal }, 'Cancel'),
        el('button', { className: 'btn btn--primary', onClick: saveDependency }, 'Add Dependency'),
      ),
    );

    overlay.appendChild(modal);
    container.appendChild(overlay);
    overlay.style.display = 'flex';

    function closeModal() {
      overlay.style.display = 'none';
      overlay.innerHTML = '';
      if (overlay.parentNode) overlay.parentNode.removeChild(overlay);
    }

    async function saveDependency() {
      errorDiv.textContent = '';

      const upId = upstreamSelect.value;
      const outFormula = outputFormulaSelect.value;
      const downId = downstreamSelect.value;
      const inFormula = inputFormulaSelect.value;

      if (!upId || !outFormula || !downId || !inFormula) {
        errorDiv.textContent = 'Please fill in all required fields.';
        return;
      }

      if (upId === downId) {
        errorDiv.textContent = 'Upstream and downstream templates must be different.';
        return;
      }

      // Check for duplicate
      const isDuplicate = dependencies.some(d =>
        d.upstream_template_id === upId &&
        d.upstream_output_formula === outFormula &&
        d.downstream_template_id === downId &&
        d.downstream_input_formula === inFormula
      );
      if (isDuplicate) {
        errorDiv.textContent = 'This dependency wiring already exists.';
        return;
      }

      // Cycle detection
      const { hasCycle, cyclePath } = detectCycle(dependencies, upId, downId);
      if (hasCycle) {
        const names = cyclePath.map(id => {
          const t = templates.find(tt => tt.id === id);
          return t ? t.name : id;
        });
        errorDiv.textContent = `Circular dependency detected: ${names.join(' \u2192 ')}. Templates cannot reference each other in a loop.`;
        return;
      }

      const upTpl = templates.find(t => t.id === upId);
      const downTpl = templates.find(t => t.id === downId);

      await putRecord(STORES.calculationDependencies, {
        upstream_template_id: upId,
        upstream_template_name: upTpl ? upTpl.name : upId,
        upstream_output_formula: outFormula,
        downstream_template_id: downId,
        downstream_template_name: downTpl ? downTpl.name : downId,
        downstream_input_formula: inFormula,
        description: descriptionInput.value.trim(),
      });

      closeModal();
      await refresh();
    }
  }

  // ------ Load Sample Dependencies ------

  async function loadSampleDeps() {
    const sampleDeps = buildSampleDependencies(templates);
    if (sampleDeps.length === 0) {
      alert('Load sample calculation templates first to generate sample dependencies.');
      return;
    }
    // Clear existing
    for (const dep of dependencies) {
      await deleteRecord(STORES.calculationDependencies, dep.id);
    }
    for (const dep of sampleDeps) {
      await putRecord(STORES.calculationDependencies, { ...dep, id: undefined });
    }
    await refresh();
  }

  renderContent();
}

// ============================================================
// Flow Diagram — SVG-based
// ============================================================

/**
 * Render an SVG flow diagram showing template dependency relationships.
 * @param {HTMLElement} container
 * @param {CalculationTemplate[]} templates
 * @param {CalculationDependency[]} dependencies
 */
function renderFlowDiagram(container, templates, dependencies) {
  if (dependencies.length === 0 && templates.length === 0) {
    container.appendChild(el('p', { className: 'dep-diagram__empty' }, 'No dependencies to display. Add templates and wire them together to see the flow diagram.'));
    return;
  }

  // Collect involved template IDs
  /** @type {Set<string>} */
  const involvedIds = new Set();
  for (const dep of dependencies) {
    involvedIds.add(dep.upstream_template_id);
    involvedIds.add(dep.downstream_template_id);
  }

  // If no dependencies, show all templates as disconnected nodes
  if (involvedIds.size === 0) {
    for (const t of templates) {
      involvedIds.add(t.id);
    }
  }

  const involvedTemplates = templates.filter(t => involvedIds.has(t.id));
  if (involvedTemplates.length === 0) {
    container.appendChild(el('p', { className: 'dep-diagram__empty' }, 'Referenced templates not found. They may have been deleted.'));
    return;
  }

  // Compute layers via topological order for layout
  /** @type {Record<string, number>} */
  const layerMap = {};
  try {
    const order = getTemplateEvaluationOrder(dependencies, involvedTemplates.map(t => t.id));
    for (let i = 0; i < order.length; i++) {
      layerMap[order[i]] = i;
    }
  } catch (_e) {
    // Cycle — just assign sequential layers
    for (let i = 0; i < involvedTemplates.length; i++) {
      layerMap[involvedTemplates[i].id] = i;
    }
  }

  // Assign depth levels (longest path from root)
  const { prerequisites } = buildTemplateDependencyGraph(dependencies);
  /** @type {Record<string, number>} */
  const depthMap = {};

  /** @param {string} id @returns {number} */
  function getDepth(id) {
    if (depthMap[id] !== undefined) return depthMap[id];
    const preds = (prerequisites[id] || []).filter(p => involvedIds.has(p));
    if (preds.length === 0) {
      depthMap[id] = 0;
      return 0;
    }
    const maxPred = Math.max(...preds.map(p => getDepth(p)));
    depthMap[id] = maxPred + 1;
    return depthMap[id];
  }

  for (const t of involvedTemplates) {
    getDepth(t.id);
  }

  // Group by depth for column layout
  /** @type {Record<number, CalculationTemplate[]>} */
  const columns = {};
  let maxDepth = 0;
  for (const t of involvedTemplates) {
    const d = depthMap[t.id] || 0;
    if (d > maxDepth) maxDepth = d;
    if (!columns[d]) columns[d] = [];
    columns[d].push(t);
  }

  // Layout constants
  const nodeW = 180;
  const nodeH = 60;
  const colSpacing = 240;
  const rowSpacing = 90;
  const padX = 40;
  const padY = 40;

  // Determine max rows
  let maxRows = 0;
  for (const col of Object.values(columns)) {
    if (col.length > maxRows) maxRows = col.length;
  }

  const svgW = (maxDepth + 1) * colSpacing + padX * 2;
  const svgH = maxRows * rowSpacing + padY * 2;

  // Position nodes
  /** @type {Record<string, {x: number, y: number, tpl: CalculationTemplate}>} */
  const positions = {};

  for (let d = 0; d <= maxDepth; d++) {
    const col = columns[d] || [];
    const colX = padX + d * colSpacing;
    const totalH = col.length * rowSpacing;
    const startY = padY + (svgH - padY * 2 - totalH) / 2;
    for (let r = 0; r < col.length; r++) {
      positions[col[r].id] = {
        x: colX,
        y: startY + r * rowSpacing,
        tpl: col[r],
      };
    }
  }

  // Create SVG
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('class', 'dep-diagram__svg');
  svg.setAttribute('viewBox', `0 0 ${svgW} ${svgH}`);
  svg.setAttribute('width', String(Math.min(svgW, 900)));
  svg.setAttribute('height', String(Math.min(svgH, 500)));

  // Arrowhead marker
  const defs = document.createElementNS(ns, 'defs');
  const marker = document.createElementNS(ns, 'marker');
  marker.setAttribute('id', 'dep-arrowhead');
  marker.setAttribute('markerWidth', '10');
  marker.setAttribute('markerHeight', '7');
  marker.setAttribute('refX', '10');
  marker.setAttribute('refY', '3.5');
  marker.setAttribute('orient', 'auto');
  const polygon = document.createElementNS(ns, 'polygon');
  polygon.setAttribute('points', '0 0, 10 3.5, 0 7');
  polygon.setAttribute('fill', 'var(--color-primary, #2563eb)');
  marker.appendChild(polygon);
  defs.appendChild(marker);
  svg.appendChild(defs);

  // Draw edges
  for (const dep of dependencies) {
    const from = positions[dep.upstream_template_id];
    const to = positions[dep.downstream_template_id];
    if (!from || !to) continue;

    const x1 = from.x + nodeW;
    const y1 = from.y + nodeH / 2;
    const x2 = to.x;
    const y2 = to.y + nodeH / 2;

    const line = document.createElementNS(ns, 'line');
    line.setAttribute('x1', String(x1));
    line.setAttribute('y1', String(y1));
    line.setAttribute('x2', String(x2));
    line.setAttribute('y2', String(y2));
    line.setAttribute('class', 'dep-diagram__edge');
    line.setAttribute('marker-end', 'url(#dep-arrowhead)');
    svg.appendChild(line);

    // Edge label
    const midX = (x1 + x2) / 2;
    const midY = (y1 + y2) / 2 - 8;
    const label = document.createElementNS(ns, 'text');
    label.setAttribute('x', String(midX));
    label.setAttribute('y', String(midY));
    label.setAttribute('class', 'dep-diagram__edge-label');
    label.setAttribute('text-anchor', 'middle');
    label.textContent = `${dep.upstream_output_formula} \u2192 ${dep.downstream_input_formula}`;
    svg.appendChild(label);
  }

  // Draw nodes
  for (const [id, pos] of Object.entries(positions)) {
    const g = document.createElementNS(ns, 'g');
    g.setAttribute('class', 'dep-diagram__node');

    const rect = document.createElementNS(ns, 'rect');
    rect.setAttribute('x', String(pos.x));
    rect.setAttribute('y', String(pos.y));
    rect.setAttribute('width', String(nodeW));
    rect.setAttribute('height', String(nodeH));
    rect.setAttribute('rx', '8');
    rect.setAttribute('class', 'dep-diagram__node-rect');
    g.appendChild(rect);

    const text = document.createElementNS(ns, 'text');
    text.setAttribute('x', String(pos.x + nodeW / 2));
    text.setAttribute('y', String(pos.y + nodeH / 2 - 6));
    text.setAttribute('text-anchor', 'middle');
    text.setAttribute('class', 'dep-diagram__node-title');
    text.textContent = pos.tpl.name;
    g.appendChild(text);

    // Show formula counts
    const outputCount = pos.tpl.formulas.filter(f => f.classification === 'output').length;
    const inputCount = pos.tpl.formulas.filter(f => f.classification === 'input').length;
    const subtext = document.createElementNS(ns, 'text');
    subtext.setAttribute('x', String(pos.x + nodeW / 2));
    subtext.setAttribute('y', String(pos.y + nodeH / 2 + 12));
    subtext.setAttribute('text-anchor', 'middle');
    subtext.setAttribute('class', 'dep-diagram__node-sub');
    subtext.textContent = `${inputCount} inputs, ${outputCount} outputs`;
    g.appendChild(subtext);

    svg.appendChild(g);
  }

  container.appendChild(svg);

  // Legend
  const legend = el('div', { className: 'dep-diagram__legend' },
    el('span', { className: 'dep-diagram__legend-item' },
      el('span', { className: 'dep-diagram__legend-box' }),
      ' Template',
    ),
    el('span', { className: 'dep-diagram__legend-item' },
      el('span', { className: 'dep-diagram__legend-arrow' }, '\u2192'),
      ' Data flows from upstream output to downstream input',
    ),
  );
  container.appendChild(legend);
}
