/**
 * Calculation engine with dependency graph.
 * Pure function: compute(inputs, catalogSnapshots) → outputs.
 *
 * Supports:
 * - Dependency graph with topological evaluation
 * - Incremental recalculation (only affected subgraph)
 * - Multi-layer caching (catalog lookups, subgraph results)
 * - Formula types: arithmetic, INDEX/MATCH, XLOOKUP, SUMIFS, IFS,
 *   FILTER/SORT/UNIQUE, SEQUENCE, text parsing, geometric formulas
 * - Consistent rounding matching Excel behavior
 */

// ─── Types ──────────────────────────────────────────────────────────────────

/**
 * @typedef {'arithmetic'|'index_match'|'xlookup'|'sumifs'|'ifs'|'filter'|'sort'|'unique'|'sequence'|'text'|'geometric'|'reference'|'constant'} FormulaType
 */

/**
 * @typedef {Object} FormulaNode
 * @property {string} id - unique node identifier (e.g. "sheet.row.col")
 * @property {FormulaType} type - formula type
 * @property {string[]} dependsOn - IDs of nodes this depends on
 * @property {(ctx: ComputeContext) => any} evaluate - evaluator function
 * @property {Record<string, any>} [meta] - metadata for transparency/drill-down
 */

/**
 * @typedef {Object} ComputeContext
 * @property {Record<string, any>} inputs - user-entered and imported data
 * @property {Record<string, any>} catalogSnapshots - pinned catalog version data
 * @property {Record<string, any>} values - current computed values by node ID
 * @property {CatalogLookupCache} catalogCache - catalog lookup cache
 */

/**
 * @typedef {Object} ComputeResult
 * @property {Record<string, any>} values - all computed values keyed by node ID
 * @property {Record<string, any>} meta - formula metadata per node (for drill-down)
 * @property {string[]} evaluationOrder - topological order of evaluation
 */

/**
 * @typedef {Object} CatalogLookupCache
 * @property {Map<string, any>} _store
 * @property {(key: string) => any} get
 * @property {(key: string, value: any) => void} set
 * @property {(key: string) => boolean} has
 */

/**
 * @typedef {Object} DependencyGraph
 * @property {Map<string, FormulaNode>} nodes
 * @property {Map<string, Set<string>>} dependents - reverse edges: nodeId → set of nodes that depend on it
 */

// ─── Graph Construction ─────────────────────────────────────────────────────

/**
 * Create an empty dependency graph.
 * @returns {DependencyGraph}
 */
export function createGraph() {
  return {
    nodes: new Map(),
    dependents: new Map(),
  };
}

/**
 * Add a node to the graph.
 * @param {DependencyGraph} graph
 * @param {FormulaNode} node
 */
export function addNode(graph, node) {
  graph.nodes.set(node.id, node);
  // Build reverse dependency index
  for (const depId of node.dependsOn) {
    if (!graph.dependents.has(depId)) {
      graph.dependents.set(depId, new Set());
    }
    /** @type {Set<string>} */ (graph.dependents.get(depId)).add(node.id);
  }
}

/**
 * Remove a node from the graph.
 * @param {DependencyGraph} graph
 * @param {string} nodeId
 */
export function removeNode(graph, nodeId) {
  const node = graph.nodes.get(nodeId);
  if (!node) return;
  // Remove from dependents index
  for (const depId of node.dependsOn) {
    const deps = graph.dependents.get(depId);
    if (deps) {
      deps.delete(nodeId);
      if (deps.size === 0) graph.dependents.delete(depId);
    }
  }
  graph.nodes.delete(nodeId);
}

// ─── Topological Sort ───────────────────────────────────────────────────────

/**
 * Topological sort of graph nodes using Kahn's algorithm.
 * @param {DependencyGraph} graph
 * @param {string[]} [subset] - optional subset of node IDs to sort (for incremental recalc)
 * @returns {string[]} node IDs in evaluation order
 */
