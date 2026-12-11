// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { type Node as AcornNode, parse, type Token, tokenizer, tokTypes } from "acorn";

import { consoleText, instrumented, JOURNAL_SYNTAX as OPTIONS } from "./instrument";


/** The global scope of the worker, as the bootstrap sees it. */
interface SandboxScope {
  postMessage(message: unknown): void;
  addEventListener(type: string, listener: (event: { data?: unknown; message?: string; lineno?: number; reason?: unknown; preventDefault?(): void }) => void): void;
  setTimeout(handler: unknown, ms?: number, ...args: unknown[]): unknown;
  setInterval(handler: unknown, ms?: number, ...args: unknown[]): unknown;
  [name: string]: unknown;
}

/**
 * Closes every way out of the worker's realm: the network, storage, other workers, and every way of
 * turning a string into code, which also keeps `import()` out once the text is parsed for it. It runs
 * self-contained from its own text (`toString`), before any text of a journal is read.
 */
export function sealScope(scope: SandboxScope): void {
  const later = scope.setTimeout.bind(scope);
  const every = scope.setInterval.bind(scope);
  const CLOSED = [
    "fetch", "XMLHttpRequest", "WebSocket", "WebSocketStream", "WebTransport", "EventSource", "importScripts", "indexedDB", "caches",
    "Worker", "SharedWorker", "BroadcastChannel", "navigator", "location", "postMessage", "close", "eval", "Function", "Request", "Response",
    "FileReader", "FileReaderSync", "RTCPeerConnection", "webkitRequestFileSystem", "requestFileSystem", "FontFace", "fonts", "Notification",
  ];
  for (const name of CLOSED) {
    for (let owner: object | null = scope; owner && owner !== Object.prototype; owner = Object.getPrototypeOf(owner)) {
      if (Object.prototype.hasOwnProperty.call(owner, name)) Reflect.deleteProperty(owner, name);
    }
    if (name in scope) Object.defineProperty(scope, name, { value: undefined, writable: false, configurable: false });
  }
  for (const made of [function () {}, async function () {}, function* () {
    yield;
  }, async function* () {
    yield;
  }]) Object.defineProperty(Object.getPrototypeOf(made), "constructor", { value: undefined, writable: false, configurable: false });
  const onlyFunctions = (start: (handler: unknown, ms?: number, ...args: unknown[]) => unknown) => (handler: unknown, ms?: number, ...args: unknown[]) => {
    if (typeof handler !== "function") throw new TypeError("a timer takes a function");
    return start(handler, ms, ...args);
  };
  scope.setTimeout = onlyFunctions(later);
  scope.setInterval = onlyFunctions(every);
}

