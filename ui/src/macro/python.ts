// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { browserWorker, drive, LIMITS, type RunLimits, type RunOptions, type RunOutcome, type ScriptRun, sealScope, type WorkerLike } from "./sandbox";

/** What the worker needs of the interpreter once it is loaded. */
interface Interpreter {
  setStdout(options: { batched: (line: string) => void }): void;
  setStderr(options: { batched: (line: string) => void }): void;
  runPython(code: string, options: { globals: unknown; filename: string }): unknown;
  globals: { get(name: string): unknown };
  _api: { install(bytes: Uint8Array, file: string, folder: string, metadata: Map<string, string>): Promise<void>; package_loader: { get_install_dir(target: string): string } };
}

type Boot = (config: Record<string, unknown>) => Promise<Interpreter>;

interface PythonScope {
  postMessage(message: unknown): void;
  addEventListener(type: string, listener: (event: { data?: unknown; reason?: unknown; message?: string; preventDefault?(): void }) => void): void;
  setTimeout(handler: unknown, ms?: number, ...args: unknown[]): unknown;
  setInterval(handler: unknown, ms?: number, ...args: unknown[]): unknown;
  [name: string]: unknown;
}

/** The file name the journal's frames carry, which its lines are read from. */
const FILE = "journal.py";

/**
 * The packages beyond the standard library a journal may import, by the name it imports, each the
 * wheel of the interpreter's own distribution served beside it (`dev/pyodideFiles.js`).
 */
export const PYTHON_PACKAGES: Readonly<Record<string, string>> = Object.freeze({ numpy: "numpy-2.4.6-cp314-cp314-pyemscripten_2026_0_wasm32.whl" });

/**
 * Run in the interpreter's own namespace before the worker says it is ready. `part` turns every call
 * into JSON text both ways, so no object of the page reaches the journal and no Python object leaves it.
 */
