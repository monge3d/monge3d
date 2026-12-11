// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";

import { Draft, openSketch } from "./model";
import { constrainToSnap, infer, SNAP_TYPES, snapPoint, tangentPoints, type SnapType } from "./snap";

const all = new Set<SnapType>(SNAP_TYPES);
const options = { tolerance: 1, enabled: all, snapAngle: (3 * Math.PI) / 180 };

function sketch() {
  const draft = new Draft(openSketch(undefined));
  const line = draft.line([10, 10], [30, 10]);
  const slanted = draft.line([40, 0], [60, 20]);
  const circle = draft.circle([50, 50], 10);
  const free = draft.point([80, 80]);
  const crossing = draft.line([20, 0], [20, 30]);
  return { data: draft.data, line, slanted, circle, free, crossing };
}

describe("snap point", () => {
  it("names each kind of point it finds", () => {
    const { data, line, circle, free } = sketch();
    expect(snapPoint(data, [30.4, 10.3], options)).toMatchObject({ type: "end", point: line.p2 });
    expect(snapPoint(data, [20.3, 10.3], options)).toMatchObject({ type: "mid", at: [20, 10] });
    expect(snapPoint(data, [50.3, 50.2], options)).toMatchObject({ type: "centre", point: circle.center });
    expect(snapPoint(data, [60.2, 50.3], options)).toMatchObject({ type: "quadrant", at: [60, 50] });
    expect(snapPoint(data, [80.3, 79.8], options)).toMatchObject({ type: "existing", point: free });
    expect(snapPoint(data, [0.2, 0.3], options)).toMatchObject({ type: "existing", point: data.csys.origin });
    expect(snapPoint(data, [14, 10.4], options)).toMatchObject({ type: "onCurve", at: [14, 10], curves: [line.id] });
    // The middle and the ends of an edge of the model attract like those of a sketch curve, and name no entity.
    const model = [{ type: "mid" as const, at: [90, 5] as [number, number] }, { type: "end" as const, at: [90, 30] as [number, number] }];
    expect(snapPoint(data, [90.3, 5.2], { ...options, model })).toEqual({ type: "mid", at: [90, 5] });
    expect(snapPoint(data, [90.2, 29.7], { ...options, model })).toEqual({ type: "end", at: [90, 30] });
    expect(snapPoint(data, [90.3, 5.2], { ...options, model, enabled: new Set<SnapType>(["end"]) })).toBeNull();
  });

  it("snaps the ends, middles, centres and existing points as Control Point when their own types are off", () => {
    const { data, line, circle, free } = sketch();
    const control = { ...options, enabled: new Set<SnapType>(["control"]) };
    expect(snapPoint(data, [30.4, 10.3], control)).toMatchObject({ type: "control", controlOf: "end", point: line.p2 });
    expect(snapPoint(data, [20.3, 10.3], control)).toMatchObject({ type: "control", controlOf: "mid", at: [20, 10] });
    expect(snapPoint(data, [50.3, 50.2], control)).toMatchObject({ type: "control", point: circle.center });
    expect(snapPoint(data, [80.3, 79.8], control)).toMatchObject({ type: "control", point: free });
    // Neither a quadrant nor a place on a curve is a control point.
    expect(snapPoint(data, [60.2, 50.3], control)).toBeNull();
    expect(snapPoint(data, [14, 10.4], control)).toBeNull();
    // A point whose own type is on keeps its name.
    expect(snapPoint(data, [30.4, 10.3], { ...options, enabled: new Set<SnapType>(["control", "end"]) })).toMatchObject({ type: "end" });
    expect(snapPoint(data, [30.4, 10.3], { ...options, enabled: new Set<SnapType>(["mid"]) })).toBeNull();
    // A middle taken as a control point still holds the new point at the middle of the line.
    const draft = new Draft(data);
    const point = draft.point([20, 10]);
    constrainToSnap(draft, point, snapPoint(data, [20.3, 10.3], control));
    expect(draft.data.constraints.find((constraint) => constraint.type === "midpoint")?.refs).toEqual([point, line.id]);
  });

  it("finds where a line from a point touches a circle or an arc", () => {
    expect(tangentPoints({ kind: "circle", centre: [0, 0], radius: 5 }, [10, 0]).map(([x, y]) => [+x.toFixed(6), +y.toFixed(6)])).toEqual([
      [2.5, 4.330127],
      [2.5, -4.330127],
    ]);
    expect(tangentPoints({ kind: "circle", centre: [0, 0], radius: 5 }, [3, 0])).toEqual([]);
    expect(tangentPoints({ kind: "line", a: [0, 0], b: [1, 0] }, [3, 3])).toEqual([]);
    // Of an arc, only the touching points it passes through.
    const upper = { kind: "arc" as const, centre: [0, 0] as [number, number], radius: 5, start: 0, sweep: Math.PI, a: [5, 0] as [number, number], b: [-5, 0] as [number, number] };
    const [onUpper] = tangentPoints(upper, [10, 0]);
    expect(tangentPoints(upper, [10, 0])).toHaveLength(1);
    expect(onUpper![0]).toBeCloseTo(2.5, 9);
    expect(onUpper![1]).toBeCloseTo(4.330127, 6);
    // An arc that contains both touching points keeps both.
    const wide = { ...upper, start: -Math.PI / 2, sweep: Math.PI * 1.5 };
    expect(tangentPoints(wide, [10, 0])).toHaveLength(2);
  });

  it("ends a line from a point tangent to a circle at the point it touches", () => {
    const { data, circle } = sketch();
    const from: [number, number] = [50, 20];
    const touch = tangentPoints({ kind: "circle", centre: [50, 50], radius: 10 }, from)[0]!;
    const near: [number, number] = [touch[0] + 0.3, touch[1] - 0.2];
    const inferred = infer(data, near, { ...options, from, tangentFrom: from });
    expect(inferred.snap).toMatchObject({ type: "tangent", curves: [circle.id] });
    expect(inferred.at[0]).toBeCloseTo(touch[0], 9);
    expect(inferred.at[1]).toBeCloseTo(touch[1], 9);
    expect(inferred.relation).toEqual({ type: "tangent", other: circle.id });
    // Without a line being drawn from a point, or with its toggle off, there is no tangent point.
    expect(infer(data, near, { ...options, from }).snap?.type).not.toBe("tangent");
    expect(infer(data, near, { ...options, from, tangentFrom: from, enabled: new Set(SNAP_TYPES.filter((type) => type !== "tangent")) }).snap?.type).not.toBe("tangent");
    expect(infer(data, near, { ...options, from, tangentFrom: from, suppressed: true }).snap).toBeNull();
  });

  it("finds the intersection of two curves", () => {
    const { data, line, crossing } = sketch();
    const draft = new Draft(data);
    draft.movePoint(line.p2!, [34, 10]);
    expect(snapPoint(draft.data, [20.3, 10.2], options)).toMatchObject({ type: "intersection", at: [20, 10], curves: [line.id, crossing.id] });
  });

  it("leaves out the kinds that are switched off, and everything that is excluded", () => {
    const { data, line } = sketch();
    expect(snapPoint(data, [30.4, 10.3], { ...options, enabled: new Set<SnapType>(["onCurve"]) })).toMatchObject({ type: "onCurve" });
    expect(snapPoint(data, [30.4, 10.3], { ...options, enabled: new Set<SnapType>() })).toBeNull();
    expect(snapPoint(data, [30.4, 10.3], { ...options, exclude: new Set([line.id, line.p2!]) })).toBeNull();
  });

  it("reaches the sketch axes anywhere along them, after the curves that are drawn", () => {
    const { data } = sketch();
    expect(snapPoint(data, [70, 0.4], options)).toMatchObject({ type: "onCurve", at: [70, 0], curves: [data.csys.x] });
    expect(snapPoint(data, [-0.3, -45], options)).toMatchObject({ type: "onCurve", curves: [data.csys.y] });
  });

  it("turns a snap into the constraint Monge3D recognises from it", () => {
    const { data, line, circle } = sketch();
    const draft = new Draft(data);
    const point = draft.point([30, 10]);
    constrainToSnap(draft, point, { type: "end", at: [30, 10], point: line.p2 });
    constrainToSnap(draft, point, { type: "mid", at: [20, 10], curves: [line.id] });
    constrainToSnap(draft, point, { type: "quadrant", at: [60, 50], curves: [circle.id] });
    const added = draft.data.constraints.slice(data.constraints.length).map((constraint) => [constraint.type, constraint.refs]);
    expect(added).toEqual([["coincident", [point, line.p2]], ["midpoint", [point, line.id]], ["pointOnCircle", [point, circle.id]]]);
  });
});