/** The first lines of the worker, self-contained as `sealScope`, which it is given. */
export function sandboxMain(scope: SandboxScope, file: string, seal: (scope: SandboxScope) => void): void {
  const post = scope.postMessage.bind(scope);
  const listen = scope.addEventListener.bind(scope);
  const cloneOf = scope.structuredClone;
  const atomics = scope.Atomics as typeof Atomics | undefined;
  const clone = typeof cloneOf === "function" ? (value: unknown) => (cloneOf as (value: unknown) => unknown).call(scope, value) : (value: unknown) => JSON.parse(JSON.stringify(value)) as unknown;
  seal(scope);
  // Async callers are in a stack too: the frames of the journal in it tell how deep a step is.
  Reflect.set(Error, "stackTraceLimit", 200);

  let offset = 0;
  const journalLines = (error: unknown): number[] => {
    const stack = error instanceof Error ? String(error.stack ?? "") : "";
    const lines: number[] = [];
    for (const frame of stack.split("\n")) {
      if (!frame.includes(file)) continue;
      const found = /:(\d+):\d+\)?\s*$/.exec(frame);
      if (found && Number(found[1]) > offset) lines.push(Number(found[1]) - offset);
    }
    return lines;
  };
  const lineOf = (error: unknown): number | null => journalLines(error)[0] ?? null;
  const show = (value: unknown): string => {
    if (typeof value === "string") return value;
    try {
      return JSON.stringify(value) ?? String(value);
    } catch {
      return String(value);
    }
  };
  const describe = (error: unknown): string => (error instanceof Error ? (error.name === "Error" ? error.message : `${error.name}: ${error.message}`) : show(error));
  const fail = (error: unknown, line: number | null = lineOf(error)) => post({ failed: describe(error), line });
  const print = (...values: unknown[]) => post({ print: values.map(show).join(" ") });
  const console = Object.freeze({ log: print, info: print, warn: print, error: print });
  const pending = new Map<number, { resolve(value: unknown): void; reject(error: Error): void; site: Error }>();
  const gates = new Map<number, () => void>();
  let next = 1;
  let value: string | undefined;
  let kept: Record<string, unknown> | undefined;
  // A variable read before its declaration throws: it is left out.
  const read = (readers: unknown): [string, unknown][] => {
    const found: [string, unknown][] = [];
    for (const [name, get] of readers as [string, () => unknown][]) {
      try {
        found.push([name, get()]);
      } catch {
        continue;
      }
    }
    return found;
  };

  listen("error", (event) => {
    event.preventDefault?.();
    fail(new Error(event.message ?? "error"), typeof event.lineno === "number" && event.lineno > offset ? event.lineno - offset : null);
  });
  listen("unhandledrejection", (event) => {
    event.preventDefault?.();
    fail(event.reason);
  });
  listen("message", (event) => {
    const data = event.data as { start?: { methods: string[]; offset: number; locals?: Record<string, unknown>; signal?: unknown; settle?: unknown; globals?: unknown }; reply?: number; go?: number; value?: unknown; error?: string };
    if (typeof data.go === "number") {
      gates.get(data.go)?.();
      gates.delete(data.go);
      return;
    }
    if (data.start) {
      offset = data.start.offset;
      const part: Record<string, (...args: unknown[]) => unknown> = {};
      // Settling, a call answers a thenable that notes being awaited, since `await` does not look up a
      // native promise's own `then`; a call never awaited is waited for at the end of the run.
      const settle = data.start.settle === true;
      const unawaited = new Set<Promise<unknown>>();
      // Writable and configurable: a journal's own `const XY` shadows a global without a redeclaration error.
      const globals = data.start.globals;
      if (typeof globals === "object" && globals !== null) {
        for (const [name, each] of Object.entries(globals)) if (!(name in scope)) Object.defineProperty(scope, name, { value: each, writable: true, configurable: true });
      }
      // What a find answers iterates over its names when settling, as a model's journal expects of a list.
      const iterable = (found: unknown) => {
        const names = typeof found === "object" && found !== null ? (found as { names?: unknown }).names : undefined;
        if (Array.isArray(names)) Object.defineProperty(found, Symbol.iterator, { value: () => names[Symbol.iterator]() });
        return found;
      };
      for (const method of data.start.methods) {
        part[method] = (...args: unknown[]) => {
          // Made here, so that a refusal points at the line of the call.
          const site = new Error();
          const call = next++;
          const promise = new Promise((resolve, reject) => {
            pending.set(call, { resolve, reject, site });
            try {
              post({ call, method, args });
            } catch (error) {
              pending.delete(call);
              reject(error instanceof Error ? error : new Error(String(error)));
            }
          });
          if (!settle) return promise;
          const answer = method === "findFaces" || method === "findEdges" || method === "findBodies" ? promise.then(iterable) : promise;
          unawaited.add(answer);
          answer.then(undefined, () => undefined);
          const seen = () => void unawaited.delete(answer);
          return Object.freeze({
            then: (done?: (value: unknown) => unknown, failed?: (error: unknown) => unknown) => (seen(), answer.then(done, failed)),
            catch: (failed?: (error: unknown) => unknown) => (seen(), answer.then(undefined, failed)),
            finally: (after?: () => void) => (seen(), answer.finally(after)),
          });
        };
      }
      const settled = async () => {
        for (const outcome of await Promise.allSettled([...unawaited])) {
          if (outcome.status !== "rejected") continue;
          const error = outcome.reason as unknown;
          if (error instanceof Error) error.message = `${error.message} (this call was not awaited: await every part.* call)`;
          throw error;
        }
      };
      const body = scope.__journal;
      Reflect.deleteProperty(scope, "__journal");
      if (typeof body !== "function") return fail(new Error("the journal could not be read"), null);
      const signal = atomics && typeof SharedArrayBuffer === "function" && data.start.signal instanceof SharedArrayBuffer ? new Int32Array(data.start.signal) : null;
      // What the instrumented text calls: a step waits for the host's go, a hold blocks the thread until
      // the host sets the shared signal, the console keeps its values.
      const gate = Object.freeze({
        locals: Object.freeze({ ...(data.start.locals ?? {}) }),
        step: (line: number, readers: unknown) =>
          new Promise<void>((resolve) => {
            const id = next++;
            gates.set(id, resolve);
            post({ step: line, gate: id, depth: Math.max(1, journalLines(new Error()).length), locals: read(readers).map(([name, each]) => [name, show(each).slice(0, 200)]) });
          }),
        hold: (line: number, readers: unknown) => {
          if (!signal || !atomics) return;
          post({ step: line, gate: next++, held: true, depth: Math.max(1, journalLines(new Error()).length), locals: read(readers).map(([name, each]) => [name, show(each).slice(0, 200)]) });
          atomics.wait(signal, 0, 0);
          atomics.store(signal, 0, 0);
        },
        value: (given: unknown) => void (value = given === undefined ? undefined : show(given)),
        keep: (readers: unknown) => {
          kept = {};
          for (const [name, each] of read(readers)) {
            try {
              kept[name] = clone(each);
            } catch {
              continue;
            }
          }
        },
      });
      Promise.resolve()
        .then(() => (body as (part: unknown, print: unknown, console: unknown, gate: unknown) => unknown)(Object.freeze(part), print, console, gate))
        .then(settled)
        .then(() => post({ done: true, value, kept }), (error: unknown) => fail(error));
      return;
    }
    if (typeof data.reply !== "number") return;
    const waiting = pending.get(data.reply);
    if (!waiting) return;
    pending.delete(data.reply);
    if (typeof data.error === "string") {
      waiting.site.message = data.error;
      waiting.reject(waiting.site);
    } else waiting.resolve(data.value);
  });
}

