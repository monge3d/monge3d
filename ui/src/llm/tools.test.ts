// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import types from "virtual:monge3d-journal-types";
import { describe, expect, it } from "vitest";

import type { DocumentState, Mesh } from "../engine/types";
import { JOURNAL_METHODS } from "../macro/api";
import type { RunOutcome } from "../macro/sandbox";
import { paramsText, summarize, summaryDiff, summaryText } from "./describe";
import { apiReference } from "./reference";
import { createLlmTools, DATUM_GLOBALS, type LlmEngine, type LlmToolContext } from "./tools";

const block = (id: number, dz: number) => ({ id, type: "block", params: { dx: 10, dy: "w", dz, point: [0, 0, 0] }, suppressed: false, error: "", info: {}, inactive: false, dependsOn: [], name: "" });

/**
 * A part that holds one block of 10 by 20 by `dz`; `addFeature` of a block sets its height, one Undo
 * step each, and of a `sphere` adds a body of its own.
 */
function fakeEngine() {
  let history: { dz: number; spheres: number }[] = [{ dz: 5, spheres: 0 }];
  const sent: string[] = [];
  const sphere = (at: number) => ({ name: String(at + 2), kind: "solid", feature: at + 2, firstFace: 7 + at, faceCount: 1, firstEdge: 13, edgeCount: 0, firstVertex: 9, vertexCount: 0, stats: { volume: 4, area: 12, faces: 1, edges: 0, vertices: 0, valid: true } });
  const state = (): DocumentState => {
    const { dz, spheres } = history[history.length - 1] as { dz: number; spheres: number };
    return {
      features: [block(1, dz)],
      bodies: [
        { name: "1", kind: "solid", feature: 1, firstFace: 1, faceCount: 6, firstEdge: 1, edgeCount: 12, firstVertex: 1, vertexCount: 8, stats: { volume: 200 * dz, area: 400 + 60 * dz, faces: 6, edges: 12, vertices: 8, valid: true } },
        ...Array.from({ length: spheres }, (_, at) => sphere(at)),
      ],
      expressions: [{ name: "w", formula: "20", unit: "length", value: 20, error: "" }],
      units: "mm",
      current: 0,
      canUndo: history.length > 1,
      canRedo: false,
      hasSolid: true,
    } as unknown as DocumentState;
  };
  const mesh = (): Mesh => {
    const { dz } = history[history.length - 1] as { dz: number };
    return {
      faceRanges: new Uint32Array([1, 0, 3]),
      edgeRanges: new Uint32Array(),
      positions: new Float32Array([0, 0, 0, 10, 20, 0, 10, 0, dz]),
      normals: new Float32Array(9),
      indices: new Uint32Array([0, 1, 2]),
      edgePositions: new Float32Array(),
      bodyRanges: new Uint32Array([1, 6, 1, 12]),
    };
  };
  const faces = ["box:1:xmin", "box:1:zmax", "box:1:wall"];
  const fake = {
    documentState: async () => state(),
    tessellate: async () => mesh(),
    entityNames: async () => ({ faces, edges: ["edge(box:1:xmin|box:1:zmax)"], vertices: [], bodies: [] }),
    selectQuery: async (query: { kind: string; surface?: string[]; curve?: string[] }) => ({ kind: query.kind, ids: query.surface?.[0] === "plane" ? [1, 2] : query.surface?.[0] === "cylinder" ? [3] : query.curve?.[0] === "line" ? [1] : [], count: 0 }),
    evaluatePlane: async () => ({ origin: [0, 0, 0], x: [0, 1, 0], y: [0, 0, 1], normal: [-1, 0, 0] }),
    evaluateAxis: async () => ({ point: [0, 0, 5], direction: [0, 1, 0] }),
    measureAxis: async () => ({ point: [5, 5, 0], direction: [0, 0, 1] }),
    measureRadius: async () => ({ radius: 2.5, diameter: 5 }),
    measureArea: async () => 100,
    measureLength: async () => 20,
    expressions: async () => state().expressions,
    addExpression: async () => {},
    addFeature: async (_doc: number, type: string, params: { dz: number }) => {
      sent.push("feature.add");
      const last = history[history.length - 1] as { dz: number; spheres: number };
      history = [...history, type === "sphere" ? { ...last, spheres: last.spheres + 1 } : { ...last, dz: params.dz }];
      return 2;
    },
    steps: async () => history.length - 1,
    joinSteps: async (_doc: number, since: number) => {
      sent.push(`doc.join ${since}`);
      history = [...history.slice(0, since + 1), history[history.length - 1] as { dz: number; spheres: number }];
    },
    revert: async (_doc: number, steps: number) => {
      sent.push(`doc.revert ${steps}`);
      history = history.slice(0, steps + 1);
    },
    undo: async () => {
      sent.push("doc.undo");
      history = history.slice(0, -1);
    },
  };
  return { sent, engine: fake as unknown as LlmEngine };
}

