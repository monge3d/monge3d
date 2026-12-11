// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe as suite, expect, it } from "vitest";

import type { Feature } from "../engine/types";
import { COMMANDS, commandFor } from "./features";
import { componentBodyOf, describe, loadState, newState, steps, type CommandState, type Context, type Picked } from "./model";
import { wholeComponent, wholeComponentRefusal } from "./links";

const range = (name: string, firstFace: number, faceCount: number, edgeCount = 0) => ({ name, feature: Number(name), firstFace, faceCount, firstEdge: 1, edgeCount, firstVertex: 1, vertexCount: 0 });
const names = { faces: ["block:1:zmax", "block:1:xmax", "boss:4:end"], edges: ["edge(block:1:zmax|block:1:xmax)"], vertices: [], bodies: [range("1", 1, 2, 1), range("4", 3, 1)] };
// Faces 1 to 3 of the assembly are the work part's (component 2), 4 to 6 those of component 1, which has two bodies.
const inAssembly: Context["inAssembly"] = {
  work: [2],
  locate: (kind, id) => (kind === "face" || kind === "edge" ? { path: id <= 3 ? [2] : [1], local: id <= 3 ? id : id - 3, names, matrix: [] } : null),
};
const label = (path: readonly number[]) => (path[0] === 1 ? "plate" : "pin");
const sketches = [{ occurrence: [1], id: 3, label: "Sketch (3) of plate" }];
const context: Context = { features: [], names: null, bodies: [], expressions: {}, hasSolid: true, inAssembly, elsewhere: { sketches, points: [{ occurrence: [1], id: 6, label: "Point (6) of plate" }], label } };

const def = COMMANDS.waveLink!;
function made(values: Record<string, string>, picks: Record<string, Picked[]>, where = context) {
  const base = newState(def, where);
  const state: CommandState = { ...base, values: { ...base.values, ...values }, picks };
  return describe(def, state, where);
}
const settings = { associative: true, fixed: false, positionIndependent: false };

