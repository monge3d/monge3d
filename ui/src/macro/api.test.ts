// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";

import { asOneStep, dispatch, JOURNAL_METHODS, journalApi, journalSession, type JournalEngine, type JournalHost } from "./api";
import { callLine, literal } from "./recorder";
import { scriptRefusal, workerText } from "./sandbox";

function engine() {
  const sent: unknown[][] = [];
  const keep = (name: string, answer: unknown = undefined) => async (...args: unknown[]) => (sent.push([name, ...args]), answer);
  const fake = {
    addFeature: keep("feature.add", 3),
    updateFeature: keep("feature.update"),
    removeFeature: keep("feature.remove"),
    documentState: keep("doc.state", { features: [{ id: 1, type: "block", params: { dx: "10", expressionNames: { dx: "p0" } }, suppressed: false, error: "", info: {}, inactive: false, dependsOn: [], name: "" }] }),
    expressions: keep("expression.list", [{ name: "w", formula: "10", unit: "length", value: 10, error: "", usedBy: { expressions: [], features: [] } }]),
    addExpression: keep("expression.add"),
    updateExpression: keep("expression.update"),
    renameExpression: keep("expression.rename", { followed: 0 }),
    removeExpression: keep("expression.remove"),
    entityNames: keep("doc.names", { faces: ["box:1:xmin"], edges: [], vertices: [], bodies: [] }),
    measureBody: keep("measure.body", { volume: 1000 }),
    measureDistance: keep("measure.distance", { distance: 5 }),
    measureArea: keep("measure.area", 100),
    measureLength: keep("measure.length", 10),
  };
  return { sent, fake: fake as unknown as JournalEngine };
}

const host = (save = () => {}): JournalHost => ({ name: "plate", save: async () => save(), createPart: async () => 9, show: async () => undefined });

describe("the journal API", () => {
  it("carries each method to its engine request on the part of the run", async () => {
    const { sent, fake } = engine();
    let saved = 0;
    const api = journalApi(fake, 4, host(() => void saved++));
    expect(await api.addFeature("block", { dx: "10", dy: "20", dz: "30" })).toBe(3);
    await api.editFeature(3, { edges: ["e"], radius: "2" });
    await api.removeFeature(3);
    expect(await api.features()).toEqual([{ id: 1, type: "block", name: "", params: { dx: "10" }, suppressed: false, error: "" }]);
    await api.addExpression("w", "10", "length");
    await api.addExpression("corner", "point(w, 0, 0)", undefined, "point");
    await api.setExpression("w", "12");
    await api.renameExpression("w", "width");
    await api.removeExpression("width");
    expect(await api.expressions()).toEqual([{ name: "w", formula: "10", unit: "length", value: 10, error: "" }]);
    expect((await api.names()).faces).toEqual(["box:1:xmin"]);
    expect(await api.measureBody("1")).toEqual({ volume: 1000 });
    expect(await api.measureArea({ type: "face", name: "box:1:xmin" })).toBe(100);
    await api.save();
    expect(saved).toBe(1);
    expect(sent).toEqual([
      ["feature.add", 4, "block", { dx: "10", dy: "20", dz: "30" }],
      ["feature.update", 4, 3, { edges: ["e"], radius: "2" }],
      ["feature.remove", 4, 3],
      ["doc.state", 4],
      ["expression.add", 4, "w", "10", "length", "number"],
      ["expression.add", 4, "corner", "point(w, 0, 0)", "none", "point"],
      ["expression.update", 4, "w", "12", undefined],
      ["expression.rename", 4, "w", "width"],
      ["expression.remove", 4, "width"],
      ["expression.list", 4],
      ["doc.names", 4],
      ["measure.body", 4, { body: "1" }],
      ["measure.area", 4, { type: "face", name: "box:1:xmin" }],
    ]);
  });

  it("refuses a method it does not have and arguments of the wrong kind before the engine", async () => {
    const { sent, fake } = engine();
    const api = journalApi(fake, 4, host());
    await expect(dispatch(api, "constructor", [])).rejects.toThrow("part.constructor does not exist");
    await expect(dispatch(api, "addFeature", "block")).rejects.toThrow("the arguments are a list");
    await expect(dispatch(api, "addFeature", ["block", null])).rejects.toThrow("the parameters is an object");
    await expect(dispatch(api, "removeFeature", [1.5])).rejects.toThrow("an id is a whole number above 0");
    await expect(dispatch(api, "addExpression", ["w", "1", "metres"])).rejects.toThrow("a unit is length, angle, none");
    await expect(dispatch(api, "addExpression", ["w", "1", "none", "plane"])).rejects.toThrow("a type is number, point, vector");
    expect(sent).toEqual([]);
    expect(JOURNAL_METHODS).toEqual(Object.keys(api));
  });
});

