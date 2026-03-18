/**
 * Calculation engine for ExcelEstimates.
 *
 * Evaluates named formulas stored as data, producing explainable results.
 * Formulas are DATA — stored definitions, not hardcoded logic.
 *
 * Uses a recursive descent parser — no eval() or new Function().
 * Every evaluation produces a human-readable explanation alongside the numeric result.
 */

// ============================================================
// Type Definitions
// ============================================================

/**
 * @typedef {'input' | 'intermediate' | 'output'} FormulaClassification
 */

/**
 * @typedef {Object} FormulaDef
 * @property {string} name - Unique name within the template (e.g., 'BagsRequired')
 * @property {string} expression - The formula expression string (e.g., 'SquareFeetage / CoveragePerBag')
 * @property {FormulaClassification} classification - input | intermediate | output
 * @property {string} [human_description] - Plain-English description (e.g., 'Bags needed = square footage divided by coverage per bag')
 * @property {string} [unit_of_measure] - UOM for the result (e.g., 'bags', 'SF', '$', '%')
 * @property {number} [default_value] - Default value for input formulas
 * @property {boolean} [is_percent] - If true, value is stored human-facing (5 = 5%) and engine divides by 100 before arithmetic
 * @property {string} [source] - Value source label: 'user-entered', 'calculated', 'catalog-lookup', 'takeoff-record'
 */

/**
 * @typedef {Object} FormulaResult
 * @property {number} value - The computed numeric result
 * @property {string} explanation - Human-readable explanation of the calculation
 * @property {string} [unit_of_measure] - UOM carried through from the formula definition
 * @property {string} [source] - Where this value came from
 */

/**
 * @typedef {Object} EvaluateAllResult
 * @property {Record<string, number>} values - Map of formula name to computed value
 * @property {Record<string, string>} explanations - Map of formula name to explanation string
 * @property {string[]} evaluationOrder - Names in the order they were evaluated
 */

/**
 * @typedef {Object} CatalogLookup
 * @property {string} type - Catalog type (e.g., 'materialCodes', 'wageRates')
 * @property {Record<string, any>[]} entries - Catalog entries
 */

// ============================================================
// Tokenizer
// ============================================================

/**
 * @typedef {'NUMBER' | 'IDENT' | 'OP' | 'LPAREN' | 'RPAREN' | 'COMMA' | 'EOF'} TokenType
 */

/**
 * @typedef {Object} Token
 * @property {TokenType} type
 * @property {string} value
 * @property {number} pos
 */

const FUNCTIONS = new Set(['CEIL', 'FLOOR', 'ROUND', 'MIN', 'MAX', 'ABS', 'IF', 'SUM', 'LOOKUP', 'PI']);

/**
 * Tokenize an expression string.
 * @param {string} expr
 * @returns {Token[]}
 */
function tokenize(expr) {
  /** @type {Token[]} */
  const tokens = [];
  let i = 0;
  while (i < expr.length) {
    const ch = expr[i];

    // Skip whitespace
    if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r') {
      i++;
      continue;
    }

    // Number (integer or decimal)
    if ((ch >= '0' && ch <= '9') || (ch === '.' && i + 1 < expr.length && expr[i + 1] >= '0' && expr[i + 1] <= '9')) {
      const start = i;
      while (i < expr.length && ((expr[i] >= '0' && expr[i] <= '9') || expr[i] === '.')) {
        i++;
      }
      tokens.push({ type: 'NUMBER', value: expr.slice(start, i), pos: start });
      continue;
    }

    // Identifier or function name
    if ((ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z') || ch === '_') {
      const start = i;
      while (i < expr.length && ((expr[i] >= 'a' && expr[i] <= 'z') || (expr[i] >= 'A' && expr[i] <= 'Z') || (expr[i] >= '0' && expr[i] <= '9') || expr[i] === '_')) {
        i++;
      }
      tokens.push({ type: 'IDENT', value: expr.slice(start, i), pos: start });
      continue;
    }

    // Operators
    if (ch === '+' || ch === '-' || ch === '*' || ch === '/' || ch === '^') {
      tokens.push({ type: 'OP', value: ch, pos: i });
      i++;
      continue;
    }

    // Comparison operators for IF
    if (ch === '>' || ch === '<' || ch === '=' || ch === '!') {
      const start = i;
      i++;
      if (i < expr.length && expr[i] === '=') {
        i++;
      }
      tokens.push({ type: 'OP', value: expr.slice(start, i), pos: start });
      continue;
    }

    if (ch === '(') {
      tokens.push({ type: 'LPAREN', value: '(', pos: i });
      i++;
      continue;
    }

    if (ch === ')') {
      tokens.push({ type: 'RPAREN', value: ')', pos: i });
      i++;
      continue;
    }

    if (ch === ',') {
      tokens.push({ type: 'COMMA', value: ',', pos: i });
      i++;
      continue;
    }

    throw new Error(`Unexpected character '${ch}' at position ${i} in expression`);
  }

  tokens.push({ type: 'EOF', value: '', pos: i });
  return tokens;
}