export function topologicalSort(graph, subset) {
  const nodeIds = subset ? new Set(subset) : new Set(graph.nodes.keys());
  /** @type {Map<string, number>} */
  const inDegree = new Map();
  for (const id of nodeIds) {
    inDegree.set(id, 0);
  }

  // Count in-degrees only within the subset
  for (const id of nodeIds) {
    const node = graph.nodes.get(id);
    if (!node) continue;
    for (const depId of node.dependsOn) {
      if (nodeIds.has(depId)) {
        // depId has a dependent (id) in our subset — doesn't change depId's in-degree
        // id depends on depId — increment id's in-degree
      }
    }
  }

  // Recount: in-degree = number of dependencies within the subset
  for (const id of nodeIds) {
    const node = graph.nodes.get(id);
    if (!node) continue;
    let count = 0;
    for (const depId of node.dependsOn) {
      if (nodeIds.has(depId)) count++;
    }
    inDegree.set(id, count);
  }

  /** @type {string[]} */
  const queue = [];
  for (const [id, deg] of inDegree) {
    if (deg === 0) queue.push(id);
  }

  /** @type {string[]} */
  const order = [];
  while (queue.length > 0) {
    const id = /** @type {string} */ (queue.shift());
    order.push(id);
    const deps = graph.dependents.get(id);
    if (deps) {
      for (const depId of deps) {
        if (!nodeIds.has(depId)) continue;
        const current = inDegree.get(depId) || 0;
        const next = current - 1;
        inDegree.set(depId, next);
        if (next === 0) queue.push(depId);
      }
    }
  }

  if (order.length !== nodeIds.size) {
    throw new Error('Cycle detected in dependency graph');
  }

  return order;
}

// ─── Affected Subgraph ──────────────────────────────────────────────────────

/**
 * Find all nodes affected by changes to the given node IDs (BFS on dependents).
 * @param {DependencyGraph} graph
 * @param {string[]} changedIds
 * @returns {string[]} all affected node IDs (including the changed ones)
 */
export function getAffectedNodes(graph, changedIds) {
  const affected = new Set(changedIds);
  /** @type {string[]} */
  const queue = [...changedIds];
  while (queue.length > 0) {
    const id = /** @type {string} */ (queue.shift());
    const deps = graph.dependents.get(id);
    if (deps) {
      for (const depId of deps) {
        if (!affected.has(depId)) {
          affected.add(depId);
          queue.push(depId);
        }
      }
    }
  }
  return Array.from(affected);
}

// ─── Catalog Lookup Cache ───────────────────────────────────────────────────

/**
 * Create a catalog lookup cache keyed by catalogType+versionId+lookupKey.
 * @returns {CatalogLookupCache}
 */
export function createCatalogCache() {
  /** @type {Map<string, any>} */
  const store = new Map();
  return {
    _store: store,
    get(key) { return store.get(key); },
    set(key, value) { store.set(key, value); },
    has(key) { return store.has(key); },
  };
}

/**
 * Build a cache key for catalog lookups.
 * @param {string} catalogType
 * @param {string} versionId
 * @param {string} lookupKey
 * @returns {string}
 */
export function catalogCacheKey(catalogType, versionId, lookupKey) {
  return `${catalogType}|${versionId}|${lookupKey}`;
}

// ─── Subgraph Result Cache ──────────────────────────────────────────────────

/**
 * Simple hash for input values to key subgraph caches.
 * @param {any} value
 * @returns {string}
 */
export function hashValue(value) {
  return JSON.stringify(value);
}

// ─── Formula Builders ───────────────────────────────────────────────────────

/**
 * Create a constant node (user-entered value or imported data).
 * @param {string} id
 * @param {any} value
 * @returns {FormulaNode}
 */
export function constantNode(id, value) {
  return {
    id,
    type: 'constant',
    dependsOn: [],
    evaluate: () => value,
    meta: { type: 'constant', value },
  };
}

/**
 * Create a reference node that reads a value from another node.
 * @param {string} id
 * @param {string} sourceId
 * @returns {FormulaNode}
 */
export function referenceNode(id, sourceId) {
  return {
    id,
    type: 'reference',
    dependsOn: [sourceId],
    evaluate: (ctx) => ctx.values[sourceId],
    meta: { type: 'reference', source: sourceId },
  };
}

/**
 * Create an arithmetic formula node.
 * @param {string} id
 * @param {string[]} deps - dependency node IDs
 * @param {(values: Record<string, any>) => number} fn - arithmetic function
 * @param {string} [formula] - human-readable formula string
 * @returns {FormulaNode}
 */
