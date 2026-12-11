// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import vm from "node:vm";

import { afterAll, describe, expect, it } from "vitest";

import { EngineClient } from "../src/engine/client";
import { checkedApi } from "../src/llm/checks";
import { CONNECTING_ROD, FEATURE_EXAMPLES, PROFILE_BRACKET, PROFILE_PLATE, PROMPT_SNIPPETS, snippetJournal } from "../src/llm/examples";
import { TOPICS } from "../src/llm/topics";
import { asOneStep, dispatch, JOURNAL_METHODS, journalSession } from "../src/macro/api";
import { runScript } from "../src/macro/sandbox";
import { EngineProcess } from "./engineProcess.js";
import { memoryFiles } from "./memoryFiles.js";

const { setInterval, setTimeout, structuredClone } = globalThis;
const binary = process.env.ENGINE_BIN;
const LONG = 120_000;
const { PI, sqrt, asin } = Math;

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

/** The area of a circle of radius `r` centred on the end of a strip `2h` wide, on the strip's side. */
const halfStrip = (r, h) => h * sqrt(r * r - h * h) + r * r * asin(h / r);

/** The volume of the connecting rod for its expressions. */
const rodVolume = ({ L, D1, D2, B1, B2, T, W, Tw }) =>
  T * PI * ((D1 / 2) ** 2 + (D2 / 2) ** 2 - (B1 / 2) ** 2 - (B2 / 2) ** 2) + Tw * (W * L - halfStrip(D1 / 2, W / 2) - halfStrip(D2 / 2, W / 2));

const BLOCK = 40 * 25 * 20;
/** What each example builds, by title. */
const VOLUMES = {
  "a plate with a hole, fully constrained, its dimensions expressions": (60 * 40 - PI * 36) * 8,
  "a slot of two lines and two arcs, tangent": (2 * 8 * 50 + PI * 64) * 5,
  "a block, a boss united to it and a hole cut through it": 40 * 25 * 10 + PI * 25 * 20 - PI * 9 * 10,
  "a ring: a rectangle turned about the Y axis": PI * (400 - 100) * 30,
  "two holes through a block, drilled at the points of a sketch": 40 * 30 * 10 - 2 * PI * 9 * 10,
  "one vertical edge of a block rounded": BLOCK - 9 * (1 - PI / 4) * 20,
  "one top edge of a block chamfered": BLOCK - 0.5 * 2 * 2 * 40,
  "a hole repeated three times along X": 60 * 20 * 10 - 3 * PI * 9 * 10,
  "a hole mirrored about the YZ plane": 60 * 40 * 10 - 2 * PI * 16 * 10,
  "a block hollowed, its top face removed": 40 * 30 * 20 - 36 * 26 * 18,
};

const PLATE = (60 * 40 - PI * 36) * 8;
/** What each snippet of the system prompt builds, after the snippets it follows. */
const SNIPPET_VOLUMES = {
  sketch: null,
  extrude: PLATE,
  boss: PLATE + PI * 36 * 8,
  cut: PLATE - (PI * 36 / 4) * 8,
  hole: PLATE - PI * 9 * 8,
  edgeBlend: PLATE - 9 * (1 - PI / 4) * 8 - 0.5 * 1 * 1 * 60,
  shell: PLATE - (56 * 36 - PI * 64) * 6,
  revolve: PI * 30 * 30 * 8 + PI * 6 * 6 * (40 - 8) - PI * 3 * 3 * 40,
  measure: PLATE,
};

describe("the snippets of the system prompt", () => {
  it("cover sketch, extrude, a boss on a face, cut, hole, blend and chamfer, shell, revolve and measures, each with its volume pinned below", () => {
    expect(PROMPT_SNIPPETS.map((each) => each.name)).toEqual(Object.keys(SNIPPET_VOLUMES));
    for (const snippet of PROMPT_SNIPPETS) expect(snippetJournal(snippet).endsWith(snippet.code)).toBe(true);
  });
});

describe("the examples api_reference gives", () => {
  it("cover the common features, each with its volume pinned below", () => {
    expect([...new Set(FEATURE_EXAMPLES.map((each) => each.feature))]).toEqual(["sketch", "extrude", "revolve", "hole", "edgeBlend", "chamfer", "pattern", "mirrorFeature", "shell"]);
    expect(FEATURE_EXAMPLES.map((each) => each.title).sort()).toEqual(Object.keys(VOLUMES).sort());
  });
});