/** A journal run without a worker: each line `height <n>` adds a block of that height, `sphere` a body, `print <text>` prints, `fail` fails at its line. */
const scripted: NonNullable<LlmToolContext["run"]> = (source, _language, call, print) => {
  const done = (async (): Promise<RunOutcome> => {
    const lines = source.split("\n");
    for (const [at, line] of lines.entries()) {
      const [word, rest] = [line.split(" ")[0], line.slice(line.indexOf(" ") + 1)];
      if (word === "height") await call("addFeature", ["block", { dx: 10, dy: 20, dz: Number(rest) }]);
      if (word === "sphere") await call("addFeature", ["sphere", { center: [0, 0, 0], diameter: 2 }]);
      if (word === "print") print(rest);
      if (word === "nomethod") await call("noSuchMethod", []).catch((error: Error) => print(error.message));
      if (word === "expression") await call("addExpression", [rest, "5"]);
      if (word === "raise") return { kind: "failed", message: rest, line: at + 1 };
      if (word === "fail") return { kind: "failed", message: "boom", line: at + 1 };
    }
    return { kind: "done" };
  })();
  return { done, stop: () => {} };
};

const tools = (extra: Partial<LlmToolContext> = {}) => {
  const fake = fakeEngine();
  const set = createLlmTools({ engine: fake.engine, doc: () => 4, host: { name: "plate", save: async () => {}, createPart: async () => 9, show: async () => {} }, run: scripted, selection: () => ["box:1:zmax"], ...extra });
  return { ...fake, set };
};
const textOf = (result: { content: { type: string; text?: string }[] }) => result.content.map((each) => each.text ?? "").join("\n");

describe("the summary of a part", () => {
  it("lists features, expressions, bodies with their measures and box, and the selection", async () => {
    const { set } = tools();
    const result = await set.call("describe_part", {});
    expect(result.isError).toBeUndefined();
    expect(textOf(result)).toBe(
      [
        "part plate, mm",
        "features (1):",
        "  1 block dx=10 dy=w dz=5 point=[0 0 0]",
        "expressions (1):",
        "  w = 20 -> 20 length",
        "bodies (1):",
        "  1 solid from 1: volume 1000 area 700 faces 6 edges 12 valid box 0 0 0 to 10 20 5",
        "selection (1):",
        "  box:1:zmax",
        "parametric: 1 feature values from named expressions, 2 fixed numbers; no pattern nor mirror",
      ].join("\n"),
    );
  });

  it("gives the same text for the same part, and keeps a part of 20 features under 2 KB", () => {
    const features = Array.from({ length: 20 }, (_, at) => ({
      ...block(at + 1, 5),
      type: at % 2 ? "extrude" : "sketch",
      params: at % 2 ? { sketch: at, start: 0, end: "t + 2", boolean: "unite", direction: [0, 0, 1], draft: { angle: 0 } } : { plane: { type: "datum", name: "XY" }, entities: Array(12).fill({}), constraints: Array(20).fill({}) },
    }));
    const state = { features, bodies: [], expressions: [], units: "mm", current: 0 } as unknown as DocumentState;
    const text = summaryText(summarize("bracket", state, null, []));
    expect(text).toBe(summaryText(summarize("bracket", structuredClone(state), null, [])));
    expect(text.length).toBeLessThan(2048);
    expect(text).toContain("2 extrude sketch=1 start=0 end=\"t + 2\" boolean=unite direction=[0 0 1]\n");
  });

  it("writes parameters short: references by name, lists of objects by count, long text cut", () => {
    expect(paramsText({ plane: { type: "face", name: "box:1:zmax" }, entities: [{}, {}], flag: true, empty: "" })).toBe("plane=box:1:zmax entities=[2] flag=true");
    expect(paramsText({ note: "x".repeat(200) }).length).toBeLessThanOrEqual(90);
  });

  it("tells lines gone, new and changed, or no change", () => {
    const state = (dz: number, name: string) => ({ features: [{ ...block(1, dz), name }], bodies: [], expressions: [], current: 0 }) as unknown as DocumentState;
    const before = summarize("p", state(5, ""), null, ["a"]);
    expect(summaryDiff(before, before)).toBe("no change");
    expect(summaryDiff(before, summarize("p", state(8, "Base"), null, ["b"]))).toBe(
      ["- selected: a", "- feature: 1 block dx=10 dy=w dz=5 point=[0 0 0]", '+ feature: 1 block "Base" dx=10 dy=w dz=8 point=[0 0 0]', "+ selected: b"].join("\n"),
    );
  });
});

