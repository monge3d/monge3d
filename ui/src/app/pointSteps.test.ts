// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";

import type { AddComponentDialog, ConstraintsDialog, MoveComponentDialog } from "./assemblyModel";
import { constraintPointRef, constraintPointStep, inPart, locationStep, measureEdgeSnap, measureObjectStep } from "./pointSteps";
import { circleOf, DEFAULT_SNAP_SETTINGS, enabledTypes, snapCandidates, type PointSnapType, type SnapSources } from "./snapPoints";
import type { Vec3 } from "../engine/types";
import type { Measure } from "./store";

const move = (patch: Partial<MoveComponentDialog>): MoveComponentDialog => ({
  kind: "moveComponent",
  components: [1],
  motion: "pointToPoint",
  vector: "+Z",
  vectorRef: null,
  distance: "",
  angle: "",
  axisPoint: null,
  from: null,
  to: null,
  step: "from",
  dragged: null,
  error: "",
  ...patch,
});

const add = (patch: Partial<AddComponentDialog>): AddComponentDialog => ({
  kind: "addComponent",
  parts: [{ doc: 2, name: "pin" } as AddComponentDialog["parts"][number]],
  count: "1",
  location: "snap",
  point: null,
  turn: { reverse: false, quarters: 0, wcs: false } as AddComponentDialog["turn"],
  following: true,
  name: "",
  placement: "location",
  referenceSet: "model",
  partSets: [],
  error: "",
  ...patch,
});

const measure = (patch: Partial<Measure>): Measure => ({ kind: "objects", what: "object", objects: [], method: "free", openSet: false, underlying: false, along: "none", alongObject: null, filters: { distance: true, edge: true, angle: true, face: true, body: true }, bodies: [], associative: false, fixed: false, annotation: false, editing: null, material: "", results: [], at: null, note: "", error: "", pending: false, ...patch });

describe("the steps that take a snapped location", () => {
  it("are the point steps of Move Component, once components are chosen", () => {
    for (const step of ["from", "to", "axisPoint"] as const) expect(locationStep(move({ step }), null)).toBe("moveComponent");
    expect(locationStep(move({ step: "vector" }), null)).toBeNull();
    expect(locationStep(move({ step: "components" }), null)).toBeNull();
    expect(locationStep(move({ step: "from", components: [] }), null)).toBeNull();
  });

  it("include Add Component placed by Snap, with a point fixed or not, and not at the absolute origin", () => {
    expect(locationStep(add({}), null)).toBe("addComponent");
    expect(locationStep(add({ following: false }), null)).toBe("addComponent");
    expect(locationStep(add({ location: "absolute" }), null)).toBeNull();
    expect(locationStep(add({ parts: [] }), null)).toBeNull();
  });

  it("include Measure only while it measures points", () => {
    expect(locationStep(null, measure({ what: "point" }))).toBe("measure");
    expect(locationStep(null, measure({ what: "pointSet" }))).toBe("measure");
    expect(locationStep(null, measure({}))).toBeNull();
    expect(locationStep(null, measure({ kind: "body", what: "point" }))).toBeNull();
    expect(locationStep(null, null)).toBeNull();
  });

  it("leave the other assembly dialogs alone", () => {
    expect(locationStep({ kind: "newParent", name: "", error: "" }, null)).toBeNull();
  });
});

const constraints = (patch: Partial<ConstraintsDialog>): ConstraintsDialog => ({
  kind: "constraints",
  type: "touchAlign",
  orientation: "preferTouch",
  value: "",
  first: null,
  second: null,
  step: "first",
  editing: null,
  last: null,
  error: "",
  ...patch,
});

// A component turned a quarter turn about Z and moved to (10, 20, 30), column by column.
const turned = { path: [4, 2], matrix: [0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1, 0, 10, 20, 30, 1] };