export function arithmeticNode(id, deps, fn, formula) {
  return {
    id,
    type: 'arithmetic',
    dependsOn: deps,
    evaluate: (ctx) => {
      const result = fn(ctx.values);
      return excelRound(result, 10);
    },
    meta: { type: 'arithmetic', formula: formula || '', deps },
  };
}

/**
 * Create an INDEX/MATCH lookup node.
 * @param {string} id
 * @param {string[]} deps
 * @param {Object} config
 * @param {string} config.lookupDep - node ID of the lookup value
 * @param {string} config.catalogType
 * @param {string} config.matchField - field to match in catalog data
 * @param {string} config.returnField - field to return from matched row
 * @param {string} config.versionId
 * @returns {FormulaNode}
 */
export function indexMatchNode(id, deps, config) {
  return {
    id,
    type: 'index_match',
    dependsOn: deps,
    evaluate: (ctx) => {
      const lookupVal = ctx.values[config.lookupDep];
      const cacheKey = catalogCacheKey(config.catalogType, config.versionId, `${config.matchField}=${lookupVal}→${config.returnField}`);
      if (ctx.catalogCache.has(cacheKey)) {
        return ctx.catalogCache.get(cacheKey);
      }
      const catalog = ctx.catalogSnapshots[config.catalogType];
      if (!catalog || !Array.isArray(catalog)) return undefined;
      const row = catalog.find((/** @type {Record<string, any>} */ r) => r[config.matchField] === lookupVal);
      const result = row ? row[config.returnField] : undefined;
      ctx.catalogCache.set(cacheKey, result);
      return result;
    },
    meta: { type: 'index_match', ...config },
  };
}

/**
 * Create an XLOOKUP node with optional concatenated key support.
 * @param {string} id
 * @param {string[]} deps
 * @param {Object} config
 * @param {string[]} config.lookupDeps - node IDs whose values form the lookup key (concatenated)
 * @param {string} config.catalogType
 * @param {string[]} config.matchFields - fields to concatenate for matching
 * @param {string} config.returnField
 * @param {string} config.versionId
 * @param {any} [config.defaultValue] - value if not found
 * @returns {FormulaNode}
 */
export function xlookupNode(id, deps, config) {
  return {
    id,
    type: 'xlookup',
    dependsOn: deps,
    evaluate: (ctx) => {
      const lookupKey = config.lookupDeps.map((d) => String(ctx.values[d] ?? '')).join('|');
      const cacheKey = catalogCacheKey(config.catalogType, config.versionId, `xlookup:${config.matchFields.join('+')}=${lookupKey}→${config.returnField}`);
      if (ctx.catalogCache.has(cacheKey)) {
        return ctx.catalogCache.get(cacheKey);
      }
      const catalog = ctx.catalogSnapshots[config.catalogType];
      if (!catalog || !Array.isArray(catalog)) return config.defaultValue;
      const row = catalog.find((/** @type {Record<string, any>} */ r) => {
        const rowKey = config.matchFields.map((f) => String(r[f] ?? '')).join('|');
        return rowKey === lookupKey;
      });
      const result = row ? row[config.returnField] : (config.defaultValue !== undefined ? config.defaultValue : undefined);
      ctx.catalogCache.set(cacheKey, result);
      return result;
    },
    meta: { type: 'xlookup', ...config },
  };
}

/**
 * Create a SUMIFS aggregation node.
 * @param {string} id
 * @param {string[]} deps
 * @param {Object} config
 * @param {string} config.dataSource - key into inputs or catalogSnapshots for the data array
 * @param {string} config.sumField - field to sum
 * @param {Array<{field: string, valueDep: string}>} config.criteria - criteria pairs
 * @param {boolean} [config.fromCatalog] - if true, read from catalogSnapshots
 * @returns {FormulaNode}
 */
export function sumifsNode(id, deps, config) {
  return {
    id,
    type: 'sumifs',
    dependsOn: deps,
    evaluate: (ctx) => {
      const source = config.fromCatalog
        ? ctx.catalogSnapshots[config.dataSource]
        : ctx.inputs[config.dataSource];
      if (!source || !Array.isArray(source)) return 0;
      let sum = 0;
      for (const row of source) {
        const r = /** @type {Record<string, any>} */ (row);
        let match = true;
        for (const crit of config.criteria) {
          const expected = ctx.values[crit.valueDep];
          if (r[crit.field] !== expected) {
            match = false;
            break;
          }
        }
        if (match) {
          const val = parseFloat(r[config.sumField]);
          if (!isNaN(val)) sum += val;
        }
      }
      return excelRound(sum, 10);
    },
    meta: { type: 'sumifs', ...config },
  };
}