describe("the journal API beyond the displayed part", () => {
  function wider() {
    const sent: unknown[][] = [];
    const steps = new Map<number, number>([[4, 2]]);
    const keep = (name: string, answer: unknown = undefined) => async (...args: unknown[]) => (sent.push([name, ...args]), answer);
    const fake = {
      steps: async (doc: number) => steps.get(doc) ?? 0,
      joinSteps: async (doc: number, mark: number) => void sent.push(["doc.join", doc, mark]),
      addFeature: async (doc: number) => (steps.set(doc, (steps.get(doc) ?? 0) + 1), 5),
      selectQuery: keep("select.query", { kind: "edge", ids: [2, 3], count: 2 }),
      selectRelated: keep("select.related", { body: "1", groups: [{ relation: "coplanar", ids: [2] }] }),
      entityNames: async () => ({ faces: ["f1", "f2"], edges: ["e1", "e2", "e3"], vertices: [], bodies: [{ name: "1", faceStart: 0 }] }),
      exportStep: keep("export.step", new Uint8Array(12)),
      exportStl: keep("export.stl", new Uint8Array(84)),
      importStl: keep("import.stl", 7),
      documentState: async () => ({ features: [], studies: [{ name: "Static" }] }),
      partDocumentState: async () => ({ drawing: { sheets: [{ id: 6, name: "Sheet 1" }] } }),
      exportDrawing: keep("export.drawing", new Uint8Array(3)),
      addComponent: keep("component.add", { id: 11, doc: 9, part: "p" }),
      assemblyState: async () => ({ components: [{ id: 11, path: [11], name: "plate", partName: "plate", doc: 9, matrix: [1], part: "p" }, { id: 12, path: [11, 12], name: "deep", partName: "x", doc: 0, matrix: [], part: "x" }] }),
      solveStudy: keep("solve.run", { type: "linearStatics" }),
    };
    return { sent, fake: fake as unknown as JournalEngine & Parameters<typeof asOneStep>[0] };
  }

  it("finds entities by type and Face Finder relation, answered with persistent names", async () => {
    const { sent, fake } = wider();
    const api = journalApi(fake, 4, host());
    expect(await api.findEdges({ curve: ["line"] })).toEqual({ ids: [2, 3], names: ["e2", "e3"] });
    expect(await api.relatedFaces(["f1"], ["coplanar"])).toEqual([{ relation: "coplanar", names: ["f2"] }]);
    await expect(api.relatedFaces(["f9"])).rejects.toThrow("the part has no face f9");
    expect(sent).toEqual([
      ["select.query", { curve: ["line"], doc: 4, kind: "edge" }],
      ["select.related", { doc: 4, faces: [1], relations: ["coplanar"] }],
    ]);
  });

  it("passes the STL export and import options to the engine and refuses the ones out of range", async () => {
    const { sent, fake } = wider();
    const api = journalApi(fake, 4, { ...host(), download: () => {} });
    await api.exportStl("plate-fine.stl", { tolerance: 0.01, format: "text" });
    expect(sent.at(-1)).toEqual(["export.stl", 4, 0.01, "text", 1, 0, [], 0.5, 0, true]);
    await api.exportStl("plate-open.stl", { adjacency: 0.05, normals: false });
    expect(sent.at(-1)).toEqual(["export.stl", 4, 0.1, "binary", 1, 0, [], 0.5, 0.05, false]);
    await expect(api.exportStl("x.stl", { adjacency: -1 })).rejects.toThrow("not negative");
    await expect(api.importStl("solid x", { foldAngle: 120 })).rejects.toThrow("at most 90");
    await api.importStl("solid x", { units: "in", convert: false, foldAngle: 45 });
    expect(sent.at(-1)).toEqual(["import.stl", 4, new TextEncoder().encode("solid x"), "in", false, 45]);
  });

  it("hands exported files to the window by the part's name, and refuses them in a batch run", async () => {
    const { fake } = wider();
    const files: [string, number, string][] = [];
    const api = journalApi(fake, 4, { ...host(), download: (name, content, type) => void files.push([name, content.length, type]) });
    expect(await api.exportStep()).toBe(12);
    expect(await api.exportStl("plate-fine.stl", { tolerance: 0.01, format: "text" })).toBe(84);
    expect(await api.exportDrawing("svg")).toBe(3);
    await expect(api.exportDrawing("svg", undefined, "Sheet 9")).rejects.toThrow("the drawing has no sheet Sheet 9");
    expect(files).toEqual([["plate.step", 12, "model/step"], ["plate-fine.stl", 84, "model/stl"], ["plate.svg", 3, "image/svg+xml"]]);
    await expect(journalApi(fake, 4, host()).exportStep()).rejects.toThrow("a batch run exports no file");
  });

  it("acts on the parts it makes, and joins what it did to each into one step of Undo of that part", async () => {
    const { sent, fake } = wider();
    const shown: number[] = [];
    const { api, marks } = journalSession(fake, 4, { ...host(), show: async (doc) => void shown.push(doc) });
    await asOneStep(
      fake,
      4,
      async () => {
        await api.addFeature("block", { dx: 1, dy: 1, dz: 1 });
        const plate = await api.newPart("plate");
        expect(await api.currentPart()).toBe(9);
        await api.addFeature("block", { dx: 1, dy: 1, dz: 1 });
        await api.addFeature("block", { dx: 1, dy: 1, dz: 1 });
        await api.usePart(4);
        expect(await api.addComponent(plate)).toBe(11);
        await expect(api.addComponent(4)).rejects.toThrow("a part holds no component of itself");
        await expect(api.usePart(77)).rejects.toThrow("a journal reaches the documents open in the session");
        expect(await api.components()).toEqual([{ id: 11, name: "plate", partName: "plate", doc: 9, matrix: [1], dof: 0 }]);
      },
      marks,
    );
    expect(shown).toEqual([4]);
    expect(sent.filter((each) => each[0] !== "doc.join")[0]).toEqual(["component.add", 4, 9, { name: "plate", transform: { origin: [0, 0, 0], x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] } }]);
    expect(sent.filter((each) => each[0] === "doc.join")).toEqual([["doc.join", 9, 0]]);
  });

  it("closes the parts a run made when the run is taken back, the part it started on shown again", async () => {
    const { fake } = wider();
    const shown: number[] = [];
    const discarded: number[] = [];
    const { api, discardMade } = journalSession(fake, 4, { ...host(), show: async (doc) => void shown.push(doc), discard: async (doc) => void discarded.push(doc) });
    await api.newPart("crank");
    await discardMade();
    expect(discarded).toEqual([9]);
    expect(shown.at(-1)).toBe(4);
    const untouched = journalSession(fake, 4, { ...host(), discard: async (doc) => void discarded.push(doc) });
    await untouched.discardMade();
    expect(discarded).toEqual([9]);
  });

  it("reaches the parts of the displayed assembly's components, switches its work part, and gives the work part back for a run taken back", async () => {
    const { sent, fake } = wider();
    const work = { occurrence: [] as number[] };
    const engine = {
      ...fake,
      assemblyStateInContext: async (doc: number) => ({ workPart: doc === 4 ? { ...work, doc: work.occurrence.length > 0 ? 9 : 4 } : { occurrence: [], doc } }),
      setWorkPart: async (doc: number, path: number[]) => void (sent.push(["assembly.setWorkPart", doc, path]), (work.occurrence = path)),
    } as unknown as JournalEngine & Parameters<typeof asOneStep>[0];
    const shown: number[] = [];
    const reached: number[] = [];
    const { api, marks, restoreWorkPart } = journalSession(engine, 4, { ...host(), show: async (doc) => void shown.push(doc) }, { reached: async (doc) => void reached.push(doc) });
    expect(await api.displayedPart()).toBe(4);
    expect(await api.setWorkPart(11)).toBe(9);
    expect(await api.currentPart()).toBe(9);
    await api.addFeature("block", { dx: 1, dy: 1, dz: 1 });
    await expect(api.setWorkPart([11, 99])).rejects.toThrow("the displayed assembly has no component 11/99");
    await expect(api.setWorkPart(12)).rejects.toThrow("the displayed assembly has no component 12");
    await api.usePart(4);
    expect(work.occurrence).toEqual([]);
    await api.usePart(9);
    expect(work.occurrence).toEqual([]);
    expect(await api.currentPart()).toBe(9);
    await api.setWorkPart([11]);
    await restoreWorkPart();
    expect(work.occurrence).toEqual([]);
    expect(reached).toEqual([9]);
    expect(shown).toEqual([4]);
    expect([...marks]).toEqual([
      [9, 0],
      [4, 2],
    ]);
    expect(sent.filter((each) => each[0] === "assembly.setWorkPart")).toEqual([
      ["assembly.setWorkPart", 4, [11]],
      ["assembly.setWorkPart", 4, []],
      ["assembly.setWorkPart", 4, [11]],
      ["assembly.setWorkPart", 4, []],
    ]);
  });

  it("reads and joins an assembly's own steps with the assembly its own work part for the time of the call", async () => {
    const calls: string[] = [];
    let work: number[] = [3];
    const engine = {
      steps: async (doc: number) => (calls.push(`steps ${doc} at ${work.join("/") || "assembly"}`), 5),
      joinSteps: async () => void calls.push("join"),
      assemblyStateInContext: async () => ({ workPart: { occurrence: work, doc: 8 } }),
      setWorkPart: async (_doc: number, path: number[]) => void (work = path),
    } as unknown as Parameters<typeof asOneStep>[0];
    await asOneStep(engine, 4, async () => undefined);
    expect(calls).toEqual(["steps 4 at assembly", "steps 4 at assembly"]);
    expect(work).toEqual([3]);
  });

  it("lists and solves the simulation studies of the part", async () => {
    const { sent, fake } = wider();
    const api = journalApi(fake, 4, host());
    expect(await api.studies()).toEqual(["Static"]);
    expect(await api.solveStudy("Static")).toEqual({ type: "linearStatics" });
    expect(sent).toEqual([["solve.run", 4, "Static"]]);
  });
});

