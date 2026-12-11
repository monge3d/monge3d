// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Value } from "../engine/types";
import { MM_PER, fromUnits, storedFormula, withTypedUnit, type Units } from "../app/units";

// The formulas of the engine, evaluated here only to show a value beside a field while it is
// typed and to check its sign before asking the engine: the engine's own evaluation is what a
// feature is built with. Angles are in degrees, `^` binds tighter than a leading minus and groups
// to the right, as protocol/README.md says.

const DEG = Math.PI / 180;
const FUNCTIONS: Record<string, (...args: number[]) => number> = {
  sin: (a) => Math.sin(a * DEG),
  cos: (a) => Math.cos(a * DEG),
  tan: (a) => Math.tan(a * DEG),
  asin: (a) => Math.asin(a) / DEG,
  acos: (a) => Math.acos(a) / DEG,
  atan: (a) => Math.atan(a) / DEG,
  atan2: (a, b) => Math.atan2(a, b) / DEG,
  sqrt: Math.sqrt,
  abs: Math.abs,
  min: Math.min,
  max: Math.max,
  hypot: Math.hypot,
  ceiling: Math.ceil,
  floor: Math.floor,
  round: Math.round,
  exp: Math.exp,
  log: Math.log,
  log10: Math.log10,
  pi: () => Math.PI,
};

export const FUNCTION_NAMES = Object.keys(FUNCTIONS);

/** A plain decimal number as typed, the comma accepted as decimal separator; NaN otherwise. */
export function plainNumber(text: string): number {
  const trimmed = text.trim();
  return /^[+-]?(\d+([.,]\d*)?|[.,]\d+)$/.test(trimmed) ? Number(trimmed.replace(",", ".")) : NaN;
}

export type Evaluated = { value: number } | { error: string };

/** A value and the power of length it carries: 1 for a length in millimetres, 0 for a plain number. */
export type Quantity = { value: number; length: number };

/** The named values a formula reads: a bare number is a plain number. */
export type Values = Readonly<Record<string, number | Quantity>>;

export const quantityOf = (known: number | Quantity): Quantity => (typeof known === "number" ? { value: known, length: 0 } : known);

/** The value of an expression of the part as a formula reads it; the engine says its power of length. */
export const expressionValue = (expression: { value: number; unit: string; length?: number }): Quantity => ({ value: expression.value, length: expression.length ?? (expression.unit === "length" ? 1 : 0) });

const KEEPS_LENGTH = new Set(["abs", "min", "max", "hypot", "ceiling", "floor", "round"]);
const ROUNDS = new Set(["ceiling", "floor", "round"]);

/**
 * The value of a formula with the expressions of the part, or why it has none. The algebra is the
 * engine's: a unit in brackets makes a plain number a length, and inside `(...)[unit]` a plain
 * number that meets a quantity of length power p is read in that unit to the power p.
 */
