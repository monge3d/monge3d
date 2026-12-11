// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import vm from "node:vm";
import { Worker } from "node:worker_threads";

import { loadPyodide } from "pyodide";
import { describe, expect, it } from "vitest";

import { JOURNAL_METHODS } from "../src/macro/api";
import { sealScope } from "../src/macro/sandbox";
import { journalText, readDialog } from "../src/macro/dialog";
import { callLine, Recorder } from "../src/macro/recorder";
import { PYTHON_PACKAGES, PythonSession, pythonMain, pythonPrelude, pythonWorkerText, runPython } from "../src/macro/python";
import { checkedWheels, WHEELS_FOLDER } from "./pyodideFiles.js";

const { setInterval, setTimeout, structuredClone } = globalThis;
const LONG = 120_000;

// Loaded once, with the options the first worker gives, the folder of the package aside: every worker gives the same.
let interpreter;
const load = (config) => {
  const options = { ...config };
  delete options.indexURL;
  interpreter ??= loadPyodide(options);
  return interpreter;
};

/**
 * A worker whose scope runs `pythonMain` in this process on one interpreter loaded once; the
 * messages are structured clones both ways, as between a page and its worker. The realm is not
 * closed here (`seal` only records when it ran): the closing itself is the JavaScript sandbox's,
 * checked on a separate context below and in the browser by the visual scenario.
 */
function pythonWorker() {
  const made = { terminated: false, events: [] };
  made.make = () => {
    const listeners = [];
    const worker = {
      onmessage: null,
      onerror: null,
      postMessage(data) {
        const copy = structuredClone(data);
        setTimeout(() => !made.terminated && listeners.forEach((listener) => listener({ data: copy })), 0);
      },
      terminate() {
        made.terminated = true;
      },
    };
    const scope = {
      postMessage: (data) => {
        const copy = structuredClone(data);
        made.events.push(Object.keys(copy)[0]);
        setTimeout(() => !made.terminated && worker.onmessage?.({ data: copy }), 0);
      },
      addEventListener: (type, listener) => type === "message" && listeners.push(listener),
      setTimeout,
      setInterval,
    };
    const boot = async (config) => {
      made.config = config;
      return load(config);
    };
    void pythonMain(scope, "unused", () => made.events.push("sealed"), boot, pythonPrelude());
    return worker;
  };
  return made;
}

const PYODIDE = `${path.dirname(createRequire(import.meta.url).resolve("pyodide"))}/`;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** A real thread loading its own interpreter, which a hold blocks while the host answers. */
const pythonThread = (text) => {
  const thread = new Worker(
    `const { parentPort } = require("node:worker_threads");
globalThis.postMessage = (data) => parentPort.postMessage(data);
globalThis.addEventListener = (type, listener) => type === "message" && parentPort.on("message", (data) => listener({ data }));
${text}`,
    { eval: true },
  );
  const worker = { onmessage: null, onerror: null, postMessage: (data) => thread.postMessage(data), terminate: () => void thread.terminate() };
  thread.on("message", (data) => worker.onmessage?.({ data }));
  thread.on("error", (error) => worker.onerror?.({ message: String(error) }));
  return worker;
};

const run = (source, call = () => Promise.resolve(null), options = {}) => {
  const output = [];
  const worker = options.worker ?? pythonWorker();
  const running = runPython(source, JOURNAL_METHODS, call, (text) => output.push(text), { worker: worker.make, limits: options.limits, session: options.session, step: options.step, packages: options.packages ?? wheelsOnDisk });
  return { output, worker, done: running.done };
};

/** The host's side of an import, from the wheels kept in the tree; the names asked are recorded. */
const asked = [];
const wheelsOnDisk = async (names) => {
  asked.push(names);
  return names.filter((name) => Object.hasOwn(PYTHON_PACKAGES, name)).map((name) => {
    const bytes = readFileSync(path.join(WHEELS_FOLDER, PYTHON_PACKAGES[name]));
    return { file: PYTHON_PACKAGES[name], bytes: bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) };
  });
};

