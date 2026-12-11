// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { type Node as AcornNode, type Options, parse } from "acorn";

export const JOURNAL_SYNTAX: Options = {
  ecmaVersion: "latest",
  sourceType: "script",
  allowReturnOutsideFunction: true,
  allowAwaitOutsideFunction: true,
  // So that every form of module syntax parses into a node refused, and none into an error that could be misread.
  allowImportExportEverywhere: true,
  locations: true,
};

interface Statement extends AcornNode {
  body?: Statement | Statement[];
  consequent?: Statement | Statement[];
  alternate?: Statement | null;
  init?: AcornNode | null;
  left?: AcornNode;
  block?: Statement;
  handler?: { param: AcornNode | null; body: Statement } | null;
  finalizer?: Statement | null;
  cases?: { consequent: Statement[] }[];
  declarations?: { id: AcornNode }[];
  id?: { name: string } | null;
  kind?: string;
  expression?: AcornNode;
}

interface Pattern extends AcornNode {
  name?: string;
  properties?: { type: string; value?: Pattern; argument?: Pattern }[];
  elements?: (Pattern | null)[];
  argument?: Pattern;
  left?: Pattern;
}

function bound(pattern: Pattern | null | undefined, into: string[]): void {
  if (!pattern) return;
  if (pattern.type === "Identifier" && pattern.name) into.push(pattern.name);
  else if (pattern.type === "ObjectPattern") for (const property of pattern.properties ?? []) bound(property.type === "RestElement" ? property.argument : property.value, into);
  else if (pattern.type === "ArrayPattern") for (const element of pattern.elements ?? []) bound(element, into);
  else if (pattern.type === "RestElement") bound(pattern.argument, into);
  else if (pattern.type === "AssignmentPattern") bound(pattern.left, into);
}

/** The names a list of statements declares at its own level. */
function declared(statements: Statement[]): string[] {
  const names: string[] = [];
  for (const statement of statements) {
    if (statement.type === "VariableDeclaration") for (const each of statement.declarations ?? []) bound(each.id as Pattern, names);
    else if ((statement.type === "FunctionDeclaration" || statement.type === "ClassDeclaration") && statement.id) names.push(statement.id.name);
  }
  return names;
}

const readers = (names: string[]) => `[${names.map((name) => `[${JSON.stringify(name)}, () => ${name}]`).join(", ")}]`;
const unique = (names: string[]) => [...new Set(names)];

interface Insert {
  at: number;
  text: string;
}

const splice = (source: string, inserts: Insert[]): string => {
  let text = "";
  let at = 0;
  for (const insert of [...inserts].sort((a, b) => a.at - b.at)) {
    text += source.slice(at, insert.at) + insert.text;
    at = insert.at;
  }
  return text + source.slice(at);
};

interface FunctionNode extends AcornNode {
  async: boolean;
  expression?: boolean;
  params: Pattern[];
  body: Statement | AcornNode;
  id?: { name: string } | null;
}

const FUNCTIONS = new Set(["FunctionDeclaration", "FunctionExpression", "ArrowFunctionExpression"]);

/** How a statement waits for the host: awaiting the gate, holding the thread on shared memory, or not at all. */
type Gated = "step" | "hold" | false;

/**
 * The journal with `await __gate.step(line, readers)` before each statement, in blocks, loops and
 * async functions, a lone body wrapped in braces, an async arrow's expression led by the gate. A
 * function not async cannot await: with `hold` its statements get `__gate.hold(line, readers)`,
 * which blocks the worker's thread, otherwise it runs whole. Only fixed text, line numbers and names
 * the parser read are added, on the statements' lines; the result is parsed and checked again.
 */