// ============================================================
// Parser — Recursive Descent
// ============================================================

/**
 * @typedef {'number' | 'variable' | 'binop' | 'unary' | 'call' | 'comparison'} ASTNodeType
 */

/**
 * @typedef {Object} ASTNode
 * @property {ASTNodeType} type
 * @property {number} [value] - For number nodes
 * @property {string} [name] - For variable / function / operator nodes
 * @property {string} [op] - For binop / unary / comparison nodes
 * @property {ASTNode} [left] - For binop / comparison nodes
 * @property {ASTNode} [right] - For binop / comparison / unary nodes
 * @property {ASTNode} [operand] - For unary nodes
 * @property {ASTNode[]} [args] - For call nodes
 */

/**
 * Parse tokens into an AST.
 * Grammar (precedence low→high):
 *   expr       = comparison
 *   comparison = additive (('>' | '<' | '>=' | '<=' | '==' | '!=') additive)?
 *   additive   = multiplicative (('+' | '-') multiplicative)*
 *   multiplicative = power (('*' | '/') power)*
 *   power      = unary ('^' unary)*
 *   unary      = ('-' unary) | call
 *   call       = IDENT '(' args ')' | primary
 *   primary    = NUMBER | IDENT | '(' expr ')'
 *
 * @param {Token[]} tokens
 * @returns {ASTNode}
 */