const PRELUDE = `
import ast, inspect, json, sys, types
from pyodide.code import eval_code_async, find_imports

class JournalError(Exception):
    pass

def _part(call, methods):
    def method(name):
        async def run(*args):
            given = json.dumps(args, allow_nan=False)
            try:
                answer = await call(name, given)
            except Exception as error:
                raise JournalError(getattr(error, "message", str(error))) from None
            return None if answer is None else json.loads(answer)
        run.__name__ = run.__qualname__ = name
        return run
    return types.SimpleNamespace(**{name: method(name) for name in json.loads(methods)})

def _line(error):
    if isinstance(error, SyntaxError) and error.filename == "${FILE}":
        return error.lineno
    line, tb = None, error.__traceback__
    while tb is not None:
        if tb.tb_frame.f_code.co_filename == "${FILE}":
            line = tb.tb_lineno
        tb = tb.tb_next
    return line

def _describe(error):
    if isinstance(error, JournalError):
        return str(error)
    if isinstance(error, SyntaxError):
        return f"SyntaxError: {error.msg}"
    text = str(error)
    return f"{type(error).__name__}: {text}" if text else type(error).__name__

_session = {"__name__": "__main__"}
_loaded = set()

async def _packages(source, shipped, need):
    wanted = sorted(name for name in find_imports(source) if name in shipped and name not in _loaded)
    if wanted:
        await need(json.dumps(wanted))
        _loaded.update(wanted)

def _reserved(tree):
    for node in ast.walk(tree):
        for field in ("id", "attr", "arg", "name", "asname"):
            if getattr(node, field, None) == "__gate":
                return node.lineno
    return None

def _gated(statement, how):
    if how == "hold":
        call = ast.Call(ast.Attribute(ast.Name("__gate", ast.Load()), "hold", ast.Load()), [ast.Constant(statement.lineno), ast.Call(ast.Name("locals", ast.Load()), [], [])], [])
    else:
        call = ast.Await(ast.Call(ast.Name("__gate", ast.Load()), [ast.Constant(statement.lineno), ast.Call(ast.Name("locals", ast.Load()), [], [])], []))
    for node in ast.walk(call):
        ast.copy_location(node, statement)
    return call

# A function that is not async cannot await the gate: with held, its statements hold the thread instead.
def _instrument(statements, how, held):
    out = []
    for statement in statements:
        if isinstance(statement, ast.AsyncFunctionDef):
            statement.body = _instrument(statement.body, "step", held)
        elif isinstance(statement, ast.FunctionDef):
            statement.body = _instrument(statement.body, "hold" if held else None, held)
        elif isinstance(statement, ast.ClassDef):
            statement.body = _instrument(statement.body, None, held)
        else:
            for field in ("body", "orelse", "finalbody"):
                if isinstance(getattr(statement, field, None), list):
                    setattr(statement, field, _instrument(getattr(statement, field), how, held))
            for each in getattr(statement, "handlers", []) + getattr(statement, "cases", []):
                each.body = _instrument(each.body, how, held)
        if how and not (isinstance(statement, ast.ImportFrom) and statement.module == "__future__"):
            out.append(ast.copy_location(ast.Expr(_gated(statement, how)), statement))
        out.append(statement)
    return out

# A lambda's body becomes (__gate.hold(line, locals()), body)[1], on the lambda's line.
def _hold_lambdas(tree):
    for node in ast.walk(tree):
        if isinstance(node, ast.Lambda):
            pair = ast.Tuple([_gated(node, "hold"), node.body], ast.Load())
            node.body = ast.copy_location(ast.Subscript(ast.copy_location(pair, node), ast.Constant(1), ast.Load()), node)
            ast.fix_missing_locations(node)

def _show(value):
    try:
        return repr(value)[:200]
    except BaseException:
        return "?"

def _gate(space, step, hold):
    def where(seen):
        sys.stdout.flush()
        sys.stderr.flush()
        frame, depth = sys._getframe(2), 0
        while frame is not None:
            depth += frame.f_code.co_filename == "${FILE}"
            frame = frame.f_back
        names = {**space, **seen}
        shown = [[name, _show(value)] for name, value in names.items() if not name.startswith("__") and name != "part"]
        return max(1, depth), json.dumps(shown)
    async def gate(line, seen):
        await step(line, *where(seen))
    def held(line, seen):
        if hold is not None:
            hold(line, *where(seen))
    gate.hold = held
    return gate

async def _stepped(source, space, step, hold):
    tree = ast.parse(source, filename="${FILE}")
    line = _reserved(tree)
    if line is not None:
        return {"failed": "__gate is reserved", "line": line}
    tree.body = _instrument(tree.body, "step", hold is not None)
    if hold is not None:
        _hold_lambdas(tree)
    code = compile(tree, "${FILE}", "exec", flags=ast.PyCF_ALLOW_TOP_LEVEL_AWAIT, dont_inherit=True)
    space["__gate"] = _gate(space, step, hold)
    made = eval(code, space)
    if inspect.iscoroutine(made):
        await made
    return None

async def _journal_run(source, call, methods, echo, session, shipped, need, step, hold):
    space = _session if session else {"__name__": "__main__"}
    if "part" not in space or not session:
        space["part"] = _part(call, methods)
    try:
        await _packages(source, json.loads(shipped), need)
        if step is not None:
            refused = await _stepped(source, space, step, hold)
            return json.dumps(refused or {"value": None})
        value = await eval_code_async(source, space, filename="${FILE}", return_mode="last_expr" if echo else "none", dedent=False)
    except BaseException as error:
        return json.dumps({"failed": _describe(error)[:10000], "line": _line(error)})
    finally:
        sys.stdout.flush()
        sys.stderr.flush()
    return json.dumps({"value": None if value is None else repr(value)[:10000]})
`;

/**
 * The worker of a Python journal. It loads the interpreter from the page's origin, then closes the
 * realm as a JavaScript journal's worker does, and only then reads a journal: what it runs never
 * loads anything. `import js` gives an empty object instead of the worker's scope. Self-contained,
 * run from its own text (`toString`).
 */