describe.skipIf(!binary)("the examples api_reference gives, against the real engine", () => {
  const engine = new EngineProcess(binary ?? "");
  const client = new EngineClient(async (request) => (await engine.request(new Uint8Array(request))).buffer);
  afterAll(() => engine.dispose());

  /** A journal run on a new part as run_journal runs it, its parameters checked first. */
  const play = async (text) => {
    const { doc } = await client.createPart("example");
    const output = [];
    const host = { name: "example", save: async () => undefined, createPart: async (name, units) => (await client.createPart(name, units)).doc, show: async () => undefined };
    const { api, marks } = journalSession(client, doc, host);
    const checked = checkedApi(api);
    const call = (method, args) => dispatch(checked, method, args);
    const outcome = await asOneStep(client, doc, () => runScript(text, JOURNAL_METHODS, call, (line) => output.push(line), { worker: contextWorker, limits: { time: 60_000, steps: 10_000 } }).done, marks);
    return { doc, outcome, output };
  };
  const measured = async (doc) => {
    const state = await client.documentState(doc);
    return { failed: state.features.filter((each) => each.error !== "").map((each) => `${each.id} ${each.type}: ${each.error}`), bodies: state.bodies.length, stats: state.stats };
  };

  for (const snippet of PROMPT_SNIPPETS) {
    it(`runs the prompt's snippet "${snippet.name}", its sketches fully constrained`, async () => {
      const journal = snippetJournal(snippet);
      const { doc, outcome, output } = await play(journal);
      expect(outcome, journal).toEqual({ kind: "done" });
      const { failed, bodies, stats } = await measured(doc);
      const state = await client.documentState(doc);
      const sketches = state.features.filter((each) => each.type === "sketch").map((each) => ({ id: each.id, dof: each.info.dof }));
      expect(sketches.length).toBeGreaterThan(0);
      expect(sketches).toEqual(sketches.map(({ id }) => ({ id, dof: 0 })));
      const volume = SNIPPET_VOLUMES[snippet.name];
      if (volume === null) {
        expect({ failed, bodies }).toEqual({ failed: [], bodies: 0 });
        return;
      }
      expect({ failed, bodies, valid: stats?.valid }).toEqual({ failed: [], bodies: 1, valid: true });
      expect(stats?.volume).toBeCloseTo(volume, 3);
      if (snippet.name === "measure") expect(output).toEqual([PLATE.toFixed(1)]);
    }, LONG);
  }

  it("drives the snippets' plate and hole from their expressions", async () => {
    const hole = PROMPT_SNIPPETS.find((each) => each.name === "hole");
    const { doc } = await play(snippetJournal(hole));
    await client.updateExpression(doc, "w", "80");
    expect((await client.documentState(doc)).stats?.volume).toBeCloseTo((80 * 40 - PI * 36) * 8 - PI * 9 * 8, 3);
    await client.updateExpression(doc, "d", "16");
    expect((await client.documentState(doc)).stats?.volume).toBeCloseTo((80 * 40 - PI * 64) * 8 - PI * 16 * 8, 3);
  }, LONG);

  for (const example of FEATURE_EXAMPLES) {
    it(`builds "${example.title}"`, async () => {
      const { doc, outcome } = await play(example.code);
      expect(outcome, example.code).toEqual({ kind: "done" });
      const { failed, bodies, stats } = await measured(doc);
      expect({ failed, bodies, valid: stats?.valid }).toEqual({ failed: [], bodies: 1, valid: true });
      expect(stats?.volume).toBeCloseTo(VOLUMES[example.title], 3);
    }, LONG);
  }

  it("drives the plate's sketch from its expressions", async () => {
    const { doc } = await play(FEATURE_EXAMPLES[0].code);
    await client.updateExpression(doc, "w", "80");
    expect((await client.documentState(doc)).stats?.volume).toBeCloseTo((80 * 40 - PI * 36) * 8, 3);
  }, LONG);

  it("builds the connecting rod of the recipes, and moves its small end with the centre distance", async () => {
    const sizes = { L: 120, D1: 40, D2: 28, B1: 22, B2: 12, T: 16, W: 14, Tw: 10 };
    const { doc, outcome, output } = await play(CONNECTING_ROD);
    expect(outcome, CONNECTING_ROD).toEqual({ kind: "done" });
    const { failed, bodies, stats } = await measured(doc);
    expect({ failed, bodies, valid: stats?.valid }).toEqual({ failed: [], bodies: 1, valid: true });
    expect(stats?.volume).toBeCloseTo(rodVolume(sizes), 3);
    expect(output).toEqual([expect.stringMatching(/^rod: \d+\.\d mm3$/)]);
    expect({ faces: stats?.faces, edges: stats?.edges }).toEqual({ faces: 10, edges: 24 });
    await client.updateExpression(doc, "L", "150");
    expect((await client.documentState(doc)).stats?.volume).toBeCloseTo(rodVolume({ ...sizes, L: 150 }), 3);
  }, LONG);
});