export function evaluate(formula: string, expressions: Values): Evaluated {
  const tokens = formula.match(/\s*([A-Za-z][A-Za-z0-9_]*|\d+(?:\.\d*)?(?:[eE][+-]?\d+)?|\.\d+|\[[A-Za-z]+\]|[=!<>]=|[-+*/^(),<>])/gy);
  const text = formula.trim();
  if (text === "") return { error: "enter a value" };
  if (!tokens || tokens.join("").trim().length !== formula.trim().length) return { error: `"${text}" cannot be read as a formula` };
  const list = tokens.map((token) => token.trim());
  let at = 0;
  let scale = 1;
  const fail = (reason: string): never => {
    throw new Error(reason);
  };
  const unitScale = (token: string): number => MM_PER[token.slice(1, -1)] ?? fail(`"${token.slice(1, -1)}" is not a unit: mm, cm, m, in or ft`);
  const alike = (a: Quantity, b: Quantity): void => {
    const scaled = (unitless: Quantity, power: number): void => {
      unitless.value *= Math.pow(scale, power);
      unitless.length = power;
    };
    if (a.length === 0 && b.length !== 0) scaled(a, b.length);
    else if (b.length === 0 && a.length !== 0) scaled(b, a.length);
  };
  const withUnit = (value: Quantity): Quantity => {
    const unit = list[at];
    if (unit === undefined || !unit.startsWith("[")) return value;
    at++;
    const millimetres = unitScale(unit);
    return value.length === 0 ? { value: value.value * millimetres, length: 1 } : value;
  };
  // The unit after the parenthesis that closes the one just taken, or 0.
  const unitAfterParenthesis = (): number => {
    let depth = 1;
    for (let k = at; k < list.length; k++) {
      if (list[k] === "(") depth++;
      else if (list[k] === ")" && --depth === 0) return list[k + 1]?.startsWith("[") ? unitScale(list[k + 1]!) : 0;
    }
    return 0;
  };
  const call = (name: string, args: Quantity[]): Quantity => {
    const called = FUNCTIONS[name] ?? fail(`"${name}" is not a function`);
    if (args.length === 0 && name !== "pi") fail(`"${name}" takes an argument`);
    if (KEEPS_LENGTH.has(name)) {
      const power = args.find((argument) => argument.length !== 0)?.length ?? 0;
      for (const argument of args) {
        if (argument.length === 0 && power !== 0) {
          argument.value *= Math.pow(scale, power);
          argument.length = power;
        }
      }
      const length = args[0]?.length ?? 0;
      const unit = Math.pow(scale, length);
      return ROUNDS.has(name) ? { value: called(args[0]!.value / unit) * unit, length } : { value: called(...args.map((argument) => argument.value)), length };
    }
    if (name === "atan2" && args.length === 2) alike(args[0]!, args[1]!);
    const length = name === "sqrt" && (args[0]?.length ?? 1) % 2 === 0 ? args[0]!.length / 2 : 0;
    return { value: called(...args.map((argument) => argument.value)), length };
  };
  const primary = (): Quantity => {
    const token = list[at++];
    if (token === undefined) return fail(`"${text}" is incomplete`);
    if (token === "(") {
      const outer = scale;
      const unit = unitAfterParenthesis();
      if (unit !== 0) scale = unit;
      const inner = whole();
      scale = outer;
      if (list[at++] !== ")") fail(`"${text}" misses a closing parenthesis`);
      return withUnit(inner);
    }
    if (/^[\d.]/.test(token)) return withUnit({ value: Number(token), length: 0 });
    if (token === "if" || token === "else") return fail(`"${text}" cannot be read as a formula`);
    if (/^[A-Za-z]/.test(token)) {
      if (list[at] === "(") {
        at++;
        const args: Quantity[] = [];
        if (list[at] !== ")") {
          do args.push(whole());
          while (list[at] === "," && at++ >= 0);
        }
        if (list[at++] !== ")") fail(`"${text}" misses a closing parenthesis`);
        return withUnit(call(token, args));
      }
      const known = expressions[token];
      // A lone word is more likely a number mistyped than a name forgotten.
      if (known === undefined) return fail(text.trim() === token ? `"${token}" is neither a number nor an expression of the part` : `there is no expression named "${token}"`);
      return withUnit({ ...quantityOf(known) });
    }
    return fail(`"${text}" cannot be read as a formula`);
  };
  const power = (): Quantity => {
    const base = primary();
    if (list[at] !== "^") return base;
    at++;
    const exponent = unary();
    const whole = exponent.length === 0 && Number.isInteger(exponent.value);
    return { value: Math.pow(base.value, exponent.value), length: whole ? base.length * exponent.value : 0 };
  };
  const unary = (): Quantity => {
    if (list[at] === "-") {
      at++;
      const value = unary();
      return { value: -value.value, length: value.length };
    }
    if (list[at] === "+") return at++, unary();
    return power();
  };
  const product = (): Quantity => {
    let left = unary();
    while (list[at] === "*" || list[at] === "/") {
      const times = list[at++] === "*";
      const right = unary();
      left = times ? { value: left.value * right.value, length: left.length + right.length } : { value: left.value / right.value, length: left.length - right.length };
    }
    return left;
  };
  function sum(): Quantity {
    let left = product();
    while (list[at] === "+" || list[at] === "-") {
      const plus = list[at++] === "+";
      const right = product();
      alike(left, right);
      left = { value: plus ? left.value + right.value : left.value - right.value, length: left.length };
    }
    return left;
  }
  function comparison(): boolean {
    const left = sum();
    const op = list[at++];
    const right = sum();
    alike(left, right);
    const [a, b] = [left.value, right.value];
    if (op === "==") return a === b;
    if (op === "!=") return a !== b;
    if (op === "<=") return a <= b;
    if (op === ">=") return a >= b;
    if (op === "<") return a < b;
    return op === ">" ? a > b : fail(`"${text}": a condition compares two values with == != < <= > or >=`);
  }
  // `if (a > b) x else y`: both branches are read, the one taken kept.
  function whole(): Quantity {
    if (list[at] !== "if") return sum();
    at++;
    if (list[at++] !== "(") fail(`"${text}": the condition of an if is written in parentheses`);
    const holds = comparison();
    if (list[at++] !== ")") fail(`"${text}" misses a closing parenthesis`);
    const first = sum();
    if (list[at++] !== "else") fail(`"${text}": an if needs an else`);
    const second = whole();
    return holds ? first : second;
  }
  try {
    const { value } = whole();
    if (at < list.length) {
      const [number, unit] = [list[at - 1] ?? "", list[at] ?? ""];
      if (/^[\d.]/.test(number) && unit in MM_PER) fail(`"${text}" cannot be read as a formula: a unit is written in brackets after the number, ${number}[${unit}]`);
      fail(`"${text}" cannot be read as a formula`);
    }
    return Number.isFinite(value) ? { value } : { error: `"${text}" has no value` };
  } catch (error) {
    return { error: (error as Error).message };
  }
}

