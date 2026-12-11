// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";

import type { JournalApi } from "../macro/api";
import { checkedApi, checkFeature, closest, lenientParams } from "./checks";

const part = {
  names: async () => ({ faces: ["extrude:2:end", "extrude:2:start", "extrude:2:side:11"], edges: ["edge(extrude:2:end|extrude:2:side:11)"], vertices: [], bodies: [] }),
  features: async () => [
    { id: 1, type: "sketch" },
    { id: 2, type: "extrude" },
    { id: 3, type: "datumPlane" },
  ],
};
const sketch = (plane: unknown) => ({ plane, entities: [], constraints: [] });
const refusal = (type: unknown, params: unknown, adding = true) =>
  checkFeature(type, params, part, adding).then(
    () => "",
    (error: Error) => error.message,
  );

describe("the checks of a feature a model adds", () => {
  it("let valid parameters through", async () => {
    expect(await refusal("sketch", sketch({ type: "datum", name: "XY" }))).toBe("");
    expect(await refusal("sketch", sketch({ type: "face", name: "extrude:2:end" }))).toBe("");
    expect(await refusal("sketch", sketch({ type: "feature", id: 3 }))).toBe("");
    expect(await refusal("edgeBlend", { edges: ["edge(extrude:2:end|extrude:2:side:11)"], radius: 2 })).toBe("");
  });

  it("name the nearest feature types for an unknown one", async () => {
    const message = await refusal("extru", {});
    expect(message).toMatch(/^no feature type "extru"; nearest: extrude, /);
    expect(message).toMatch(/api_reference lists all \d+$/);
  });

  it("lead with the feature another program's name stands for", async () => {
    expect(await refusal("fillet", {})).toBe('no feature type "fillet": fillet is called edgeBlend here; api_reference({feature: "edgeBlend"}) gives its parameters');
    expect(await refusal("Extruded Cut", {})).toBe('no feature type "Extruded Cut": Extruded Cut is called extrude with boolean: "subtract" here; api_reference({feature: "extrude"}) gives its parameters');
    expect(await refusal("EdgeBlend", {})).toMatch(/^no feature type "EdgeBlend": EdgeBlend is called edgeBlend here; /);
  });

  it("list the parameters for an unknown or a missing one", async () => {
    const unknown = await refusal("extrude", { sketch: 1, end: 5, distance: 3 });
    expect(unknown).toMatch(/^extrude has no parameter distance; its parameters \(\? optional\): .*\bend\b/);
    expect(unknown).toContain("sketch");
    expect(unknown).toContain('api_reference({feature: "extrude"})');
    expect(await refusal("sketch", { plane: { type: "datum", name: "XY" }, entities: [] })).toMatch(/^sketch needs constraints; its parameters/);
  });

  it("say what a plane is and which the part has", async () => {
    const guessed = await refusal("sketch", sketch({ kind: "datum", id: 1 }));
    expect(guessed).toBe(
      'plane: it has no type (keys given: kind, id); expected { type: "datum", name: "XY" | "XZ" | "YZ" } | { type: "face", name } | { type: "feature", id } (a datumPlane or datumCsys) | { type: "embedded", kind: "datumPlane", params }; datum planes here: XY, XZ, YZ; datum features: datumPlane id 3',
    );
    expect(await refusal("sketch", sketch({ type: "datum", id: 1 }))).toMatch(/^plane: no datum plane without a name; expected /);
    expect(await refusal("sketch", sketch({ type: "datum", name: "Top" }))).toMatch(/^plane: no datum plane "Top"; /);
    expect(await refusal("sketch", sketch({ type: "feature", id: 2 }))).toMatch(/^plane: feature 2 \(extrude\) is not a datum; /);
    expect(await refusal("sketch", sketch({ type: "plane", name: "XY" }))).toMatch(/^plane: no kind of plane "plane"; /);
    expect(await refusal("sketch", sketch({ type: "face", name: "extrude:2:top" }))).toBe("plane: the part has no face extrude:2:top; nearest: extrude:2:end, extrude:2:start, extrude:2:side:11");
    expect(await refusal("mirrorFeature", { features: [2], plane: "XY" })).toMatch(/^plane: "XY" is not a plane; /);
  });

  it("say how faces and edges are named when a name is not the part's", async () => {
    const message = await refusal("edgeBlend", { edges: ["edge(extrude:2:side:11|extrude:2:end)"], radius: 2 });
    expect(message).toBe(
      "edges: the part has no edge edge(extrude:2:side:11|extrude:2:end); an edge is named edge(<face>|<face>) by its two faces, sorted; nearest: edge(extrude:2:end|extrude:2:side:11); describe_part, describe_entities and part.names() give them",
    );
    expect(await refusal("edgeBlend", { edges: ["edge(extrude:2:side:11|extrude:2:end)"], radius: 2 }, false)).toBe("");
  });

  it("orders names by the start they share", () => {
    expect(closest("box:1:zmx", ["extrude:2:end", "box:1:zmax", "box:1:xmin"], 2)).toEqual(["box:1:zmax", "box:1:xmin"]);
  });
});