function parse(tokens) {
  let pos = 0;

  /** @returns {Token} */
  function peek() {
    return tokens[pos];
  }

  /** @returns {Token} */
  function advance() {
    return tokens[pos++];
  }

  /**
   * @param {TokenType} type
   * @param {string} [value]
   * @returns {Token}
   */
  function expect(type, value) {
    const tok = advance();
    if (tok.type !== type || (value !== undefined && tok.value !== value)) {
      throw new Error(`Expected ${type}${value ? ` '${value}'` : ''} but got ${tok.type} '${tok.value}' at position ${tok.pos}`);
    }
    return tok;
  }

  /** @returns {ASTNode} */
  function parseExpr() {
    return parseComparison();
  }

  /** @returns {ASTNode} */
  function parseComparison() {
    let left = parseAdditive();
    const tok = peek();
    if (tok.type === 'OP' && (tok.value === '>' || tok.value === '<' || tok.value === '>=' || tok.value === '<=' || tok.value === '==' || tok.value === '!=')) {
      advance();
      const right = parseAdditive();
      return { type: 'comparison', op: tok.value, left, right };
    }
    return left;
  }

  /** @returns {ASTNode} */
  function parseAdditive() {
    let left = parseMultiplicative();
    while (peek().type === 'OP' && (peek().value === '+' || peek().value === '-')) {
      const op = advance().value;
      const right = parseMultiplicative();
      left = { type: 'binop', op, left, right };
    }
    return left;
  }

  /** @returns {ASTNode} */
  function parseMultiplicative() {
    let left = parsePower();
    while (peek().type === 'OP' && (peek().value === '*' || peek().value === '/')) {
      const op = advance().value;
      const right = parsePower();
      left = { type: 'binop', op, left, right };
    }
    return left;
  }

  /** @returns {ASTNode} */
  function parsePower() {
    let base = parseUnary();
    while (peek().type === 'OP' && peek().value === '^') {
      advance();
      const exp = parseUnary();
      base = { type: 'binop', op: '^', left: base, right: exp };
    }
    return base;
  }

  /** @returns {ASTNode} */
  function parseUnary() {
    if (peek().type === 'OP' && peek().value === '-') {
      advance();
      const operand = parseUnary();
      return { type: 'unary', op: '-', operand };
    }
    return parseCall();
  }

  /** @returns {ASTNode} */
  function parseCall() {
    const tok = peek();
    if (tok.type === 'IDENT' && FUNCTIONS.has(tok.value.toUpperCase())) {
      const name = advance().value.toUpperCase();

      // PI can be used without parens
      if (name === 'PI' && peek().type !== 'LPAREN') {
        return { type: 'number', value: Math.PI, name: 'PI' };
      }

      expect('LPAREN');
      /** @type {ASTNode[]} */
      const args = [];
      if (peek().type !== 'RPAREN') {
        args.push(parseExpr());
        while (peek().type === 'COMMA') {
          advance();
          args.push(parseExpr());
        }
      }
      expect('RPAREN');
      return { type: 'call', name, args };
    }
    return parsePrimary();
  }

  /** @returns {ASTNode} */
  function parsePrimary() {
    const tok = peek();

    if (tok.type === 'NUMBER') {
      advance();
      return { type: 'number', value: parseFloat(tok.value) };
    }

    if (tok.type === 'IDENT') {
      advance();
      return { type: 'variable', name: tok.value };
    }

    if (tok.type === 'LPAREN') {
      advance();
      const node = parseExpr();
      expect('RPAREN');
      return node;
    }

    throw new Error(`Unexpected token '${tok.value}' at position ${tok.pos}`);
  }

  const ast = parseExpr();
  if (peek().type !== 'EOF') {
    throw new Error(`Unexpected token '${peek().value}' at position ${peek().pos} — expected end of expression`);
  }
  return ast;
}

// ============================================================
// Evaluator — walks the AST, produces value + explanation
// ============================================================

/**
 * @typedef {Object} EvalContext
 * @property {Record<string, number>} variables - Named variable values
 * @property {Record<string, string>} variableLabels - Human-readable labels for variables (e.g., 'SquareFeetage' → '2,500 SF')
 * @property {Record<string, string>} variableSources - Source labels: 'user-entered', 'calculated', 'catalog-lookup', 'takeoff-record'
 * @property {Record<string, boolean>} percentInputs - Which inputs are percentages (stored as human-facing)
 * @property {Record<string, string>} variableUOMs - UOM labels for variables
 * @property {Record<string, Record<string, any>[]>} catalogs - Catalog data keyed by type
 */

/**
 * @typedef {Object} EvalResult
 * @property {number} value
 * @property {string} explanation - Human-readable string for this sub-expression
 */

/**
 * Format a number for display (with commas, reasonable decimals).
 * @param {number} n
 * @param {string} [uom]
 * @returns {string}
 */
function formatNumber(n, uom) {
  if (!isFinite(n)) return String(n);
  // Currency
  if (uom === '$' || uom === '$/unit') {
    return '$' + n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }
  // Percentage display
  if (uom === '%') {
    return n.toLocaleString('en-US', { maximumFractionDigits: 4 }) + '%';
  }
  // General: up to 4 decimal places, strip trailing zeros
  const formatted = n.toLocaleString('en-US', { maximumFractionDigits: 4 });
  if (uom) return formatted + ' ' + uom;
  return formatted;
}

/**
 * Format a number compactly (no UOM).
 * @param {number} n
 * @returns {string}
 */
function fmt(n) {
  if (!isFinite(n)) return String(n);
  return n.toLocaleString('en-US', { maximumFractionDigits: 4 });
}