export function instrumented(source: string, hold = false): string {
  const program = parse(source, JOURNAL_SYNTAX) as unknown as { body: Statement[] };
  const inserts: Insert[] = [];
  const gate = (node: AcornNode, names: string[], gated: Gated) => `${gated === "hold" ? "__gate.hold" : "await __gate.step"}(${node.loc?.start.line ?? 0}, ${readers(names)})`;
  const list = (statements: Statement[], outer: string[], gated: Gated) => {
    const names = unique([...outer, ...declared(statements)]);
    for (const statement of statements) {
      if (gated && statement.type !== "FunctionDeclaration" && statement.type !== "EmptyStatement") inserts.push({ at: statement.start, text: `${gate(statement, names, gated)}; ` });
      walk(statement, names, gated);
    }
  };
  const body = (statement: Statement | Statement[] | null | undefined, names: string[], gated: Gated) => {
    if (!statement || Array.isArray(statement)) return;
    if (statement.type === "BlockStatement") return list(statement.body as Statement[], names, gated);
    if (gated) inserts.push({ at: statement.start, text: `{ ${gate(statement, names, gated)}; ` });
    walk(statement, names, gated);
    if (gated) inserts.push({ at: statement.end, text: " }" });
  };
  const head = (node: AcornNode | null | undefined, names: string[]) => {
    const found = [...names];
    if (node?.type === "VariableDeclaration") for (const each of (node as Statement).declarations ?? []) bound(each.id as Pattern, found);
    return found;
  };
  const enter = (fn: FunctionNode, outer: string[]) => {
    const names = [...outer];
    if (fn.type === "FunctionExpression" && fn.id) names.push(fn.id.name);
    for (const param of fn.params) bound(param, names);
    for (const param of fn.params) walk(param as unknown as Statement, names, false);
    const stepped: Gated = fn.async ? "step" : hold ? "hold" : false;
    if (fn.body.type === "BlockStatement") return list((fn.body as Statement).body as Statement[], unique(names), stepped);
    if (stepped) inserts.push({ at: fn.body.start, text: `(${gate(fn.body, unique(names), stepped)}, ` });
    walk(fn.body as Statement, unique(names), false);
    if (stepped) inserts.push({ at: fn.body.end, text: ")" });
  };
  const children = (node: AcornNode, names: string[], gated: Gated, skip: readonly string[] = []) => {
    for (const [key, child] of Object.entries(node)) {
      if (key === "loc" || skip.includes(key) || typeof child !== "object" || child === null) continue;
      for (const each of Array.isArray(child) ? (child as unknown[]) : [child]) if (typeof each === "object" && each !== null && typeof (each as AcornNode).type === "string") walk(each as Statement, names, gated);
    }
  };
  const walk = (node: Statement, names: string[], gated: Gated): void => {
    if (FUNCTIONS.has(node.type)) return enter(node as unknown as FunctionNode, names);
    switch (node.type) {
      case "BlockStatement":
        return list(node.body as Statement[], names, gated);
      case "IfStatement":
        children(node, names, false, ["consequent", "alternate"]);
        body(node.consequent, names, gated);
        return body(node.alternate, names, gated);
      case "ForStatement": {
        const inside = head(node.init, names);
        children(node, inside, false, ["body"]);
        return body(node.body, inside, gated);
      }
      case "ForInStatement":
      case "ForOfStatement": {
        const inside = head(node.left, names);
        children(node, inside, false, ["body"]);
        return body(node.body, inside, gated);
      }
      case "WhileStatement":
      case "DoWhileStatement":
        children(node, names, false, ["body"]);
        return body(node.body, names, gated);
      case "LabeledStatement":
        // A labelled loop stays the label's own statement, or `continue label` would not find it.
        return walk(node.body as Statement, names, gated);
      case "TryStatement":
        if (node.block) list(node.block.body as Statement[], names, gated);
        if (node.handler) {
          const caught = [...names];
          bound(node.handler.param as Pattern | null, caught);
          list(node.handler.body.body as Statement[], caught, gated);
        }
        if (node.finalizer) list(node.finalizer.body as Statement[], names, gated);
        return;
      case "SwitchStatement": {
        const cases = node.cases ?? [];
        const shared = unique([...names, ...declared(cases.flatMap((each) => each.consequent))]);
        children(node, names, false, ["cases"]);
        for (const each of cases as unknown as (AcornNode & { test: AcornNode | null; consequent: Statement[] })[]) {
          if (each.test) walk(each.test as Statement, shared, false);
          list(each.consequent, shared, gated);
        }
        return;
      }
      default:
        return children(node, names, false);
    }
  };
  list(program.body, [], "step");
  return splice(source, inserts);
}

/**
 * A statement typed in the console: the values kept from the statements before are declared from
 * `__gate.locals` (unless it declares them again), the value of a last expression is given to
 * `__gate.value`, and every name it can see is kept by `__gate.keep` for the next statement.
 */
export function consoleText(source: string, known: readonly string[]): string {
  const program = parse(source, JOURNAL_SYNTAX) as unknown as { body: Statement[] };
  const own = declared(program.body);
  // The kept names come back from the worker, which may give any string: only plain names become text.
  const before = known.filter((name) => /^[A-Za-z_$][\w$]*$/.test(name) && name !== "__gate" && !own.includes(name));
  const inserts: Insert[] = [];
  if (before.length > 0) inserts.push({ at: 0, text: `let { ${before.join(", ")} } = __gate.locals; ` });
  const last = program.body[program.body.length - 1];
  if (last?.type === "ExpressionStatement" && last.expression) {
    inserts.push({ at: last.expression.start, text: "__gate.value(await (" });
    inserts.push({ at: last.expression.end, text: "))" });
  }
  inserts.push({ at: source.length, text: `\n__gate.keep(${readers(unique([...before, ...own]))});` });
  return splice(source, inserts);
}