describe("the tools", () => {
  it("lists render_view only when a renderer is given", () => {
    expect(tools().set.definitions.map((each) => each.name)).toEqual(["describe_part", "describe_entities", "run_journal", "set_requirements", "check_requirements", "undo", "api_reference"]);
    expect(tools({ render: async () => ({ png: "iVBOR" }) }).set.definitions.map((each) => each.name)).toContain("render_view");
  });

  it("runs a journal as one Undo step and answers its prints and the change of the part", async () => {
    const { set, sent } = tools();
    const result = await set.call("run_journal", { code: "height 8\nprint tall\nheight 12" });
    expect(result.isError).toBeUndefined();
    expect(textOf(result)).toBe(
      [
        "Journal ran",
        "printed:\ntall",
        "change:\n- feature: 1 block dx=10 dy=w dz=5 point=[0 0 0]\n+ feature: 1 block dx=10 dy=w dz=12 point=[0 0 0]\n" +
          "- body: 1 solid from 1: volume 1000 area 700 faces 6 edges 12 valid box 0 0 0 to 10 20 5\n+ body: 1 solid from 1: volume 2400 area 1120 faces 6 edges 12 valid box 0 0 0 to 10 20 12",
      ].join("\n"),
    );
    expect(sent).toEqual(["feature.add", "feature.add", "doc.join 0"]);
    const undone = await set.call("undo", {});
    expect(textOf(undone)).toContain("+ feature: 1 block dx=10 dy=w dz=5");
    expect(textOf(await set.call("undo", {}))).toBe("nothing to undo");
  });

  it("answers a failed run as an error with its line, and takes back what it did", async () => {
    const { set, sent } = tools();
    await set.call("run_journal", { code: "height 6" });
    const result = await set.call("run_journal", { code: "height 7\nheight 8\nfail\nheight 9" });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toBe("Journal failed at line 3: boom\nnothing was kept; the part is as before this run");
    expect(sent).toEqual(["feature.add", "feature.add", "feature.add", "doc.revert 1"]);
    expect(textOf(await set.call("describe_part", {}))).toContain("dz=6");
    expect(textOf(await set.call("run_journal", { code: "nomethod" }))).toContain("part.noSuchMethod does not exist");
  });

  it("asks the run to wait for calls not awaited", async () => {
    const given: unknown[] = [];
    const { set } = tools({ run: (source, language, call, print, options) => (given.push(options), scripted(source, language, call, print, options)) });
    await set.call("run_journal", { code: "print x" });
    expect(given).toEqual([{ settle: true, globals: DATUM_GLOBALS }]);
  });

  it("follows a failed run's message with its cause: a bracket, a method, an expression, a variable", async () => {
    const { set } = tools();
    expect(textOf(await set.call("run_journal", { code: "raise SyntaxError: Unexpected token\nawait part.addProfileSketch({ plane: XY, shapes: [\n]);" }))).toMatch(
      /^Journal failed at line 1: SyntaxError: Unexpected token; line 3: `\)` closes `\{` opened line 2: `\}` is missing before it\n/,
    );
    expect(textOf(await set.call("run_journal", { code: "raise TypeError: part.updateExpression is not a function" }))).toContain("part has no method updateExpression: updateExpression is setExpression here; nearest: setExpression, ");
    expect(textOf(await set.call("run_journal", { code: "raise ReferenceError: W is not defined" }))).toContain('W is an expression of the part, not a variable: write it inside a formula string, "w"');
    await set.call("run_journal", { code: "expression T\nfail" });
    expect(textOf(await set.call("run_journal", { code: "raise ReferenceError: T is not defined" }))).toContain("T was added by a run that failed and was not kept: add it again");
    await set.call("run_journal", { code: "expression T" });
    expect(textOf(await set.call("run_journal", { code: "raise ReferenceError: T is not defined" }))).toContain("variables do not survive from one run to the next");
  });

  it("says how many solid bodies a run leaves when it adds one", async () => {
    const { set } = tools();
    expect(textOf(await set.call("run_journal", { code: "sphere" }))).toMatch(/\+ body: 2 solid from 2: [^\n]+\nthe part now has 2 solid bodies$/);
    expect(textOf(await set.call("run_journal", { code: "height 7" }))).not.toContain("solid bodies");
  });

  it("describes faces and edges by name, and says which names are unknown", async () => {
    const { set } = tools();
    const result = await set.call("describe_entities", { names: ["box:1:xmin", "box:1:wall", "edge(box:1:xmin|box:1:zmax)", "nothing"] });
    expect(textOf(result)).toBe(
      [
        "face box:1:xmin: plane, normal (-1 0 0), area 100, feature 1 block",
        "face box:1:wall: cylinder, axis (5 5 0) (0 0 1), radius 2.5, area 100, feature 1 block",
        "edge edge(box:1:xmin|box:1:zmax): line, direction (0 1 0), length 20",
        "nothing: the part has no face, edge or vertex of this name",
      ].join("\n"),
    );
  });

  it("refuses bad arguments, unknown tools and a missing part as error results, never by throwing", async () => {
    const { set } = tools();
    expect(await set.call("describe_entities", { names: "box" })).toEqual({ content: [{ type: "text", text: "names is a list of strings" }], isError: true });
    expect((await set.call("run_journal", { code: "" })).isError).toBe(true);
    expect((await set.call("run_journal", { code: "x", language: "ruby" })).isError).toBe(true);
    expect((await set.call("render_view", { view: "iso" })).isError).toBe(true);
    expect((await set.call("nope", null)).isError).toBe(true);
    const none = createLlmTools({ engine: fakeEngine().engine, doc: () => null, host: { name: "p", save: async () => {}, createPart: async () => 1, show: async () => {} } });
    expect(textOf(await none.call("describe_part", {}))).toMatch(/^no part is open: run_journal works on a new empty part.*part\.newPart\("name"\)/);
    expect((await none.call("describe_part", {})).isError).toBeUndefined();
    expect((await none.call("undo", {})).isError).toBe(true);
    const broken = tools({ engine: { ...fakeEngine().engine, documentState: async () => Promise.reject(new Error("the engine stopped")) } as LlmEngine });
    expect(await broken.set.call("describe_part", {})).toEqual({ content: [{ type: "text", text: "the engine stopped" }], isError: true });
  });

  it("renders a view through the renderer given", async () => {
    const asked: unknown[] = [];
    const { set } = tools({
      render: async (request) => {
        asked.push(request);
        return { png: "iVBOR", legend: "F1 box:1:zmax" };
      },
    });
    expect(await set.call("render_view", { view: "top", labels: true, highlight: ["box:1:zmax"] })).toEqual({ content: [{ type: "image", mimeType: "image/png", data: "iVBOR" }, { type: "text", text: "F1 box:1:zmax" }] });
    expect(asked).toEqual([{ doc: 4, view: "top", labels: true, highlight: ["box:1:zmax"] }]);
    expect((await set.call("render_view", { view: "under" })).isError).toBe(true);
  });

  it("renders the displayed assembly whole while one of its components is the work part", async () => {
    const asked: { doc: number }[] = [];
    const { set } = tools({ displayed: () => 7, render: async (request) => (asked.push(request), { png: "iVBOR" }) });
    await set.call("render_view", { view: "iso" });
    expect(asked.map((each) => each.doc)).toEqual([7]);
  });

  it("runs a journal with no part open on a new empty part it creates and shows", async () => {
    const created: string[] = [];
    const fake = fakeEngine();
    const none = createLlmTools({ engine: fake.engine, doc: () => null, host: { name: "p", save: async () => {}, createPart: async (name) => (created.push(name), 9), show: async () => {} }, run: scripted });
    const result = await none.call("run_journal", { code: "height 7" });
    expect(result.isError).toBeUndefined();
    expect(created).toEqual(["model1"]);
    expect(fake.sent).toContain("feature.add");
  });
});