/**
 * Evaluate an AST node in the given context.
 * @param {ASTNode} node
 * @param {EvalContext} ctx
 * @returns {EvalResult}
 */
function evalNode(node, ctx) {
  switch (node.type) {
    case 'number': {
      const v = /** @type {number} */ (node.value);
      const expl = node.name === 'PI' ? 'PI' : fmt(v);
      return { value: v, explanation: expl };
    }

    case 'variable': {
      const name = /** @type {string} */ (node.name);
      if (!(name in ctx.variables)) {
        throw new Error(`Undefined variable: ${name}`);
      }
      const raw = ctx.variables[name];
      const uom = ctx.variableUOMs[name] || '';
      const source = ctx.variableSources[name] || '';
      const label = ctx.variableLabels[name] || formatNumber(raw, uom);

      // For percent inputs, the stored value is human-facing (5 = 5%)
      // We return the raw stored value here — percent conversion happens at the formula level
      let expl = label;
      if (source) {
        expl += ` (${source})`;
      }
      return { value: raw, explanation: expl };
    }

    case 'unary': {
      const operand = evalNode(/** @type {ASTNode} */ (node.operand), ctx);
      return { value: -operand.value, explanation: `-${operand.explanation}` };
    }

    case 'binop': {
      const left = evalNode(/** @type {ASTNode} */ (node.left), ctx);
      const right = evalNode(/** @type {ASTNode} */ (node.right), ctx);
      const op = /** @type {string} */ (node.op);
      let value;
      switch (op) {
        case '+': value = left.value + right.value; break;
        case '-': value = left.value - right.value; break;
        case '*': value = left.value * right.value; break;
        case '/':
          if (right.value === 0) throw new Error('Division by zero');
          value = left.value / right.value;
          break;
        case '^': value = Math.pow(left.value, right.value); break;
        default: throw new Error(`Unknown operator: ${op}`);
      }
      const explanation = `${left.explanation} ${op === '^' ? '^' : op} ${right.explanation}`;
      return { value, explanation };
    }

    case 'comparison': {
      const left = evalNode(/** @type {ASTNode} */ (node.left), ctx);
      const right = evalNode(/** @type {ASTNode} */ (node.right), ctx);
      const op = /** @type {string} */ (node.op);
      let value;
      switch (op) {
        case '>': value = left.value > right.value ? 1 : 0; break;
        case '<': value = left.value < right.value ? 1 : 0; break;
        case '>=': value = left.value >= right.value ? 1 : 0; break;
        case '<=': value = left.value <= right.value ? 1 : 0; break;
        case '==': value = left.value === right.value ? 1 : 0; break;
        case '!=': value = left.value !== right.value ? 1 : 0; break;
        default: throw new Error(`Unknown comparison: ${op}`);
      }
      return { value, explanation: `${left.explanation} ${op} ${right.explanation}` };
    }

    case 'call': {
      const name = /** @type {string} */ (node.name);
      const args = /** @type {ASTNode[]} */ (node.args);
      return evalFunction(name, args, ctx);
    }

    default:
      throw new Error(`Unknown AST node type: ${node.type}`);
  }
}

/**
 * Evaluate a built-in function call.
 * @param {string} name
 * @param {ASTNode[]} args
 * @param {EvalContext} ctx
 * @returns {EvalResult}
 */
