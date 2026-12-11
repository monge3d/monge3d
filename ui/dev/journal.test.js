// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import vm from "node:vm";
import { Worker } from "node:worker_threads";

import { describe, expect, it } from "vitest";

import { asOneStep, dispatch, JOURNAL_METHODS, journalApi } from "../src/macro/api";
import { consoleText, instrumented } from "../src/macro/instrument";
import { Recorder } from "../src/macro/recorder";
import { runScript } from "../src/macro/sandbox";

const { setInterval, setTimeout, structuredClone } = globalThis;

/**
 * A worker made of a separate context of V8, given only what a dedicated worker's scope has that
 * the sandbox must close: the same text runs as in the browser.
 */
function vmWorker(options = {}) {
  const made = { terminated: false, worker: null };
  made.make = (text) => {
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
    made.worker = worker;
    if (options.silent) return worker;
    const scope = {
      postMessage: (data) => {
        const copy = structuredClone(data);
        setTimeout(() => !made.terminated && worker.onmessage?.({ data: copy }), 0);
      },
      addEventListener: (type, listener) => type === "message" && listeners.push(listener),
      setTimeout,
      setInterval,
      structuredClone,
      fetch: () => "reached",
      XMLHttpRequest: class {},
      WebSocket: class {},
      importScripts: () => "reached",
      indexedDB: {},
      navigator: {},
      FontFace: class {},
      fonts: {},
      Notification: class {},
    };
    try {
      vm.runInContext(text, vm.createContext(scope), { filename: "journal.js" });
    } catch (error) {
      const line = /journal\.js:(\d+)/.exec(String(error.stack));
      setTimeout(() => worker.onerror?.({ message: `${error.name}: ${error.message}`, lineno: line ? Number(line[1]) : undefined }), 0);
    }
    return worker;
  };
  return made;
}