/**
 * Create an IFS conditional routing node.
 * @param {string} id
 * @param {string[]} deps
 * @param {Array<{conditionDep: string, conditionValue: any, resultDep: string}>} branches
 * @param {any} [defaultValue]
 * @returns {FormulaNode}
 */
export function ifsNode(id, deps, branches, defaultValue) {
  return {
    id,
    type: 'ifs',
    dependsOn: deps,
    evaluate: (ctx) => {
      for (const branch of branches) {
        if (ctx.values[branch.conditionDep] === branch.conditionValue) {
          return ctx.values[branch.resultDep];
        }
      }
      return defaultValue;
    },
    meta: { type: 'ifs', branches, defaultValue },
  };
}

/**
 * Create a FILTER node that filters an array by criteria.
 * @param {string} id
 * @param {string[]} deps
 * @param {Object} config
 * @param {string} config.dataSource - key into inputs for the source array
 * @param {Array<{field: string, valueDep: string}>} config.criteria
 * @param {boolean} [config.fromCatalog]
 * @returns {FormulaNode}
 */
export function filterNode(id, deps, config) {
  return {
    id,
    type: 'filter',
    dependsOn: deps,
    evaluate: (ctx) => {
      const source = config.fromCatalog
        ? ctx.catalogSnapshots[config.dataSource]
        : ctx.inputs[config.dataSource];
      if (!source || !Array.isArray(source)) return [];
      return source.filter((/** @type {Record<string, any>} */ row) => {
        for (const crit of config.criteria) {
          const expected = ctx.values[crit.valueDep];
          if (row[crit.field] !== expected) return false;
        }
        return true;
      });
    },
    meta: { type: 'filter', ...config },
  };
}

/**
 * Create a SORT node that sorts an array.
 * @param {string} id
 * @param {string[]} deps
 * @param {Object} config
 * @param {string} config.sourceDep - node ID of the array to sort
 * @param {string} config.sortField - field to sort by
 * @param {boolean} [config.descending]
 * @returns {FormulaNode}
 */
export function sortNode(id, deps, config) {
  return {
    id,
    type: 'sort',
    dependsOn: deps,
    evaluate: (ctx) => {
      const arr = ctx.values[config.sourceDep];
      if (!Array.isArray(arr)) return [];
      const sorted = [...arr].sort((a, b) => {
        const va = a[config.sortField];
        const vb = b[config.sortField];
        if (va < vb) return config.descending ? 1 : -1;
        if (va > vb) return config.descending ? -1 : 1;
        return 0;
      });
      return sorted;
    },
    meta: { type: 'sort', ...config },
  };
}

/**
 * Create a UNIQUE node that deduplicates an array by a field.
 * @param {string} id
 * @param {string[]} deps
 * @param {Object} config
 * @param {string} config.sourceDep - node ID of the array
 * @param {string} config.uniqueField - field to deduplicate by
 * @returns {FormulaNode}
 */
export function uniqueNode(id, deps, config) {
  return {
    id,
    type: 'unique',
    dependsOn: deps,
    evaluate: (ctx) => {
      const arr = ctx.values[config.sourceDep];
      if (!Array.isArray(arr)) return [];
      const seen = new Set();
      return arr.filter((/** @type {Record<string, any>} */ row) => {
        const key = row[config.uniqueField];
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });
    },
    meta: { type: 'unique', ...config },
  };
}

/**
 * Create a SEQUENCE node that generates a row sequence.
 * @param {string} id
 * @param {string[]} deps
 * @param {Object} config
 * @param {string} config.countDep - node ID for the count value
 * @param {number} [config.start] - starting number (default 1)
 * @param {number} [config.step] - step (default 1)
 * @returns {FormulaNode}
 */
export function sequenceNode(id, deps, config) {
  return {
    id,
    type: 'sequence',
    dependsOn: deps,
    evaluate: (ctx) => {
      const count = parseInt(ctx.values[config.countDep], 10);
      if (isNaN(count) || count <= 0) return [];
      const start = config.start ?? 1;
      const step = config.step ?? 1;
      /** @type {number[]} */
      const result = [];
      for (let i = 0; i < count; i++) {
        result.push(start + i * step);
      }
      return result;
    },
    meta: { type: 'sequence', ...config },
  };
}

