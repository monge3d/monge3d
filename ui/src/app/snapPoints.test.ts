// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";

import type { Vec3 } from "../engine/types";
import { circleOf, circleQuadrants, DEFAULT_SNAP_SETTINGS, enabledTypes, nearestSnap, pointOnCurveAt, polylineCrossings, polylineMid, quadrantsOnArc, snapCandidates, type PointSnapType, type SnapCandidate, type SnapSettings, type SnapSources } from "./snapPoints";

const close = (a: readonly number[] | null | undefined, b: readonly number[], digits = 6) => {
  expect(a).not.toBeNull();
  a!.forEach((value, k) => expect(value).toBeCloseTo(b[k]!, digits));
};
const arc = (centre: Vec3, radius: number, from: number, to: number, count: number, plane: "xy" | "yz" = "xy"): Vec3[] =>
  Array.from({ length: count + 1 }, (_, k) => {
    const angle = from + ((to - from) * k) / count;
    const [c, s] = [radius * Math.cos(angle), radius * Math.sin(angle)];
    return plane === "xy" ? [centre[0] + c, centre[1] + s, centre[2]] : [centre[0], centre[1] + c, centre[2] + s];
  });

describe("snap points in space", () => {
  it("finds the middle of an edge by its length, not by its vertices", () => {
    close(polylineMid([[0, 0, 0], [10, 0, 0]]), [5, 0, 0]);
    close(polylineMid([[0, 0, 0], [2, 0, 0], [10, 0, 0], [10, 10, 0]]), [10, 0, 0]);
    close(polylineMid([[0, 0, 5], [0, 4, 5], [3, 4, 5]]), [0, 3.5, 5]);
    expect(polylineMid([[1, 1, 1]])).toBeNull();
  });

  it("recognises a circle in space and puts its quadrants along the axes of its plane", () => {
    const circle = circleOf(arc([5, -2, 7], 3, 0, 2 * Math.PI, 48));
    close(circle?.centre ?? null, [5, -2, 7]);
    expect(circle!.radius).toBeCloseTo(3, 6);
    const quadrants = circleQuadrants(circle!);
    for (const expected of [[8, -2, 7], [2, -2, 7], [5, 1, 7], [5, -5, 7]]) expect(quadrants.some((q) => q.every((value, k) => Math.abs(value - expected[k]!) < 1e-6))).toBe(true);
    const upright = circleOf(arc([0, 0, 0], 2, 0, 2 * Math.PI, 36, "yz"))!;
    close(upright.centre, [0, 0, 0]);
    for (const q of circleQuadrants(upright)) expect(Math.abs(q[0])).toBeLessThan(1e-9);
    expect(circleQuadrants(upright).map((q) => [Math.round(q[1]) + 0, Math.round(q[2]) + 0]).sort()).toEqual([[-2, 0], [0, -2], [0, 2], [2, 0]].sort());
  });

  it("does not take a straight or a wavy polyline for a circle, and keeps the quadrants an arc passes through", () => {
    expect(circleOf([[0, 0, 0], [1, 0, 0], [2, 0, 0], [3, 0, 0], [4, 0, 0]])).toBeNull();
    expect(circleOf([[0, 0, 0], [5, 0, 0], [10, 0, 0], [10, 10, 0], [0, 10, 0]])).toBeNull();
    const half = arc([0, 0, 0], 10, 0, Math.PI, 32);
    const quadrants = quadrantsOnArc(half, circleOf(half)!);
    expect(quadrants.map((q) => q.map((value) => Math.round(value) + 0))).toEqual([[10, 0, 0], [0, 10, 0], [-10, 0, 0]]);
  });

  it("takes the point of a curve under the cursor through the projection", () => {
    const project = (p: Vec3): [number, number] => [p[0] * 2, -p[2] * 2];
    const hit = pointOnCurveAt([[0, 0, 0], [0, 5, 10], [10, 5, 10]], project, [8, -21]);
    close(hit!.at, [4, 5, 10]);
    expect(hit!.distance).toBeCloseTo(1, 6);
  });

  it("chooses the nearest snap point among the types enabled", () => {
    const candidate = (type: PointSnapType, x: number, owner?: string): SnapCandidate<string> => ({ type, at: [x, 0, 0], screen: [x, 0], owner, payload: `${type}@${x}` });
    // The points on the curve and on the face are where the cursor is.
    const at = (x: number): SnapCandidate<string>[] => [candidate("end", 0, "e1"), candidate("mid", 50, "e1"), candidate("end", 100, "e1"), candidate("centre", 300, "c1"), candidate("onCurve", x), candidate("onFace", x)];
    const on = (...types: PointSnapType[]) => new Set(types);
    const under = new Set(["e1"]);
    expect(nearestSnap(at(46), [46, 0], on("end", "mid", "onCurve", "onFace"), 10, under)?.payload).toBe("mid@50");
    expect(nearestSnap(at(30), [30, 0], on("end", "mid", "onCurve", "onFace"), 10, under)?.payload).toBe("onCurve@30");
    // Mid Point alone: anywhere on the edge snaps to its middle; an end within reach is not taken.
    expect(nearestSnap(at(3), [3, 0], on("mid"), 10, under)?.payload).toBe("mid@50");
    // End Point alone, the cursor on the edge: its nearer end.
    expect(nearestSnap(at(70), [70, 0], on("end"), 10, under)?.payload).toBe("end@100");
    // An arc centre offered only while its arc is under the cursor.
    expect(nearestSnap(at(70), [70, 0], on("centre"), 10, under)).toBeNull();
    expect(nearestSnap(at(70), [70, 0], on("centre"), 10, new Set(["c1"]))?.payload).toBe("centre@300");
    expect(nearestSnap(at(200), [200, 0], on("onFace", "end"), 10)?.payload).toBe("onFace@200");
    expect(nearestSnap(at(200), [200, 0], new Set(), 10, under)).toBeNull();
  });

  it("shares its settings with the sketch and turns every type off when disabled", () => {
    expect(enabledTypes(DEFAULT_SNAP_SETTINGS).has("onFace")).toBe(true);
    expect(enabledTypes({ ...DEFAULT_SNAP_SETTINGS, enabled: false }).size).toBe(0);
    expect([...enabledTypes({ enabled: true, types: { ...DEFAULT_SNAP_SETTINGS.types, end: false, onCurve: false } })]).not.toContain("end");
  });
});