export async function pythonMain(scope: PythonScope, indexURL: string, seal: (scope: PythonScope) => void, boot: Boot, prelude: string): Promise<void> {
  const post = scope.postMessage.bind(scope);
  const listen = scope.addEventListener.bind(scope);
  const parse = JSON.parse;
  const text = JSON.stringify;
  const fail = (error: unknown) => post({ failed: error instanceof Error ? error.message : String(error), line: null });
  const functions = Function.prototype;
  const atomics = scope.Atomics as typeof Atomics | undefined;
  const Shared = scope.SharedArrayBuffer as typeof SharedArrayBuffer | undefined;
  let python: Interpreter;
  try {
    python = await boot({ indexURL, jsglobals: Object.freeze({}), stdin: () => null, packages: [] });
  } catch (error) {
    seal(scope);
    return fail(`Python cannot start: ${error instanceof Error ? error.message : String(error)}`);
  }
  seal(scope);
  // The interpreter's glue reads the global `Function` to call a JavaScript function and to test
  // `instanceof Function`: a stand-in that keeps those and compiles nothing replaces the one sealed.
  if (!("Function" in scope)) {
    const standIn = Object.defineProperty(function () {
      throw new TypeError("Function is not available in a journal");
    }, "prototype", { value: functions, writable: false });
    Object.defineProperty(scope, "Function", { value: Object.freeze(standIn), writable: false, configurable: false });
  }
  let printing: (line: string) => void = () => {};
  python.setStdout({ batched: (line) => printing(line) });
  python.setStderr({ batched: (line) => printing(line) });
  const space = (python.globals.get("dict") as () => { get(name: string): unknown })();
  python.runPython(prelude, { globals: space, filename: "<monge3d>" });
  const run = space.get("_journal_run") as (source: string, call: unknown, methods: string, echo: boolean, session: boolean, shipped: string, need: unknown, step: unknown, hold: unknown) => Promise<string>;
  const pending = new Map<number, { resolve(value: unknown): void; reject(error: Error): void }>();
  const gates = new Map<number, () => void>();
  const wheels = new Map<number, (files: unknown) => void>();
  let next = 1;
  const step = (line: number, depth: number, shown: string) =>
    new Promise<void>((resolve) => {
      const id = next++;
      gates.set(id, resolve);
      post({ step: line, gate: id, depth, locals: parse(shown) as unknown });
    });
  // Blocks the thread until the host sets the shared word: a function that is not async cannot await.
  const holding = (signal: Int32Array) => (line: number, depth: number, shown: string) => {
    if (!atomics) return;
    post({ step: line, gate: next++, held: true, depth, locals: parse(shown) as unknown });
    atomics.wait(signal, 0, 0);
    atomics.store(signal, 0, 0);
  };
  // The worker fetches nothing: the host sends the wheels of the packages imported, as data.
  const install = async (files: unknown) => {
    const folder = python._api.package_loader.get_install_dir("site");
    for (const each of Array.isArray(files) ? (files as { file?: unknown; bytes?: unknown }[]) : []) {
      if (typeof each.file !== "string" || !(each.bytes instanceof ArrayBuffer)) continue;
      await python._api.install(new Uint8Array(each.bytes), each.file, folder, new Map([["INSTALLER", "pyodide.loadPackage"]]));
    }
  };
  const need = (names: string) =>
    new Promise<void>((resolve, reject) => {
      const id = next++;
      wheels.set(id, (files) => {
        const installed = files === null ? Promise.reject(new Error("the package could not be loaded")) : install(files);
        void installed.finally(() => post({ installed: id })).then(resolve, reject);
      });
      post({ packages: parse(names) as unknown, install: id });
    });
  const call = (method: string, args: string) =>
    new Promise((resolve, reject) => {
      const id = next++;
      pending.set(id, { resolve, reject });
      post({ call: id, method, args: parse(args) as unknown });
    });
  listen("unhandledrejection", (event) => {
    event.preventDefault?.();
    fail(event.reason);
  });
  listen("message", (event) => {
    const data = event.data as { start?: { methods: string[]; source?: unknown; echo?: unknown; session?: unknown; stepped?: unknown; shipped?: unknown; signal?: unknown }; reply?: number; value?: unknown; error?: string; go?: number; wheels?: number; files?: unknown };
    if (typeof data.go === "number") {
      gates.get(data.go)?.();
      gates.delete(data.go);
      return;
    }
    if (typeof data.wheels === "number") {
      wheels.get(data.wheels)?.(data.files ?? null);
      wheels.delete(data.wheels);
      return;
    }
    if (data.start) {
      const { methods, source, echo, session, stepped, shipped, signal } = data.start;
      const hold = stepped === true && atomics && Shared && signal instanceof Shared ? holding(new Int32Array(signal)) : undefined;
      if (typeof source !== "string") return fail("the journal could not be read");
      printing = (line) => post({ print: line });
      void run(source, call, text(methods), echo === true, session === true, text(Array.isArray(shipped) ? shipped : []), need, stepped === true ? step : undefined, hold).then((answer) => {
        const result = parse(answer) as { failed?: string; line?: number | null; value?: string | null };
        post(typeof result.failed === "string" ? { failed: result.failed, line: result.line ?? null } : { done: true, ...(typeof result.value === "string" ? { value: result.value } : {}) });
      }, fail);
      return;
    }
    if (typeof data.reply !== "number") return;
    const waiting = pending.get(data.reply);
    if (!waiting) return;
    pending.delete(data.reply);
    if (typeof data.error === "string") waiting.reject(new Error(data.error));
    else waiting.resolve(data.value === undefined ? undefined : text(data.value));
  });
  post({ ready: true });
}