/** The whole text of the worker, and how many of its lines come before the first line of the journal. */
export function workerText(source: string): { text: string; offset: number } {
  const prefix = `(${sandboxMain.toString()})(globalThis, typeof location === "object" && location ? String(location.href) : "journal.js", ${sealScope.toString()});\nglobalThis.__journal = async function (part, print, console, ${GATE}) {\n`;
  return { text: `${prefix}${source}\n};\n`, offset: prefix.split("\n").length - 1 };
}

const IMPORT_REFUSED = "import is not available in a journal";
const MODULE_SYNTAX = new Set(["ImportExpression", "ImportDeclaration", "ExportNamedDeclaration", "ExportDefaultDeclaration", "ExportAllDeclaration"]);
/** The fourth parameter of the journal's function, which only instrumented text names. */
const GATE = "__gate";

function firstRefused(program: AcornNode, gate: boolean): { node: AcornNode; message: string } | null {
  let first: { node: AcornNode; message: string } | null = null;
  const stack: unknown[] = [program];
  while (stack.length > 0) {
    const value = stack.pop();
    if (Array.isArray(value)) {
      stack.push(...(value as unknown[]));
      continue;
    }
    if (typeof value !== "object" || value === null) continue;
    const node = value as AcornNode & { meta?: { name?: string }; name?: string };
    const message = MODULE_SYNTAX.has(node.type) || (node.type === "MetaProperty" && node.meta?.name === "import") ? IMPORT_REFUSED : !gate && node.type === "Identifier" && node.name === GATE ? `${GATE} is reserved` : null;
    if (message && (first === null || node.start < first.node.start)) first = { node, message };
    for (const [key, child] of Object.entries(node)) if (key !== "loc" && typeof child === "object") stack.push(child);
  }
  return first;
}

/**
 * The journal is parsed alone as the body of a classic script before the run, as the worker will
 * read it: any form of `import` or `export` is refused at its line, and so is text that does not
 * parse, which also refuses a journal that closes its function early to run after the closing lines.
 * `gate` is set only for text instrumented here, which may name the gate.
 */
