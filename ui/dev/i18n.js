// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
// Lists the English text the interface shows and the messages the engine sends, to check them against the
// French catalogues. What it does not see: text built at run time from variables or template literals given
// to a label, and text of plain `.ts` modules other than the shown properties below, the row builders of
// `commands/model.ts` imported by name, option tables (`[["id", "Label"], ...]`), the tables named `*_FILTERS`,
// `*_CUES`, `*_RULES`, `*_SCOPES`, `*_PRIORITIES`, `*_LABELS`, `*_TITLES` and the methods `cue()`; what they hold must be put through
// `t` or `tm` where it is shown (the cue line does, `StatusBar`). A literal is followed through `a ? b : c`,
// `a ?? b`, `a || b` and `a && b`; one passed to any other function is not.
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import ts from "typescript";

const here = path.dirname(new URL(import.meta.url).pathname);
export const UI_SOURCES = path.resolve(here, "../src");
export const ENGINE_SOURCES = path.resolve(here, "../../engine/src");

/** The props each component passes through `t` or `tm` itself: a literal given to them is translated by the component. */
const TRANSLATING = {
  RibbonButton: ["label", "title", "text"],
  SplitButton: ["label", "title", "more"],
  Group: ["title"],
  Dialog: ["title", "subtitle"],
  Block: ["title"],
  SelectionStep: ["label"],
  Field: ["label"],
  Check: ["label", "title"],
  DialogButtons: ["okLabel"],
  Problem: ["text"],
  FieldError: ["text"],
  Labelled: ["label"],
  Text: ["label"],
  PixelsField: ["label"],
  ReadOnly: ["label"],
  Toggle: ["label"],
  Deviation: ["label"],
  Amount: ["label"],
  OrientationButton: ["label"],
};
/** Controls whose `label` only names them for automation (`aria-label`); the visible text is the `Field` around them. */
const NAMING_ONLY = new Set(["Choice", "NumberInput", "NumberText", "Toggles", "Triple", "LayerField", "Rename", "NameInput", "NumberField", "ComponentList"]);
/** Props that are shown; `aria-label` is left out on purpose: it names the control for automation (see the decision on languages). */
const SHOWN = new Set(["label", "title", "placeholder", "subtitle", "okLabel", "text", "summary", "heading"]);
const SHOWN_PROPERTIES = new Set(["label", "title", "heading", "header", "placeholder", "tooltip", "subtitle", "okLabel"]);
const MESSAGE_PROPERTIES = new Set(["status", "alert", "cue"]);
/** Constants that hold shown text in tables (`TYPE_FILTERS`, `MEASURE_CUES`...): every capitalised literal in them is a label, the lower-case ones being identifiers. */
const TABLES = /(?:FILTERS|CUES|RULES|SCOPES|PRIORITIES|LABELS|TITLES)$/;

/**
 * The row builders of `commands/model.ts` and the arguments of theirs that are shown, by position: a label goes
 * through `t` (`Field`, `Check`, `SelectionStep`), a cue through `tm` (the cue line), options through `Choice`.
 */
const BUILDERS = {
  number: { 1: "label" },
  choice: { 1: "label", 2: "options" },
  fixed: { 0: "label", 1: "label" },
  step: { 1: "label", 2: "message" },
  check: { 1: "label" },
  toggle: { 1: "label" },
  plane: { 1: "label", 2: "message" },
  booleanBlock: { 3: "options" },
  registerConstructor: { 2: "options" },
};

const words = (text) => /[A-Za-z]{2,}/.test(text.replace(/&\w+;/g, ""));

/** @param {string} directory @param {(name: string) => boolean} keep @returns {string[]} */
function walk(directory, keep) {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(directory, entry.name);
    return entry.isDirectory() ? walk(full, keep) : keep(entry.name) ? [full] : [];
  });
}

/** A template literal as a catalogue key: each `${...}` becomes `{}`. */
function templateKey(node) {
  if (ts.isNoSubstitutionTemplateLiteral(node) || ts.isStringLiteral(node)) return node.text;
  if (!ts.isTemplateExpression(node)) return null;
  return node.head.text + node.templateSpans.map((span) => `{}${span.literal.text}`).join("");
}

const literalOf = (node) => (node && (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) ? node.text : null);

const EITHER = new Set([ts.SyntaxKind.QuestionQuestionToken, ts.SyntaxKind.BarBarToken]);

/** The literals an expression may evaluate to: itself, or the branches of a choice between values. */
function literalsOf(node) {
  if (!node) return [];
  if (ts.isParenthesizedExpression(node) || ts.isAsExpression(node)) return literalsOf(node.expression);
  if (ts.isConditionalExpression(node)) return [...literalsOf(node.whenTrue), ...literalsOf(node.whenFalse)];
  if (ts.isBinaryExpression(node) && EITHER.has(node.operatorToken.kind)) return [...literalsOf(node.left), ...literalsOf(node.right)];
  if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken) return literalsOf(node.right);
  const text = literalOf(node);
  return text === null ? [] : [text];
}