const { cos, sin, abs } = Math;
const XY_PLANE = '{ type: "datum", name: "XY" }';
/** An L of legs a and b, thick e, its inner corner rounded r: (a e + (b - e) e + (1 - pi/4) r^2) times its width. */
const BRACKET = (r) => (80 * 8 + (60 - 8) * 8 + (1 - PI / 4) * r * r) * 50;
const PLATE_AREA = (L) => L * 50 - 2 * PI * 16 - (20 * 8 + PI * 16);
/** Journals of addProfileSketch, each extruded: the volume and centroid it makes, then again once an expression changes. */
const PROFILES = [
  {
    title: "a rectangle on its centre, its sizes expressions",
    expressions: [["W", "60"], ["H", "40"]],
    code: `const s = await part.addProfileSketch({ plane: ${XY_PLANE}, shapes: [{ type: "rectangle", width: "W", height: "H", center: [10, "H/4"] }] });
await part.addFeature("extrude", { sketch: s, end: 10 });`,
    volume: 60 * 40 * 10,
    centroid: [10, 10, 5],
    topology: { faces: 6, edges: 12 },
    change: ["W", "80"],
    after: { volume: 80 * 40 * 10, centroid: [10, 10, 5] },
  },
  {
    title: "a rectangle on its lower left corner",
    expressions: [["h", "20"]],
    code: `const s = await part.addProfileSketch({ plane: ${XY_PLANE}, shapes: [{ type: "rectangle", width: 30, height: "h", corner: [5, -3] }] });
await part.addFeature("extrude", { sketch: s, end: 4 });`,
    volume: 30 * 20 * 4,
    centroid: [20, 7, 2],
    change: ["h", "26"],
    after: { volume: 30 * 26 * 4, centroid: [20, 10, 2] },
  },
  {
    title: "a circle away from the origin",
    expressions: [["L", "50"], ["D", "20"]],
    code: `const s = await part.addProfileSketch({ plane: ${XY_PLANE}, shapes: [{ type: "circle", diameter: "D", center: ["L", 0] }] });
await part.addFeature("extrude", { sketch: s, end: 8 });`,
    volume: PI * 100 * 8,
    centroid: [50, 0, 4],
    change: ["D", "30"],
    after: { volume: PI * 225 * 8, centroid: [50, 0, 4] },
  },
  {
    title: "a slot turned by an expression",
    expressions: [["L", "40"], ["A", "30"]],
    code: `const s = await part.addProfileSketch({ plane: ${XY_PLANE}, shapes: [{ type: "slot", length: "L", width: 10, center: ["L/2", 5], angle: "A" }] });
await part.addFeature("extrude", { sketch: s, end: 5 });`,
    volume: (40 * 10 + PI * 25) * 5,
    centroid: [20, 5, 2.5],
    along: 30,
    change: ["L", "60"],
    after: { volume: (60 * 10 + PI * 25) * 5, centroid: [30, 5, 2.5] },
  },
  {
    title: "a slot at a numeric angle below X",
    expressions: [["w", "8"]],
    code: `const s = await part.addProfileSketch({ plane: ${XY_PLANE}, shapes: [{ type: "slot", length: 30, width: "w", angle: -60 }] });
await part.addFeature("extrude", { sketch: s, end: 2 });`,
    volume: (30 * 8 + PI * 16) * 2,
    centroid: [0, 0, 1],
    along: -60,
    change: ["w", "12"],
    after: { volume: (30 * 12 + PI * 36) * 2, centroid: [0, 0, 1] },
  },
  {
    title: "a polygon of horizontal and vertical sides, an L from the origin",
    expressions: [["L", "50"], ["H", "40"]],
    code: `const s = await part.addProfileSketch({ plane: ${XY_PLANE}, shapes: [{ type: "polygon", points: [[0, 0], ["L", 0], ["L", 10], [10, 10], [10, "H"], [0, "H"]] }] });
await part.addFeature("extrude", { sketch: s, end: 5 });`,
    volume: (50 * 10 + 10 * 30) * 5,
    topology: { faces: 8, edges: 18 },
    change: ["H", "60"],
    after: { volume: (50 * 10 + 10 * 50) * 5 },
  },
  {
    title: "a triangle with sloped sides",
    expressions: [["B", "40"], ["Ht", "30"]],
    code: `const s = await part.addProfileSketch({ plane: ${XY_PLANE}, shapes: [{ type: "polygon", points: [[0, 0], ["B", 0], [10, "Ht"]] }] });
await part.addFeature("extrude", { sketch: s, end: 2 });`,
    volume: ((40 * 30) / 2) * 2,
    centroid: [50 / 3, 10, 1],
    change: ["B", "50"],
    after: { volume: ((50 * 30) / 2) * 2, centroid: [20, 10, 1] },
  },
  {
    title: "a plate with circles of one diameter",
    expressions: [["D", "10"]],
    code: `const s = await part.addProfileSketch({ plane: ${XY_PLANE}, shapes: [{ type: "rectangle", width: 50, height: 30 }, { type: "circles", diameter: "D", at: [[-15, 0], [15, 0]] }] });
await part.addFeature("extrude", { sketch: s, end: 6 });`,
    volume: (1500 - 2 * PI * 25) * 6,
    centroid: [0, 0, 3],
    change: ["D", "12"],
    after: { volume: (1500 - 2 * PI * 36) * 6, centroid: [0, 0, 3] },
  },
  {
    title: "points a hole drills through a block",
    expressions: [["a", "10"]],
    code: `const s = await part.addProfileSketch({ plane: ${XY_PLANE}, shapes: [{ type: "rectangle", width: 40, height: 30, corner: [0, 0] }] });
await part.addFeature("extrude", { sketch: s, end: 10 });
const at = await part.addProfileSketch({ plane: ${XY_PLANE}, shapes: [{ type: "points", at: [["a", 15], [30, 15]] }] });
await part.addFeature("hole", { sketch: at, diameter: 6, depthLimit: "throughBody" });`,
    volume: 12000 - 2 * PI * 90,
    centroid: [(12000 * 20 - PI * 90 * (10 + 30)) / (12000 - 2 * PI * 90), 15, 5],
    change: ["a", "14"],
    after: { volume: 12000 - 2 * PI * 90, centroid: [(12000 * 20 - PI * 90 * (14 + 30)) / (12000 - 2 * PI * 90), 15, 5] },
  },
  {
    title: "the plate of the profiles reference",
    expressions: [],
    code: PROFILE_PLATE,
    volume: PLATE_AREA(80) * 6,
    centroid: [0, (-(20 * 8 + PI * 16) * 13) / PLATE_AREA(80), 3],
    change: ["L", "100"],
    after: { volume: PLATE_AREA(100) * 6 },
  },
  {
    title: "the L bracket of the profiles reference, its inner corner named by the polygon's sides and rounded",
    expressions: [],
    code: PROFILE_BRACKET,
    volume: BRACKET(6),
    topology: { faces: 9, edges: 21 },
    change: ["r", "3"],
    after: { volume: BRACKET(3) },
  },
];

