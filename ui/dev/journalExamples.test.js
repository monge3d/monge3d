// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import vm from "node:vm";

import { loadPyodide } from "pyodide";
import { afterAll, describe, expect, it } from "vitest";

import { EngineClient } from "../src/engine/client";
import { asOneStep, dispatch, JOURNAL_METHODS, journalSession } from "../src/macro/api";
import { pythonMain, pythonPrelude, runPython } from "../src/macro/python";
import { runScript } from "../src/macro/sandbox";
import { readHelp } from "./helpPages.js";
import { API_GROUPS, apiPage, featuresPage } from "./journalDocs.js";
import { EngineProcess } from "./engineProcess.js";
import { readJournalTypes } from "./journalTypes.js";

const { setInterval, setTimeout, structuredClone } = globalThis;
const binary = process.env.ENGINE_BIN;
const LONG = 180_000;
const help = readHelp();

/** The examples of the help, by heading: the JavaScript and the Python text of each. */
function examples() {
  const page = help.pages.find((each) => each.id.endsWith("journals/examples"));
  if (!page) throw new Error("the help has no journal examples");
  const found = [];
  for (const block of page.blocks) {
    if (block.t === "heading" && block.level === 2) found.push({ title: block.anchor, js: "", python: "" });
    else if (block.t === "pre" && found.length > 0) found[found.length - 1][block.lang === "python" ? "python" : "js"] = block.text;
  }
  return found;
}

/** A worker on a separate context of V8, the messages structured clones both ways, as in the browser. */
function contextWorker(text) {
  const listeners = [];
  let terminated = false;
  const worker = {
    onmessage: null,
    onerror: null,
    postMessage: (data) => setTimeout(() => !terminated && listeners.forEach((listener) => listener({ data: structuredClone(data) })), 0),
    terminate: () => void (terminated = true),
  };
  const scope = {
    postMessage: (data) => setTimeout(() => !terminated && worker.onmessage?.({ data: structuredClone(data) }), 0),
    addEventListener: (type, listener) => type === "message" && listeners.push(listener),
    setTimeout,
    setInterval,
    structuredClone,
  };
  vm.runInContext(text, vm.createContext(scope), { filename: "journal.js" });
  return worker;
}

let interpreter;
/** A worker running `pythonMain` in this process on one interpreter, loaded once. */
function pythonWorker() {
  const listeners = [];
  let terminated = false;
  const worker = {
    onmessage: null,
    onerror: null,
    postMessage: (data) => setTimeout(() => !terminated && listeners.forEach((listener) => listener({ data: structuredClone(data) })), 0),
    terminate: () => void (terminated = true),
  };
  const scope = {
    postMessage: (data) => setTimeout(() => !terminated && worker.onmessage?.({ data: structuredClone(data) }), 0),
    addEventListener: (type, listener) => type === "message" && listeners.push(listener),
    setTimeout,
    setInterval,
  };
  const boot = (config) => {
    const options = { ...config };
    delete options.indexURL;
    interpreter ??= loadPyodide(options);
    return interpreter;
  };
  void pythonMain(scope, "unused", () => undefined, boot, pythonPrelude());
  return worker;
}