const run = (source, call = () => Promise.resolve(null), options = {}) => {
  const output = [];
  const worker = vmWorker(options);
  const running = runScript(source, JOURNAL_METHODS, call, (text) => output.push(text), { worker: worker.make, limits: options.limits, step: options.step, locals: options.locals, settle: options.settle, globals: options.globals });
  return { output, worker, running, done: running.done };
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** A worker on a thread of its own, which a step held on shared memory can block without blocking the host. */
const threadWorker = (text) => {
  const thread = new Worker(
    `const { parentPort, workerData } = require("node:worker_threads");
globalThis.postMessage = (data) => parentPort.postMessage(data);
globalThis.addEventListener = (type, listener) => type === "message" && parentPort.on("message", (data) => listener({ data }));
require("node:vm").runInThisContext(workerData, { filename: "journal.js" });`,
    { eval: true, workerData: text },
  );
  const worker = { onmessage: null, onerror: null, postMessage: (data) => thread.postMessage(data), terminate: () => void thread.terminate() };
  thread.on("message", (data) => worker.onmessage?.({ data }));
  thread.on("error", (error) => worker.onerror?.({ message: String(error) }));
  return worker;
};

describe("the journal sandbox", () => {
  it("waits for every call not awaited, and stops a flood of prints at the step limit", async () => {
    let asked = 0;
    let answered = 0;
    const slow = run("part.features();\npart.features();\nawait part.features();", async () => {
      await sleep(20 + 40 * asked++);
      answered++;
      return [];
    }, { limits: { time: 30, steps: 10 } });
    expect(await slow.done).toEqual({ kind: "done" });
    expect(answered).toBe(3);
    const left = run("part.features();", () => sleep(30).then(() => answered++));
    expect(await left.done).toEqual({ kind: "done" });
    expect(answered).toBe(4);
    const flood = run("for (let i = 0; i < 50; i++) print('x'.repeat(20000));", undefined, { limits: { time: 1000, steps: 5 } });
    expect(await flood.done).toEqual({ kind: "stepLimit" });
    expect(flood.output).toHaveLength(5);
    expect(flood.output[0]).toHaveLength(10_003);
  });

  it("settling, fails a run on a refused call it did not await, at the call's line, and leaves awaited ones to the journal", async () => {
    const refuse = (ms) => () => sleep(ms).then(() => Promise.reject(new Error("an expression named L already exists")));
    const late = run("print('a');\npart.addExpression('L', '5');\nprint('b');", refuse(30), { settle: true });
    expect(await late.done).toEqual({ kind: "failed", message: "an expression named L already exists (this call was not awaited: await every part.* call)", line: 2 });
    expect(late.output).toEqual(["a", "b"]);
    const early = run("part.addExpression('L', '5');\nawait new Promise((resolve) => setTimeout(resolve, 40));", refuse(5), { settle: true });
    expect(await early.done).toMatchObject({ kind: "failed", line: 1 });
    const caught = run(
      "try { await part.addExpression('L', '5'); } catch (error) { print('caught'); }\nawait part.features().then((all) => print(all.length));",
      (method) => (method === "features" ? Promise.resolve([1]) : refuse(5)()),
      { settle: true },
    );
    expect(await caught.done).toEqual({ kind: "done" });
    expect(caught.output).toEqual(["caught", "1"]);
    const all = run("const [a, b] = await Promise.all([part.features(), part.features()]);\nprint(a.length + b.length);", () => Promise.resolve([1]), { settle: true });
    expect(await all.done).toEqual({ kind: "done" });
    expect(all.output).toEqual(["2"]);
    expect(await run("part.addExpression('L', '5');", refuse(30)).done).toEqual({ kind: "done" });
  });

  it("settling, gives the globals asked for, shadowed by the journal's own, and finds that iterate over their names", async () => {
    const globals = { XY: { type: "datum", name: "XY" }, XZ: { type: "datum", name: "XZ" } };
    const found = (method) => Promise.resolve(method === "findFaces" ? { ids: [1, 2], names: ["a", "b"] } : null);
    const given = run("print(XY.name);\nconst XZ = 3;\nprint(XZ);\nconst faces = await part.findFaces();\nfor (const name of faces) print(name);\nprint(faces.ids.length);", found, { settle: true, globals });
    expect(await given.done).toEqual({ kind: "done" });
    expect(given.output).toEqual(["XY", "3", "a", "b", "2"]);
    expect(await run("print(typeof XY);").done).toEqual({ kind: "done" });
    const plain = run("const faces = await part.findFaces();\nfor (const name of faces) print(name);", found);
    expect(await plain.done).toMatchObject({ kind: "failed", line: 2 });
  });

  it("leaves no window, network, storage, worker or code made from text", async () => {
    const { done, output } = run(`print([typeof window, typeof document, typeof fetch, typeof XMLHttpRequest, typeof WebSocket, typeof importScripts, typeof indexedDB, typeof navigator, typeof eval, typeof Function].join(" "));
print(typeof (async () => {}).constructor, typeof (() => {}).constructor, typeof (function* () {}).constructor);
print(typeof FontFace, typeof fonts, typeof Notification);
try { setTimeout("print(1)", 0); } catch (error) { print(error.message); }`);
    expect(await done).toEqual({ kind: "done" });
    expect(output).toEqual([Array(10).fill("undefined").join(" "), "undefined undefined undefined", "undefined undefined undefined", "a timer takes a function"]);
  });

  it("refuses a code constructor reached through a function, at its line", async () => {
    const { done } = run("const a = 1;\nconst make = Object.getPrototypeOf(async function () {}).constructor;\nmake('return fetch')();");
    expect(await done).toMatchObject({ kind: "failed", line: 3 });
  });

  it("refuses import() and import.meta before running anything", async () => {
    const first = run("print(1);\nawait import(\n'http://example.org/x.js');");
    expect(await first.done).toEqual({ kind: "failed", message: "import is not available in a journal", line: 2 });
    expect(first.worker.worker).toBeNull();
    expect(await run("print(import /* x */ .meta.url);").done).toMatchObject({ kind: "failed", line: 1 });
    expect(await run("print(1);\nimport <!-- c\n('x');").done).toEqual({ kind: "failed", message: "import is not available in a journal", line: 2 });
  });

  it("refuses a journal that breaks out of its function before running anything", async () => {
    for (const text of ["};\nthrow new Error(typeof fetch);\nif (0) {", "};\nfunction Reflect() {}\nthrow new Error(typeof fetch);\nif (0) {", "print(1);\n}); print(2); (async function () {"]) {
      const out = run(text);
      expect(await out.done).toMatchObject({ kind: "failed", message: expect.stringMatching(/^SyntaxError: /) });
      expect(out.worker.worker).toBeNull();
    }
  });

  it("reports an error thrown, a syntax error and a refused call at the journal's line", async () => {
    expect(await run("const a = 1;\n\nthrow new Error('boom');").done).toEqual({ kind: "failed", message: "boom", line: 3 });
    expect(await run("const a = 1;\nconst = 2;").done).toMatchObject({ kind: "failed", line: 2 });
    const refused = run("print('start');\nawait part.addFeature('block', { dx: 0 });", () => Promise.reject(new Error("dx is above 0")));
    expect(await refused.done).toEqual({ kind: "failed", message: "dx is above 0", line: 2 });
    expect(refused.output).toEqual(["start"]);
  });

  it("stops a journal that runs past its time, but not for the time the engine takes", async () => {
    const busy = run("", undefined, { silent: true, limits: { time: 30, steps: 10 } });
    expect(await busy.done).toEqual({ kind: "timeLimit" });
    expect(busy.worker.terminated).toBe(true);
    const slow = run("await part.features();\nprint('after');", () => sleep(80).then(() => []), { limits: { time: 40, steps: 10 } });
    expect(await slow.done).toEqual({ kind: "done" });
    expect(slow.output).toEqual(["after"]);
  });

  it("stops at the step limit, and at Stop once the call sent has come back", async () => {
    expect(await run("for (;;) await part.features();", () => Promise.resolve([]), { limits: { time: 1000, steps: 5 } }).done).toEqual({ kind: "stepLimit" });
    let answered = false;
    let arrived;
    const sent = new Promise((resolve) => (arrived = resolve));
    const stopped = run("await part.features();\nprint('never');", async () => {
      arrived();
      await sleep(30);
      answered = true;
      return [];
    });
    await sent;
    stopped.running.stop();
    expect(await stopped.done).toEqual({ kind: "stopped" });
    expect(answered).toBe(true);
    expect(stopped.output).toEqual([]);
  });
});

describe("a journal stepped and the console", () => {
  it("puts a gate before each statement outside functions, inside blocks and loops, on the statement's own line", () => {
    const seen = (names) => `[${names.map((name) => `["${name}", () => ${name}]`).join(", ")}]`;
    const top = seen(["a", "f"]);
    expect(instrumented("let a = 1;\nif (a) a++;\nfor (const x of [a]) print(x);\nfunction f() { return 1; }")).toBe(
      `await __gate.step(1, ${top}); let a = 1;\n` +
        `await __gate.step(2, ${top}); if (a) { await __gate.step(2, ${top}); a++; }\n` +
        `await __gate.step(3, ${top}); for (const x of [a]) { await __gate.step(3, ${seen(["a", "f", "x"])}); print(x); }\n` +
        "function f() { return 1; }",
    );
    expect(instrumented("outer: for (;;) { break outer; }")).toBe(`await __gate.step(1, []); outer: for (;;) { await __gate.step(1, []); break outer; }`);
  });

  it("waits at each gate until it is let through, with the variables the statement sees, its time stopped meanwhile", async () => {
    const events = [];
    let output = [];
    const step = async (line, locals) => {
      events.push([line, output.length, locals]);
      await sleep(line === 2 ? 700 : 0);
    };
    const stepped = run("let a = 1;\nprint(a);\nfor (let i = 0; i < 2; i++) a += i;\nprint(a);", undefined, { step, limits: { time: 500, steps: 100 } });
    output = stepped.output;
    expect(await stepped.done).toEqual({ kind: "done" });
    expect(events).toEqual([
      [1, 0, []],
      [2, 0, [["a", "1"]]],
      [3, 1, [["a", "1"]]],
      [3, 1, [["a", "1"], ["i", "0"]]],
      [3, 1, [["a", "1"], ["i", "1"]]],
      [4, 1, [["a", "2"]]],
    ]);
    expect(output).toEqual(["1", "2"]);
    const refused = run("const __gate = 1;");
    expect(await refused.done).toEqual({ kind: "failed", message: "__gate is reserved", line: 1 });
  });

  it("steps into async functions, an arrow's expression body too, each step as deep as the calls it is in", async () => {
    expect(instrumented("const f = async (x) => x + 1;")).toBe('await __gate.step(1, [["f", () => f]]); const f = async (x) => (await __gate.step(1, [["f", () => f], ["x", () => x]]), x + 1);');
    const events = [];
    const step = async (line, locals, depth) => void events.push([line, depth, locals.map(([name]) => name)]);
    const source = "async function twice(n) {\n  const m = n * 2;\n  return m;\n}\nconst f = async (x) => x + 1;\nconst a = await twice(2);\nprint(a, await f(a));\n[1].map((x) => x);";
    const stepped = run(source, undefined, { step });
    expect(await stepped.done).toEqual({ kind: "done" });
    expect(stepped.output).toEqual(["4 5"]);
    expect(events).toEqual([
      [5, 1, ["twice"]],
      [6, 1, ["twice", "f"]],
      [2, 2, ["twice", "f", "n"]],
      [3, 2, ["twice", "f", "n", "m"]],
      [7, 1, ["twice", "f", "a"]],
      [5, 2, ["twice", "f", "a", "x"]],
      [8, 1, ["twice", "f", "a"]],
    ]);
    const failed = run("async function g() {\n  throw new Error('in g');\n}\nawait g();", undefined, { step: async () => {} });
    expect(await failed.done).toEqual({ kind: "failed", message: "in g", line: 2 });
    const nested = instrumented("function sync() {\n  return async () => {\n    await 1;\n  };\n}");
    expect(nested).toBe('function sync() {\n  return async () => {\n    await __gate.step(3, [["sync", () => sync]]); await 1;\n  };\n}');
  });

  it("holds a step in a function that is not async on shared memory, and runs it whole without", async () => {
    const names = (list) => `[${list.map((name) => `["${name}", () => ${name}]`).join(", ")}]`;
    expect(instrumented("function f(x) {\n  return x;\n}\nconst g = (y) => y;", true)).toBe(
      `function f(x) {\n  __gate.hold(2, ${names(["f", "g", "x"])}); return x;\n}\nawait __gate.step(4, ${names(["f", "g"])}); const g = (y) => (__gate.hold(4, ${names(["f", "g", "y"])}), y);`,
    );
    const source = "function add(a, b) {\n  const s = a + b;\n  return s;\n}\nconst r = add(1, 2);\nprint(r);";
    for (const hold of [true, false]) {
      const events = [];
      const output = [];
      const step = async (line, locals, depth) => {
        events.push([line, depth, locals.map(([name]) => name)]);
        await sleep(20);
      };
      const running = runScript(source, JOURNAL_METHODS, () => Promise.resolve(null), (text) => output.push(text), { worker: threadWorker, step, hold });
      expect(await running.done).toEqual({ kind: "done" });
      expect(output).toEqual(["3"]);
      const inside = hold ? [[2, 2, ["add", "a", "b"]], [3, 2, ["add", "a", "b", "s"]]] : [];
      expect(events).toEqual([[5, 1, ["add"]], ...inside, [6, 1, ["add", "r"]]]);
    }
    const thrown = runScript("function f() {\n  throw new Error('in f');\n}\nf();", JOURNAL_METHODS, () => Promise.resolve(null), () => {}, { worker: threadWorker, step: async () => {}, hold: true });
    expect(await thrown.done).toEqual({ kind: "failed", message: "in f", line: 2 });
    const stopped = runScript("function f() {\n  return 1;\n}\nf();", JOURNAL_METHODS, () => Promise.resolve(null), () => {}, { worker: threadWorker, step: (line) => (line === 2 ? new Promise(() => {}) : Promise.resolve()), hold: true });
    await sleep(200);
    stopped.stop();
    expect(await stopped.done).toEqual({ kind: "stopped" });
  });

  it("keeps a console statement's variables for the next one and gives the value of its last expression", async () => {
    expect(consoleText("x", ["a", "a} = 1; fetch(); let {b"])).toBe('let { a } = __gate.locals; __gate.value(await (x))\n__gate.keep([["a", () => a]]);');
    const first = run("const a = 2; let b = [a]", undefined, { locals: {} });
    expect(await first.done).toEqual({ kind: "done", kept: { a: 2, b: [2] } });
    const second = run("b.push(a * 3); b", undefined, { locals: { a: 2, b: [2] } });
    expect(await second.done).toEqual({ kind: "done", value: "[2,6]", kept: { a: 2, b: [2, 6] } });
    const again = run("const a = 5;\nawait part.features()", async () => [{ id: 7 }], { locals: { a: 2 } });
    expect(await again.done).toEqual({ kind: "done", value: '[{"id":7}]', kept: { a: 5 } });
  });

  it("joins what each console statement changes into one step of Undo, statement by statement", async () => {
    let steps = 0;
    const joined = [];
    const engine = { steps: async () => steps, joinSteps: async (_doc, mark) => (joined.push(mark), (steps = mark + 1)) };
    const call = async (method) => (method === "addFeature" ? ++steps : null);
    let locals = {};
    for (const statement of ["await part.addFeature('block', {}); await part.addFeature('block', {})", "const n = await part.addFeature('block', {})"]) {
      const outcome = await asOneStep(engine, 1, () => run(statement, call, { locals }).done);
      locals = outcome.kept ?? locals;
    }
    expect(joined).toEqual([0]);
    expect(steps).toBe(2);
    expect(locals).toEqual({ n: 2 });
  });
});

/** An engine that keeps the requests it is sent and knows the volume of a block and of the blends of its vertical edges. */
function fakeEngine() {
  const sent = [];
  const built = [];
  return {
    sent,
    addFeature: async (doc, type, params) => (sent.push(["feature.add", doc, type, params]), built.push({ type, params }), built.length),
    measureBody: async () => {
      const block = built.find((each) => each.type === "block").params;
      const height = Number(block.dz);
      let volume = Number(block.dx) * Number(block.dy) * height;
      for (const blend of built.filter((each) => each.type === "edgeBlend")) volume -= blend.params.edges.length * (1 - Math.PI / 4) * Number(blend.params.radius) ** 2 * height;
      return { volume };
    },
  };
}

describe("a recorded journal", () => {
  it("writes one call per command, which replays the same requests and so the same volume", async () => {
    const recorder = new Recorder();
    recorder.record("addFeature", "block", { dx: "80", dy: "60", dz: "40" });
    recorder.start();
    const block = { boolean: "none", dx: "80", dy: "60", dz: "40", origin: [0, 0, 0] };
    const blend = { edges: ["edge(box:1:xmax|box:1:ymax)"], radius: "10" };
    recorder.record("addFeature", "block", block);
    recorder.record("addFeature", "edgeBlend", blend);
    await recorder.silently(async () => recorder.record("removeFeature", 2));
    const script = recorder.stop();
    expect(script).toBe(`await part.addFeature("block", { boolean: "none", dx: "80", dy: "60", dz: "40", origin: [0, 0, 0] });\nawait part.addFeature("edgeBlend", { edges: ["edge(box:1:xmax|box:1:ymax)"], radius: "10" });\n`);
    expect(recorder.recording).toBe(false);

    const original = fakeEngine();
    await original.addFeature(7, "block", block);
    await original.addFeature(7, "edgeBlend", blend);
    const replayed = fakeEngine();
    const api = journalApi(replayed, 7, { name: "part", save: async () => {}, createPart: async () => 0, show: async () => {} });
    const { done, output } = run(`${script}print((await part.measureBody()).volume.toFixed(2));`, (method, args) => dispatch(api, method, args));
    expect(await done).toEqual({ kind: "done" });
    expect(replayed.sent).toEqual(original.sent);
    expect(output).toEqual([(await original.measureBody()).volume.toFixed(2)]);
    expect(Number(output[0])).toBeCloseTo(192000 - (1 - Math.PI / 4) * 100 * 40, 2);
  });
});
