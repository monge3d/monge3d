// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import type { JournalLanguage } from "./recorder";

export interface ApiGlobal {
  name: string;
  signature: string;
  doc: string;
}

export interface ApiMethod extends ApiGlobal {
  params: string[];
  /** The named types its parameters mention, expanded in `JournalTypes.named`. */
  refs?: string[];
}

export interface ApiKey {
  name: string;
  type: string;
  doc: string;
  values: string[];
  optional?: boolean;
  /** The named types its type mentions, expanded in `JournalTypes.named`. */
  refs?: string[];
}

/** A type of the declarations: its forms (one per member of a union), the fields all its object forms share, or the feature whose parameters it is. */
export interface ApiNamed {
  doc: string;
  forms: string[];
  common: string[];
  feature?: string;
  refs: string[];
}

/** Read from `journal.d.ts` by the compiler when the page is built (`dev/journalTypes.js`). */
export interface JournalTypes {
  globals: ApiGlobal[];
  methods: ApiMethod[];
  features: Record<string, ApiKey[]>;
  named?: Record<string, ApiNamed>;
}

export interface Completion {
  label: string;
  insert: string;
  detail: string;
  doc: string;
}

export interface Completions {
  /** The text from `from` to the caret is replaced by the item's `insert`. */
  from: number;
  items: Completion[];
}

interface Frame {
  open: string;
  at: number;
  commas: number;
  firstComma: number;
  segment: number;
  keys: string[];
}

interface Scan {
  frames: Frame[];
  string: { at: number } | null;
  comment: boolean;
}

const IDENTIFIER = /^[A-Za-z_$][\w$]*$/;
const CALL = /\bpart\s*\.\s*([A-Za-z_$][\w$]*)\s*$/;

/**
 * The brackets left open before `end`, and whether `end` is in a string or a comment. Regular
 * expression literals are not told from a division, which only misleads completion after one.
 * Python's comments run from `#` and its strings may be tripled; `//` is a division there.
 */
function scan(text: string, python = false): Scan {
  const frames: Frame[] = [{ open: "", at: -1, commas: 0, firstComma: -1, segment: 0, keys: [] }];
  for (let i = 0; i < text.length; i++) {
    const c = text[i] as string;
    const comment = python ? c === "#" : c === "/" && (text[i + 1] === "/" || text[i + 1] === "*");
    if (comment) {
      const line = python || text[i + 1] === "/";
      const end = line ? text.indexOf("\n", i) : text.indexOf("*/", i + 2);
      if (end < 0) return { frames, string: null, comment: true };
      const top = frames[frames.length - 1] as Frame;
      const after = line ? end : end + 2;
      if (text.slice(top.segment, i).trim() === "") top.segment = after;
      i = after - 1;
      continue;
    }
    if (c === '"' || c === "'" || (c === "`" && !python)) {
      const quote = python && text.startsWith(c.repeat(3), i) ? c.repeat(3) : c;
      const multiline = c === "`" || quote.length === 3;
      let j = i + quote.length;
      while (j < text.length && !text.startsWith(quote, j) && (multiline || text[j] !== "\n")) j += text[j] === "\\" ? 2 : 1;
      if (j >= text.length) return { frames, string: { at: i + quote.length - 1 }, comment: false };
      i = j + quote.length - 1;
      continue;
    }
    const top = frames[frames.length - 1] as Frame;
    if (c === "(" || c === "[" || c === "{") frames.push({ open: c, at: i, commas: 0, firstComma: -1, segment: i + 1, keys: [] });
    else if (c === ")" || c === "]" || c === "}") {
      if (frames.length > 1) frames.pop();
    } else if (c === ",") {
      if (top.commas++ === 0) top.firstComma = i;
      top.segment = i + 1;
    } else if (c === ":" && top.open === "{") {
      const key = /^\s*(?:([A-Za-z_$][\w$]*)|"([^"]*)"|'([^']*)')\s*$/.exec(text.slice(top.segment, i));
      if (key) top.keys.push(key[1] ?? key[2] ?? key[3] ?? "");
    }
  }
  return { frames, string: null, comment: false };
}

const methodOf = (text: string, frame: Frame | undefined, types: JournalTypes): ApiMethod | null => {
  if (frame?.open !== "(") return null;
  const name = CALL.exec(text.slice(0, frame.at))?.[1];
  return types.methods.find((each) => each.name === name) ?? null;
};