describe("the journal API a model's journal reaches", () => {
  const engineError = new Error("[json.exception.out_of_range.403] key 'end' not found");
  const api = {
    names: part.names,
    features: async () => (await part.features()).map((each) => ({ ...each, name: "", params: {}, suppressed: false, error: "" })),
    addFeature: async () => Promise.reject(engineError),
    editFeature: async () => Promise.reject(engineError),
    addProfileSketch: async () => 7,
  } as unknown as JournalApi;

  it("refuses before the engine, and follows the engine's words on malformed parameters with the ones expected", async () => {
    const checked = checkedApi(api);
    await expect(checked.addFeature("sketch", sketch({ kind: "datum" }) as never)).rejects.toThrow(/^plane: it has no type/);
    await expect(checked.addFeature("extrude", { sketch: 1, end: 5 })).rejects.toThrow(/^extrude: \[json\.exception\.out_of_range\.403\] key 'end' not found; its parameters \(\? optional\): /);
    await expect(checked.editFeature(2, { sketch: 1, end: 5, height: 2 } as never)).rejects.toThrow(/^extrude has no parameter height/);
  });

  it("passes an expression stated again with its formula, and names setExpression for another formula", async () => {
    const added: string[] = [];
    const checked = checkedApi({
      ...api,
      expressions: async () => [{ name: "L", formula: "40 * 2", unit: "length", value: 80, error: "" }],
      addExpression: async (name: string) => void added.push(name),
    } as unknown as JournalApi);
    await checked.addExpression("L", "40*2", "length");
    await expect(checked.addExpression("L", "60")).rejects.toThrow('an expression named L already exists, = 40 * 2; part.setExpression("L", "60") changes its formula');
    await checked.addExpression("W", "20");
    expect(added).toEqual(["W"]);
  });

  it("follows a refusal for want of a target body with the bodies and the parameter that names one", async () => {
    const twoBodies = {
      ...api,
      names: async () => ({ ...(await part.names()), bodies: [{ name: "1", feature: 2, firstFace: 1 }, { name: "4", feature: 4, firstFace: 7 }, { name: "5", feature: 5, firstFace: 9, facet: true }] }),
      features: async () => [{ id: 2, type: "extrude" }, { id: 4, type: "block" }],
      addFeature: async () => Promise.reject(new Error("this meets several bodies: say which one is the target")),
      editFeature: async () => Promise.reject(new Error("nothing would be removed: the tool does not go into the body")),
    } as unknown as JournalApi;
    const from = { globals: [], methods: [], features: { extrude: [{ name: "sketch", type: "number", doc: "", values: [] }, { name: "target", type: "BodyName", doc: "", values: [], optional: true }] } };
    const checked = checkedApi(twoBodies, from);
    await expect(checked.addFeature("extrude", { sketch: 1 } as never)).rejects.toThrow(
      'this meets several bodies: say which one is the target; bodies of the part: "1" (feature 2 extrude), "4" (feature 4 block); extrude names it by target: "<body name>"',
    );
    await expect(checked.editFeature(2, { sketch: 1 } as never)).rejects.toThrow(/the tool does not go into the body; bodies of the part: .*; extrude names it by target: "<body name>"; the tool must overlap that body/);
  });

  it("checks the plane of a profile sketch as that of a sketch, and leaves its shapes to it", async () => {
    const checked = checkedApi(api);
    await expect(checked.addProfileSketch({ plane: { type: "datum", name: "Top" }, shapes: [] } as never)).rejects.toThrow(/^plane: no datum plane "Top"; expected /);
    expect(await checked.addProfileSketch({ plane: { type: "datum", name: "XY" }, shapes: [] } as never)).toBe(7);
    expect(await checked.addProfileSketch({ shapes: [] } as never)).toBe(7);
  });
});