export function scriptRefusal(source: string, gate = false): { message: string; line: number | null } | null {
  try {
    const program = parse(source, OPTIONS);
    const found = firstRefused(program, gate);
    return found ? { message: found.message, line: found.node.loc?.start.line ?? null } : null;
  } catch (error) {
    const named = importKeywordLine(source);
    if (named !== null) return { message: IMPORT_REFUSED, line: named };
    const at = error instanceof SyntaxError ? (error as SyntaxError & { loc?: { line: number } }).loc : undefined;
    const message = error instanceof Error ? error.message.replace(/ \(\d+:\d+\)$/, "") : String(error);
    return { message: at ? `SyntaxError: ${message}` : message, line: at?.line ?? null };
  }
}

/**
 * The parser takes a statement's `import` followed by an HTML-like comment for a declaration and
 * then fails: text already refused is named by its first `import` keyword not used as a property name.
 */
function importKeywordLine(source: string): number | null {
  try {
    let before: Token | null = null;
    const tokens = [...tokenizer(source, OPTIONS)];
    for (const [index, token] of tokens.entries()) {
      const after = tokens[index + 1];
      const property = before !== null && (before.type === tokTypes.dot || before.type === tokTypes.questionDot);
      if (token.type === tokTypes._import && !property && after?.type !== tokTypes.colon) return token.loc?.start.line ?? null;
      before = token;
    }
  } catch {
    return null;
  }
  return null;
}

export interface WorkerLike {
  postMessage(message: unknown): void;
  terminate(): void;
  onmessage: ((event: { data: unknown }) => void) | null;
  onerror: ((event: { message: string; lineno?: number; preventDefault?(): void }) => void) | null;
}

export type RunOutcome =
  | { kind: "done"; value?: string; kept?: Record<string, unknown> }
  | { kind: "failed"; message: string; line: number | null }
  | { kind: "stopped" }
  | { kind: "timeLimit" }
  | { kind: "stepLimit" };

export function statusOf(outcome: RunOutcome): string {
  if (outcome.kind === "done") return "Journal ran";
  if (outcome.kind === "stopped") return "Journal stopped";
  if (outcome.kind === "timeLimit") return "Journal stopped: time limit";
  if (outcome.kind === "stepLimit") return "Journal stopped: step limit";
  return outcome.line === null ? `Journal failed: ${outcome.message}` : `Journal failed at line ${outcome.line}: ${outcome.message}`;
}

export interface RunLimits {
  /** Milliseconds the script may run between its calls to the API; the time the engine takes does not count. */
  time: number;
  /** Calls to the API in one run. */
  steps: number;
}

export const LIMITS: RunLimits = { time: 10_000, steps: 10_000 };

/** Milliseconds a worker may take to load its interpreter before its run; they are not the run's own time. */
export const BOOT_LIMIT = 120_000;

/** Characters kept of one line printed or of a failure. */
export const TEXT_LIMIT = 10_000;

export function browserWorker(text: string, type: "classic" | "module" = "classic"): WorkerLike {
  const url = URL.createObjectURL(new Blob([text], { type: "text/javascript" }));
  const worker = new Worker(url, { type });
  URL.revokeObjectURL(url);
  return worker as unknown as WorkerLike;
}

export interface ScriptRun {
  done: Promise<RunOutcome>;
  stop(): void;
}

export interface RunOptions {
  limits?: RunLimits;
  worker?: (text: string) => WorkerLike;
  /** Each statement waits before it runs until this answers, given its line, the variables it sees and how many calls of the journal deep it is. */
  step?: (line: number, locals: [string, string][], depth: number) => Promise<void>;
  /** A console statement: the values kept by the statements before it, and its own kept in the outcome. */
  locals?: Record<string, unknown>;
  /** Steps inside functions that are not async too, holding the worker's thread: shared memory needs a cross-origin isolated page. */
  hold?: boolean;
  /** Calls the journal did not await are waited for before it is done, and one refused fails it; finds answer what iterates over their names. */
  settle?: boolean;
  /** Globals the journal sees, cloned into the worker; its own declarations of the same names shadow them. JavaScript only. */
  globals?: Record<string, unknown>;
}

/** Shared memory, which holding a step in a function that is not async needs, exists only in a cross-origin isolated page. */
export const canHold = (): boolean => (globalThis as { crossOriginIsolated?: boolean }).crossOriginIsolated === true && typeof SharedArrayBuffer === "function";

