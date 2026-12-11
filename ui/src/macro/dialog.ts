// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { type Node as AcornNode, type Options, parse, parseExpressionAt } from "acorn";

import type { Units } from "../app/units";
import { readEntry } from "../commands/formula";
import type { EntityNames } from "../engine/types";
import type { JournalLanguage } from "./recorder";

export const FIELD_TYPES = ["number", "length", "angle", "select", "selection", "vector"] as const;
export type MacroFieldType = (typeof FIELD_TYPES)[number];
export type Vector = [number, number, number];

export interface MacroEntityRef {
  type: "face" | "edge" | "vertex";
  name: string;
  body?: string;
}

export interface MacroField {
  name: string;
  label: string;
  type: MacroFieldType;
  default?: number | string | Vector;
  options?: string[];
}

export interface MacroDialog {
  title: string;
  fields: MacroField[];
}

export type MacroValue = number | string | Vector | MacroEntityRef[];
export type MacroValues = Record<string, MacroValue>;

/** Where the block stands in the text, so that the run can put `params` in its place on the same lines. */
export type DialogRead = { dialog: MacroDialog; start: number; end: number } | { dialog: null } | { error: string; line: number | null };

const OPTIONS: Options = {
  ecmaVersion: "latest",
  sourceType: "script",
  allowReturnOutsideFunction: true,
  allowAwaitOutsideFunction: true,
  allowImportExportEverywhere: true,
  locations: true,
};

const NAME = /^[A-Za-z_$][A-Za-z0-9_$]*$/;
const RESERVED = new Set(["__proto__", "constructor", "prototype"]);
const LIMITS = { text: 80, fields: 30, options: 50, depth: 5 };

class Refused extends Error {
  constructor(
    message: string,
    readonly line: number | null,
  ) {
    super(message);
  }
}

type Literal = string | number | boolean | null | Literal[] | { [key: string]: Literal };

interface AnyNode extends AcornNode {
  [key: string]: unknown;
}

const PYTHON_NAMES = new Map<string, Literal>([["True", true], ["False", false], ["None", null]]);

/** The value of a literal written in the text, never run: anything but a plain literal is refused at its line. */
function literalOf(node: AnyNode, depth = 0, python = false): Literal {
  const line = node.loc?.start.line ?? null;
  const refuse = (): never => {
    throw new Refused("a dialog holds literal values only", line);
  };
  if (depth > LIMITS.depth) refuse();
  if (python && node.type === "Identifier" && PYTHON_NAMES.has(node.name as string)) return PYTHON_NAMES.get(node.name as string)!;
  if (node.type === "Literal") {
    if (node.regex !== undefined || node.bigint !== undefined) refuse();
    const value = node.value;
    if (value === null || typeof value === "string" || typeof value === "boolean" || (typeof value === "number" && Number.isFinite(value))) return value;
    return refuse();
  }
  if (node.type === "TemplateLiteral") {
    const quasis = node.quasis as { value: { cooked: string | null } }[];
    if ((node.expressions as unknown[]).length > 0 || quasis.length !== 1 || quasis[0]!.value.cooked === null) refuse();
    return quasis[0]!.value.cooked!;
  }
  if (node.type === "UnaryExpression" && node.operator === "-") {
    const value = literalOf(node.argument as AnyNode, depth + 1, python);
    return typeof value === "number" ? -value : refuse();
  }
  if (node.type === "ArrayExpression") return (node.elements as (AnyNode | null)[]).map((each) => (each === null || each.type === "SpreadElement" ? refuse() : literalOf(each, depth + 1, python)));
  if (node.type !== "ObjectExpression") return refuse();
  const object: { [key: string]: Literal } = {};
  for (const property of node.properties as AnyNode[]) {
    if (property.type !== "Property" || property.kind !== "init" || property.method || property.shorthand || property.computed) refuse();
    const key = property.key as AnyNode;
    const name = key.type === "Identifier" ? (key.name as string) : key.type === "Literal" && typeof key.value === "string" ? key.value : refuse();
    if (RESERVED.has(name) || Object.prototype.hasOwnProperty.call(object, name)) throw new Refused(`a dialog cannot use the key ${JSON.stringify(name)}`, key.loc?.start.line ?? line);
    object[name] = literalOf(property.value as AnyNode, depth + 1, python);
  }
  return object;
}

