// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";

import type { DrawingCurve } from "../../engine/types";
import type { CurvePick } from "../dimension";
import { annotationPrompt, fieldsFor, movable, takesLeader } from "./annotation";
import { centrePick, centrePrompt, centreReference, isCentreKind, MOST_ON_CIRCLE } from "./centerlines";

const edge = (name: string) => ({ type: "edge", name, body: "B" }) as const;
const circle = (name: string, x: number): DrawingCurve => ({ type: "circle", start: [x + 3, 0], end: [x + 3, 0], length: 18.85, source: edge(name), center: [x, 0], radius: 3, startAngle: 0, endAngle: 360 });
const line: DrawingCurve = { type: "line", start: [0, 0], end: [0, 10], length: 10, source: { silhouette: { face: { type: "face", name: "F1", body: "B" } } } };
const pickOf = (curve: DrawingCurve, view = 1, snap: CurvePick["snap"] = null): CurvePick => ({ view, curve, snap, at: [0.5, 5] });

describe("centre line commands", () => {
  it("are Centerline gallery, placed by what they mark, without leaders", () => {
    for (const kind of ["centerMark", "centerline", "centerline3d", "boltCircle", "circularCenterline", "symmetricalCenterline"] as const) {
      expect(isCentreKind(kind)).toBe(true);
      expect(movable({ kind })).toBe(false);
      expect(takesLeader({ annotation: kind, leaders: [] })).toBe(false);
    }
    expect(isCentreKind("note")).toBe(false);
    expect(fieldsFor("boltCircle", { extension: 4, full: false }, false)).toEqual({ extension: 4, full: false });
    expect(fieldsFor("centerline3d", { extension: 4, full: false }, false)).toEqual({ extension: 4 });
  });

  it("place a 3D centreline on one outline, and refuse a circle", () => {
    expect(centrePick("centerline3d", [], pickOf(line))).toEqual({ picks: [pickOf(line)], place: true });
    expect(centrePick("centerline3d", [], pickOf(circle("C1", 0)))).toBe("Select an outline of a cylinder or cone seen from the side");
    // The engine takes the axis from the face: the outline picked is sent as any silhouette is.
    expect(centreReference("centerline3d", pickOf(line))).toEqual({ source: line.source, near: [0.5, 5] });
  });

  it("gather the centres of a bolt circle until Create, a centre picked again taken away, in one view", () => {
    let picks: CurvePick[] = [];
    for (const [name, x] of [["C1", 0], ["C2", 10], ["C3", 20]] as const) {
      const result = centrePick("boltCircle", picks, pickOf(circle(name, x)));
      expect(typeof result).toBe("object");
      if (typeof result === "string") return;
      expect(result.place).toBe(false);
      picks = result.picks;
    }
    expect(picks).toHaveLength(3);
    expect(annotationPrompt({ annotation: "boltCircle", leaders: [], references: picks, id: null })).toBe("Bolt Circle Centerline: 3 selected: select another, or Create");
    const again = centrePick("boltCircle", picks, pickOf(circle("C2", 10), 1, { kind: "center", point: "center", at: [10, 0] }));
    expect(typeof again === "object" && again.picks.map((one) => (one.curve.source as { name: string }).name)).toEqual(["C1", "C3"]);
    expect(centrePick("boltCircle", picks, pickOf(circle("C4", 30), 2))).toBe("Select in the view of the first selection");
    expect(centrePick("circularCenterline", [], pickOf(line))).toBe("Select a circle, an arc, or a point");
    const full = Array.from({ length: MOST_ON_CIRCLE }, (_, index) => pickOf(circle(`C${index}`, index)));
    expect(centrePick("boltCircle", full, pickOf(circle("C99", 99)))).toBe(`At most ${MOST_ON_CIRCLE} centres`);
    // A hole is sent whole, so that its radial mark spans it; a point snapped to is sent as a point.
    expect(centreReference("boltCircle", pickOf(circle("C1", 0), 1, { point: "center", at: [0, 0] } as CurvePick["snap"]))).toEqual({ source: edge("C1") });
    expect(centreReference("circularCenterline", pickOf(circle("C1", 0), 1, { point: "center", at: [0, 0] } as CurvePick["snap"]))).toEqual({ source: edge("C1"), point: "center" });
  });

  it("make a symmetrical centreline from two points, a circle standing for its centre", () => {
    const first = centrePick("symmetricalCenterline", [], pickOf(circle("C1", 0)));
    expect(typeof first === "object" && first.place).toBe(false);
    const second = centrePick("symmetricalCenterline", typeof first === "object" ? first.picks : [], pickOf(circle("C2", 10)));
    expect(typeof second === "object" && second.place).toBe(true);
    expect(centreReference("symmetricalCenterline", pickOf(circle("C1", 0)))).toEqual({ source: edge("C1"), point: "center" });
    expect(centrePrompt("symmetricalCenterline", 1)).toBe("select the end point");
  });
});