describe("the values a model's journal gives, taken where their meaning is plain", () => {
  it("reads an extrude through the body, a list of one, a plane by its name or id, a value with its unit", async () => {
    expect(await lenientParams("extrude", { sketch: [1], end: "throughBody", start: "12mm", boolean: "Subtract" }, part)).toEqual({ sketch: 1, end: { type: "throughAll" }, start: 12, boolean: "subtract" });
    expect(await lenientParams("extrude", { sketch: 1, end: { type: "throughBody" }, draft: { type: "fromStartLimit", angle: "3deg" } }, part)).toEqual({ sketch: 1, end: { type: "throughAll" }, draft: { type: "fromStartLimit", angle: 3 } });
    expect(await lenientParams("extrude", { sketch: 1, end: "3deg" }, part)).toEqual({ sketch: 1, end: "3deg" });
    expect(await lenientParams("hole", { sketch: 1, diameter: 5, depthLimit: "throughAll" }, part)).toEqual({ sketch: 1, diameter: 5, depthLimit: "throughBody" });
    const planes = await Promise.all(["xy", "XZ plane", 3, { name: "extrude:2:end" }, { name: "YZ" }, { type: "datum", name: "xz" }, 1].map((plane) => lenientParams("sketch", sketch(plane), part)));
    expect(planes.map((each) => (each as { plane: unknown }).plane)).toEqual([
      { type: "datum", name: "XY" },
      { type: "datum", name: "XZ" },
      { type: "feature", id: 3 },
      { type: "face", name: "extrude:2:end" },
      { type: "datum", name: "YZ" },
      { type: "datum", name: "XZ" },
      1,
    ]);
    expect(await lenientParams("edgeBlend", { edges: [{ name: "edge(extrude:2:end|extrude:2:side:11)" }], radius: "2 mm" }, part)).toEqual({ edges: [{ type: "edge", name: "edge(extrude:2:end|extrude:2:side:11)" }], radius: 2 });
  });

  it("say that an id read as x.id of the id itself is undefined", async () => {
    expect(await refusal("extrude", { sketch: undefined, end: 5 })).toBe("extrude: sketch is undefined; addFeature and addProfileSketch answer the id itself: write sketch: x, not x.id");
    expect(await refusal("mirrorFeature", { features: [2, undefined], plane: { type: "datum", name: "XY" } })).toMatch(/^mirrorFeature: features\[1\] is undefined; .* write features: \[x\], not x\.id$/);
    expect(await refusal("sketch", sketch({ type: "feature", id: undefined }))).toMatch(/^plane: its id is undefined: addFeature answers the id itself, use \{ type: "feature", id: x \}, not x\.id; expected /);
    expect(await refusal("sketch", sketch(1))).toMatch(/^plane: 1 is not a plane: a datum feature is given as \{ type: "feature", id: 1 \}, and feature 1 is a sketch; expected /);
  });
});

