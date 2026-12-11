// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";

import type { DrawingCurve, Vec2 } from "../engine/types";
import { allExtensionLines, alreadyPicked, dimensionNode, arrowPolygon, COMMAND_METHODS, curvesOnly, distanceToCurve, measuredAtMarker, METHOD_TYPES, nextPickPrompt, pickNear, picksOf, takesFit, referenceOf, setPointOf, snapPoints, textTransform } from "./dimension";

const source = { occurrence: [1], ref: { type: "edge", name: "e", body: "b" } };
const line = (start: Vec2, end: Vec2): DrawingCurve => ({ type: "line", start, end, length: Math.hypot(end[0] - start[0], end[1] - start[1]), source });
const circle = (center: Vec2, radius: number, startAngle = 0, endAngle = 360): DrawingCurve => ({
  type: "circle",
  center,
  radius,
  startAngle,
  endAngle,
  start: [center[0] + radius * Math.cos((startAngle * Math.PI) / 180), center[1] + radius * Math.sin((startAngle * Math.PI) / 180)],
  end: [center[0] + radius * Math.cos((endAngle * Math.PI) / 180), center[1] + radius * Math.sin((endAngle * Math.PI) / 180)],
  length: 0,
  source,
});

describe("arrowPolygon", () => {
  it("puts the base an arrow length behind the tip, as wide as the tip angle", () => {
    const [tip, left, right] = arrowPolygon([10, 5], [1, 0], { arrowLength: 3, arrowAngle: 30 });
    const half = 3 * Math.tan((15 * Math.PI) / 180);
    expect(tip).toEqual([10, 5]);
    expect(left[0]).toBeCloseTo(7);
    expect(left[1]).toBeCloseTo(5 + half);
    expect(right[0]).toBeCloseTo(7);
    expect(right[1]).toBeCloseTo(5 - half);
  });

  it("follows a direction not of unit length", () => {
    const [, left, right] = arrowPolygon([0, 0], [0, -2], { arrowLength: 3, arrowAngle: 30 });
    expect((left[1] + right[1]) / 2).toBeCloseTo(3);
    expect(Math.abs(left[0] - right[0])).toBeCloseTo(6 * Math.tan((15 * Math.PI) / 180));
  });
});

describe("textTransform", () => {
  it("flips y and turns the text the other way in SVG", () => {
    expect(textTransform({ textPosition: [100, 50], textAngle: 0 }, 297)).toBe("translate(100 247)");
    expect(textTransform({ textPosition: [100, 50], textAngle: 90 }, 297)).toBe("translate(100 247) rotate(-90)");
  });
});

describe("pick of ends and centres", () => {
  const views = [{ view: 1, curves: [line([0, 0], [100, 0]), circle([50, 30], 12)] }];

  it("offers an end of a line near it before the line", () => {
    const pick = pickNear(views, [99.5, 0.4], 1.5);
    expect(pick?.snap).toEqual({ kind: "end", at: [100, 0], point: "end" });
  });

  it("gives the line itself along it", () => {
    const pick = pickNear(views, [40, 0.5], 1.5);
    expect(pick?.curve.type).toBe("line");
    expect(pick?.snap).toBeNull();
  });

  it("offers the centre of a circle near it, and the circle on its outline", () => {
    expect(pickNear(views, [50.5, 30.5], 1.5)?.snap?.kind).toBe("center");
    const outline = pickNear(views, [62.4, 30], 1.5);
    expect(outline?.curve.type).toBe("circle");
    expect(outline?.snap).toBeNull();
  });

  it("finds nothing away from every curve", () => {
    expect(pickNear(views, [20, 20], 1.5)).toBeNull();
  });

  it("gives an arc its ends and centre, a full circle only its centre", () => {
    expect(snapPoints(circle([0, 0], 5, 0, 90)).map((snap) => snap.point)).toEqual(["start", "end", "center"]);
    expect(snapPoints(circle([0, 0], 5)).map((snap) => snap.point)).toEqual(["center"]);
  });

  it("measures the distance to an arc only along its span", () => {
    const arc = circle([0, 0], 10, 0, 90);
    expect(distanceToCurve(arc, [0, 11])).toBeCloseTo(1);
    expect(distanceToCurve(arc, [-11, 0])).toBeCloseTo(Math.hypot(11, 10));
  });

  it("names a point reference by its end, a silhouette by where it was picked", () => {
    const pick = pickNear(views, [0.3, 0.2], 1.5)!;
    expect(referenceOf(pick)).toEqual({ source, point: "start" });
    const silhouette: DrawingCurve = { ...line([0, 10], [100, 10]), source: { silhouette: { face: { occurrence: [1], ref: {} } } } };
    const picked = pickNear([{ view: 1, curves: [silhouette] }], [40, 10.2], 1)!;
    expect(referenceOf(picked)).toEqual({ source: silhouette.source, near: [40, 10.2] });
  });
});