/** The feature type of the parameters object `frame` is, when it is the second argument of `part.addFeature("type", ...)`. */
function featureOf(text: string, frames: Frame[], index: number, types: JournalTypes): ApiKey[] | null {
  const frame = frames[index];
  const call = frames[index - 1];
  if (frame?.open !== "{" || !call || methodOf(text, call, types)?.name !== "addFeature" || call.commas !== 1) return null;
  const type = /^\s*(["'`])([\w$]+)\1\s*$/.exec(text.slice(call.at + 1, call.firstComma))?.[2];
  return type === undefined ? null : (types.features[type] ?? null);
}

const matching = (items: Completion[], prefix: string): Completion[] => {
  const lower = prefix.toLowerCase();
  const found = items.filter((item) => item.label.toLowerCase().startsWith(lower));
  return found.length === 1 && found[0]?.label === prefix ? [] : found;
};

/** A Python journal has `print` built in and no `console`; its keys are strings. */
const globalsOf = (types: JournalTypes, language: JournalLanguage) => (language === "python" ? types.globals.filter((each) => each.name !== "console") : types.globals);

/** What may be typed at `caret`: methods after `part.`, feature types, parameter keys and their string values, the globals. */
export function complete(source: string, caret: number, types: JournalTypes, explicit = false, language: JournalLanguage = "javascript"): Completions | null {
  const text = source.slice(0, caret);
  const python = language === "python";
  const { frames, string, comment } = scan(text, python);
  if (comment) return null;
  const last = frames.length - 1;
  const top = frames[last] as Frame;
  if (string) {
    const prefix = text.slice(string.at + 1);
    if (!/^[\w$]*$/.test(prefix)) return null;
    const from = string.at + 1;
    if (methodOf(text, top, types)?.name === "addFeature" && top.commas === 0 && text.slice(top.segment, string.at).trim() === "") {
      const items = Object.keys(types.features).sort().map((name) => ({ label: name, insert: name, detail: "", doc: "" }));
      return { from, items: matching(items, prefix) };
    }
    const keys = featureOf(text, frames, last, types);
    if (python && keys && text.slice(top.segment, string.at).trim() === "") {
      const free = keys.filter((each) => !top.keys.includes(each.name));
      const quote = text[string.at] ?? '"';
      return { from, items: matching(free.map((each) => ({ label: each.name, insert: `${each.name}${quote}: `, detail: each.type, doc: each.doc })), prefix) };
    }
    const key = (python ? /^\s*["']([A-Za-z_$][\w$]*)["']\s*:\s*$/ : /^\s*([A-Za-z_$][\w$]*)\s*:\s*$/).exec(text.slice(top.segment, string.at))?.[1];
    const values = keys?.find((each) => each.name === key)?.values ?? [];
    if (values.length === 0) return null;
    return { from, items: matching(values.map((value) => ({ label: value, insert: value, detail: key ?? "", doc: "" })), prefix) };
  }
  const prefix = /[\w$]*$/.exec(text)?.[0] ?? "";
  const from = caret - prefix.length;
  const before = text.slice(0, from);
  if (/\bpart\s*\.\s*$/.test(before)) {
    return { from, items: matching(types.methods.map((method) => ({ label: method.name, insert: method.name, detail: method.signature, doc: method.doc })), prefix) };
  }
  if (/\.\s*$/.test(before) || /\d/.test(prefix[0] ?? "")) return null;
  const keys = featureOf(text, frames, last, types);
  if (keys && text.slice(top.segment, from).trim() === "") {
    const free = keys.filter((key) => !top.keys.includes(key.name));
    return { from, items: matching(free.map((key) => ({ label: key.name, insert: python ? `"${key.name}": ` : `${key.name}: `, detail: key.type, doc: key.doc })), prefix) };
  }
  if (prefix === "" && !explicit) return null;
  return { from, items: matching(globalsOf(types, language).map((each) => ({ label: each.name, insert: each.name, detail: each.signature, doc: each.doc })), prefix) };
}

/** The call to the API the caret is in the arguments of, and which argument. */
export function signatureAt(source: string, caret: number, types: JournalTypes, language: JournalLanguage = "javascript"): { method: ApiMethod; argument: number } | null {
  const text = source.slice(0, caret);
  const { frames, comment } = scan(text, language === "python");
  if (comment) return null;
  for (let index = frames.length - 1; index > 0; index--) {
    const frame = frames[index] as Frame;
    if (frame.open !== "(") continue;
    const method = methodOf(text, frame, types);
    return method ? { method, argument: frame.commas } : null;
  }
  return null;
}

/** What the word at `offset` is: a method of `part`, a global, or a key of a feature's parameters. */
export function hoverAt(source: string, offset: number, types: JournalTypes, language: JournalLanguage = "javascript"): { signature: string; doc: string } | null {
  let start = offset;
  let end = offset;
  while (start > 0 && /[\w$]/.test(source[start - 1] ?? "")) start--;
  while (end < source.length && /[\w$]/.test(source[end] ?? "")) end++;
  const word = source.slice(start, end);
  if (!IDENTIFIER.test(word)) return null;
  const python = language === "python";
  const { frames, string, comment } = scan(source.slice(0, start), python);
  if (comment) return null;
  if (string) {
    // A Python key is a string: `"radius": ...`.
    if (!python || !new RegExp(`^["']\\s*:`).test(source.slice(end))) return null;
    const key = featureOf(source.slice(0, string.at), frames, frames.length - 1, types)?.find((each) => each.name === word);
    return key ? { signature: `${key.name}: ${key.type}`, doc: key.doc } : null;
  }
  if (/\bpart\s*\.\s*$/.test(source.slice(0, start))) {
    const method = types.methods.find((each) => each.name === word);
    return method ? { signature: method.signature, doc: method.doc } : null;
  }
  if (/^\s*:/.test(source.slice(end))) {
    const key = featureOf(source.slice(0, start), frames, frames.length - 1, types)?.find((each) => each.name === word);
    if (key) return { signature: `${key.name}: ${key.type}`, doc: key.doc };
  }
  if (/\.\s*$/.test(source.slice(0, start))) return null;
  const global = globalsOf(types, language).find((each) => each.name === word);
  return global ? { signature: global.signature, doc: global.doc } : null;
}