describe("Assembly Constraints snap points", () => {
  it("only for the types whose objects may be points", () => {
    expect(constraintPointStep(constraints({}))).toBe(true);
    expect(constraintPointStep(constraints({ type: "distance" }))).toBe(true);
    for (const type of ["fix", "bond", "concentric", "parallel", "perpendicular", "angle", "fit", "alignLock"] as const) expect(constraintPointStep(constraints({ type }))).toBe(false);
    expect(constraintPointStep(null)).toBe(false);
  });

  it("take an end, the middle of an open edge and the centre of a circle by the edge", () => {
    expect(constraintPointRef({ on: "start", circle: false }, 57, turned, [0, 0, 0])).toEqual({ type: "edge", assemblyId: 57, at: "start" });
    expect(constraintPointRef({ on: "end", circle: true }, 57, turned, [0, 0, 0])).toEqual({ type: "edge", assemblyId: 57, at: "end" });
    expect(constraintPointRef({ on: "middle", circle: false }, 57, turned, [0, 0, 0])).toEqual({ type: "edge", assemblyId: 57, at: "middle" });
    expect(constraintPointRef({ on: "centre", circle: true }, 57, turned, [0, 0, 0])).toEqual({ type: "edge", assemblyId: 57, at: "centre" });
  });

  it("take other points as coordinates of the part, which follow the component", () => {
    expect(inPart(turned.matrix, [10, 21, 30])).toEqual([1, 0, 0]);
    expect(constraintPointRef({ on: "quadrant", circle: true }, 57, turned, [8, 23, 35])).toEqual({ occurrence: [4, 2], ref: { type: "point", at: [3, 2, 5] } });
    expect(constraintPointRef({ on: "middle", circle: true }, 57, turned, [10, 20, 30])).toEqual({ occurrence: [4, 2], ref: { type: "point", at: [0, 0, 0] } });
    expect(constraintPointRef({ on: "intersection", circle: false }, null, turned, [10, 20, 31])).toEqual({ occurrence: [4, 2], ref: { type: "point", at: [0, 0, 1] } });
  });
});

describe("Measure snapping on body edges", () => {
  const rim = Array.from({ length: 65 }, (_, k): Vec3 => [50 + 10 * Math.cos((k / 64) * 2 * Math.PI), 10 * Math.sin((k / 64) * 2 * Math.PI), 0]);
  const curves: Record<number, Vec3[]> = { 1: [[0, 0, 0], [20, 0, 0]], 2: rim, 1_000_001: [[0, 10, 0], [20, 10, 0]] };
  const sources: SnapSources = {
    project: (at) => [at[0] * 10, at[1] * 10],
    vertex: () => ({ at: [0, 0, 0], type: "end" }),
    curve: (target) => (curves[target.id] ? { points: curves[target.id]!, circle: target.id === 2 ? circleOf(rim) : null } : null),
    face: [5, 5, 0],
    rimOnCircles: false,
  };
  const all = enabledTypes(DEFAULT_SNAP_SETTINGS);
  const snap = (ids: number[], cursor: [number, number], enabled = all) => measureEdgeSnap(snapCandidates(ids.map((id) => ({ kind: "edge" as const, id })), cursor, sources).list, cursor, enabled, 12, 1_000_000);

  it("shows the bar while objects are taken", () => {
    expect(measureObjectStep(measure({}))).toBe(true);
    expect(measureObjectStep(measure({ what: "objectSet" }))).toBe(true);
    expect(measureObjectStep(measure({ what: "point" }))).toBe(false);
    expect(measureObjectStep(measure({ kind: "body" }))).toBe(false);
    expect(locationStep(null, measure({ what: "vectorPoints" }))).toBe("measure");
  });

  it("takes the end, the middle and the centre of a body edge in reach", () => {
    expect(snap([1], [3, 2])?.at).toEqual([0, 0, 0]);
    expect(snap([1], [3, 2])?.type).toBe("end");
    expect(snap([1], [98, 4])?.type).toBe("mid");
    expect(snap([1], [98, 4])?.at).toEqual([10, 0, 0]);
    expect(snap([2], [500, 5])?.type).toBe("centre");
  });

  it("leaves the edge picked away from its points, or with their types off, and curves alone", () => {
    expect(snap([1], [50, 2])).toBeNull();
    expect(snap([2], [600, 2])?.type).not.toBe("onCurve");
    expect(snap([1], [98, 4], new Set<PointSnapType>(["end"]))).toBeNull();
    expect(snap([1_000_001], [100, 100])).toBeNull();
  });
});