/**
 * Create a text parsing node (RIGHT, LEN, SEARCH patterns).
 * @param {string} id
 * @param {string[]} deps
 * @param {Object} config
 * @param {string} config.operation - 'right'|'left'|'mid'|'len'|'search'|'trim'
 * @param {string} config.textDep - node ID of the text value
 * @param {number|string} [config.param1] - operation parameter (count or search string)
 * @param {number} [config.param2] - second parameter (start position for MID)
 * @returns {FormulaNode}
 */
export function textNode(id, deps, config) {
  return {
    id,
    type: 'text',
    dependsOn: deps,
    evaluate: (ctx) => {
      const text = String(ctx.values[config.textDep] ?? '');
      switch (config.operation) {
        case 'right': {
          const count = typeof config.param1 === 'number' ? config.param1 : parseInt(String(config.param1), 10);
          return text.slice(-count);
        }
        case 'left': {
          const count = typeof config.param1 === 'number' ? config.param1 : parseInt(String(config.param1), 10);
          return text.slice(0, count);
        }
        case 'mid': {
          const start = typeof config.param1 === 'number' ? config.param1 : parseInt(String(config.param1), 10);
          const count = config.param2 ?? text.length;
          return text.slice(start - 1, start - 1 + count);
        }
        case 'len':
          return text.length;
        case 'search': {
          const needle = String(config.param1 ?? '');
          const idx = text.toLowerCase().indexOf(needle.toLowerCase());
          return idx >= 0 ? idx + 1 : 0; // Excel SEARCH is 1-based, returns error on not found; we return 0
        }
        case 'trim':
          return text.trim();
        default:
          return text;
      }
    },
    meta: { type: 'text', ...config },
  };
}

/**
 * Create a geometric formula node (PI, volume, area calculations).
 * @param {string} id
 * @param {string[]} deps
 * @param {Object} config
 * @param {string} config.operation - 'cylinder_volume'|'circle_area'|'pi'|'custom'
 * @param {(values: Record<string, any>) => number} [config.fn] - custom formula function
 * @param {string} [config.formula] - human-readable formula
 * @returns {FormulaNode}
 */
export function geometricNode(id, deps, config) {
  return {
    id,
    type: 'geometric',
    dependsOn: deps,
    evaluate: (ctx) => {
      if (config.operation === 'pi') return Math.PI;
      if (config.operation === 'cylinder_volume') {
        // (PI()*((D/12/2)^2)*H)/27 — D and H are first two deps
        const D = parseFloat(ctx.values[deps[0]]) || 0;
        const H = parseFloat(ctx.values[deps[1]]) || 0;
        return excelRound((Math.PI * Math.pow(D / 12 / 2, 2) * H) / 27, 10);
      }
      if (config.operation === 'circle_area') {
        const r = parseFloat(ctx.values[deps[0]]) || 0;
        return excelRound(Math.PI * r * r, 10);
      }
      if (config.fn) {
        return excelRound(config.fn(ctx.values), 10);
      }
      return 0;
    },
    meta: { type: 'geometric', operation: config.operation, formula: config.formula || '' },
  };
}

// ─── Excel-compatible Rounding ──────────────────────────────────────────────

/**
 * Round a number to the given decimal places, matching Excel behavior.
 * Uses "round half away from zero" like Excel.
 * @param {number} value
 * @param {number} decimals
 * @returns {number}
 */
export function excelRound(value, decimals) {
  if (!isFinite(value)) return value;
  if (decimals < 0) {
    const factor = Math.pow(10, -decimals);
    return Math.round(value / factor) * factor;
  }
  // Use the "multiply, round, divide" approach with correction for floating point
  const factor = Math.pow(10, decimals);
  const shifted = value * factor;
  // Round half away from zero (Excel behavior)
  const rounded = value >= 0
    ? Math.round(shifted)
    : -Math.round(-shifted);
  return rounded / factor;
}

// ─── Main Compute Function ──────────────────────────────────────────────────