describe("measuredAtMarker", () => {
  it("tells whether an extension line starts a gap away from the end shown", () => {
    const laid = { extensionLines: [{ start: [0, 1] as Vec2, end: [0, 12] as Vec2 }, { start: [100, 1] as Vec2, end: [100, 12] as Vec2 }] };
    expect(measuredAtMarker(laid, [100, 0], 1)).toBe(true);
    expect(measuredAtMarker(laid, [60, 0], 1)).toBe(false);
  });
});

describe("dimension sets", () => {
  const seg = (start: Vec2, end: Vec2) => ({ start, end });
  // An ordinate set from (0, 0): the origin, then (0, 60), the top end of a line from (0, 0) to (0, 60).
  const ordinate = { extensionLines: [seg([-1, 0], [-12, 0])], members: [{ extensionLines: [seg([-1, 0], [-12, 0])] }, { extensionLines: [seg([-1, 60], [-12, 60])] }] };
  // A chain from (0, 0) through (50, 30) to (100, 0): the third point is measured by the second member.
  const first = [seg([0, -1], [0, -14]), seg([50, 29], [50, -14])];
  const chain = { extensionLines: first, members: [{ extensionLines: first }, { extensionLines: [seg([50, 29], [50, -14]), seg([100, -1], [100, -14])] }] };

  it("checks a point picked after the first two against every member, so that it is not turned to the other end of its edge", () => {
    // Against the first member alone the top end of the ordinate's line looks unmeasured and its other end, the origin, measured.
    expect(measuredAtMarker(ordinate, [0, 60], 1)).toBe(false);
    expect(measuredAtMarker(ordinate, [0, 0], 1)).toBe(true);
    expect(measuredAtMarker({ extensionLines: allExtensionLines(ordinate) }, [0, 60], 1)).toBe(true);
    expect(measuredAtMarker(chain, [100, 0], 1)).toBe(false);
    expect(measuredAtMarker({ extensionLines: allExtensionLines(chain) }, [100, 0], 1)).toBe(true);
    expect(allExtensionLines({ extensionLines: first })).toHaveLength(2);
  });

  it("knows a point already in the set, not another point of the same edge", () => {
    expect(alreadyPicked([{ source, point: "start" }], { source, point: "start" })).toBe(true);
    expect(alreadyPicked([{ source, point: "start" }], { source, point: "end" })).toBe(false);
  });

  it("picks a short line rather than its ends when snaps are off, as Chamfer Dimension does", () => {
    const short = line([0, 0], [2, 2]);
    expect(pickNear([{ view: 1, curves: [short] }], [1.2, 1.0], 2)?.snap).not.toBeNull();
    expect(pickNear([{ view: 1, curves: [short] }], [1.2, 1.0], 2, false)?.snap).toBeNull();
  });
});