/** Where the interpreter's files are served, beside the page (`dev/pyodideFiles.js`). */
export function pythonIndexURL(): string {
  return new URL(`${import.meta.env.BASE_URL}pyodide/`, globalThis.location.href).href;
}

export function pythonWorkerText(indexURL: string): string {
  const boot = `async (config) => (await import(config.indexURL + "pyodide.mjs")).loadPyodide(config)`;
  return `(${pythonMain.toString()})(globalThis, ${JSON.stringify(indexURL)}, ${sealScope.toString()}, ${boot}, ${JSON.stringify(PRELUDE)});\n`;
}

export const pythonPrelude = (): string => PRELUDE;

/** A console's worker, kept from one statement to the next with the names they declared. */
export class PythonSession {
  worker: WorkerLike | null = null;

  close(): void {
    this.worker?.terminate();
    this.worker = null;
  }
}

/** Wheels fetched once per page, by file name. */
const fetched = new Map<string, Promise<ArrayBuffer>>();

/** The host's side of an import: the wheels of the shipped packages named, from the page's own origin. */
export function servedPackages(indexURL: string): (names: unknown) => Promise<{ file: string; bytes: ArrayBuffer }[]> {
  return (names) =>
    Promise.all(
      (Array.isArray(names) ? names : [])
        .filter((name): name is string => typeof name === "string" && Object.hasOwn(PYTHON_PACKAGES, name))
        .map(async (name) => {
          const file = PYTHON_PACKAGES[name] ?? "";
          let bytes = fetched.get(file);
          if (!bytes) {
            bytes = fetch(new URL(file, indexURL)).then((response) => (response.ok ? response.arrayBuffer() : Promise.reject(new Error(`${name} cannot be loaded`))));
            fetched.set(file, bytes);
            void bytes.catch(() => fetched.delete(file));
          }
          return { file, bytes: (await bytes).slice(0) };
        }),
    );
}

export interface PythonOptions {
  limits?: RunLimits;
  /** Each statement waits before it runs until this answers, as a stepped JavaScript journal's. */
  step?: RunOptions["step"];
  /** Steps inside functions that are not async too, holding the worker's thread on shared memory. */
  hold?: boolean;
  /** The wheels of the packages a journal imports; by default fetched from beside the interpreter. */
  packages?: (names: unknown) => Promise<{ file: string; bytes: ArrayBuffer }[]>;
  worker?: (text: string) => WorkerLike;
  /** A console statement: run in the session's worker, its last expression's value in the outcome. */
  session?: PythonSession;
  indexURL?: string;
}

/** Runs a Python journal in a worker of its own, or a console statement in the session's; `call` carries out each call to the API. */
export function runPython(source: string, methods: readonly string[], call: (method: unknown, args: unknown) => Promise<unknown>, print: (text: string) => void, options: PythonOptions = {}): ScriptRun {
  let finish: (outcome: RunOutcome) => void = () => {};
  const done = new Promise<RunOutcome>((resolve) => (finish = resolve));
  const { session } = options;
  const kept = session?.worker ?? null;
  if (session) session.worker = null;
  const signal = options.step && options.hold ? new Int32Array(new SharedArrayBuffer(4)) : undefined;
  const worker = kept ?? (options.worker ? options.worker(pythonWorkerText(options.indexURL ?? "")) : browserWorker(pythonWorkerText(options.indexURL ?? pythonIndexURL()), "module"));
  return drive(worker, {
    methods,
    call,
    print,
    offset: 0,
    limits: options.limits ?? LIMITS,
    step: options.step,
    packages: options.packages ?? ((names) => servedPackages(options.indexURL ?? pythonIndexURL())(names)),
    keeps: false,
    boots: kept === null,
    extra: { source, echo: session !== undefined, session: session !== undefined, stepped: options.step !== undefined, shipped: Object.keys(PYTHON_PACKAGES), ...(signal ? { signal: signal.buffer } : {}) },
    ...(signal ? { signal } : {}),
    ...(session ? { keep: (each: WorkerLike) => void (session.worker = each) } : {}),
    finish,
    done,
  });
}