/** The text the worker runs: the journal itself, or made from its syntax tree to step or to be a console statement. */
function bodyOf(source: string, options: RunOptions): { text: string } | { refused: { message: string; line: number | null } } {
  const refused = scriptRefusal(source);
  if (refused) return { refused };
  const text = options.locals ? consoleText(source, Object.keys(options.locals)) : options.step ? instrumented(source, options.hold === true) : source;
  if (text === source) return { text };
  const again = scriptRefusal(text, true);
  return again ? { refused: again } : { text };
}

/** Runs a journal in a worker; `call` carries out each call to the API, one at a time. */
export function runScript(source: string, methods: readonly string[], call: (method: unknown, args: unknown) => Promise<unknown>, print: (text: string) => void, options: RunOptions = {}): ScriptRun {
  let finish: (outcome: RunOutcome) => void = () => {};
  const done = new Promise<RunOutcome>((resolve) => (finish = resolve));
  const body = bodyOf(source, options);
  if ("refused" in body) {
    finish({ kind: "failed", ...body.refused });
    return { done, stop: () => {} };
  }
  const { text, offset } = workerText(body.text);
  const signal = options.step && options.hold ? new Int32Array(new SharedArrayBuffer(4)) : undefined;
  return drive((options.worker ?? browserWorker)(text), {
    methods, call, print, offset, limits: options.limits ?? LIMITS, step: options.step, keeps: options.locals !== undefined, locals: options.locals, finish, done,
    ...(signal ? { signal } : {}),
    extra: { ...(signal ? { signal: signal.buffer } : {}), ...(options.settle ? { settle: true } : {}), ...(options.globals ? { globals: options.globals } : {}) },
  });
}

export interface Drive {
  methods: readonly string[];
  call: (method: unknown, args: unknown) => Promise<unknown>;
  print: (text: string) => void;
  /** Lines of the worker's text before the journal's first. */
  offset: number;
  limits: RunLimits;
  step?: RunOptions["step"];
  /** The outcome carries the values the run kept. */
  keeps: boolean;
  /** The values kept by the console statements before. */
  locals?: Record<string, unknown>;
  /** More of the start message: the text of a journal the worker is not made from. */
  extra?: Record<string, unknown>;
  /** The worker says `ready` before its run starts, and its time with it. */
  boots?: boolean;
  /** Set and notified to let a held step go on. */
  signal?: Int32Array;
  /** The wheels of the Python packages a journal imports, which the worker cannot fetch. */
  packages?: (names: unknown) => Promise<{ file: string; bytes: ArrayBuffer }[]>;
  /** Given the worker when the run has ended by itself, done or failed: it is then not terminated. */
  keep?: (worker: WorkerLike) => void;
  finish: (outcome: RunOutcome) => void;
  done: Promise<RunOutcome>;
}