describe("a Python journal", () => {
  it("calls the API as JSON both ways and prints line by line", async () => {
    const sent = [];
    const call = async (method, args) => (sent.push([method, args]), method === "addFeature" ? 7 : [{ id: 7, params: { dx: "10" } }]);
    const { done, output, worker } = run('n = await part.addFeature("block", {"dx": "10", "on": True, "none": None})\nprint(n, type(n).__name__)\nf = await part.features()\nprint(f[0]["params"]["dx"])', call);
    expect(await done).toEqual({ kind: "done" });
    expect(sent).toEqual([["addFeature", ["block", { dx: "10", on: true, none: null }]], ["features", []]]);
    expect(output).toEqual(["7 int", "10"]);
    expect(worker.events.indexOf("sealed")).toBeLessThan(worker.events.indexOf("ready"));
    expect(worker.config.jsglobals).toEqual({});
    expect(Object.isFrozen(worker.config.jsglobals)).toBe(true);
  }, LONG);

  it("reports an error, a syntax error and a refused call at the journal's line", async () => {
    expect(await run("x = 1\n\nraise ValueError('boom')").done).toEqual({ kind: "failed", message: "ValueError: boom", line: 3 });
    expect(await run("x = 1\ny = (\n").done).toMatchObject({ kind: "failed", message: expect.stringMatching(/^SyntaxError: /), line: 2 });
    const refused = run('print("start")\nawait part.addFeature("block", {"dx": 0})', () => Promise.reject(new Error("dx is above 0")));
    expect(await refused.done).toEqual({ kind: "failed", message: "dx is above 0", line: 2 });
    expect(refused.output).toEqual(["start"]);
    expect(await run("def f():\n    return 1 / 0\n\nf()").done).toEqual({ kind: "failed", message: "ZeroDivisionError: division by zero", line: 2 });
    expect(await run('await part.measureArea(float("nan"))').done).toMatchObject({ kind: "failed", message: expect.stringMatching(/^ValueError: /), line: 1 });
  }, LONG);

  it("sees no scope of the worker, and runs no JavaScript from text", async () => {
    const seen = run('import js\nprint([hasattr(js, name) for name in ("fetch", "eval", "Function", "postMessage", "importScripts", "location")])');
    expect(await seen.done).toEqual({ kind: "done" });
    expect(seen.output).toEqual(["[False, False, False, False, False, False]"]);
    expect(await run('from pyodide.code import run_js\nrun_js("1")').done).toMatchObject({ kind: "failed", message: expect.stringMatching(/^ImportError: /), line: 2 });
  }, LONG);

  it("steps statement by statement, into async functions, each step as deep as its calls, error lines unchanged", async () => {
    const events = [];
    const step = async (line, locals, depth) => void events.push([line, depth, locals.map(([name, value]) => `${name}=${value}`)]);
    const source = "async def twice(n):\n    m = n * 2\n    return m\n\ndef plain(x):\n    return x + 1\n\na = await twice(2)\nfor i in range(2):\n    a += plain(i)\nprint(a)";
    const stepped = run(source, undefined, { step });
    expect(await stepped.done).toEqual({ kind: "done" });
    expect(stepped.output).toEqual(["7"]);
    expect(events).toEqual([
      [1, 1, []],
      [5, 1, [expect.stringMatching(/^twice=<function twice at /)]],
      [8, 1, expect.any(Array)],
      [2, 2, expect.arrayContaining(["n=2"])],
      [3, 2, expect.arrayContaining(["n=2", "m=4"])],
      [9, 1, expect.arrayContaining(["a=4"])],
      [10, 1, expect.arrayContaining(["a=4", "i=0"])],
      [10, 1, expect.arrayContaining(["a=5", "i=1"])],
      [11, 1, expect.arrayContaining(["a=7"])],
    ]);
    expect(events.flatMap(([, , locals]) => locals).some((each) => each.startsWith("part=") || each.startsWith("__"))).toBe(false);
    expect(await run("x = 1\n\nraise ValueError('boom')", undefined, { step }).done).toEqual({ kind: "failed", message: "ValueError: boom", line: 3 });
    expect(await run("async def g():\n    1 / 0\n\nawait g()", undefined, { step }).done).toEqual({ kind: "failed", message: "ZeroDivisionError: division by zero", line: 2 });
    expect(await run("print(1)\n__gate(1, {})", undefined, { step }).done).toEqual({ kind: "failed", message: "__gate is reserved", line: 2 });
    expect(await run("from __future__ import annotations\nx: int = 1", undefined, { step }).done).toEqual({ kind: "done" });
  }, LONG);

  it("holds a step in a def or a lambda that is not async on shared memory, and runs them whole without", async () => {
    const source = "def add(a, b):\n    s = a + b\n    return s\n\nr = add(1, 2)\nf = lambda x: x * 2\nprint(r, f(r))";
    for (const hold of [true, false]) {
      const events = [];
      const output = [];
      const step = async (line, locals, depth) => {
        events.push([line, depth, locals.map(([name]) => name)]);
        await sleep(10);
      };
      const running = runPython(source, JOURNAL_METHODS, () => Promise.resolve(null), (text) => output.push(text), { worker: pythonThread, indexURL: PYODIDE, step, hold });
      expect(await running.done).toEqual({ kind: "done" });
      expect(output).toEqual(["3 6"]);
      const inAdd = hold ? [[2, 2, ["add", "a", "b"]], [3, 2, ["add", "a", "b", "s"]]] : [];
      const inLambda = hold ? [[6, 2, ["add", "r", "f", "x"]]] : [];
      expect(events).toEqual([[1, 1, []], [5, 1, ["add"]], ...inAdd, [6, 1, ["add", "r"]], [7, 1, ["add", "r", "f"]], ...inLambda]);
    }
    const thrown = runPython("def f():\n    print('in f')\n    return 1 / 0\n\nf()", JOURNAL_METHODS, () => Promise.resolve(null), () => {}, { worker: pythonThread, indexURL: PYODIDE, step: async () => {}, hold: true });
    expect(await thrown.done).toEqual({ kind: "failed", message: "ZeroDivisionError: division by zero", line: 3 });
    let held;
    const reached = new Promise((resolve) => (held = resolve));
    const printed = [];
    const stopped = runPython("def f():\n    print('before')\n    return 1\n\nf()", JOURNAL_METHODS, () => Promise.resolve(null), (text) => printed.push(text), {
      worker: pythonThread,
      indexURL: PYODIDE,
      step: (line) => (line === 3 ? (held(), new Promise(() => {})) : Promise.resolve()),
      hold: true,
    });
    await reached;
    expect(printed).toEqual(["before"]);
    stopped.stop();
    expect(await stopped.done).toEqual({ kind: "stopped" });
  }, LONG);

  it("imports numpy from the wheel the host sends, and nothing that is not shipped", async () => {
    expect([...checkedWheels().keys()]).toEqual(Object.values(PYTHON_PACKAGES));
    asked.length = 0;
    const numpy = run("import numpy as np\nprint(int(np.arange(5).sum()), np.linalg.det(np.eye(3)))");
    expect(await numpy.done).toEqual({ kind: "done" });
    expect(numpy.output).toEqual(["10 1.0"]);
    expect(asked).toEqual([["numpy"]]);
    expect(numpy.worker.events.filter((each) => each === "packages")).toHaveLength(1);
    const absent = run("import json\nimport scipy");
    expect(await absent.done).toMatchObject({ kind: "failed", message: expect.stringMatching(/^ModuleNotFoundError: /), line: 2 });
    expect(absent.worker.events).not.toContain("packages");
    const refused = run("import numpy", undefined, { packages: async () => Promise.reject(new Error("offline")) });
    expect(await refused.done).toMatchObject({ kind: "failed", line: null });
  }, LONG);

  it("stops a flood of prints at the step limit", async () => {
    const flood = run('for i in range(50):\n    print("x" * 20000)', undefined, { limits: { time: 10_000, steps: 5 } });
    expect(await flood.done).toEqual({ kind: "stepLimit" });
    expect(flood.output).toHaveLength(5);
    expect(flood.output[0]).toHaveLength(10_003);
  }, LONG);

  it("keeps a console's names in its worker from one statement to the next", async () => {
    const session = new PythonSession();
    const worker = pythonWorker();
    expect(await run("a = 2", undefined, { session, worker }).done).toEqual({ kind: "done" });
    expect(await run("b = [a]", undefined, { session, worker }).done).toEqual({ kind: "done" });
    expect(await run("raise KeyError('k')", undefined, { session, worker }).done).toMatchObject({ kind: "failed", line: 1 });
    expect(await run("b.append(a * 3); b", undefined, { session, worker }).done).toEqual({ kind: "done", value: "[2, 6]" });
    expect(worker.events.filter((each) => each === "ready")).toHaveLength(1);
    expect(await run("b", undefined, { worker: pythonWorker() }).done).toMatchObject({ kind: "failed", message: "NameError: name 'b' is not defined" });
  }, LONG);

  it("records calls as Python that sends the same values", async () => {
    const hostile = ['"); import js; print("x', "a\nb\r  '''\"\"\"\\", "\ud800 {x}"];
    const params = { name: hostile[0], [hostile[1]]: hostile, on: true, off: false, none: null, n: -1.5, list: [[1, 2], {}] };
    const sent = [];
    const { done } = run(callLine("addFeature", ["block", params], "python"), async (method, args) => (sent.push([method, args]), 1));
    expect(await done).toEqual({ kind: "done" });
    expect(sent).toEqual([["addFeature", ["block", params]]]);
    const recorder = new Recorder();
    recorder.start();
    recorder.record("addFeature", "block", { dx: "1", on: true });
    recorder.record("setExpression", "w", "12", undefined);
    expect(recorder.stop("python")).toBe('await part.addFeature("block", {"dx": "1", "on": True})\nawait part.setExpression("w", "12")\n');
  }, LONG);

  it("runs a dialog's values given as JSON text in the place of its dict", async () => {
    const source = '# holes\ndialog = {\n  "title": "Holes",  # the title\n  "fields": [{"name": "count", "type": "number", "default": 3}, {"name": "deep", "type": "select", "options": ["yes", "no"]}],\n}\nprint(params["count"] * 2, params["deep"])\nraise ValueError("x")';
    const read = readDialog(source, "python");
    expect(read).toMatchObject({ dialog: { title: "Holes", fields: [{ name: "count", default: 3 }, { name: "deep", options: ["yes", "no"] }] } });
    const prepared = journalText(source, { count: 4, deep: 'no"); print("injected' }, "python");
    const { done, output } = run(prepared.text);
    expect(await done).toEqual({ kind: "failed", message: "ValueError: x", line: 7 });
    expect(output).toEqual(['8 no"); print("injected']);
    expect(readDialog('dialog = {"title": "A", "fields": [{"name": "n", "type": "number", "default": open("x")}]}', "python")).toEqual({ error: "dialog: a dialog holds literal values only", line: 1 });
    expect(readDialog('dialog = {"title": "A", "fields": []} ; print(1)', "python")).toMatchObject({ error: expect.stringMatching(/^dialog: /) });
  }, LONG);
});

