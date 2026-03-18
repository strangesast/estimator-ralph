/**
 * Calculation engine for ExcelEstimates.
 *
 * Evaluates named formulas stored as data, producing explainable results.
 * Formulas are DATA — stored definitions, not hardcoded logic.
 */

/**
 * @typedef {Object} FormulaResult
 * @property {number} value - The computed numeric result
 * @property {string} explanation - Human-readable explanation of the calculation
 */

/**
 * Evaluate a simple expression string with named variables.
 * Supports: +, -, *, /, parentheses, and CEIL/FLOOR/ROUND functions.
 *
 * @param {string} expression - e.g. "CEIL(quantity * (1 + waste / 100))"
 * @param {Record<string, number>} variables - Named variable values
 * @returns {FormulaResult}
 */
export function evaluate(expression, variables = {}) {
  // Replace variable names with their values, longest-first to avoid partial replacement
  const varNames = Object.keys(variables).sort((a, b) => b.length - a.length);
  let substituted = expression;
  const parts = [];

  for (const name of varNames) {
    const val = variables[name];
    const regex = new RegExp(`\\b${escapeRegex(name)}\\b`, 'g');
    if (regex.test(substituted)) {
      parts.push(`${name} = ${val}`);
    }
    substituted = substituted.replace(regex, String(val));
  }

  // Replace known functions
  substituted = substituted.replace(/CEIL\(/gi, 'Math.ceil(');
  substituted = substituted.replace(/FLOOR\(/gi, 'Math.floor(');
  substituted = substituted.replace(/ROUND\(/gi, 'Math.round(');

  // Validate: only allow numbers, operators, parens, Math functions, dots, whitespace
  const safe = /^[\d\s+\-*/().,%a-zA-Z]+$/;
  if (!safe.test(substituted)) {
    throw new Error(`Invalid expression: ${expression}`);
  }

  let value;
  try {
    // eslint-disable-next-line no-new-func
    value = new Function(`"use strict"; return (${substituted});`)();
  } catch {
    throw new Error(`Failed to evaluate: ${expression}`);
  }

  if (typeof value !== 'number' || !isFinite(value)) {
    throw new Error(`Expression did not produce a finite number: ${expression}`);
  }

  const explanation = `${expression} (where ${parts.join(', ')}) = ${value}`;
  return { value, explanation };
}

/**
 * Escape special regex characters in a string.
 * @param {string} str
 * @returns {string}
 */
function escapeRegex(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