describe("the API reference", () => {
  it("is made from the declarations and the journal help: every method, the feature types, the examples", async () => {
    const reference = textOf(await tools().set.call("api_reference", {}));
    for (const method of JOURNAL_METHODS) expect(reference).toMatch(new RegExp(`\\n- part\\.${method}[(<]`));
    expect(reference).toContain("block");
    expect(reference).toContain("# Journal examples");
    expect(reference).toContain('await part.addFeature("block"');
    expect(reference).toBe(apiReference(undefined, types));
  });

  it("gives the parameters of a feature type, and refuses an unknown one", async () => {
    const { set } = tools();
    expect(textOf(await set.call("api_reference", { feature: "block" }))).toMatch(/^parameters of addFeature\("block", \{\.\.\.\}\):\n- \w+\??: /);
    expect((await set.call("api_reference", { feature: "nope" })).isError).toBe(true);
    expect(textOf(await set.call("api_reference", { topic: "recipes" }))).toMatch(/^A complete parametric part\./);
    expect(textOf(await set.call("api_reference", { topic: "profiles" }))).toMatch(/^part\.addProfileSketch\(profile: ProfileSketch\): Promise<number>: /);
    expect(await set.call("api_reference", { topic: "bielle" })).toMatchObject({ content: [{ type: "text", text: expect.stringMatching(/^no topic bielle; topic is workshops, appearance, assemblies, drafting, files, history, layers, parametric, pmi, profiles, recipes, requirements, shapes, sheetmetal, simulation, terms\n/) }], isError: true });
  });

  it("gives a method of part asked as a feature, named as here or as another API does, and all of them for part", async () => {
    const { set } = tools();
    expect(textOf(await set.call("api_reference", { feature: "addExpression" }))).toMatch(/^part\.addExpression\(name: string, formula: string[^\n]*\): Promise<void>: Adds an expression/);
    expect(textOf(await set.call("api_reference", { feature: "measureBody" }))).toMatch(/^part\.measureBody\(/);
    expect(textOf(await set.call("api_reference", { feature: "updateExpression" }))).toMatch(/^updateExpression is setExpression here\.\npart\.setExpression\(/);
    expect(textOf(await set.call("api_reference", { feature: "expression" }))).toMatch(/^expression is expressions here\.\npart\.expressions\(\)/);
    expect(textOf(await set.call("api_reference", { feature: "delete" }))).toMatch(/^delete is removeFeature, or removeExpression, or removeComponent here\.\npart\.removeFeature\(/);
    const all = textOf(await set.call("api_reference", { feature: "part" }));
    for (const method of JOURNAL_METHODS) expect(all).toMatch(new RegExp(`\\n- part\\.${method}[(<]`));
    expect(all).toContain("XY, XZ, YZ (run_journal only)");
    expect(textOf(await set.call("api_reference", { feature: "frobnicate" }))).toMatch(/^no feature type or method of part frobnicate; nearest feature types: /);
  });
});