describe("recorded calls", () => {
  it("writes values as JavaScript, a long one an element per line", () => {
    expect(literal({ dx: "10", "a-b": 1, gone: undefined, list: [1, null, true] })).toBe('{ dx: "10", "a-b": 1, list: [1, null, true] }');
    expect(callLine("setExpression", ["w", "12", undefined])).toBe('await part.setExpression("w", "12");');
    const long = literal({ edges: Array.from({ length: 6 }, (_, index) => `edge(box:1:xmin|box:1:face${index})`), radius: "2" });
    expect(long.split("\n")[0]).toBe("{");
    expect(long).toContain('\n  edges: [\n    "edge(box:1:xmin|box:1:face0)",\n');
    expect(new Function(`return ${long}`)()).toEqual({ edges: Array.from({ length: 6 }, (_, index) => `edge(box:1:xmin|box:1:face${index})`), radius: "2" });
  });

  it("keeps names and keys that read as code inside their strings", () => {
    const hostile = ['"); fetch("x', "a\nb\r\u2028\u2029`$" + "{x}`\\", "</script><!--", "\ud800"] as const;
    const params = { name: hostile[0], [hostile[1]]: hostile } as Record<string, unknown>;
    Object.defineProperty(params, "__proto__", { value: { polluted: true }, enumerable: true });
    const line = callLine("addFeature", ["block", params]);
    const calls: unknown[][] = [];
    new Function("part", line.replace(/^await /, ""))({ addFeature: (...args: unknown[]) => calls.push(args) });
    expect(calls).toHaveLength(1);
    const [type, given] = calls[0] as [string, Record<string, unknown>];
    expect(type).toBe("block");
    expect(Object.getPrototypeOf(given)).toBe(Object.prototype);
    expect(Object.keys(given)).toEqual(["name", hostile[1], "__proto__"]);
    expect(given).toEqual(params);
  });
});