/** What a numeric field holds: the number typed, or the formula to store, with what it comes to. */
export type Entry = { stored: Value; value: number } | { error: string };

/**
 * Reads a numeric field. A plain number is stored as a number; anything else is a formula, stored
 * as typed and evaluated at every replay.
 */
export function readEntry(text: string, expressions: Values, length?: Units, typed?: Readonly<Record<string, number>>): Entry {
  const plain = plainNumber(text);
  if (Number.isFinite(plain)) {
    const mm = fromUnits(plain, length);
    return { stored: mm, value: mm };
  }
  if (text.trim() === "") return { error: "enter a value" };
  if (typed) {
    const amount = withTypedAmount(text, typed);
    if (amount !== null) return { stored: amount, value: amount };
  }
  if (length) {
    const typed = withTypedUnit(text);
    if (typed !== null) return { stored: typed, value: typed };
  }
  // "name=formula": until the dialog is confirmed and the expression created, the field is worth its formula.
  const named = namedEntry(text);
  if (named) return readEntry(named.formula, expressions, length);
  if (/^[\d.,+-]+$/.test(text.trim()) || /^\d+[A-Za-z]/.test(text.trim())) return { error: `"${text.trim()}" is not a number` };
  const stored = storedFormula(text, length);
  const evaluated = evaluate(stored, expressions);
  return "error" in evaluated ? evaluated : { stored, value: evaluated.value };
}

/** A number followed by one of the units of `typed`, as the factor to the field's unit: "1 kN" in a field in N; null otherwise. */
export function withTypedAmount(text: string, typed: Readonly<Record<string, number>>): number | null {
  const match = /^\s*([+-]?(?:\d+(?:[.,]\d*)?|[.,]\d+)(?:[eE][+-]?\d+)?)\s*(\S.*?)\s*$/.exec(text);
  const factor = match ? typed[match[2]!] : undefined;
  return factor === undefined ? null : Number(match![1]!.replace(",", ".")) * factor;
}

/** A stored number or formula as the text of a field. */
export function entryText(value: Value | undefined, fallback = ""): string {
  if (value === undefined) return fallback;
  return typeof value === "number" ? String(Math.round(value * 1e9) / 1e9) : value;
}

/** `name=formula` typed in a field: Monge3D creates or changes that expression and refers to it. */
export function namedEntry(text: string): { name: string; formula: string } | null {
  const match = /^\s*([A-Za-z][A-Za-z0-9_]*)\s*=\s*(.+)$/.exec(text);
  return match && !FUNCTION_NAMES.includes(match[1]!) ? { name: match[1]!, formula: match[2]!.trim() } : null;
}