describe("inferred constraints", () => {
  it("squares a line to the axes within the snap angle and no further", () => {
    const { data } = sketch();
    const from: [number, number] = [100, 100];
    expect(infer(data, [140, 101], { ...options, from })).toMatchObject({ at: [140, 100], relation: { type: "horizontal" } });
    expect(infer(data, [100.5, 60], { ...options, from })).toMatchObject({ at: [100, 60], relation: { type: "vertical" } });
    expect(infer(data, [140, 104], { ...options, from }).relation).toBeNull();
  });

  it("infers parallel and perpendicular to the other lines, and collinear when starting on one", () => {
    const { data, slanted } = sketch();
    const parallel = infer(data, [130.5, 130], { ...options, from: [100, 100] });
    expect(parallel.relation).toEqual({ type: "parallel", other: slanted.id });
    expect(parallel.at[0]).toBeCloseTo(parallel.at[1]);
    expect(infer(data, [129.6, 70], { ...options, from: [100, 100] }).relation).toEqual({ type: "perpendicular", other: slanted.id });
    expect(infer(data, [90.4, 50], { ...options, from: [70, 30] }).relation).toEqual({ type: "collinear", other: slanted.id });
  });

  it("aligns with existing points and shows the helper line, without a relation of its own", () => {
    const { data } = sketch();
    const inferred = infer(data, [80.4, 120], options);
    expect(inferred.at).toEqual([80, 120]);
    expect(inferred.helpers).toEqual([[[80, 80], [80, 120]]]);
    expect(inferred.relation).toBeNull();
  });

  it("keeps a horizontal line horizontal while it aligns its end with a point above", () => {
    const { data } = sketch();
    const inferred = infer(data, [80.4, 100.5], { ...options, from: [100, 100] });
    expect(inferred.at).toEqual([80, 100]);
    expect(inferred.relation).toEqual({ type: "horizontal" });
    expect(inferred.helpers).toHaveLength(1);
  });

  it("infers nothing and attracts nothing while Alt is held", () => {
    const { data } = sketch();
    expect(infer(data, [30.4, 10.3], { ...options, from: [0, 10.2], suppressed: true })).toEqual({ at: [30.4, 10.3], snap: null, relation: null, helpers: [] });
  });

  it("is tangent to the arc the line starts from", () => {
    const draft = new Draft(openSketch(undefined));
    const arc = draft.arc([0, 0], [10, 0], [0, 10]);
    const inferred = infer(draft.data, [-20, 10.4], { ...options, from: [0, 10], previous: arc.id });
    expect(inferred.relation).toEqual({ type: "tangent", other: arc.id });
    const turned = new Draft(openSketch(undefined));
    const other = turned.arc([0, 0], [10, 0], [6, 8]);
    const tangent = infer(turned.data, [6 - 8 * 2, 8 + 6 * 2 + 0.2], { ...options, from: [6, 8], previous: other.id });
    expect(tangent.relation).toEqual({ type: "tangent", other: other.id });
  });
});