describe.skipIf(!binary)("profile sketches, against the real engine", () => {
  const engine = new EngineProcess(binary ?? "");
  const client = new EngineClient(async (request) => (await engine.request(new Uint8Array(request))).buffer);
  afterAll(() => engine.dispose());

  const play = async (text) => {
    const { doc } = await client.createPart("profile");
    const host = { name: "profile", save: async () => undefined, createPart: async (name, units) => (await client.createPart(name, units)).doc, show: async () => undefined };
    const { api, marks } = journalSession(client, doc, host);
    const checked = checkedApi(api);
    const call = (method, args) => dispatch(checked, method, args);
    const outcome = await asOneStep(client, doc, () => runScript(text, JOURNAL_METHODS, call, () => undefined, { worker: contextWorker, limits: { time: 60_000, steps: 10_000 } }).done, marks);
    return { doc, outcome };
  };
  const built = async (doc) => {
    const state = await client.documentState(doc);
    const sketches = state.features.filter((each) => each.type === "sketch").map((each) => ({ solved: each.info.solved, dof: each.info.dof, failed: each.info.failed ?? [], redundant: each.info.redundant ?? [] }));
    return { state, sketches, body: await client.measureBody(doc, {}) };
  };
  const HELD = { solved: true, dof: 0, failed: [], redundant: [] };
  const near = (got, wanted) => wanted.forEach((value, at) => expect(got[at], `coordinate ${at}`).toBeCloseTo(value, 3));

  for (const each of PROFILES) {
    it(`builds ${each.title}, fully constrained, and follows its expression`, async () => {
      const code = `${each.expressions.map(([name, formula]) => `await part.addExpression("${name}", "${formula}", "length");\n`).join("")}${each.code}`;
      const { doc, outcome } = await play(code);
      expect(outcome, code).toEqual({ kind: "done" });
      const { state, sketches, body } = await built(doc);
      expect(state.features.filter((feature) => feature.error !== "").map((feature) => `${feature.type}: ${feature.error}`)).toEqual([]);
      expect(sketches.length).toBeGreaterThan(0);
      for (const sketch of sketches) expect(sketch).toEqual(HELD);
      expect({ bodies: state.bodies.length, valid: state.stats?.valid }).toEqual({ bodies: 1, valid: true });
      expect(body.volume).toBeCloseTo(each.volume, 3);
      if (each.centroid) near(body.centroid, each.centroid);
      if (each.topology) expect({ faces: state.stats?.faces, edges: state.stats?.edges }).toEqual(each.topology);
      if (each.along !== undefined) {
        const [x, y] = body.principalAxes[0];
        const turn = (each.along * PI) / 180;
        expect(abs(x * cos(turn) + y * sin(turn)), "the slot lies along its angle").toBeCloseTo(1, 6);
      }
      await client.updateExpression(doc, ...each.change);
      const later = await built(doc);
      for (const sketch of later.sketches) expect(sketch).toEqual(HELD);
      expect(later.body.volume).toBeCloseTo(each.after.volume, 3);
      if (each.after.centroid) near(later.body.centroid, each.after.centroid);
    }, LONG);
  }
});