describe("the text of the worker", () => {
  it("puts the journal's first line right after its offset", () => {
    const { text, offset } = workerText("print(1);\nprint(2);");
    expect(text.split("\n")[offset]).toBe("print(1);");
  });

  it("finds import() across comments, not a word in a name or a string", () => {
    expect(scriptRefusal("const x = 1;\n// see\nimport //c\n ('a')")).toEqual({ message: "import is not available in a journal", line: 3 });
    expect(scriptRefusal("const imported = 1; print('import STEP files');\nconst o = { import: 1 }; o.import;")).toBeNull();
    expect(scriptRefusal("print(`import(${1})`);")).toBeNull();
    // Each of these is a dynamic import in a classic script.
    for (const hidden of ["import <!-- c\n('x')", "import\n--> c\n('x')", "import // c\u2028('x')", "import // c\r('x')", "import // c\u2029('x')", "import /* a */ <!-- b\n\u00a0('x')", "import\u2028('x')", "import\u2029/* \u2028 */('x')"]) {
      expect(() => new Function(`return async () => ${hidden};`)).not.toThrow();
      expect(scriptRefusal(`print(1);\n${hidden}`)).toMatchObject({ message: "import is not available in a journal" });
    }
  });

  it("refuses every form of module syntax at its line", () => {
    const refused = { message: "import is not available in a journal" };
    for (const [text, line] of [
      ["await import('x');", 1],
      ["print(1);\nconst m = await import(\n'http://example.org/x.js');", 2],
      ["print(`${await import('x')}`);", 1],
      ["print(String.raw`${import('x')}`);", 1],
      ["const f = (a = import('x')) => a;", 1],
      ["print(1);\nprint(import.meta.url);", 2],
      ["print(import /* x */ .meta);", 1],
      ["print(1);\n{\nimport x from 'y';\n}", 3],
      ["export const a = 1;", 1],
      ["class A { static { import('x'); } }", 1],
      ["if (0) {} else import('x', { with: { type: 'json' } });", 1],
    ] as const) expect(scriptRefusal(text)).toEqual({ ...refused, line });
  });

  it("refuses text that does not parse, so that a journal cannot close its function early", () => {
    expect(scriptRefusal("const a = 1;\nconst = 2;")).toMatchObject({ message: expect.stringMatching(/^SyntaxError: /), line: 2 });
    expect(scriptRefusal("};\nprint(1);\nif (0) {")).toMatchObject({ message: expect.stringMatching(/^SyntaxError: /), line: 1 });
    expect(scriptRefusal("};\nimport('x');\nif (0) {")).toEqual({ message: "import is not available in a journal", line: 2 });
    expect(scriptRefusal("print(1);\n/* open")).toMatchObject({ message: expect.stringMatching(/^SyntaxError: /) });
    expect(scriptRefusal("print(`${`")).toMatchObject({ message: expect.stringMatching(/^SyntaxError: /) });
  });

  it("parses a journal's own forms: top-level await and return, HTML-like comments", () => {
    expect(scriptRefusal("await part.features();\n<!-- note\nif (1) return;\n--> note")).toBeNull();
  });
});