suite("Geometry Linker", () => {
  it("makes each type pick its own kind of object: a whole body only in Body", () => {
    const accepts = (type: string) => {
      const base = newState(def, context);
      return steps(def, { ...base, values: { ...base.values, type } }, context).flatMap((row) => row.accepts);
    };
    expect(accepts("body")).toEqual(["componentBody"]);
    expect(accepts("face")).toEqual(["face"]);
    expect(accepts("curve")).toEqual(["edge"]);
    expect(accepts("point")).toEqual(["vertex", "csysFeature"]);
    expect(accepts("datum")).toEqual(["planeFeature", "axisFeature"]);
  });

  it("links a body of another component picked by a face, or the whole component from the navigator", () => {
    const boss = componentBodyOf(context, 6, label)!;
    expect(boss).toEqual({ kind: "componentBody", occurrence: [1], body: "4", label: "Body 4 of plate" });
    expect(componentBodyOf(context, 2, label)).toBeNull();
    expect(made({}, { bodies: [boss] })).toEqual({ type: "waveLink", params: { kind: "body", source: { occurrence: [1], ref: "4" }, ...settings } });
    expect(made({}, { bodies: [boss, componentBodyOf(context, 4, label)!] })).toEqual({ type: "waveLink", params: { kind: "body", source: { occurrence: [1], ref: ["4", "1"] }, ...settings } });
    expect(made({}, { bodies: [boss, wholeComponent([1], "plate")] })).toEqual({ type: "waveLink", params: { kind: "body", source: { occurrence: [1] }, ...settings } });
    expect(made({}, { bodies: [boss, wholeComponent([3], "nut")] })).toEqual({ error: "The bodies selected are in several components: link each component on its own" });
    expect(made({}, {})).toEqual({ missing: "Select bodies of another component, or a component in the Assembly Navigator" });
  });

  it("links faces, edges as a composite curve, a datum and a sketch, with the settings", () => {
    expect(made({ type: "face", fixed: "true" }, { faces: [{ kind: "face", id: 4 }, { kind: "face", id: 5 }] })).toEqual({
      type: "waveLink",
      params: { kind: "face", source: { occurrence: [1], ref: [{ type: "face", name: "block:1:zmax", body: "1" }, { type: "face", name: "block:1:xmax", body: "1" }] }, ...settings, fixed: true },
    });
    expect(made({ type: "face" }, { faces: [{ kind: "face", id: 1 }] })).toEqual({ error: "That geometry is the work part's own: a link copies geometry of another component" });
    expect(made({ type: "curve", associative: "" }, { curves: [{ kind: "edge", id: 4 }] })).toEqual({ type: "waveLink", params: { kind: "curve", source: { occurrence: [1], ref: { type: "edge", name: "edge(block:1:zmax|block:1:xmax)", body: "1" } }, ...settings, associative: false } });
    const datum: Picked = { kind: "componentDatum", as: "plane", ref: { occurrence: [1], ref: { type: "feature", id: 5 } }, label: "Datum Plane (5) of plate" };
    expect(made({ type: "datum", positionIndependent: "true" }, { datum: [datum] })).toEqual({ type: "waveLink", params: { kind: "datum", source: { occurrence: [1], ref: { type: "feature", id: 5 } }, ...settings, positionIndependent: true } });
    expect(made({ type: "sketch" }, {})).toEqual({ error: "Select the sketch to link" });
    expect(made({ type: "sketch", sketch: "1/3" }, {})).toEqual({ type: "waveLink", params: { kind: "sketch", source: { occurrence: [1], ref: { type: "sketch", sketch: 3 } }, ...settings } });
  });

  it("refuses to link without a component as the work part", () => {
    expect(made({}, { bodies: [wholeComponent([1], "plate")] }, { ...context, inAssembly: undefined })).toEqual({ error: "Display an assembly with components: a link copies geometry of a component into the work part" });
  });

  it("links geometry of any component into the displayed assembly as its own work part", () => {
    const atAssembly: Context = { ...context, inAssembly: { ...inAssembly!, work: [] } };
    expect(made({}, { bodies: [wholeComponent([2], "pin")] }, atAssembly)).toEqual({ type: "waveLink", params: { kind: "body", source: { occurrence: [2] }, ...settings } });
    expect(made({ type: "face" }, { faces: [{ kind: "face", id: 1 }] }, atAssembly)).toEqual({
      type: "waveLink",
      params: { kind: "face", source: { occurrence: [2], ref: [{ type: "face", name: "block:1:zmax", body: "1" }] }, ...settings },
    });
  });

  it("edits a link without selecting again: the source is kept, and the settings change", () => {
    const feature = { id: 7, type: "waveLink", params: { kind: "body", associative: true, fixed: false, link: { to: [1], ref: "4" } }, suppressed: false, error: "", info: {}, inactive: false, dependsOn: [] } as unknown as Feature;
    expect(commandFor(feature)).toBe(def);
    const state = loadState(def, feature, context);
    expect(state.values.type).toBe("body");
    expect(def.blocks(state, context).flatMap((block) => block.rows)).toContainEqual({ row: "note", text: "Linked from plate" });
    expect(describe(def, { ...state, values: { ...state.values, associative: "" } }, context)).toEqual({ type: "waveLink", params: { kind: "body", ...settings, associative: false } });
    // Another type asks for its geometry again.
    expect(describe(def, { ...state, values: { ...state.values, type: "face" } }, context)).toEqual({ missing: "Select faces of another component" });
  });

  const linkFeature = (params: Record<string, unknown>) => ({ id: 7, type: "waveLink", params, suppressed: false, error: "", info: {}, inactive: false, dependsOn: [] }) as unknown as Feature;

  it("edits a sketch link fixed at its timestamp, or broken, without linking it anew", () => {
    const fixed = loadState(def, linkFeature({ kind: "sketch", associative: true, fixed: true, link: { to: [1], ref: { type: "sketch", sketch: 3 }, timestamp: 4 } }), context);
    expect(fixed.values.sketch).toBe("1/3");
    expect(describe(def, { ...fixed, values: { ...fixed.values, positionIndependent: "true" } }, context)).toEqual({ type: "waveLink", params: { kind: "sketch", associative: true, fixed: true, positionIndependent: true } });
    const broken = loadState(def, linkFeature({ kind: "sketch", associative: false, link: { to: [1], ref: { type: "sketch", sketch: 3 } } }), context);
    expect(describe(def, broken, context)).toEqual({ type: "waveLink", params: { kind: "sketch", ...settings, associative: false } });
    // Another sketch chosen is linked anew.
    const others = { ...context, elsewhere: { ...context.elsewhere!, sketches: [...sketches, { occurrence: [1], id: 8, label: "Sketch (8) of plate" }] } };
    expect(describe(def, { ...broken, values: { ...broken.values, sketch: "1/8" } }, others)).toEqual({ type: "waveLink", params: { kind: "sketch", source: { occurrence: [1], ref: { type: "sketch", sketch: 8 } }, ...settings, associative: false } });
  });

  it("edits a link outside an assembly as long as nothing new is selected", () => {
    const alone = { ...context, inAssembly: undefined, elsewhere: undefined };
    const state = loadState(def, linkFeature({ kind: "body", associative: true, link: { to: [1], ref: "4" } }), alone);
    expect(describe(def, { ...state, values: { ...state.values, associative: "" } }, alone)).toEqual({ type: "waveLink", params: { kind: "body", ...settings, associative: false } });
    expect(describe(def, { ...state, values: { ...state.values, type: "sketch" } }, alone)).toEqual({ error: "Display an assembly with components: a link copies geometry of a component into the work part" });
  });

  it("links a point feature of another component chosen from its list, and keeps it when edited", () => {
    expect(made({ type: "point" }, {})).toEqual({ error: "Select a point of another component, or a point feature in the list" });
    expect(made({ type: "point", pointFeature: "1/6" }, {})).toEqual({ type: "waveLink", params: { kind: "point", source: { occurrence: [1], ref: { type: "feature", id: 6 } }, ...settings } });
    const state = loadState(def, linkFeature({ kind: "point", associative: true, link: { to: [1], ref: { type: "feature", id: 6 } } }), context);
    expect(state.values.pointFeature).toBe("1/6");
    expect(describe(def, state, context)).toEqual({ type: "waveLink", params: { kind: "point", ...settings } });
  });

  it("refuses a whole component of the navigator that the engine would refuse", () => {
    const work = { occurrence: [2, 5], doc: 9 };
    const occurrences = [{ path: [1], doc: 3 }, { path: [2], doc: 4 }, { path: [2, 5], doc: 9 }, { path: [6], doc: 9 }, { path: [7], doc: 8 }];
    expect(wholeComponentRefusal([1], work, occurrences, true)).toBeNull();
    expect(wholeComponentRefusal([2, 5], work, occurrences, true)).toBe("is in the work part: a link copies geometry of another component");
    expect(wholeComponentRefusal([2], work, occurrences, true)).toBe("holds the work part: link a component beside it");
    expect(wholeComponentRefusal([6], work, occurrences, true)).toBe("shows the part of the work part: a link copies geometry of another part");
    expect(wholeComponentRefusal([7], work, occurrences, false)).toBe("has no bodies of its own: select a component under it");
    // The displayed assembly as the work part takes any component that has bodies.
    expect(wholeComponentRefusal([2, 5], null, occurrences, true)).toBeNull();
    expect(wholeComponentRefusal([7], null, occurrences, false)).toBe("has no bodies of its own: select a component under it");
  });
});