/** The host's side of a run: answers the worker's calls from the API, counts its time and steps, and ends it. */
export function drive(worker: WorkerLike, run: Drive): ScriptRun {
  const { limits, offset, print, call, finish, done } = run;
  const options = { step: run.step };
  let ended = false;
  let used = 0;
  let since = performance.now();
  let timer: ReturnType<typeof setTimeout> | undefined;
  // Calls not awaited by the journal are answered side by side, and a step may wait on the user:
  // its time stops at the first wait and starts again when none is left.
  const inFlight = new Set<Promise<unknown>>();
  let waits = 0;
  let steps = 0;
  let installing = 0;
  const hold = () => {
    if (waits++ > 0) return;
    clearTimeout(timer);
    used += performance.now() - since;
  };
  const release = () => {
    if (--waits > 0) return;
    since = performance.now();
    timer = setTimeout(() => end({ kind: "timeLimit" }), Math.max(0, limits.time - used));
  };
  const clip = (text: string) => (text.length > TEXT_LIMIT ? `${text.slice(0, TEXT_LIMIT)}...` : text);
  const end = (outcome: RunOutcome) => {
    if (ended) return;
    ended = true;
    clearTimeout(timer);
    worker.onmessage = null;
    worker.onerror = null;
    if (run.keep && (outcome.kind === "done" || outcome.kind === "failed")) run.keep(worker);
    else worker.terminate();
    // A request already sent finishes in the engine: the run ends after it, so that its step is counted.
    void Promise.allSettled([...inFlight]).then(() => finish(outcome));
  };
  const answer = (reply: unknown) => {
    if (!ended) worker.postMessage(reply);
  };
  worker.onerror = (event) => {
    event.preventDefault?.();
    end({ kind: "failed", message: event.message, line: typeof event.lineno === "number" && event.lineno > offset ? event.lineno - offset : null });
  };
  worker.onmessage = ({ data }) => {
    if (ended || typeof data !== "object" || data === null) return;
    const message = data as { call?: number; method?: unknown; args?: unknown; print?: unknown; done?: unknown; value?: unknown; kept?: unknown; failed?: unknown; line?: unknown; step?: unknown; gate?: unknown; held?: unknown; depth?: unknown; locals?: unknown; ready?: unknown; packages?: unknown; install?: unknown; installed?: unknown };
    if (message.ready === true && run.boots) return start();
    // Loading a package is not the journal's own time, as loading the interpreter is not.
    if (Number.isInteger(message.install) && run.packages) {
      installing++;
      hold();
      const files = run.packages(message.packages).catch(() => null);
      void files.then((given) => {
        try {
          answer({ wheels: message.install, files: given });
        } catch {
          answer({ wheels: message.install, files: null });
        }
      });
      return;
    }
    if (Number.isInteger(message.installed)) {
      if (installing > 0) {
        installing--;
        release();
      }
      return;
    }
    if (typeof message.print === "string") {
      // A flood of prints would hold the page as surely as a flood of calls.
      if (++steps > limits.steps) return end({ kind: "stepLimit" });
      return print(clip(message.print));
    }
    if (message.done === true) {
      const outcome: RunOutcome = { kind: "done" };
      if (typeof message.value === "string") outcome.value = clip(message.value);
      if (run.keeps && typeof message.kept === "object" && message.kept !== null && !Array.isArray(message.kept)) outcome.kept = message.kept as Record<string, unknown>;
      return end(outcome);
    }
    if (typeof message.failed === "string") return end({ kind: "failed", message: clip(message.failed), line: Number.isInteger(message.line) ? (message.line as number) : null });
    if (Number.isInteger(message.gate)) {
      if (++steps > limits.steps) return end({ kind: "stepLimit" });
      const line = Number.isInteger(message.step) ? (message.step as number) : 0;
      const locals = Array.isArray(message.locals) ? (message.locals as unknown[]).filter((pair): pair is [string, string] => Array.isArray(pair) && typeof pair[0] === "string" && typeof pair[1] === "string") : [];
      const depth = Number.isInteger(message.depth) ? (message.depth as number) : 1;
      hold();
      const signal = message.held === true ? run.signal : undefined;
      void (options.step?.(line, locals, depth) ?? Promise.resolve()).then(() => {
        if (ended) return;
        release();
        if (!signal) return answer({ go: message.gate });
        Atomics.store(signal, 0, 1);
        Atomics.notify(signal, 0);
      });
      return;
    }
    if (!Number.isInteger(message.call)) return;
    hold();
    if (++steps > limits.steps) return end({ kind: "stepLimit" });
    const answered = call(message.method, message.args).then(
      (value) => ({ reply: message.call, value }),
      (error: unknown) => ({ reply: message.call, error: error instanceof Error ? error.message : String(error) }),
    );
    inFlight.add(answered);
    void answered.then((reply) => {
      inFlight.delete(answered);
      if (ended) return;
      try {
        worker.postMessage(reply);
      } catch {
        worker.postMessage({ reply: message.call, error: "the answer cannot be given to a journal" });
      }
      release();
    });
  };
  const start = () => {
    clearTimeout(timer);
    worker.postMessage({ start: { ...run.extra, methods: [...run.methods], offset, locals: run.locals } });
    waits = 1;
    release();
  };
  if (run.boots) timer = setTimeout(() => end({ kind: "failed", message: "Python did not start", line: null }), BOOT_LIMIT);
  else start();
  return { done, stop: () => end({ kind: "stopped" }) };
}