const isObject = (value: Literal | undefined): value is { [key: string]: Literal } => typeof value === "object" && value !== null && !Array.isArray(value);
const isText = (value: Literal | undefined): value is string => typeof value === "string" && value.trim() !== "" && value.length <= LIMITS.text;
const isVector = (value: Literal | undefined): value is Vector =>
  Array.isArray(value) && value.length === 3 && value.every((each) => typeof each === "number") && value.some((each) => each !== 0);

function onlyKeys(value: { [key: string]: Literal }, allowed: readonly string[], what: string): void {
  const extra = Object.keys(value).find((key) => !allowed.includes(key));
  if (extra !== undefined) throw new Error(`${what} has no ${extra}`);
}

function fieldOf(value: Literal, taken: Set<string>): MacroField {
  if (!isObject(value)) throw new Error("a field is an object");
  onlyKeys(value, ["name", "label", "type", "default", "options"], "a field");
  const { name, label, type, default: given, options } = value;
  if (typeof name !== "string" || !NAME.test(name) || RESERVED.has(name)) throw new Error("a field's name is an identifier");
  if (taken.has(name)) throw new Error(`the field ${name} is given twice`);
  taken.add(name);
  if (label !== undefined && !isText(label)) throw new Error(`the label of ${name} is a short text`);
  if (!FIELD_TYPES.includes(type as MacroFieldType)) throw new Error(`the type of ${name} is ${FIELD_TYPES.join(", ")}`);
  const field: MacroField = { name, label: (label as string | undefined) ?? name, type: type as MacroFieldType };
  if (type === "select") {
    if (!Array.isArray(options) || options.length === 0 || options.length > LIMITS.options || !options.every(isText) || new Set(options).size !== options.length) {
      throw new Error(`the options of ${name} are distinct short texts`);
    }
    field.options = [...(options as string[])];
    if (given !== undefined && !field.options.includes(given as string)) throw new Error(`the default of ${name} is one of its options`);
    if (given !== undefined) field.default = given as string;
    return field;
  }
  if (options !== undefined) throw new Error(`only a select field has options`);
  if (given === undefined) return field;
  if (type === "selection") throw new Error(`a selection field has no default`);
  if (type === "vector") {
    if (!isVector(given)) throw new Error(`the default of ${name} is three numbers, not all zero`);
    field.default = [given[0], given[1], given[2]];
  } else if (typeof given === "number") field.default = given;
  else throw new Error(`the default of ${name} is a number`);
  return field;
}

function dialogOf(value: Literal): MacroDialog {
  if (!isObject(value)) throw new Error("a dialog is an object");
  onlyKeys(value, ["title", "fields"], "a dialog");
  if (!isText(value.title)) throw new Error("a dialog's title is a short text");
  const fields = value.fields;
  if (!Array.isArray(fields) || fields.length === 0 || fields.length > LIMITS.fields) throw new Error(`a dialog has 1 to ${LIMITS.fields} fields`);
  const taken = new Set<string>();
  return { title: value.title, fields: fields.map((each) => fieldOf(each, taken)) };
}

/**
 * The dialog a journal declares as its first statement, `export const dialog = {...}`, read from its
 * syntax tree without running any of it. Text that does not parse has no dialog: the run names its error.
 */