describe("the journal reference of the help", () => {
  const types = readJournalTypes();

  it("documents every method of part, in a section of its own", () => {
    expect(types.methods.map((method) => method.name).sort()).toEqual([...JOURNAL_METHODS].sort());
    expect(API_GROUPS.flatMap(([, names]) => names).sort()).toEqual([...JOURNAL_METHODS].sort());
    const page = help.pages.find((each) => each.id.endsWith("journals/api"));
    for (const name of JOURNAL_METHODS) expect(page?.headings, name).toContain(name.toLowerCase());
  });

  it("fails to build when a method has no documentation or no section", () => {
    const undocumented = { ...types, methods: types.methods.map((method) => (method.name === "save" ? { ...method, doc: "" } : method)) };
    expect(() => apiPage(undocumented)).toThrow("part.save has no documentation comment");
    expect(() => apiPage({ ...types, methods: [...types.methods, { name: "fly", signature: "fly(): Promise<void>", doc: "Flies.", params: [] }] })).toThrow("part.fly is in no section");
  });

  it("lists every feature type addFeature takes, with the keys of its parameters", () => {
    const page = help.pages.find((each) => each.id.endsWith("journals/features"));
    const anchors = new Set(page?.blocks.filter((block) => block.t === "heading" && block.level === 2).map((block) => block.anchor));
    expect(Object.keys(types.features).length).toBeGreaterThan(80);
    for (const type of Object.keys(types.features)) expect(anchors, type).toContain(type.toLowerCase());
    expect(featuresPage(types)).toContain("| `diameter` |");
  });
});

describe.skipIf(!binary)("the journal examples of the help, against the real engine", () => {
  const engine = new EngineProcess(binary ?? "");
  const client = new EngineClient(async (request) => (await engine.request(new Uint8Array(request))).buffer);
  afterAll(() => engine.dispose());
  const all = examples();

  /** One example run on a new part, as the window runs it, the files it exports kept by name. */
  const play = async (text, language) => {
    const { doc } = await client.createPart("example");
    const files = [];
    const output = [];
    const host = {
      name: "example",
      save: async () => undefined,
      createPart: async (name, units) => (await client.createPart(name, units)).doc,
      show: async () => undefined,
      download: (name, content) => void files.push([name, content.length]),
    };
    const { api, marks } = journalSession(client, doc, host);
    const call = (method, args) => dispatch(api, method, args);
    const print = (line) => output.push(line);
    const limits = { time: 60_000, steps: 10_000 };
    const outcome = await asOneStep(
      client,
      doc,
      () => (language === "python" ? runPython(text, JOURNAL_METHODS, call, print, { worker: pythonWorker, limits }) : runScript(text, JOURNAL_METHODS, call, print, { worker: contextWorker, limits })).done,
      marks,
    );
    return { outcome, output, files, steps: await client.steps(doc) };
  };

  it("holds eight to twelve examples, each in JavaScript and Python", () => {
    expect(all.length).toBeGreaterThanOrEqual(8);
    expect(all.length).toBeLessThanOrEqual(12);
    for (const example of all) expect([example.title, example.js !== "", example.python !== ""]).toEqual([example.title, true, true]);
  });

  const expected = {
    "parametric-plate-with-holes": ["plate: 93989.4 mm3"],
    "holes-driven-by-a-table": ["5 holes, 5 cylindrical faces"],
    "export-in-every-format": ["4 files exported"],
    "a-family-of-parts": ["spacer S: 560.8 mm3", "spacer M: 2638.9 mm3", "spacer L: 9500.2 mm3"],
    "round-the-edges-of-one-face": [expect.stringMatching(/^4 edges rounded, volume \d+\.\d mm3$/)],
    "an-assembly-of-two-parts": ["components base, top; constraint solved"],
  };

  for (const example of all) {
    it(`runs "${example.title}" alike in both languages`, async () => {
      const js = await play(example.js, "javascript");
      expect(js.outcome, example.js).toEqual({ kind: "done" });
      expect(js.output.length).toBeGreaterThan(0);
      expect(js.steps, "one step of Undo").toBeLessThanOrEqual(1);
      const python = await play(example.python, "python");
      expect(python.outcome, example.python).toEqual({ kind: "done" });
      expect(python.output).toEqual(js.output);
      expect(python.files).toEqual(js.files);
      if (expected[example.title]) expect(js.output).toEqual(expected[example.title]);
      if (example.title === "export-in-every-format") expect(js.files.map(([name]) => name)).toEqual(["example.step", "block-ap242.step", "example.igs", "block-fine.stl"]);
    }, LONG);
  }
});
