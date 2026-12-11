// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import type { JournalMethod } from "./api";

export type JournalLanguage = "javascript" | "python";

export const EXTENSIONS: Record<JournalLanguage, string> = { javascript: ".js", python: ".py" };

/** The language of a journal by its file's extension: `.py` is Python, anything else JavaScript. */
export const languageOf = (file: string): JournalLanguage => (/\.py$/i.test(file) ? "python" : "javascript");

const WIDTH = 100;
const IDENTIFIER = /^[A-Za-z_$][A-Za-z0-9_$]*$/;

// `__proto__: value`, quoted or not, would set the prototype of the literal instead of a key.
const keyOf = (key: string): string => (key === "__proto__" ? `["__proto__"]` : IDENTIFIER.test(key) ? key : JSON.stringify(key));

const PYTHON_NUMBERS = new Map([[Number.NaN, 'float("nan")'], [Infinity, 'float("inf")'], [-Infinity, '-float("inf")']]);

/** A JSON string is also a Python string literal: the escapes it writes are Python's too. */
function scalar(value: null | number | boolean, python: boolean): string {
  if (!python) return Number.isNaN(value) ? "NaN" : String(value);
  if (value === null) return "None";
  if (typeof value === "boolean") return value ? "True" : "False";
  return PYTHON_NUMBERS.get(value) ?? String(value);
}

/** A value as JavaScript source, or Python's: a short one on one line, a long one an element per line. */
export function literal(value: unknown, indent = "", python = false): string {
  if (value === null || typeof value === "number" || typeof value === "boolean") return scalar(value, python);
  if (typeof value === "string") return JSON.stringify(value);
  if (Array.isArray(value)) {
    const items = value.map((each) => literal(each === undefined ? null : each, `${indent}  `, python));
    const flat = `[${items.join(", ")}]`;
    return flat.length + indent.length <= WIDTH && !flat.includes("\n") ? flat : `[\n${items.map((each) => `${indent}  ${each},`).join("\n")}\n${indent}]`;
  }
  if (typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, each]) => each !== undefined)
      .map(([key, each]) => `${python ? JSON.stringify(key) : keyOf(key)}: ${literal(each, `${indent}  `, python)}`);
    if (entries.length === 0) return "{}";
    const flat = python ? `{${entries.join(", ")}}` : `{ ${entries.join(", ")} }`;
    return flat.length + indent.length <= WIDTH && !flat.includes("\n") ? flat : `{\n${entries.map((each) => `${indent}  ${each},`).join("\n")}\n${indent}}`;
  }
  return python ? "None" : "undefined";
}

/** One recorded command: a call to the API with its arguments. */
export function callLine(method: JournalMethod, args: readonly unknown[], language: JournalLanguage = "javascript"): string {
  let given = args.length;
  while (given > 0 && args[given - 1] === undefined) given--;
  const python = language === "python";
  return `await part.${method}(${args.slice(0, given).map((each) => literal(each, "", python)).join(", ")})${python ? "" : ";"}`;
}

type Listener = () => void;

/** Record: each command the user commits becomes a line, while it runs and no journal does. */
export class Recorder {
  private calls: [JournalMethod, unknown[]][] | null = null;
  private quiet = 0;
  private readonly listeners = new Set<Listener>();

  get recording(): boolean {
    return this.calls !== null;
  }

  start(): void {
    this.calls = [];
    this.changed();
  }

  /** The script recorded since `start`, in `language`, and recording ends. */
  stop(language: JournalLanguage = "javascript"): string {
    const calls = this.calls ?? [];
    this.calls = null;
    this.changed();
    return calls.length === 0 ? "" : `${calls.map(([method, args]) => callLine(method, args, language)).join("\n")}\n`;
  }

  record(method: JournalMethod, ...args: unknown[]): void {
    if (this.calls && this.quiet === 0) this.calls.push([method, structuredClone(args)]);
  }

  /** What a journal does while it runs is not recorded again. */
  async silently<T>(action: () => Promise<T>): Promise<T> {
    this.quiet++;
    try {
      return await action();
    } finally {
      this.quiet--;
    }
  }

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private changed(): void {
    for (const listener of this.listeners) listener();
  }
}

export const recorder = new Recorder();