/** An option table: pairs of an identifier and the label `Choice` shows for it. */
function optionLabels(node) {
  if (!node || !ts.isArrayLiteralExpression(node)) return null;
  const labels = [];
  for (const option of node.elements) {
    if (!ts.isArrayLiteralExpression(option) || option.elements.length !== 2) return null;
    const [id, label] = option.elements.map(literalOf);
    if (id === null || label === null || !/^[a-z0-9]?[\w.-]*$/.test(id)) return null;
    labels.push(label);
  }
  return labels;
}

/** The row builders a file imports from the command model, by local name. */
function importedBuilders(source) {
  const names = new Map();
  for (const statement of source.statements) {
    if (!ts.isImportDeclaration(statement) || !/(?:^|\/)model$/.test(statement.moduleSpecifier.text)) continue;
    const bindings = statement.importClause?.namedBindings;
    if (bindings && ts.isNamedImports(bindings)) for (const element of bindings.elements) {
      const imported = (element.propertyName ?? element.name).text;
      if (imported in BUILDERS) names.set(element.name.text, imported);
    }
  }
  if (source.fileName.endsWith(`commands${path.sep}model.ts`)) for (const name of Object.keys(BUILDERS)) names.set(name, name);
  return names;
}

/**
 * @typedef {{ file: string, text: string, kind: "label" | "message", translated: "component" | "call" | "data" | null }} Shown
 * `translated` says how the string reaches `t`/`tm`; null for text written straight into the markup.
 */

/** @param {string} file @returns {Shown[]} */
export function shownIn(file) {
  const source = ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true, file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const relative = path.relative(UI_SOURCES, file);
  /** @type {Shown[]} */
  const found = [];
  const add = (text, kind, translated) => {
    if (text !== null && words(text)) found.push({ file: relative, text: kind === "label" ? text.trim() : text, kind, translated });
  };
  const builders = importedBuilders(source);
  const addAll = (node, kind, translated) => {
    for (const text of literalsOf(node)) add(text, kind, translated);
  };
  const visit = (node) => {
    if (ts.isJsxText(node)) add(node.text.replace(/\s+/g, " "), "label", null);
    else if (ts.isJsxAttribute(node) && SHOWN.has(node.name.getText())) {
      const value = node.initializer && ts.isJsxExpression(node.initializer) ? node.initializer.expression : node.initializer;
      const element = node.parent.parent;
      const tag = element.tagName.getText();
      if (node.name.getText() === "label" && NAMING_ONLY.has(tag)) return;
      addAll(value, "label", TRANSLATING[tag]?.includes(node.name.getText()) ? "component" : null);
    } else if (ts.isJsxAttribute(node) && node.name.getText() === "options" && node.parent.parent.tagName.getText() === "Choice") {
      const value = node.initializer && ts.isJsxExpression(node.initializer) ? node.initializer.expression : null;
      if (value && ts.isArrayLiteralExpression(value)) for (const option of value.elements) if (ts.isArrayLiteralExpression(option)) add(literalOf(option.elements[1]), "label", "component");
    } else if (ts.isJsxExpression(node) && node.expression && (ts.isJsxElement(node.parent) || ts.isJsxFragment(node.parent))) addAll(node.expression, "label", null);
    else if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && (node.expression.text === "t" || node.expression.text === "tm")) {
      const kind = node.expression.text === "t" ? "label" : "message";
      if (kind === "label") addAll(node.arguments[0], kind, "call");
      else add(templateKey(node.arguments[0]), kind, "call");
      return;
    } else if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && builders.has(node.expression.text)) {
      for (const [at, kind] of Object.entries(BUILDERS[builders.get(node.expression.text)])) {
        const argument = node.arguments[Number(at)];
        if (kind === "options") for (const text of optionLabels(argument) ?? []) add(text, "label", "data");
        else if (kind === "message") add(argument ? templateKey(argument) : null, "message", "data");
        else addAll(argument, "label", "data");
      }
    } else if (ts.isArrayLiteralExpression(node) && node.elements.length > 1 && !ts.isArrayLiteralExpression(node.parent) && !(ts.isCallExpression(node.parent) && ts.isIdentifier(node.parent.expression) && builders.has(node.parent.expression.text)) && optionLabels(node)) {
      for (const text of optionLabels(node)) if (/^[A-Z]/.test(text)) add(text, "label", "data");
      return;
    } else if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && TABLES.test(node.name.text) && node.initializer) {
      const collect = (inner) => {
        if (ts.isStringLiteral(inner) || ts.isNoSubstitutionTemplateLiteral(inner)) {
          if (/^[A-Z]/.test(inner.text)) add(inner.text, node.name.text.endsWith("CUES") ? "message" : "label", "data");
        } else ts.forEachChild(inner, collect);
      };
      collect(node.initializer);
      return;
    } else if (ts.isMethodDeclaration(node) && ts.isIdentifier(node.name) && node.name.text === "cue" && node.body) {
      const collect = (inner) => {
        if (ts.isStringLiteral(inner) || ts.isNoSubstitutionTemplateLiteral(inner)) {
          if (/^[A-Z]\w* \S/.test(inner.text) && !ts.isCallExpression(inner.parent)) add(inner.text, "message", "data");
        } else ts.forEachChild(inner, collect);
      };
      collect(node.body);
      return;
    } else if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken && node.left.getText() === "cue") {
      add(templateKey(node.right), "message", "data");
    } else if (ts.isVariableDeclaration(node) && node.name.getText() === "cue" && node.initializer) {
      add(templateKey(node.initializer), "message", "data");
    } else if (ts.isPropertyAssignment(node) && ts.isIdentifier(node.name)) {
      if (SHOWN_PROPERTIES.has(node.name.text)) addAll(node.initializer, "label", "data");
      else if (node.name.text === "text" && ts.isObjectLiteralExpression(node.parent) && node.parent.properties.some((p) => p.name?.getText() === "row")) addAll(node.initializer, "label", "data");
      else if (MESSAGE_PROPERTIES.has(node.name.text)) add(templateKey(node.initializer), "message", "data");
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

/** @returns {Shown[]} */
export function shownInInterface() {
  return walk(UI_SOURCES, (name) => /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) && !name.endsWith(".d.ts"))
    // `llm/` writes for the language model, whose text stays English and is never shown.
    .filter((file) => !file.includes(`${path.sep}i18n${path.sep}`) && !file.includes(`${path.sep}llm${path.sep}`))
    .flatMap(shownIn);
}

