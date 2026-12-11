// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe as suite, expect, it } from "vitest";

import type { Feature, Frame } from "../engine/types";
import type { StoredSketch } from "../sketch/model";
import { COMMANDS, commandFor } from "./features";
import { allRows, describe, loadState, newState, type CommandState, type Context, type Picked } from "./model";
import { ribHandle } from "./rib";

const body = { feature: 2, firstFace: 1, faceCount: 3, firstEdge: 1, edgeCount: 2, firstVertex: 1, vertexCount: 2 };
const context: Context = {
  features: [{ id: 1, type: "sketch", params: { plane: { type: "datum", name: "XY" }, entities: [], constraints: [] }, suppressed: false, error: "", info: {}, inactive: false, dependsOn: [] }],
  names: { faces: ["extrude:2:end"], edges: [], vertices: [], bodies: [{ name: "2", ...body }] },
  bodies: [{ name: "2", ...body }],
  expressions: {},
  hasSolid: true,
};
const twoBodies: Context = { ...context, bodies: [...context.bodies, { name: "3", ...body, feature: 3 }] };
const SKETCH: Picked = { kind: "sketch", id: 1 };

function made(values: Record<string, string>, picks: Record<string, Picked[]>, where = context) {
  const base = newState(COMMANDS.rib!, where);
  const state: CommandState = { ...base, values: { ...base.values, ...values }, picks };
  return describe(COMMANDS.rib!, state, where);
}

function reopened(params: unknown) {
  const feature = { id: 20, type: "rib", params, suppressed: false, error: "", info: {}, inactive: false, dependsOn: [] } as unknown as Feature;
  const def = commandFor(feature)!;
  return { def, state: loadState(def, feature, context) };
}