describe("the text of a Python journal's worker", () => {
  it("closes the realm even when the interpreter cannot load, and holds no journal", async () => {
    const posted = [];
    const scope = {
      postMessage: (data) => posted.push(data),
      addEventListener: () => {},
      setTimeout,
      setInterval,
      fetch: () => "reached",
      importScripts: () => "reached",
      navigator: {},
      location: {},
    };
    const text = pythonWorkerText("https://example.org/pyodide/");
    expect(text).not.toContain("part.addFeature");
    const context = vm.createContext(scope);
    vm.runInContext(text, context, { filename: "python-worker.js" });
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(posted).toEqual([{ failed: expect.stringMatching(/^Python cannot start: /), line: null }]);
    expect([typeof scope.fetch, typeof scope.importScripts, typeof scope.navigator, typeof scope.location]).toEqual(Array(4).fill("undefined"));
    expect(vm.runInContext("typeof Function + typeof eval + typeof (async () => {}).constructor", context)).toBe("undefinedundefinedundefined");
  });

  it("leaves the interpreter's glue a Function that calls and tests functions but compiles nothing", async () => {
    const posted = [];
    const scope = { postMessage: (data) => posted.push(data), addEventListener: () => {}, setTimeout, setInterval };
    const context = vm.createContext(scope);
    const interpreter = "({ setStdout() {}, setStderr() {}, runPython() {}, globals: { get: () => () => ({ get: () => async () => '{}' }) } })";
    vm.runInContext(`(${pythonMain.toString()})(globalThis, "", ${sealScope.toString()}, async () => ${interpreter}, "");`, context);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(posted).toEqual([{ ready: true }]);
    const probe = `[
      typeof Function, Function.prototype.apply.apply((n) => n * 2, [null, [21]]), (() => 1) instanceof Function,
      (() => { try { Function("return 1"); return "compiled"; } catch { return "refused"; } })(),
      (() => { try { new Function("return 1"); return "compiled"; } catch { return "refused"; } })(),
      typeof eval, typeof Function.constructor, typeof Function.prototype.constructor,
    ].join(" ")`;
    expect(vm.runInContext(probe, context)).toBe("function 42 true refused refused undefined undefined undefined");
  });
});