export function readDialog(source: string, language: JournalLanguage = "javascript"): DialogRead {
  if (language === "python") return readPythonDialog(source);
  let program: AnyNode;
  try {
    program = parse(source, OPTIONS) as unknown as AnyNode;
  } catch {
    return { dialog: null };
  }
  const first = (program.body as AnyNode[])[0];
  const declaration = first?.type === "ExportNamedDeclaration" ? (first.declaration as AnyNode | null) : null;
  const declarators = declaration?.type === "VariableDeclaration" ? (declaration.declarations as AnyNode[]) : [];
  const id = declarators[0]?.id as AnyNode | undefined;
  if (!first || declaration?.kind !== "const" || declarators.length !== 1 || id?.type !== "Identifier" || id.name !== "dialog") return { dialog: null };
  const line = first.loc?.start.line ?? null;
  try {
    const init = declarators[0]!.init as AnyNode | null;
    if (!init) throw new Refused("a dialog is an object", line);
    return { dialog: dialogOf(literalOf(init)), start: first.start, end: first.end };
  } catch (error) {
    return { error: `dialog: ${error instanceof Error ? error.message : String(error)}`, line: error instanceof Refused ? error.line : line };
  }
}

/**
 * The text of a Python journal with its comments blanked, position for position, from `from`; and
 * where the bracket opened at `from` closes, read through strings of every quoting.
 */
function pythonBlock(source: string, from: number): { text: string; end: number } | null {
  const chars = [...source.slice(0, from)];
  let depth = 0;
  for (let i = from; i < source.length; i++) {
    const c = source[i] as string;
    if (c === "#") {
      for (; i < source.length && source[i] !== "\n"; i++) chars.push(" ");
      if (i < source.length) chars.push("\n");
      continue;
    }
    if (c === '"' || c === "'") {
      const quote = source.startsWith(c.repeat(3), i) ? c.repeat(3) : c;
      let j = i + quote.length;
      while (j < source.length && !source.startsWith(quote, j) && (quote.length === 3 || source[j] !== "\n")) j += source[j] === "\\" ? 2 : 1;
      if (j >= source.length) return null;
      chars.push(...source.slice(i, j + quote.length));
      i = j + quote.length - 1;
      continue;
    }
    chars.push(c);
    if (c === "{" || c === "[" || c === "(") depth++;
    else if ((c === "}" || c === "]" || c === ")") && --depth === 0) return { text: chars.join("") + source.slice(i + 1), end: i + 1 };
  }
  return null;
}

/**
 * A Python journal's dialog: its first statement `dialog = {...}`, a dict of the same literals,
 * `True`, `False` and `None` written as Python writes them. It is read from the text, never run.
 */
