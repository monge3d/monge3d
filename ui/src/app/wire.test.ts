// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";

import type { Frame, Vec3, WireframeCurve, WireframeEdge, WireframeMesh } from "../engine/types";
import { isAbsolute, middleOf, movedFrame, nearestPlace, previewedEntries, radialSector, WIRE_EDGE, wireChain, wireEdgeNamed, wireEdgeOf, wireEdgePick } from "./wire";

const FIRST = 1073741825;
let next = FIRST;
const line = (curve: number, name: string, start: Vec3, end: Vec3): WireframeEdge => ({ id: next++, name, kind: "line", length: Math.hypot(end[0] - start[0], end[1] - start[1], end[2] - start[2]), start, end, ref: { type: "edge", curve, name } });
const curve = (feature: number, edges: WireframeEdge[]): WireframeCurve => ({ feature, type: "line", length: 0, closed: false, edges, vertices: [], ref: { type: "curve", id: feature } });
const ABSOLUTE: Frame = { origin: [0, 0, 0], x: [1, 0, 0], y: [0, 1, 0], normal: [0, 0, 1] };

// A straight run of two lines, a corner, then a quarter circle tangent to the last line; apart, a lone line.
const a = line(3, "line", [0, 0, 0], [10, 0, 0]);
const b = line(4, "line", [10, 0, 0], [20, 0, 0]);
const c = line(5, "line", [20, 0, 0], [20, 10, 0]);
const arc: WireframeEdge = { id: next++, name: "arc", kind: "circle", length: 15.7, start: [20, 10, 0], end: [10, 20, 0], center: [10, 10, 0], radius: 10, axis: [0, 0, 1], ref: { type: "edge", curve: 6, name: "arc" } };
const lone = line(7, "line", [50, 50, 0], [60, 50, 0]);
const wire: WireframeMesh = { points: [{ feature: 2, at: [1, 2, 3], ref: { type: "feature", id: 2 } }], curves: [curve(3, [a]), curve(4, [b]), curve(5, [c]), curve(6, [arc]), curve(7, [lone])], planes: [], axes: [], systems: [], wcs: ABSOLUTE, firstEdge: FIRST, firstVertex: FIRST, positions: new Float32Array() };

describe("curves in space in the graphics window", () => {
  it("gives each edge a pick id above those of the bodies, and finds it back", () => {
    expect(wireEdgePick(wire, a)).toBe(WIRE_EDGE);
    expect(wireEdgePick(wire, arc)).toBe(WIRE_EDGE + 3);
    expect(wireEdgeOf(wire, WIRE_EDGE + 3)?.curve.feature).toBe(6);
    expect(wireEdgeOf(wire, 12)).toBeUndefined();
    expect(wireEdgeOf(wire, WIRE_EDGE + 40)).toBeUndefined();
    expect(wireEdgeNamed(wire, 5, "line")?.edge).toBe(c);
  });

  it("chains the curves that meet end to end, whatever feature made them", () => {
    const features = (tangent: boolean, from: WireframeEdge) => wireChain(wire, wireEdgeNamed(wire, from.ref.curve, from.name)!, tangent).map((each) => each.curve.feature);
    expect(features(false, a)).toEqual([3, 4, 5, 6]);
    expect(features(false, lone)).toEqual([7]);
    // Tangent Curves stop at the corner between the second and the third line, and pass from the third line into the arc.
    expect(features(true, a)).toEqual([3, 4]);
    expect(features(true, arc)).toEqual([5, 6]);
  });

  it("takes the place of an edge nearest to the cursor", () => {
    const places = [{ place: "start" as const, at: [0, 0] as [number, number] }, { place: "middle" as const, at: [50, 0] as [number, number] }, { place: "end" as const, at: [100, 0] as [number, number] }];
    expect(nearestPlace(places, [10, 5])).toBe("start");
    expect(nearestPlace(places, [60, -3])).toBe("middle");
    expect(nearestPlace(places, [90, 0])).toBe("end");
    expect(nearestPlace([], [0, 0])).toBeUndefined();
    expect(middleOf(new Float32Array([0, 0, 0, 10, 0, 0, 10, 30, 0]))).toEqual([10, 10, 0]);
  });

  it("tells what a previewed feature adds, or what the feature edited becomes", () => {
    const preview: WireframeMesh = { ...wire, points: [...wire.points, { feature: 8, at: [9, 9, 9], ref: { type: "feature", id: 8 } }], curves: [...wire.curves, curve(8, [])] };
    expect(previewedEntries(preview, wire, null).points.map((point) => point.at)).toEqual([[9, 9, 9]]);
    expect(previewedEntries(preview, wire, null).curves.map((each) => each.feature)).toEqual([8]);
    expect(previewedEntries(preview, wire, 5).curves.map((each) => each.feature)).toEqual([5]);
    expect(previewedEntries(preview, null, null).curves).toHaveLength(6);
  });

  it("knows the absolute system, and where distances and angles put the WCS", () => {
    expect(isAbsolute(ABSOLUTE)).toBe(true);
    expect(isAbsolute(null)).toBe(true);
    expect(isAbsolute({ ...ABSOLUTE, origin: [0, 0, 1] })).toBe(false);
    const near = (frame: Frame) => [frame.origin, frame.x, frame.y, frame.normal].map((values) => values.map((value) => Math.round(value * 1e6) / 1e6 || 0));
    expect(near(movedFrame(ABSOLUTE, [5, 0, 2], [0, 0, 90]))).toEqual([[5, 0, 2], [0, 1, 0], [-1, 0, 0], [0, 0, 1]]);
    // Along its own axes: a frame already turned moves along where its XC points.
    const turned = movedFrame(ABSOLUTE, [0, 0, 0], [0, 0, 90]);
    expect(near(movedFrame(turned, [10, 0, 0], [0, 0, 0]))[0]).toEqual([0, 10, 0]);
    expect(near(movedFrame(ABSOLUTE, [0, 0, 0], [90, 0, 0]))).toEqual([[0, 0, 0], [1, 0, 0], [0, 0, 1], [0, -1, 0]]);
  });

  it("reads the direction of a radial menu from the movement of the cursor", () => {
    expect(radialSector(3, -4)).toBeNull();
    expect(radialSector(0, -60)).toBe(0);
    expect(radialSector(50, -50)).toBe(1);
    expect(radialSector(60, 0)).toBe(2);
    expect(radialSector(0, 60)).toBe(4);
    expect(radialSector(-60, 5)).toBe(6);
    expect(radialSector(-40, -45)).toBe(7);
  });
});