function evalFunction(name, args, ctx) {
  switch (name) {
    case 'CEIL': {
      if (args.length !== 1) throw new Error('CEIL expects 1 argument');
      const a = evalNode(args[0], ctx);
      const value = Math.ceil(a.value);
      return { value, explanation: `CEIL(${a.explanation}) = ${fmt(value)}` };
    }
    case 'FLOOR': {
      if (args.length !== 1) throw new Error('FLOOR expects 1 argument');
      const a = evalNode(args[0], ctx);
      const value = Math.floor(a.value);
      return { value, explanation: `FLOOR(${a.explanation}) = ${fmt(value)}` };
    }
    case 'ROUND': {
      if (args.length < 1 || args.length > 2) throw new Error('ROUND expects 1-2 arguments');
      const a = evalNode(args[0], ctx);
      if (args.length === 2) {
        const places = evalNode(args[1], ctx);
        const factor = Math.pow(10, places.value);
        const value = Math.round(a.value * factor) / factor;
        return { value, explanation: `ROUND(${a.explanation}, ${places.explanation}) = ${fmt(value)}` };
      }
      const value = Math.round(a.value);
      return { value, explanation: `ROUND(${a.explanation}) = ${fmt(value)}` };
    }
    case 'MIN': {
      if (args.length < 2) throw new Error('MIN expects at least 2 arguments');
      const evaluated = args.map(a => evalNode(a, ctx));
      const values = evaluated.map(e => e.value);
      const value = Math.min(...values);
      const explanations = evaluated.map(e => e.explanation).join(', ');
      return { value, explanation: `MIN(${explanations}) = ${fmt(value)}` };
    }
    case 'MAX': {
      if (args.length < 2) throw new Error('MAX expects at least 2 arguments');
      const evaluated = args.map(a => evalNode(a, ctx));
      const values = evaluated.map(e => e.value);
      const value = Math.max(...values);
      const explanations = evaluated.map(e => e.explanation).join(', ');
      return { value, explanation: `MAX(${explanations}) = ${fmt(value)}` };
    }
    case 'ABS': {
      if (args.length !== 1) throw new Error('ABS expects 1 argument');
      const a = evalNode(args[0], ctx);
      const value = Math.abs(a.value);
      return { value, explanation: `ABS(${a.explanation}) = ${fmt(value)}` };
    }
    case 'IF': {
      if (args.length !== 3) throw new Error('IF expects 3 arguments: IF(condition, trueValue, falseValue)');
      const condition = evalNode(args[0], ctx);
      const isTrue = condition.value !== 0;
      const result = isTrue ? evalNode(args[1], ctx) : evalNode(args[2], ctx);
      return {
        value: result.value,
        explanation: `IF(${condition.explanation}) → ${isTrue ? 'true' : 'false'} → ${result.explanation}`,
      };
    }
    case 'SUM': {
      if (args.length < 1) throw new Error('SUM expects at least 1 argument');
      const evaluated = args.map(a => evalNode(a, ctx));
      let total = 0;
      for (const e of evaluated) total += e.value;
      const explanations = evaluated.map(e => e.explanation).join(' + ');
      return { value: total, explanation: `SUM(${explanations}) = ${fmt(total)}` };
    }
    case 'LOOKUP': {
      // LOOKUP(catalogType, matchField, matchValue, returnField)
      // All args except matchValue are identifiers used as strings
      if (args.length !== 4) throw new Error('LOOKUP expects 4 arguments: LOOKUP(catalogType, matchField, matchValue, returnField)');
      const catalogTypeNode = args[0];
      const matchFieldNode = args[1];
      const matchValueResult = evalNode(args[2], ctx);
      const returnFieldNode = args[3];

      if (catalogTypeNode.type !== 'variable' || !catalogTypeNode.name) throw new Error('LOOKUP: first argument must be a catalog type identifier');
      if (matchFieldNode.type !== 'variable' || !matchFieldNode.name) throw new Error('LOOKUP: second argument must be a field name identifier');
      if (returnFieldNode.type !== 'variable' || !returnFieldNode.name) throw new Error('LOOKUP: fourth argument must be a field name identifier');

      const catalogType = catalogTypeNode.name;
      const matchField = matchFieldNode.name;
      const returnField = returnFieldNode.name;
      const entries = ctx.catalogs[catalogType];
      if (!entries) throw new Error(`Catalog not found: ${catalogType}`);

      const match = entries.find(e => e[matchField] === matchValueResult.value || String(e[matchField]) === String(matchValueResult.value));
      if (!match) throw new Error(`Catalog lookup failed: no entry in ${catalogType} where ${matchField} = ${matchValueResult.value}`);

      const value = Number(match[returnField]);
      if (!isFinite(value)) throw new Error(`Catalog lookup: ${returnField} is not a number in matched entry`);

      return {
        value,
        explanation: `${fmt(value)} (catalog lookup: ${catalogType}.${returnField} where ${matchField} = ${matchValueResult.explanation})`,
      };
    }
    case 'PI': {
      return { value: Math.PI, explanation: 'PI' };
    }
    default:
      throw new Error(`Unknown function: ${name}`);
  }
}