describe("the expressions and the refusals of a model's journal", () => {
  const expressions = async () => [{ name: "L", formula: "40 * 2", unit: "length", value: 80, error: "" }];
  const base = { names: part.names, features: async () => [], expressions } as unknown as JournalApi;

  it("names the expression a name collides with, and takes a number or a value with its unit as a formula", async () => {
    const added: unknown[][] = [];
    const checked = checkedApi({ ...base, addExpression: async (...args: unknown[]) => void added.push(args) } as unknown as JournalApi);
    await expect(checked.addExpression("l", "60")).rejects.toThrow('l collides with L: names are case-insensitive; L = 40 * 2; give another name, or part.setExpression("L", "60") changes its formula');
    await checked.addExpression("l", "40*2");
    await checked.addExpression("W", 20 as never);
    await checked.addExpression("D", "12 mm");
    await checked.addExpression("A", "30deg", "angle");
    await checked.addExpression("B", "30deg", "length");
    expect(added).toEqual([
      ["W", "20", undefined, undefined],
      ["D", "12", "length", undefined],
      ["A", "30", "angle", undefined],
      ["B", "30deg", "length", undefined],
    ]);
  });

  it("lists the part's expressions after a refusal naming one it lacks, and says when a failed run had added it", async () => {
    const lacking = { ...base, setExpression: async () => Promise.reject(new Error("there is no expression named Q")) } as unknown as JournalApi;
    await expect(checkedApi(lacking).setExpression("Q", "5")).rejects.toThrow(/^there is no expression named Q; the part's expressions: L = 40 \* 2$/);
    await expect(checkedApi(lacking, undefined, () => new Set(["q"])).setExpression("Q", "5")).rejects.toThrow(
      "there is no expression named Q; Q was added by a run that failed and was not kept: add it again; the part's expressions: L = 40 * 2",
    );
  });

  it("sends the values taken, a plane by its name included", async () => {
    const sent: unknown[] = [];
    const checked = checkedApi({ ...base, addFeature: async (_type: string, params: unknown) => (sent.push(params), 4), addProfileSketch: async (profile: unknown) => (sent.push(profile), 5) } as unknown as JournalApi);
    expect(await checked.addFeature("extrude", { sketch: [1], end: "throughAll" } as never)).toBe(4);
    expect(await checked.addProfileSketch({ plane: "XY", shapes: [] } as never)).toBe(5);
    expect(sent).toEqual([{ sketch: 1, end: { type: "throughAll" } }, { plane: { type: "datum", name: "XY" }, shapes: [] }]);
  });

  it("replaces the engine's words on malformed parameters by the parameter that fits none of its forms", async () => {
    const from = {
      globals: [],
      methods: [],
      features: {
        extrude: [
          { name: "sketch", type: "number", doc: "", values: [] },
          { name: "end", type: "Limit", doc: "", values: [], refs: ["Limit"] },
          { name: "draft", type: '{ type: "none"; } | { type: "fromStartLimit"; angle: Value; }', doc: "", values: [], optional: true },
        ],
      },
      named: { Limit: { doc: "", forms: ["number", '{ type: "throughAll" }', '{ type: "untilSelected"; face: PlaneRef; offset?: Value }', '{ type: "untilSelected"; body: string; offset?: Value }'], common: [], refs: [] } },
    };
    const engine = { ...base, addFeature: async () => Promise.reject(new Error("[json.exception.out_of_range.403] key 'face' not found")) } as unknown as JournalApi;
    const checked = checkedApi(engine, from);
    await expect(checked.addFeature("extrude", { sketch: 1, end: { type: "untilSelected" } } as never)).rejects.toThrow(
      'extrude: end: it needs face, or body; end is number | { type: "throughAll" } | { type: "untilSelected"; face: PlaneRef; offset?: Value } | { type: "untilSelected"; body: string; offset?: Value }; its parameters (? optional): sketch, end, draft?',
    );
    await expect(checked.addFeature("extrude", { sketch: 1, end: { type: "upTo" } } as never)).rejects.toThrow(/^extrude: end: no form has type "upTo"; /);
    await expect(checked.addFeature("extrude", { sketch: 1, end: 5, draft: 0 } as never)).rejects.toThrow(/^extrude: draft: 0 is not an object; draft is \{ type: "none"; \} \| /);
    await expect(checked.addFeature("extrude", { sketch: 1, end: 5 } as never)).rejects.toThrow(/^extrude: \[json\.exception\.out_of_range\.403\] key 'face' not found; /);
    await expect(checkedApi(engine).addFeature("extrude", { sketch: 1, end: { type: "untilSelected" } } as never)).rejects.toThrow(/^extrude: end: it needs face, or body, or faces; end is /);
  });
});
