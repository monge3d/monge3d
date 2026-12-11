// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";

import type { DrawingCurve } from "../../engine/types";
import type { CurvePick } from "../dimension";
import { annotationLabel, annotationPrompt, annotationRequest, takesLeader, type AnnotationCommand } from "../annotations/annotation";
import { calloutCurve, calloutPick, holeAround, holeLabel, holePrompt, holeTableRequest, isHoleKind } from "./holes";

const edge = { type: "edge", name: "edge(box:1:zmax|hole:2:p1:wall)", body: "1" } as const;
const circle: DrawingCurve = { type: "circle", start: [10, 0], end: [10, 0], length: 31.4, center: [5, 0], radius: 5, startAngle: 0, endAngle: 360, source: edge };
const line: DrawingCurve = { type: "line", start: [0, 0], end: [10, 0], length: 10, source: edge };
const silhouette: DrawingCurve = { ...line, source: { silhouette: { face: { type: "face", name: "hole:2:p1:wall", body: "1" } } } };
const pick = (curve: DrawingCurve, snap: CurvePick["snap"] = null): CurvePick => ({ view: 4, curve, snap, at: [5.12345, 0.4] });

function command(patch: Partial<AnnotationCommand> = {}): AnnotationCommand {
  return { kind: "annotation", annotation: "holeCallout", id: null, fields: {}, arrow: "arrow", stub: true, leaders: [], references: [], at: null, preview: null, error: "", ...patch };
}

describe("hole callouts", () => {
  it("take one leader to the hole, never a snapped point, and are placed in its view", () => {
    expect(isHoleKind("holeCallout")).toBe(true);
    expect(isHoleKind("note")).toBe(false);
    expect(takesLeader(command())).toBe(true);
    const picked = calloutPick(pick(circle, { kind: "center", point: "center", at: [5, 0] }));
    expect(picked.snap).toBeNull();
    const placed = command({ leaders: [{ pick: picked, leader: { reference: { source: edge }, at: [10, 0] } }] });
    expect(takesLeader(placed)).toBe(false);
    expect(annotationRequest(placed, [30.12345, 40], 1, 9)).toEqual({ kind: "holeCallout", view: 4, origin: [30.123, 40], leaders: [{ reference: { source: edge }, at: [10, 0] }] });
  });

  it("prompt for each step and name the callout by its first line", () => {
    expect(annotationPrompt(command())).toBe("Hole and Thread Callout: select a hole, by its circle or its walls, inside it or between them");
    expect(holePrompt("holeCallout", 1, false)).toBe("Hole and Thread Callout: click to place the callout");
    expect(holeLabel({ kind: "holeCallout", lines: ["4 × Ø6.6 THRU"] })).toBe('Hole Callout "4 × Ø6.6 THRU"');
    expect(annotationLabel({ kind: "holeCallout" })).toBe("Hole and Thread Callout");
  });
});

describe("hole tables", () => {
  it("take their origin from a snapped point or a circle, never from a line alone", () => {
    expect(takesLeader(command({ annotation: "holeTable" }))).toBe(false);
    expect(holeTableRequest(pick(line))).toBe("Select a vertex, an end or the centre of an arc as the origin");
    expect(holeTableRequest(pick(line, { kind: "end", point: "start", at: [0, 0] }))).toEqual({ kind: "holeTable", view: 4, references: [{ source: edge, point: "start" }] });
    expect(holeTableRequest(pick(circle))).toEqual({ kind: "holeTable", view: 4, references: [{ source: edge }] });
    // The end of a silhouette keeps the cursor that tells its outline from the other.
    const fromSilhouette = holeTableRequest(pick(silhouette, { kind: "end", point: "end", at: [10, 0] }));
    expect(typeof fromSilhouette === "object" && fromSilhouette.references?.[0]).toEqual({ source: silhouette.source, point: "end", near: [5.123, 0.4] });
    expect(holeLabel({ kind: "holeTable", rows: [{ label: "A1", x: 0, y: 0, description: "" }] })).toBe("Hole Table (1 hole)");
  });
});

describe("a hole picked by a click inside it", () => {
  const bore: DrawingCurve = { ...circle, hole: true };
  const rim: DrawingCurve = { ...circle, radius: 8, hole: true, source: { ...edge, name: "rim" } };
  const flange: DrawingCurve = { ...circle, radius: 30, source: { ...edge, name: "flange" } };
  const views = [{ view: 4, curves: [line, flange, rim, bore] }];
  it("takes the smallest circle marked as a hole around the click, its leader on that circle towards the click", () => {
    const picked = holeAround(views, [8, 0]);
    expect(picked?.curve).toBe(bore);
    expect(picked?.view).toBe(4);
    expect(picked?.at[0]).toBeCloseTo(10);
    expect(picked?.at[1]).toBeCloseTo(0);
    expect(holeAround(views, [11, 0])?.curve).toBe(rim);
  });
  it("ends up and to the right from the very centre, and never takes a circle the engine does not mark", () => {
    const centre = holeAround(views, [5, 0]);
    expect(centre?.at[0]).toBeCloseTo(5 + 5 * Math.SQRT1_2);
    expect(centre?.at[1]).toBeCloseTo(5 * Math.SQRT1_2);
    expect(holeAround(views, [20, 0])).toBeNull();
    expect(calloutCurve(flange)).toBe(false);
    expect(calloutCurve(bore)).toBe(true);
    expect(calloutCurve(line)).toBe(true);
  });
  it("takes the narrowest pair of walls of one hole around the click, its leader square to the nearer wall", () => {
    // A counterbored hole cut through its axis: the bore 10 wide from y 0 to 20, the counterbore 16 wide from 20 to 28.
    const wall = (x: number, y0: number, y1: number, hole: number): DrawingCurve => ({ type: "line", start: [x, y0], end: [x, y1], length: Math.abs(y1 - y0), source: edge, hole });
    const left = wall(-5, 0, 20, 1);
    const right = wall(5, 20, 0, 1);
    const cboreLeft = wall(-8, 20, 28, 1);
    const cboreRight = wall(8, 20, 28, 1);
    // Another hole 30 away and a plain edge: never paired across the material.
    const other = wall(25, 0, 20, 2);
    const plain: DrawingCurve = { type: "line", start: [15, 0], end: [15, 20], length: 20, source: edge };
    const walls = [{ view: 6, curves: [left, right, cboreLeft, cboreRight, other, plain] }];
    const inBore = holeAround(walls, [3, 10]);
    expect(inBore?.curve).toBe(right);
    expect(inBore?.view).toBe(6);
    expect(inBore?.at[0]).toBeCloseTo(5);
    expect(inBore?.at[1]).toBeCloseTo(10);
    const nearLeft = holeAround(walls, [-4, 2]);
    expect(nearLeft?.curve).toBe(left);
    expect(nearLeft?.at[0]).toBeCloseTo(-5);
    expect(nearLeft?.at[1]).toBeCloseTo(2);
    expect(holeAround(walls, [-7, 25])?.curve).toBe(cboreLeft);
    expect(holeAround(walls, [10, 10])).toBeNull();
    expect(holeAround(walls, [20, 10])).toBeNull();
    expect(holeAround(walls, [0, 30])).toBeNull();
  });
});