// ============================================================
// Variable Extraction
// ============================================================

/**
 * Extract all variable names referenced in an expression.
 * @param {string} expression
 * @returns {string[]}
 */
export function extractVariables(expression) {
  const tokens = tokenize(expression);
  /** @type {Set<string>} */
  const vars = new Set();
  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i];
    if (tok.type === 'IDENT' && !FUNCTIONS.has(tok.value.toUpperCase())) {
      vars.add(tok.value);
    }
  }
  return Array.from(vars);
}

// ============================================================
// Public API — evaluateFormula
// ============================================================

/**
 * Evaluate a single formula definition with input values and catalogs.
 *
 * PERCENT handling: if a variable is marked as percent (via percentInputs in options),
 * its stored value (e.g., 5 for 5%) is divided by 100 before arithmetic.
 * The explanation shows the human-facing value (e.g., '5%').
 *
 * @param {FormulaDef} formulaDef - The formula to evaluate
 * @param {Record<string, number>} inputValues - Named variable values
 * @param {Record<string, Record<string, any>[]>} [catalogs] - Catalog data keyed by type
 * @param {Object} [options]
 * @param {Record<string, boolean>} [options.percentInputs] - Which variables are percent-stored (5 = 5%)
 * @param {Record<string, string>} [options.variableSources] - Source labels per variable
 * @param {Record<string, string>} [options.variableUOMs] - UOM labels per variable
 * @returns {FormulaResult}
 */
export function evaluateFormula(formulaDef, inputValues, catalogs, options) {
  const opts = options || {};
  const percentInputs = opts.percentInputs || {};
  const variableSources = opts.variableSources || {};
  const variableUOMs = opts.variableUOMs || {};

  // Build effective variable values — convert percents
  /** @type {Record<string, number>} */
  const effectiveVars = {};
  /** @type {Record<string, string>} */
  const variableLabels = {};

  for (const [name, raw] of Object.entries(inputValues)) {
    if (percentInputs[name]) {
      effectiveVars[name] = raw / 100;
      variableLabels[name] = fmt(raw) + '%';
    } else {
      effectiveVars[name] = raw;
      const uom = variableUOMs[name] || '';
      variableLabels[name] = formatNumber(raw, uom);
    }
  }

  const ctx = {
    variables: effectiveVars,
    variableLabels,
    variableSources,
    percentInputs,
    variableUOMs,
    catalogs: catalogs || {},
  };

  const tokens = tokenize(formulaDef.expression);
  const ast = parse(tokens);
  const result = evalNode(ast, ctx);

  // Build human-readable explanation
  const desc = formulaDef.human_description || formulaDef.name;
  const uom = formulaDef.unit_of_measure || '';
  const valueStr = formatNumber(result.value, uom);
  const explanation = `${desc} = ${result.explanation} = ${valueStr}`;

  return {
    value: result.value,
    explanation,
    unit_of_measure: formulaDef.unit_of_measure,
    source: formulaDef.classification === 'input' ? (formulaDef.source || 'user-entered') : 'calculated',
  };
}

// ============================================================
// Dependency Graph
// ============================================================

/**
 * Build a dependency graph from formula definitions.
 * Returns adjacency list: dependents[A] = [B, C] means A is needed by B and C.
 *
 * @param {FormulaDef[]} formulas
 * @returns {{ dependencies: Record<string, string[]>, dependents: Record<string, string[]> }}
 */