describe.skipIf(!binary)("the examples of the api_reference topics, against the real engine", () => {
  const engine = new EngineProcess(binary ?? "");
  const client = new EngineClient(async (request) => (await engine.request(new Uint8Array(request))).buffer);
  afterAll(() => engine.dispose());

  for (const topic of TOPICS)
    for (const example of topic.examples) {
      it(`runs "${example.title}" of the topic ${topic.name}, as run_journal runs it, one step of Undo of each document`, async () => {
        const { doc } = await client.createPart("example");
        const opened = [];
        const files = memoryFiles(client, { shown: opened });
        const host = { name: "example", save: async () => undefined, createPart: async (name, units) => (await client.createPart(name, units)).doc, show: async () => undefined, download: files.download, files };
        const output = [];
        const { api, marks } = journalSession(client, doc, host);
        const call = (method, args) => dispatch(checkedApi(api), method, args);
        const outcome = await asOneStep(client, doc, () => runScript(example.code, JOURNAL_METHODS, call, (line) => output.push(line), { worker: contextWorker, limits: { time: 60_000, steps: 10_000 } }).done, marks);
        expect(outcome, example.code).toEqual({ kind: "done" });
        for (const [each, mark] of marks) {
          // A file opened and left as it was has no step to join.
          expect(await client.steps(each), `document ${each}`).toBe(opened.includes(each) ? mark : mark + 1);
          const state = await client.documentState(each);
          expect(state.features.filter((feature) => feature.error !== "").map((feature) => `${feature.type}: ${feature.error}`)).toEqual([]);
        }
        if (example.printed) expect(output).toEqual(example.printed);
      }, LONG);
    }
});