/** The end of the expression that starts at `from`: the `)` or `;` that closes it, strings and nesting heeded. */
function expressionEnd(text, from, closer) {
  let depth = 0;
  for (let at = from; at < text.length; at++) {
    const char = text[at];
    if (char === '"') {
      for (at++; at < text.length && text[at] !== '"'; at++) if (text[at] === "\\") at++;
    } else if (char === "(" || char === "[" || char === "{") depth++;
    else if (char === ")" || char === "]" || char === "}") {
      if (depth === 0) return at;
      depth--;
    } else if (char === closer && depth === 0) return at;
  }
  return text.length;
}

/** The top-level `+` operands of a C++ expression. */
function operands(expression) {
  const parts = [];
  let depth = 0;
  let start = 0;
  for (let at = 0; at < expression.length; at++) {
    const char = expression[at];
    if (char === '"') {
      for (at++; at < expression.length && expression[at] !== '"'; at++) if (expression[at] === "\\") at++;
    } else if (char === "(" || char === "[" || char === "{") depth++;
    else if (char === ")" || char === "]" || char === "}") depth--;
    else if (char === "+" && depth === 0 && expression[at + 1] !== "+" && expression[at - 1] !== "+") {
      parts.push(expression.slice(start, at));
      start = at + 1;
    }
  }
  parts.push(expression.slice(start));
  return parts.map((part) => part.trim());
}

const unescape = (text) => text.replace(/\\(["\\n])/g, (_, char) => (char === "n" ? "\n" : char));

/** A string literal operand, adjacent literals joined; `std::string("...")` counts as one. */
function literalOperand(operand) {
  const bare = /^(?:std::string\s*[({]\s*)?((?:"(?:[^"\\]|\\.)*"\s*)+)(?:[)}])?$/s.exec(operand);
  if (!bare) return null;
  return [...bare[1].matchAll(/"((?:[^"\\]|\\.)*)"/g)].map((match) => unescape(match[1])).join("");
}

/** The key of a message built in C++: its literal parts, `{}` for every other operand. */
export function messageKey(expression) {
  let key = "";
  for (const operand of operands(expression)) {
    const literal = literalOperand(operand);
    if (literal !== null) key += literal;
    else if (!key.endsWith("{}")) key += "{}";
  }
  return key;
}

const THROWN = /throw\s+std::(?:runtime_error|invalid_argument)\s*\(/g;
const ASSIGNED = /\[\s*"(?:error|message|warning)"\s*\]\s*=(?!=)/g;

/** @returns {{ file: string, text: string }[]} the refusals and messages the engine sends, as catalogue keys */
export function engineMessages() {
  return walk(ENGINE_SOURCES, (name) => /\.(cpp|hpp)$/.test(name)).flatMap((file) => {
    const text = readFileSync(file, "utf8");
    const relative = path.relative(ENGINE_SOURCES, file);
    const found = [];
    for (const pattern of [THROWN, ASSIGNED]) {
      for (const match of text.matchAll(pattern)) {
        const from = match.index + match[0].length;
        const expression = text.slice(from, expressionEnd(text, from, pattern === THROWN ? ")" : ";"));
        const key = messageKey(expression);
        if (/[A-Za-z]{2,}\s+[A-Za-z]{2,}/.test(key.replaceAll("{}", " "))) found.push({ file: relative, text: key });
      }
    }
    return found;
  });
}