describe("the dimension commands of their own", () => {
  it("take one arc for an arc length and two curves for a thickness, whole curves only, never inferred by Rapid", () => {
    expect(picksOf("arcLength", "none")).toEqual({ least: 1, most: 1 });
    expect(picksOf("thickness", "none")).toEqual({ least: 2, most: 2 });
    expect(picksOf("rapid", "none")).toEqual({ least: 1, most: 2 });
    expect(picksOf("linear", "chain")).toEqual({ least: 2, most: 64 });
    expect(curvesOnly("thickness") && curvesOnly("arcLength") && curvesOnly("chamfer")).toBe(true);
    expect(curvesOnly("rapid")).toBe(false);
    expect(METHOD_TYPES[COMMAND_METHODS.arcLength.methods[0]!]).toBe("arcLength");
    expect(METHOD_TYPES[COMMAND_METHODS.thickness.methods[0]!]).toBe("thickness");
    expect(COMMAND_METHODS.linear.methods).toContain("cylindrical");
    expect(METHOD_TYPES.cylindrical).toBe("cylindrical");
    expect(takesFit("cylindrical")).toBe(true);
    expect(COMMAND_METHODS.rapid.methods).not.toContain("thickness");
    expect(COMMAND_METHODS.rapid.methods).not.toContain("arcLength");
  });

  it("prompts a chain for its next point, and a thickness for its second curve", () => {
    expect(nextPickPrompt("linear", "chain", 1)).toBe("select the next point");
    expect(nextPickPrompt("linear", "chain", 2)).toMatch(/^select the next point, or click/);
    expect(nextPickPrompt("ordinate", "ordinate", 1)).toBe("select the next point");
    expect(nextPickPrompt("thickness", "none", 1)).toBe("select the second curve");
    expect(nextPickPrompt("thickness", "none", 2)).toBe("click to place the text");
    expect(nextPickPrompt("arcLength", "none", 1)).toBe("click to place the text");
    expect(nextPickPrompt("rapid", "none", 1)).toBe("select a second object, or click to place the text");
  });

  it("offers Limits and Fits on a size only", () => {
    expect(takesFit("thickness")).toBe(true);
    expect(takesFit("arcLength") || takesFit("radius") || takesFit("angular")).toBe(false);
  });
});

describe("setPointOf", () => {
  it("turns a line into its end nearest the cursor, a circle into its centre, and keeps a snap", () => {
    const edge = line([0, 0], [0, 80]);
    expect(setPointOf({ view: 1, curve: edge, snap: null, at: [0, 60] }).snap).toEqual({ kind: "end", at: [0, 80], point: "end" });
    expect(setPointOf({ view: 1, curve: edge, snap: null, at: [0, 10] }).snap?.point).toBe("start");
    const hole = circle([15, 15], 5);
    expect(setPointOf({ view: 1, curve: hole, snap: null, at: [20, 15] }).snap).toEqual({ kind: "center", at: [15, 15], point: "center" });
    const arc = circle([0, 0], 5, 0, 90);
    expect(setPointOf({ view: 1, curve: arc, snap: null, at: [5, 0.5] }).snap?.point).toBe("center");
    const snapped = { kind: "end" as const, at: [0, 0] as Vec2, point: "start" as const };
    expect(setPointOf({ view: 1, curve: edge, snap: snapped, at: [0, 70] }).snap).toBe(snapped);
    expect(referenceOf(setPointOf({ view: 1, curve: edge, snap: null, at: [0, 70] })).point).toBe("end");
  });
});

describe("dimensionNode", () => {
  it("names a dimension by its kind and what its members read", () => {
    expect(dimensionNode(undefined, ["120"])).toEqual({ kind: "Dimension", text: '"120"' });
    expect(dimensionNode("chain", ["15", "90", "15"])).toEqual({ kind: "Chain Dimension", text: '"15, 90, 15"' });
    expect(dimensionNode("baseline", [])).toEqual({ kind: "Baseline Dimension", text: "" });
  });
});