export function buildDependencyGraph(formulas) {
  /** @type {Record<string, string[]>} */
  const dependencies = {};
  /** @type {Record<string, string[]>} */
  const dependents = {};
  const formulaNames = new Set(formulas.map(f => f.name));

  for (const f of formulas) {
    dependencies[f.name] = [];
    if (!dependents[f.name]) dependents[f.name] = [];
  }

  for (const f of formulas) {
    if (f.classification === 'input') continue; // Inputs don't have expressions that reference other formulas
    const refs = extractVariables(f.expression);
    for (const ref of refs) {
      if (formulaNames.has(ref)) {
        dependencies[f.name].push(ref);
        if (!dependents[ref]) dependents[ref] = [];
        dependents[ref].push(f.name);
      }
    }
  }

  return { dependencies, dependents };
}

/**
 * Topological sort of formulas by their dependency order.
 * Returns formula names in evaluation-safe order (dependencies first).
 * Throws on cycles with a descriptive error.
 *
 * @param {FormulaDef[]} formulas
 * @returns {string[]}
 */
export function getEvaluationOrder(formulas) {
  const { dependencies } = buildDependencyGraph(formulas);
  const formulaNames = formulas.map(f => f.name);

  /** @type {string[]} */
  const order = [];
  /** @type {Set<string>} */
  const visited = new Set();
  /** @type {Set<string>} */
  const visiting = new Set();

  /**
   * @param {string} name
   */
  function visit(name) {
    if (visited.has(name)) return;
    if (visiting.has(name)) {
      // Find the cycle path for a descriptive error
      throw new Error(`Circular dependency detected involving formula '${name}'. Check that formulas do not reference each other in a loop.`);
    }
    visiting.add(name);
    const deps = dependencies[name] || [];
    for (const dep of deps) {
      visit(dep);
    }
    visiting.delete(name);
    visited.add(name);
    order.push(name);
  }

  for (const name of formulaNames) {
    visit(name);
  }

  return order;
}

// ============================================================
// Public API — evaluateAll
// ============================================================

/**
 * Evaluate all formulas in dependency order. Input formulas use their values
 * from inputValues (or default_value). Intermediate and output formulas are
 * computed from the expression.
 *
 * @param {FormulaDef[]} formulas - All formula definitions in the template
 * @param {Record<string, number>} inputValues - User-provided or takeoff-derived input values
 * @param {Record<string, Record<string, any>[]>} [catalogs] - Catalog data keyed by type
 * @param {Object} [options]
 * @param {Record<string, string>} [options.variableSources] - Source labels per variable
 * @returns {EvaluateAllResult}
 */
export function evaluateAll(formulas, inputValues, catalogs, options) {
  const opts = options || {};
  const evaluationOrder = getEvaluationOrder(formulas);
  const formulaMap = new Map(formulas.map(f => [f.name, f]));

  /** @type {Record<string, number>} */
  const values = {};
  /** @type {Record<string, string>} */
  const explanations = {};

  // Build percent and UOM maps
  /** @type {Record<string, boolean>} */
  const percentInputs = {};
  /** @type {Record<string, string>} */
  const variableUOMs = {};
  /** @type {Record<string, string>} */
  const variableSources = opts.variableSources || {};

  for (const f of formulas) {
    if (f.is_percent) percentInputs[f.name] = true;
    if (f.unit_of_measure) variableUOMs[f.name] = f.unit_of_measure;
  }

  for (const name of evaluationOrder) {
    const f = formulaMap.get(name);
    if (!f) continue;

    if (f.classification === 'input') {
      // Input formulas take their value from inputValues or default
      const val = (name in inputValues) ? inputValues[name] : (f.default_value !== undefined ? f.default_value : 0);
      values[name] = val;
      const source = variableSources[name] || f.source || 'user-entered';
      const uom = f.unit_of_measure || '';
      const displayVal = f.is_percent ? fmt(val) + '%' : formatNumber(val, uom);
      explanations[name] = `${f.human_description || name} = ${displayVal} (${source})`;
    } else {
      // Intermediate/output: evaluate the expression with all computed values so far
      const result = evaluateFormula(f, values, catalogs, {
        percentInputs,
        variableSources,
        variableUOMs,
      });
      values[name] = result.value;
      explanations[name] = result.explanation;
    }
  }

  return { values, explanations, evaluationOrder };
}