/**
 * Full computation: evaluate all nodes in topological order.
 * Pure function — no side effects or ambient state.
 *
 * @param {Record<string, any>} inputs - user-entered and imported data
 * @param {Record<string, any>} catalogSnapshots - pinned catalog version data
 * @param {DependencyGraph} graph - the dependency graph to evaluate
 * @param {CatalogLookupCache} [catalogCache] - optional pre-populated catalog cache
 * @returns {ComputeResult}
 */
export function compute(inputs, catalogSnapshots, graph, catalogCache) {
  const cache = catalogCache || createCatalogCache();
  /** @type {Record<string, any>} */
  const values = {};
  /** @type {Record<string, any>} */
  const meta = {};

  const order = topologicalSort(graph);

  /** @type {ComputeContext} */
  const ctx = { inputs, catalogSnapshots, values, catalogCache: cache };

  for (const nodeId of order) {
    const node = graph.nodes.get(nodeId);
    if (!node) continue;
    try {
      values[nodeId] = node.evaluate(ctx);
    } catch (_e) {
      values[nodeId] = undefined;
    }
    if (node.meta) {
      meta[nodeId] = node.meta;
    }
  }

  return { values, meta, evaluationOrder: order };
}

/**
 * Incremental recalculation: only re-evaluate affected subgraph.
 * Pure function — no side effects.
 *
 * @param {Record<string, any>} inputs
 * @param {Record<string, any>} catalogSnapshots
 * @param {DependencyGraph} graph
 * @param {Record<string, any>} previousValues - values from prior computation
 * @param {string[]} changedNodeIds - IDs of nodes whose inputs changed
 * @param {CatalogLookupCache} [catalogCache]
 * @returns {ComputeResult}
 */
export function computeIncremental(inputs, catalogSnapshots, graph, previousValues, changedNodeIds, catalogCache) {
  const cache = catalogCache || createCatalogCache();
  // Start with previous values
  /** @type {Record<string, any>} */
  const values = { ...previousValues };
  /** @type {Record<string, any>} */
  const meta = {};

  // Find affected subgraph
  const affected = getAffectedNodes(graph, changedNodeIds);
  const order = topologicalSort(graph, affected);

  /** @type {ComputeContext} */
  const ctx = { inputs, catalogSnapshots, values, catalogCache: cache };

  for (const nodeId of order) {
    const node = graph.nodes.get(nodeId);
    if (!node) continue;
    try {
      values[nodeId] = node.evaluate(ctx);
    } catch (_e) {
      values[nodeId] = undefined;
    }
    if (node.meta) {
      meta[nodeId] = node.meta;
    }
  }

  return { values, meta, evaluationOrder: order };
}

// ─── Convenience: Build Graph from Definition ───────────────────────────────

/**
 * Node definition for building graphs declaratively.
 * @typedef {Object} NodeDef
 * @property {string} id
 * @property {FormulaType} type
 * @property {string[]} [dependsOn]
 * @property {any} [value] - for constant nodes
 * @property {string} [sourceId] - for reference nodes
 * @property {string[]} [deps] - dependency IDs for formula nodes
 * @property {(values: Record<string, any>) => number} [fn] - for arithmetic/geometric
 * @property {string} [formula] - human-readable formula
 * @property {Record<string, any>} [config] - type-specific configuration
 */

/**
 * Build a graph from an array of node definitions.
 * @param {NodeDef[]} defs
 * @returns {DependencyGraph}
 */
export function buildGraph(defs) {
  const graph = createGraph();
  for (const def of defs) {
    /** @type {FormulaNode} */
    let node;
    switch (def.type) {
      case 'constant':
        node = constantNode(def.id, def.value);
        break;
      case 'reference':
        node = referenceNode(def.id, def.sourceId || '');
        break;
      case 'arithmetic':
        node = arithmeticNode(def.id, def.deps || [], def.fn || (() => 0), def.formula);
        break;
      case 'geometric':
        node = geometricNode(def.id, def.deps || [], {
          operation: (def.config && def.config.operation) || 'custom',
          fn: def.fn,
          formula: def.formula,
        });
        break;
      default:
        // Generic node using evaluate from config
        node = {
          id: def.id,
          type: def.type,
          dependsOn: def.dependsOn || def.deps || [],
          evaluate: (def.config && def.config.evaluate) || (() => undefined),
          meta: { type: def.type, ...(def.config || {}) },
        };
        break;
    }
    addNode(graph, node);
  }
  return graph;
}