function readPythonDialog(source: string): DialogRead {
  const first = /^(?:[ \t]*(?:#[^\n]*)?\n)*/.exec(source)?.[0].length ?? 0;
  const head = /^dialog[ \t]*=[ \t]*\{/.exec(source.slice(first));
  if (!head) return { dialog: null };
  const open = first + head[0].length - 1;
  const line = source.slice(0, first).split("\n").length;
  const block = pythonBlock(source, open);
  if (!block) return { error: "dialog: the dict is not closed", line };
  try {
    const node = parseExpressionAt(block.text, open, OPTIONS) as unknown as AnyNode;
    if (node.end !== block.end) throw new Refused("a dialog holds literal values only", line);
    if (!/^[ \t]*(?:#[^\n]*)?(?:\n|$)/.test(source.slice(block.end))) throw new Refused("a dialog stands alone on its lines", line);
    return { dialog: dialogOf(literalOf(node, 0, true)), start: first, end: block.end };
  } catch (error) {
    const message = error instanceof SyntaxError ? "a dialog holds literal values only" : error instanceof Error ? error.message : String(error);
    return { error: `dialog: ${message}`, line: error instanceof Refused ? error.line : line };
  }
}

export function defaultValue(field: MacroField): MacroValue {
  if (field.type === "selection") return [];
  if (field.type === "select") return (field.default as string | undefined) ?? field.options![0]!;
  if (field.type === "vector") return [...((field.default as Vector | undefined) ?? [0, 0, 1])] as Vector;
  return (field.default as number | undefined) ?? 0;
}

export function defaultValues(dialog: MacroDialog): MacroValues {
  return Object.fromEntries(dialog.fields.map((field) => [field.name, defaultValue(field)]));
}

/** A value typed for a field, as a batch run's `name=value` gives it; a selection takes none. */
export function valueOfText(field: MacroField, text: string, units?: Units): MacroValue | { error: string } {
  if (field.type === "selection") return { error: `${field.name} is a selection, which a batch run has none of` };
  if (field.type === "select") return field.options!.includes(text) ? text : { error: `${field.name} is one of ${field.options!.join(", ")}` };
  if (field.type === "vector") {
    const parts = text.split(",").map((each) => readEntry(each.trim(), {}));
    const vector = parts.map((each) => ("value" in each ? each.value : Number.NaN));
    return vector.length === 3 && vector.every(Number.isFinite) && vector.some((each) => each !== 0) ? (vector as Vector) : { error: `${field.name} is three numbers, not all zero, as 0,0,1` };
  }
  const entry = readEntry(text.trim(), {}, field.type === "length" ? units : undefined);
  return "value" in entry && Number.isFinite(entry.value) ? entry.value : { error: `${field.name} is a number` };
}

/** The values of a run: the defaults, with those given by name; a name the dialog lacks is refused. */
export function valuesFromText(dialog: MacroDialog | null, given: Record<string, string>, units?: Units): { values: MacroValues } | { error: string } {
  const values = dialog ? defaultValues(dialog) : {};
  for (const [name, text] of Object.entries(given)) {
    const field = dialog?.fields.find((each) => each.name === name);
    if (!field) return { error: `the journal has no parameter ${name}` };
    const value = valueOfText(field, text, units);
    if (typeof value === "object" && !Array.isArray(value)) return { error: value.error };
    values[name] = value;
  }
  return { values };
}

/**
 * The text the worker runs: the dialog block replaced, on its own lines, by `params` frozen with the
 * values of the run, written as JSON so that nothing of a value is read as code.
 */
export function journalText(source: string, values: MacroValues, language: JournalLanguage = "javascript"): { text: string } | { error: string; line: number | null } {
  const read = readDialog(source, language);
  if ("error" in read) return read;
  if (!read.dialog) return { text: source };
  const lines = source.slice(read.start, read.end).split("\n").length - 1;
  // The values go in as JSON text inside a string literal, never as code; a JSON string is a Python one too.
  const params = language === "python" ? `params = __import__("json").loads(${JSON.stringify(JSON.stringify(values))})` : `const params = Object.freeze(${JSON.stringify(values)});`;
  return { text: `${source.slice(0, read.start)}${params}${"\n".repeat(lines)}${source.slice(read.end)}` };
}

/** The faces, edges and vertices of the part selected, by their persistent names; anything else selected is left out. */
export function selectionRefs(selection: readonly { kind: string; id: number }[], names: EntityNames): MacroEntityRef[] {
  const refs: MacroEntityRef[] = [];
  for (const { kind, id } of selection) {
    if (kind !== "face" && kind !== "edge" && kind !== "vertex") continue;
    const name = (kind === "face" ? names.faces : kind === "edge" ? names.edges : names.vertices)[id - 1];
    if (name === undefined) continue;
    const body =
      names.bodies.length > 1
        ? names.bodies.find((each) => {
            const [first, count] = kind === "face" ? [each.firstFace, each.faceCount] : kind === "edge" ? [each.firstEdge, each.edgeCount] : [each.firstVertex, each.vertexCount];
            return id >= first && id < first + count;
          })?.name
        : undefined;
    refs.push({ type: kind, name, ...(body !== undefined ? { body } : {}) });
  }
  return refs;
}
