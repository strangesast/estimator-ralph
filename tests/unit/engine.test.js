/**
 * Unit tests for engine.js — arithmetic operators and built-in functions.
 * US-005
 */

import { describe, it, expect } from 'vitest';
import { evaluate, evaluateFormula } from '../../src/engine.js';

// Helper: evaluate a simple expression with optional variables
function calc(expression, variables) {
  return evaluate(expression, variables).value;
}

describe('engine.js — arithmetic', () => {
  describe('addition', () => {
    it('adds two positive numbers', () => {
      expect(calc('3 + 5')).toBe(8);
    });
    it('adds a positive and negative number', () => {
      expect(calc('10 + (-3)')).toBe(7);
    });
    it('adds zero', () => {
      expect(calc('7 + 0')).toBe(7);
    });
    it('adds decimals', () => {
      expect(calc('1.5 + 2.3')).toBeCloseTo(3.8);
    });
  });

  describe('subtraction', () => {
    it('subtracts two positive numbers', () => {
      expect(calc('10 - 3')).toBe(7);
    });
    it('subtracts resulting in negative', () => {
      expect(calc('3 - 10')).toBe(-7);
    });
    it('subtracts zero', () => {
      expect(calc('5 - 0')).toBe(5);
    });
    it('subtracts decimals', () => {
      expect(calc('5.5 - 2.2')).toBeCloseTo(3.3);
    });
  });

  describe('multiplication', () => {
    it('multiplies two positive numbers', () => {
      expect(calc('4 * 6')).toBe(24);
    });
    it('multiplies by negative', () => {
      expect(calc('5 * (-3)')).toBe(-15);
    });
    it('multiplies by zero', () => {
      expect(calc('100 * 0')).toBe(0);
    });
    it('multiplies decimals', () => {
      expect(calc('2.5 * 4.0')).toBe(10);
    });
  });

  describe('division', () => {
    it('divides two positive numbers', () => {
      expect(calc('12 / 4')).toBe(3);
    });
    it('divides with negative result', () => {
      expect(calc('(-15) / 5')).toBe(-3);
    });
    it('divides decimals', () => {
      expect(calc('7.5 / 2.5')).toBe(3);
    });
    it('throws on division by zero', () => {
      expect(() => calc('10 / 0')).toThrow('Division by zero');
    });
  });

  describe('exponentiation (^)', () => {
    it('raises to integer power', () => {
      expect(calc('2 ^ 3')).toBe(8);
    });
    it('raises to fractional exponent (square root)', () => {
      expect(calc('9 ^ 0.5')).toBe(3);
    });
    it('raises to zero power', () => {
      expect(calc('5 ^ 0')).toBe(1);
    });
    it('raises to negative exponent', () => {
      expect(calc('2 ^ (-1)')).toBe(0.5);
    });
  });
});