describe("snapCandidates", () => {
  const rim = Array.from({ length: 65 }, (_, k): Vec3 => [10 * Math.cos((k / 64) * 2 * Math.PI), 10 * Math.sin((k / 64) * 2 * Math.PI), 0]);
  const sources = (rimOnCircles: boolean): SnapSources => ({
    project: (at) => [at[0] * 10, at[1] * 10],
    vertex: () => null,
    curve: (target) => (target.id === 1 ? { points: rim, circle: circleOf(rim) } : null),
    face: null,
    rimOnCircles,
  });
  const all = enabledTypes(DEFAULT_SNAP_SETTINGS);
  it("gives the centre of a circle clicked on its rim when a location is taken", () => {
    const { list, under } = snapCandidates([{ kind: "edge", id: 1 }], [100, 20], sources(false));
    expect(list.some((candidate) => candidate.type === "onCurve")).toBe(false);
    expect(nearestSnap(list, [100, 20], all, 12, under)?.type).toBe("centre");
    expect(nearestSnap(list, [100, 5], all, 12, under)?.type).toBe("quadrant");
  });
  it("keeps the rim points for a step that takes them", () => {
    const { list, under } = snapCandidates([{ kind: "edge", id: 1 }], [100, 20], sources(true));
    expect(nearestSnap(list, [100, 20], all, 12, under)?.type).toBe("onCurve");
  });
  it("offers a vertex as its own type and tells an object from a face", () => {
    const { list, onObject } = snapCandidates([{ kind: "vertex", id: 4 }], [0, 0], { ...sources(false), vertex: () => ({ at: [1, 1, 0], type: "existing" }), face: [0, 0, 0] });
    expect(list.map((candidate) => [candidate.type, candidate.payload.on])).toEqual([["existing", "vertex"], ["onFace", "face"]]);
    expect(onObject).toBe(true);
  });
  const lines = (points: Record<number, Vec3[]>): SnapSources => ({ ...sources(true), curve: (target) => (points[target.id] ? { points: points[target.id]!, circle: null } : null) });
  it("offers where two edges cross, near the cursor", () => {
    const edges = lines({ 2: [[0, 0, 0], [10, 0, 0]], 3: [[4, -5, 0], [4, 15, 0]] });
    const { list, under } = snapCandidates([{ kind: "edge", id: 2 }, { kind: "edge", id: 3 }], [41, 2], edges);
    const crossing = list.filter((candidate) => candidate.type === "intersection");
    expect(crossing.map((candidate) => candidate.at)).toEqual([[4, 0, 0]]);
    expect(crossing[0]!.payload.on).toBe("intersection");
    expect(nearestSnap(list, [41, 2], enabledTypes(DEFAULT_SNAP_SETTINGS), 12, under)?.type).toBe("intersection");
    // Off, the nearest other point in reach takes it.
    const off = enabledTypes({ enabled: true, types: { ...DEFAULT_SNAP_SETTINGS.types, intersection: false } });
    expect(nearestSnap(list, [41, 2], off, 12, under)?.type).toBe("mid");
  });
  it("finds no crossing of edges that pass each other in space or far from the cursor", () => {
    const skew = polylineCrossings([[0, 0, 0], [10, 0, 0]], [[4, -5, 1], [4, 5, 1]], (at) => [at[0] * 10, at[1] * 10], [40, 0]);
    expect(skew).toEqual([]);
    expect(polylineCrossings([[0, 0, 0], [10, 0, 0]], [[4, -5, 0], [4, 5, 0]], (at) => [at[0] * 10, at[1] * 10], [100, 100])).toEqual([]);
    // A circle crossed by a line through its centre, as tessellated.
    const crossings = polylineCrossings(rim, [[-20, 0.3, 0], [20, 0.3, 0]], (at) => [at[0] * 10, at[1] * 10], [100, 3]);
    expect(crossings).toHaveLength(1);
    expect(crossings[0]![0]).toBeCloseTo(Math.sqrt(100 - 0.09), 1);
  });
  it("finds no crossing where edges share a vertex, so the corner stays an end", () => {
    const px = (at: Vec3): [number, number] => [at[0] * 10, at[1] * 10];
    expect(polylineCrossings([[0, 0, 0], [10, 0, 0]], [[10, 0, 0], [10, 8, 0]], px, [100, 0])).toEqual([]);
    // Nor where a curve ends on the other, which is that end's own point.
    expect(polylineCrossings([[0, 0, 0], [10, 0, 0]], [[4, 0, 0], [4, 8, 0]], px, [40, 0])).toEqual([]);
    const edges = lines({ 2: [[0, 0, 0], [10, 0, 0]], 3: [[10, 0, 0], [10, 8, 0]] });
    const { list, under } = snapCandidates([{ kind: "edge", id: 2 }, { kind: "edge", id: 3 }], [101, 1], edges);
    expect(list.some((candidate) => candidate.type === "intersection")).toBe(false);
    expect(nearestSnap(list, [101, 1], enabledTypes(DEFAULT_SNAP_SETTINGS), 12, under)?.type).toBe("end");
  });
  it("finds no crossing of collinear or overlapping segments", () => {
    const px = (at: Vec3): [number, number] => [at[0] * 10, at[1] * 10];
    expect(polylineCrossings([[0, 0, 0], [10, 0, 0]], [[3, 0, 0], [14, 0, 0]], px, [50, 0])).toEqual([]);
    expect(polylineCrossings([[0, 0, 5], [10, 0, 5]], [[3, 0, 5], [7, 0, 5]], px, [50, 0])).toEqual([]);
  });
  it("lets a long edge meet a short one only within the smaller one's tolerance", () => {
    const px = (at: Vec3): [number, number] => [at[0], at[1]];
    const long: Vec3[] = [[0, 0, 0], [1000, 0, 0]];
    expect(polylineCrossings(long, [[100, -2.5, 1], [100, 2.5, 1]], px, [100, 0])).toEqual([]);
    expect(polylineCrossings(long, [[100, -2.5, 0], [100, 2.5, 0]], px, [100, 0])).toEqual([[100, 0, 0]]);
  });
  it("puts the crossing with a circle on the circle, not on its chord", () => {
    const px = (at: Vec3): [number, number] => [at[0] * 10, at[1] * 10];
    const radius = 10;
    const rimPoints: Vec3[] = [];
    for (let k = 0; k <= 8; k++) rimPoints.push([radius * Math.cos((k * Math.PI) / 4), radius * Math.sin((k * Math.PI) / 4), 0]);
    const circle = { centre: [0, 0, 0] as Vec3, normal: [0, 0, 1] as Vec3, radius };
    // A line across a chord of the octagon, which lies 0.66 inside the circle there; the other crossing is out of reach.
    const found = polylineCrossings(rimPoints, [[8, -7, 0], [8, 7, 0]], px, [80, 48], [circle, null]);
    expect(found).toHaveLength(1);
    for (const at of found) expect(Math.hypot(at[0], at[1])).toBeCloseTo(radius, 9);
  });
  it("takes the ends, middle, centre and existing points as Control Point when their own types are off", () => {
    const control = enabledTypes({ enabled: true, types: { ...Object.fromEntries(Object.keys(DEFAULT_SNAP_SETTINGS.types).map((type) => [type, false])), control: true } as SnapSettings["types"] });
    expect(DEFAULT_SNAP_SETTINGS.types.control).toBe(false);
    const edges = lines({ 2: [[0, 0, 0], [10, 0, 0]] });
    const { list, under } = snapCandidates([{ kind: "edge", id: 2 }], [52, 1], edges);
    const found = nearestSnap(list, [52, 1], control, 12, under);
    expect(found).toMatchObject({ type: "control", at: [5, 0, 0] });
    expect(found?.payload.on).toBe("middle");
    expect(nearestSnap(list, [98, 1], control, 12, under)?.payload.on).toBe("end");
    expect(nearestSnap(list, [30, 1], control, 12, under)?.at).toEqual([5, 0, 0]);
    const { list: round, under: onRound } = snapCandidates([{ kind: "edge", id: 1 }], [100, 20], sources(true));
    expect(nearestSnap(round, [100, 20], control, 12, onRound)?.payload.on).toBe("centre");
  });
});