suite("Rib", () => {
  it("makes a symmetric rib with walls perpendicular to the section plane by default, combined with the only body", () => {
    expect(made({ thickness: "4" }, { section: [SKETCH] })).toEqual({ type: "rib", params: { section: { type: "sketch", sketch: 1 }, thickness: 4 } });
  });

  it("writes parallel walls, an asymmetric thickness on the other side, the direction turned and a rib kept apart", () => {
    const values = { thickness: "2", walls: "parallel", dimension: "asymmetric", flipSide: "true", reverse: "true", combine: "false" };
    const params = { target: "2", section: { type: "sketch", sketch: 1 }, walls: "parallel", dimension: "asymmetric", thickness: 2, flipSide: true, reverse: true, combine: false };
    expect(made(values, { target: [{ kind: "body", name: "2" }], section: [SKETCH] })).toEqual({ type: "rib", params });
  });

  it("drops Reverse Rib Side when the thickness is symmetric, and shows it only then", () => {
    expect(made({ thickness: "2", flipSide: "true" }, { section: [SKETCH] })).toEqual({ type: "rib", params: { section: { type: "sketch", sketch: 1 }, thickness: 2 } });
    const state = newState(COMMANDS.rib!, context);
    const ids = (values: Record<string, string>) => allRows(COMMANDS.rib!, { ...state, values: { ...state.values, ...values } }, context).map((row) => ("id" in row ? row.id : ""));
    expect(ids({})).not.toContain("flipSide");
    expect(ids({ dimension: "asymmetric" })).toContain("flipSide");
    expect(ids({})).toEqual(expect.arrayContaining(["capFrom", "capOffset", "draft"]));
    expect(ids({})).not.toContain("capPlane");
    expect(ids({})).not.toContain("draftAngle");
    expect(ids({ capFrom: "selected", draft: "useCap" })).toEqual(expect.arrayContaining(["capPlane", "draftAngle"]));
    expect(ids({ walls: "parallel", capFrom: "selected", draft: "useCap" }).filter((id) => id.startsWith("cap") || id.startsWith("draft"))).toEqual([]);
  });

  it("writes a cap from a selected plane, a cap offset and a draft from the cap, for walls perpendicular to the section plane", () => {
    const XY: Picked = { kind: "datumPlane", name: "XY" };
    const values = { thickness: "4", capFrom: "selected", capOffset: "-5", draft: "useCap", draftAngle: "3" };
    const params = { section: { type: "sketch", sketch: 1 }, thickness: 4, capPlane: { type: "datum", name: "XY" }, capOffset: -5, draftAngle: 3 };
    expect(made(values, { section: [SKETCH], capPlane: [XY] })).toEqual({ type: "rib", params });
    expect(made({ thickness: "4", capOffset: "10" }, { section: [SKETCH] })).toEqual({ type: "rib", params: { section: { type: "sketch", sketch: 1 }, thickness: 4, capOffset: 10 } });
    expect(made(values, { section: [SKETCH] })).toEqual({ missing: "Select the plane the rib starts from, parallel to the section plane" });
    expect(made({ ...values, draftAngle: "0" }, { section: [SKETCH], capPlane: [XY] })).toHaveProperty("error");
    // Parallel walls take neither.
    expect(made({ ...values, walls: "parallel" }, { section: [SKETCH], capPlane: [XY] })).toEqual({ type: "rib", params: { section: { type: "sketch", sketch: 1 }, walls: "parallel", thickness: 4 } });
  });

  it("reopens the cap and the draft, and a rib saved without them as From Section with no draft", () => {
    const params = { section: { type: "sketch", sketch: 1 }, thickness: 4, capPlane: { type: "datum", name: "XY" }, capOffset: "t / 4", draftAngle: 2.5 };
    const { def, state } = reopened(params);
    expect(state.values.capFrom).toBe("selected");
    expect(state.values.draft).toBe("useCap");
    expect(describe(def, state, { ...context, expressions: { t: 8 } })).toEqual({ type: "rib", params });
    const old = reopened({ section: { type: "sketch", sketch: 1 }, thickness: 4 });
    expect(old.state.values.capFrom).toBe("section");
    expect(old.state.values.draft).toBe("none");
    expect(describe(old.def, old.state, context)).toEqual({ type: "rib", params: { section: { type: "sketch", sketch: 1 }, thickness: 4 } });
  });

  it("asks for the section, a target among several bodies, and a positive thickness", () => {
    expect(made({}, {})).toEqual({ missing: "Select the section: open or closed curves of one plane, which may stop short of the walls" });
    expect(made({}, { section: [SKETCH] }, twoBodies)).toEqual({ missing: "Select the target body" });
    expect(made({ thickness: "0" }, { section: [SKETCH] })).toHaveProperty("error");
  });

  it("reopens a rib with its parameters", () => {
    const params = { target: "2", section: { type: "sketch", sketch: 1 }, walls: "parallel", dimension: "asymmetric", thickness: "t / 2", flipSide: true, combine: false };
    const { def, state } = reopened(params);
    expect(def.kind).toBe("rib");
    expect(state.values.walls).toBe("parallel");
    expect(state.values.thickness).toBe("t / 2");
    expect(describe(def, state, { ...context, expressions: { t: 8 } })).toEqual({ type: "rib", params });
  });

  it("puts the Thickness handle at the middle of the line, centred across it or along the normal of the plane when symmetric", () => {
    const frame: Frame = { origin: [0, 0, 40], x: [1, 0, 0], y: [0, 1, 0], normal: [0, 0, 1] };
    const sketch = {
      plane: { type: "datum", name: "XY" },
      entities: [
        { id: 1, type: "point", x: 10, y: 15 },
        { id: 2, type: "point", x: 50, y: 15 },
        { id: 10, type: "line", p1: 1, p2: 2 },
      ],
      constraints: [],
    } as unknown as StoredSketch;
    const state = newState(COMMANDS.rib!, context);
    expect(ribHandle(state, sketch, frame, 4)).toEqual({ origin: [30, 17, 40], direction: [0, -1, 0], length: 4 });
    expect(ribHandle({ ...state, values: { ...state.values, walls: "parallel" } }, sketch, frame, 4)).toEqual({ origin: [30, 15, 38], direction: [0, 0, 1], length: 4 });
    expect(ribHandle(state, { ...sketch, entities: [] }, frame, 4)).toBeNull();
  });

  it("points the Thickness handle to the side of the material when asymmetric: right of a line, outside a loop, turned by Reverse Rib Side", () => {
    const frame: Frame = { origin: [0, 0, 40], x: [1, 0, 0], y: [0, 1, 0], normal: [0, 0, 1] };
    const line = {
      plane: { type: "datum", name: "XY" },
      entities: [
        { id: 1, type: "point", x: 10, y: 15 },
        { id: 2, type: "point", x: 50, y: 15 },
        { id: 10, type: "line", p1: 1, p2: 2 },
      ],
      constraints: [],
    } as unknown as StoredSketch;
    const state = newState(COMMANDS.rib!, context);
    const asymmetric = { ...state, values: { ...state.values, dimension: "asymmetric" } };
    const flipped = { ...state, values: { ...state.values, dimension: "asymmetric", flipSide: "true" } };
    expect(ribHandle(asymmetric, line, frame, 4)).toEqual({ origin: [30, 15, 40], direction: [0, -1, 0], length: 4 });
    expect(ribHandle(flipped, line, frame, 4)).toEqual({ origin: [30, 15, 40], direction: [-0, 1, -0], length: 4 });
    expect(ribHandle({ ...flipped, values: { ...flipped.values, walls: "parallel" } }, line, frame, 4)).toEqual({ origin: [30, 15, 40], direction: [-0, -0, -1], length: 4 });
    // A square drawn clockwise: the right of its first side, running up x = 20, is inside; the material is outside, toward -x.
    const square = (order: number[]) =>
      ({
        plane: { type: "datum", name: "XY" },
        entities: [
          { id: 1, type: "point", x: 20, y: 10 },
          { id: 2, type: "point", x: 20, y: 20 },
          { id: 3, type: "point", x: 30, y: 20 },
          { id: 4, type: "point", x: 30, y: 10 },
          ...order.map((from, k) => ({ id: 10 + k, type: "line", p1: from, p2: order[(k + 1) % order.length] })),
        ],
        constraints: [],
      }) as unknown as StoredSketch;
    const clockwise = ribHandle(asymmetric, square([1, 2, 3, 4]), frame, 2)!;
    expect(clockwise.origin).toEqual([20, 15, 40]);
    expect(clockwise.direction[0]).toBeCloseTo(-1);
    const counterclockwise = ribHandle(asymmetric, square([2, 1, 4, 3]), frame, 2)!;
    expect(counterclockwise.direction[0]).toBeCloseTo(-1);
    expect(ribHandle(flipped, square([1, 2, 3, 4]), frame, 2)!.direction[0]).toBeCloseTo(1);
  });

  it("needs no target when the only other body is a sheet, or when the section sketch is drawn on a face", () => {
    const withSheet: Context = { ...context, bodies: [...context.bodies, { name: "3", ...body, feature: 3, kind: "sheet" }] };
    expect(made({ thickness: "4" }, { section: [SKETCH] }, withSheet)).toEqual({ type: "rib", params: { section: { type: "sketch", sketch: 1 }, thickness: 4 } });
    const onFace: Context = { ...twoBodies, features: [{ ...context.features[0]!, params: { plane: { type: "face", name: "extrude:2:end" }, entities: [], constraints: [] } } as unknown as Feature] };
    expect(made({ thickness: "4" }, { section: [SKETCH] }, onFace)).toEqual({ type: "rib", params: { section: { type: "sketch", sketch: 1 }, thickness: 4 } });
  });
});