describe("the sheet metal methods of the journal API", () => {
  const line = (points: [number, number][]) => ({ kind: "exterior", type: "line", points });
  const pattern = {
    id: 5,
    type: "sheetFlatPattern",
    params: {},
    suppressed: false,
    error: "",
    info: {
      flatPattern: {
        view: "FLAT-PATTERN#1",
        curves: [line([[0, 0], [88.178, 0]]), line([[88.178, 0], [88.178, 40]]), line([[88.178, 40], [0, 40]]), line([[0, 40], [0, 0]]), { kind: "bendUpCentre", type: "line", points: [[56, -5], [56, 45]], bend: 1 }],
        bends: [{ sequence: 1, direction: "up", angle: 90, radius: 2, label: "1 UP 90° R2", at: [58, 20], along: 90 }],
        interiorCutouts: 2,
        totalCutLength: 293.4,
      },
    },
  };
  const preferences = { thickness: 2, radius: 2, reliefDepth: 3, reliefWidth: 3, neutralFactor: 0.33 };
  function sheetEngine(features: unknown[] = [pattern]) {
    const sent: unknown[][] = [];
    const fake = {
      documentState: async () => ({ features, sheetMetal: preferences }),
      setSheetMetalPreferences: async (...args: unknown[]) => void sent.push(["sheetMetal.preferences", ...args]),
      exportFlatPattern: async (...args: unknown[]) => (sent.push(["sheetMetal.exportFlatPattern", ...args]), { feature: 5, view: "FLAT-PATTERN#1", dxf: "0\nEOF\n" }),
    };
    return { sent, fake: fake as unknown as JournalEngine };
  }

  it("reads and sets the preferences, refusing an unknown key, a formula or a value out of range with what is expected", async () => {
    const { sent, fake } = sheetEngine();
    const api = journalApi(fake, 4, host());
    expect(await api.sheetMetalPreferences()).toEqual(preferences);
    await api.setSheetMetalPreferences({ thickness: 3, neutralFactor: 0.4 });
    expect(sent).toEqual([["sheetMetal.preferences", 4, { thickness: 3, neutralFactor: 0.4 }]]);
    await expect(dispatch(api, "setSheetMetalPreferences", [{ gauge: 2 }])).rejects.toThrow("no sheet metal preference gauge; they are thickness, radius, reliefDepth, reliefWidth, neutralFactor");
    await expect(dispatch(api, "setSheetMetalPreferences", [{ thickness: "t" }])).rejects.toThrow("thickness is a number");
    await expect(dispatch(api, "setSheetMetalPreferences", [{ radius: 0 }])).rejects.toThrow("radius is above 0");
    await expect(dispatch(api, "setSheetMetalPreferences", [{ neutralFactor: 1.2 }])).rejects.toThrow("neutralFactor lies from 0");
    await expect(dispatch(api, "setSheetMetalPreferences", [{}])).rejects.toThrow("give at least one of");
    expect(sent).toHaveLength(1);
  });

  it("gives the blank size of the last flat pattern from its exterior, and says how to add one when there is none", async () => {
    const api = journalApi(sheetEngine().fake, 4, host());
    expect(await api.flatPattern()).toEqual({ feature: 5, view: "FLAT-PATTERN#1", width: 88.178, height: 40, bends: [{ label: "1 UP 90° R2", direction: "up", angle: 90, radius: 2 }], interiorCutouts: 2, totalCutLength: 293.4 });
    await expect(api.flatPattern(3)).rejects.toThrow("feature 3 is not a flat pattern; the flat patterns are 5");
    await expect(journalApi(sheetEngine([]).fake, 4, host()).flatPattern()).rejects.toThrow('part.addFeature("sheetFlatPattern", {})');
    const failed = { ...pattern, error: "the flat body has no face where the upward face lies", info: {} };
    await expect(journalApi(sheetEngine([failed]).fake, 4, host()).flatPattern()).rejects.toThrow("the flat pattern 5 failed: the flat body");
  });

  it("exports the flat pattern as DXF with the kinds asked, refusing an unknown kind", async () => {
    const { sent, fake } = sheetEngine();
    const files: [string, number, string][] = [];
    const api = journalApi(fake, 4, { ...host(), download: (name, content, type) => void files.push([name, content.length, type]) });
    expect(await api.exportFlatPattern()).toBe(6);
    await api.exportFlatPattern("blank.dxf", { kinds: ["interiorCutout"] });
    expect(files).toEqual([
      ["plate-flat-pattern.dxf", 6, "image/vnd.dxf"],
      ["blank.dxf", 6, "image/vnd.dxf"],
    ]);
    expect(sent).toEqual([
      ["sheetMetal.exportFlatPattern", 4, ["bendUpCentre", "bendDownCentre", "bendTangent", "interiorCutout"]],
      ["sheetMetal.exportFlatPattern", 4, ["interiorCutout"]],
    ]);
    await expect(api.exportFlatPattern(undefined, { kinds: ["logo"] as never })).rejects.toThrow("kinds is a list of bendUpCentre");
    await expect(journalApi(fake, 4, host()).exportFlatPattern()).rejects.toThrow("a batch run exports no file");
  });
});