describe('engine.js — built-in functions', () => {
  describe('CEIL', () => {
    it('CEIL(1.1) = 2', () => {
      expect(calc('CEIL(1.1)')).toBe(2);
    });
    it('CEIL(0) = 0', () => {
      expect(calc('CEIL(0)')).toBe(0);
    });
    it('CEIL(-1.5) = -1', () => {
      expect(calc('CEIL(-1.5)')).toBe(-1);
    });
    it('CEIL(1.0) = 1', () => {
      expect(calc('CEIL(1.0)')).toBe(1);
    });
  });

  describe('FLOOR', () => {
    it('FLOOR(1.9) = 1', () => {
      expect(calc('FLOOR(1.9)')).toBe(1);
    });
    it('FLOOR(0) = 0', () => {
      expect(calc('FLOOR(0)')).toBe(0);
    });
    it('FLOOR(-1.5) = -2', () => {
      expect(calc('FLOOR(-1.5)')).toBe(-2);
    });
  });

  describe('ROUND', () => {
    it('rounds to nearest integer', () => {
      expect(calc('ROUND(2.5)')).toBe(3);
      expect(calc('ROUND(2.4)')).toBe(2);
    });
    it('rounds to specified decimal places', () => {
      expect(calc('ROUND(3.14159, 2)')).toBeCloseTo(3.14);
      expect(calc('ROUND(3.14159, 4)')).toBeCloseTo(3.1416);
    });
    it('rounds with 0 decimal places', () => {
      expect(calc('ROUND(7.8, 0)')).toBe(8);
    });
  });

  describe('MIN and MAX', () => {
    it('MIN of two values', () => {
      expect(calc('MIN(3, 7)')).toBe(3);
    });
    it('MAX of two values', () => {
      expect(calc('MAX(3, 7)')).toBe(7);
    });
    it('MIN of multiple values', () => {
      expect(calc('MIN(10, 5, 3, 8)')).toBe(3);
    });
    it('MAX of multiple values', () => {
      expect(calc('MAX(10, 5, 3, 8)')).toBe(10);
    });
    it('MIN/MAX with negatives', () => {
      expect(calc('MIN(-5, 3)')).toBe(-5);
      expect(calc('MAX(-5, 3)')).toBe(3);
    });
  });

  describe('ABS', () => {
    it('ABS of positive', () => {
      expect(calc('ABS(5)')).toBe(5);
    });
    it('ABS of negative', () => {
      expect(calc('ABS(-5)')).toBe(5);
    });
    it('ABS of zero', () => {
      expect(calc('ABS(0)')).toBe(0);
    });
  });

  describe('IF', () => {
    it('IF(true condition, a, b) = a', () => {
      expect(calc('IF(1, 10, 20)')).toBe(10);
    });
    it('IF(false condition, a, b) = b', () => {
      expect(calc('IF(0, 10, 20)')).toBe(20);
    });
    it('IF with comparison: IF(a > b, a, b)', () => {
      expect(calc('IF(x > y, x, y)', { x: 5, y: 3 })).toBe(5);
      expect(calc('IF(x > y, x, y)', { x: 2, y: 8 })).toBe(8);
    });
    it('IF(0, a, b) = b (zero is falsy)', () => {
      expect(calc('IF(0, 100, 200)')).toBe(200);
    });
  });

  describe('SUM', () => {
    it('SUM of single value', () => {
      expect(calc('SUM(5)')).toBe(5);
    });
    it('SUM of multiple values', () => {
      expect(calc('SUM(1, 2, 3, 4, 5)')).toBe(15);
    });
    it('SUM with variables', () => {
      expect(calc('SUM(a, b, c)', { a: 10, b: 20, c: 30 })).toBe(60);
    });
  });
});

describe('engine.js — nested expressions', () => {
  it('evaluates CEIL(a * (1 + b / 100)) correctly', () => {
    const result = calc('CEIL(a * (1 + b / 100))', { a: 50, b: 10 });
    // 50 * (1 + 10/100) = 50 * 1.1 — JS floating point yields 55.00000000000001 → CEIL = 56
    expect(result).toBe(56);
  });

  it('evaluates CEIL(a * (1 + b / 100)) with non-integer result', () => {
    const result = calc('CEIL(a * (1 + b / 100))', { a: 33, b: 5 });
    // 33 * 1.05 = 34.65 → CEIL = 35
    expect(result).toBe(35);
  });

  it('evaluates complex nested math', () => {
    const result = calc('ROUND((a + b) * c / (d - 1), 2)', { a: 10, b: 5, c: 3, d: 4 });
    // (10 + 5) * 3 / (4 - 1) = 45 / 3 = 15
    expect(result).toBe(15);
  });
});

describe('engine.js — large numbers', () => {
  it('handles numbers > 1,000,000 without precision loss', () => {
    expect(calc('1000000 + 1')).toBe(1000001);
  });

  it('multiplies large numbers correctly', () => {
    expect(calc('a * b', { a: 1500000, b: 2 })).toBe(3000000);
  });

  it('precise arithmetic with large values', () => {
    const result = calc('a + b', { a: 5000000, b: 3000000 });
    expect(result).toBe(8000000);
  });
});

describe('engine.js — PERCENT handling via evaluateFormula', () => {
  it('percent input is divided by 100 in arithmetic', () => {
    /** @type {import('../../src/engine.js').FormulaDef} */
    const formulaDef = {
      name: 'WasteAmount',
      expression: 'Quantity * WastePercent',
      classification: 'output',
    };
    const result = evaluateFormula(
      formulaDef,
      { Quantity: 100, WastePercent: 5 },
      undefined,
      { percentInputs: { WastePercent: true } }
    );
    // 100 * (5/100) = 5
    expect(result.value).toBe(5);
  });

  it('explanation shows human-facing percent value', () => {
    const formulaDef = {
      name: 'WasteAmount',
      expression: 'Quantity * WastePercent',
      classification: 'output',
    };
    const result = evaluateFormula(
      formulaDef,
      { Quantity: 100, WastePercent: 5 },
      undefined,
      { percentInputs: { WastePercent: true } }
    );
    expect(result.explanation).toContain('5%');
  });
});