// ============================================================
// Public API — evaluateChanged (incremental evaluation)
// ============================================================

/**
 * Incrementally re-evaluate only the formulas affected by changed inputs.
 * Returns updated values and explanations for the changed formulas and their
 * downstream dependents.
 *
 * @param {FormulaDef[]} formulas - All formula definitions
 * @param {Record<string, number>} previousValues - Previously computed values for all formulas
 * @param {Record<string, number>} changedInputs - Only the inputs that changed (name → new value)
 * @param {Record<string, Record<string, any>[]>} [catalogs] - Catalog data
 * @param {Object} [options]
 * @param {Record<string, string>} [options.variableSources]
 * @returns {EvaluateAllResult} Only the changed formulas and their downstream dependents
 */
export function evaluateChanged(formulas, previousValues, changedInputs, catalogs, options) {
  const opts = options || {};
  const { dependents } = buildDependencyGraph(formulas);
  const evaluationOrder = getEvaluationOrder(formulas);
  const formulaMap = new Map(formulas.map(f => [f.name, f]));

  // Find all affected formulas: changed inputs + all their downstream dependents
  /** @type {Set<string>} */
  const affected = new Set();

  /**
   * @param {string} name
   */
  function markAffected(name) {
    if (affected.has(name)) return;
    affected.add(name);
    const downs = dependents[name] || [];
    for (const d of downs) {
      markAffected(d);
    }
  }

  for (const name of Object.keys(changedInputs)) {
    markAffected(name);
  }

  // Build percent and UOM maps
  /** @type {Record<string, boolean>} */
  const percentInputs = {};
  /** @type {Record<string, string>} */
  const variableUOMs = {};
  /** @type {Record<string, string>} */
  const variableSources = opts.variableSources || {};

  for (const f of formulas) {
    if (f.is_percent) percentInputs[f.name] = true;
    if (f.unit_of_measure) variableUOMs[f.name] = f.unit_of_measure;
  }

  // Start from previous values, override with changed inputs
  /** @type {Record<string, number>} */
  const values = { ...previousValues };
  /** @type {Record<string, string>} */
  const explanations = {};
  /** @type {string[]} */
  const reEvaluated = [];

  // Apply changed inputs
  for (const [name, val] of Object.entries(changedInputs)) {
    values[name] = val;
  }

  // Re-evaluate affected formulas in dependency order
  for (const name of evaluationOrder) {
    if (!affected.has(name)) continue;

    const f = formulaMap.get(name);
    if (!f) continue;

    if (f.classification === 'input') {
      const val = values[name];
      const source = variableSources[name] || f.source || 'user-entered';
      const uom = f.unit_of_measure || '';
      const displayVal = f.is_percent ? fmt(val) + '%' : formatNumber(val, uom);
      explanations[name] = `${f.human_description || name} = ${displayVal} (${source})`;
    } else {
      const result = evaluateFormula(f, values, catalogs, {
        percentInputs,
        variableSources,
        variableUOMs,
      });
      values[name] = result.value;
      explanations[name] = result.explanation;
    }

    reEvaluated.push(name);
  }

  return { values, explanations, evaluationOrder: reEvaluated };
}

// ============================================================
// Legacy API — evaluate (backward compatible)
// ============================================================

/**
 * Evaluate a simple expression string with named variables.
 * This is the legacy API preserved for backward compatibility.
 *
 * @param {string} expression - e.g. "CEIL(quantity * (1 + waste / 100))"
 * @param {Record<string, number>} [variables] - Named variable values
 * @returns {FormulaResult}
 */
export function evaluate(expression, variables) {
  const vars = variables || {};
  /** @type {FormulaDef} */
  const formulaDef = {
    name: 'result',
    expression,
    classification: 'output',
  };

  // Build variable sources
  /** @type {Record<string, string>} */
  const variableUOMs = {};

  const result = evaluateFormula(formulaDef, vars, undefined, { variableUOMs });
  return { value: result.value, explanation: result.explanation };
}
