// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";

import type { SketchEntity } from "../engine/types";
import { planConstraints } from "./constraints";
import { copyCurves, ELLIPSE_OFFSET_TOLERANCE, extend, extension, fillet, mirror, offset, pattern, trim, trimPortion } from "./curves";
import { formatDimension, inferDimension, measure } from "./dimensions";
import { DRAW_TOOLS, ellipseLimits, type DrawInput, type DrawOptions } from "./draw";
import { alongEllipse, ellipseOf, ellipsePoint, ellipseSegmentCrossings, nearestOnEllipse } from "./ellipse";
import { splinePolyline } from "./spline";
import { distance, pointAt, polylineOf } from "./geometry";
import { Draft, openSketch, pointsOf } from "./model";

const OPTIONS: DrawOptions = {
  inputMode: "parameter",
  arcMethod: "threePoint",
  circleMethod: "centre",
  rectangleMethod: "twoPoint",
  polygonSides: 6,
  polygonSize: "inscribed",
  splineMethod: "through",
  splineDegree: 3,
  splineClosed: false,
  ellipseClosed: true,
  ellipseStart: "0",
  ellipseEnd: "180",
};

function input(draft: Draft, placed: [number, number][], options: Partial<DrawOptions> = {}, typed: (number | null)[][] = []): DrawInput {
  return { options: { ...OPTIONS, ...options }, origin: [0, 0], placed: placed.map((at) => ({ at, snap: null })), typed, sweep: 0, xAxis: draft.data.csys.x };
}

const ellipses = (draft: Draft): SketchEntity[] => draft.data.entities.filter((entity) => entity.type === "ellipse");

describe("ellipse", () => {
  it("is drawn from its centre, the end of its major radius and a point at its minor radius", () => {
    const draft = new Draft(openSketch(undefined));
    // The major radius turned 30 degrees; the third click 10 off the major axis.
    const major: [number, number] = [20 * Math.cos(Math.PI / 6), 20 * Math.sin(Math.PI / 6)];
    // Ten along the minor axis and three along the major one.
    const minor: [number, number] = [-10 * Math.sin(Math.PI / 6) + 3 * Math.cos(Math.PI / 6), 10 * Math.cos(Math.PI / 6) + 3 * Math.sin(Math.PI / 6)];
    expect(DRAW_TOOLS.ellipse.create(draft, input(draft, [[0, 0], major, minor]), null)).toBeUndefined();
    const [shape] = ellipses(draft);
    expect(shape!.radius).toBeCloseTo(20, 9);
    expect(shape!.minorRadius).toBeCloseTo(10, 9);
    expect(shape!.rotation).toBeCloseTo(30, 9);
    expect(shape!.p1).toBeUndefined();
    expect(pointsOf(shape!)).toEqual([shape!.center]);
    const polyline = polylineOf(draft.data.entities, shape!);
    expect(polyline.length).toBeGreaterThan(90);
    expect(distance(polyline[0]!, polyline.at(-1)!)).toBeLessThan(1e-9);

    expect(DRAW_TOOLS.ellipse.create(draft, input(draft, [[0, 0], [20, 0], [5, 0]]), null)).toBe("An ellipse needs a major and a minor radius");
  });

  it("makes typed values its dimensions, and a part between the limits given", () => {
    const draft = new Draft(openSketch(undefined));
    const since = draft.data.nextId;
    DRAW_TOOLS.ellipse.create(draft, input(draft, [[0, 0], [30, 0], [0, 12]], { ellipseClosed: false, ellipseStart: "0", ellipseEnd: "90" }, [[], [30, 0], [12]]), null);
    const [shape] = ellipses(draft);
    const start = pointAt(draft.data.entities, shape!.p1);
    expect(start[0]).toBeCloseTo(30, 9);
    expect(start[1]).toBeCloseTo(0, 9);
    const end = pointAt(draft.data.entities, shape!.p2);
    expect(end[0]).toBeCloseTo(0, 9);
    expect(end[1]).toBeCloseTo(12, 9);
    const dimensions = draft.data.constraints.filter((constraint) => constraint.id >= since).map((constraint) => [constraint.type, constraint.value]);
    expect(dimensions).toEqual([
      ["majorRadius", 30],
      ["minorRadius", 12],
      ["ellipseAngle", 0],
    ]);
    expect(ellipseOf(draft.data.entities, shape!).sweep).toBeCloseTo(Math.PI / 2, 9);
    expect(ellipseLimits({ ...OPTIONS, ellipseClosed: false, ellipseStart: "90", ellipseEnd: "90" })).toMatch(/tick Closed/);
    expect(measure(draft.data.entities, "minorRadius", [shape!.id])).toBe(12);
    expect(formatDimension({ id: 1, type: "majorRadius", refs: [shape!.id], value: 30 }, 30, "value")).toBe("R30");
    expect(formatDimension({ id: 1, type: "ellipseAngle", refs: [shape!.id], value: 15 }, 15, "value")).toBe("15°");
  });

  it("meets a line exactly where the line crosses it", () => {
    const shape = ellipseOf([{ id: 1, type: "point", x: 2, y: 1 }], { id: 2, type: "ellipse", center: 1, radius: 20, minorRadius: 10, rotation: 90 });
    const found = ellipseSegmentCrossings(shape, [-50, 1], [50, 1]).map((at) => at[0]).sort((a, b) => a - b);
    expect(found).toHaveLength(2);
    expect(found[0]).toBeCloseTo(-8, 9);
    expect(found[1]).toBeCloseTo(12, 9);
    expect(ellipseSegmentCrossings(shape, [-50, 1], [-30, 1])).toEqual([]);
    const top = ellipsePoint(shape, Math.PI / 2);
    expect(top[0]).toBeCloseTo(-8, 9);
    expect(alongEllipse(shape, ellipsePoint(shape, 1))).toBeCloseTo(1, 9);
  });

  it("is trimmed to a part by two lines, and its ends put on them", () => {
    // Above the X axis, which is a boundary too, as the Y axis is.
    const draft = new Draft(openSketch(undefined));
    const shape = draft.ellipse([0, 50], 20, 10, 0);
    const cut = draft.line([10, 30], [10, 70]);
    const portion = trimPortion(draft.data, shape.id, [20, 50]);
    // A vertical line meets the ellipse twice: the portion between, through the vertex, goes.
    expect(portion?.lower && portion.upper).toBeTruthy();
    expect(trim(draft, portion!)).toBe(true);
    const trimmed = draft.entity(shape.id)!;
    const [start, end] = [pointAt(draft.data.entities, trimmed.p1), pointAt(draft.data.entities, trimmed.p2)];
    expect(start[0]).toBeCloseTo(10, 9);
    expect(start[1]).toBeCloseTo(50 + Math.sqrt(75), 9);
    expect(end[1]).toBeCloseTo(50 - Math.sqrt(75), 9);
    const held = draft.data.constraints.filter((constraint) => constraint.type === "pointOnLine" && constraint.refs[1] === cut.id);
    expect(held.map((constraint) => constraint.refs[0]).sort()).toEqual([trimmed.p1, trimmed.p2].sort());
    // What is left runs from the upper cut counter-clockwise round the far side.
    const part = ellipseOf(draft.data.entities, trimmed);
    expect(part.sweep).toBeCloseTo((4 * Math.PI) / 3, 9);
    // The axes bound no trim: with no other curve across it, the whole part goes.
    const tail = trimPortion(draft.data, shape.id, ellipsePoint(part, 0.4 * Math.PI));
    expect(tail?.lower).toBeNull();
    expect(tail?.upper).toBeNull();
  });

  it("takes a point on it and a tangent line, is dimensioned by the radius picked near, and is mirrored", () => {
    const draft = new Draft(openSketch(undefined));
    const shape = draft.ellipse([0, 0], 20, 10, 0);
    const line = draft.line([-30, 15], [30, 15]);
    const point = draft.point([3, 3]);
    expect(planConstraints(draft.data, "tangent", [shape.id, line.id])).toEqual([{ type: "tangent", refs: [line.id, shape.id] }]);
    const round = draft.circle([50, 0], 5);
    expect(planConstraints(draft.data, "tangent", [shape.id, round.id])).toEqual([{ type: "tangent", refs: [round.id, shape.id] }]);
    expect(planConstraints(draft.data, "pointOnCurve", [point, shape.id])).toEqual([{ type: "pointOnCircle", refs: [point, shape.id] }]);
    expect(inferDimension(draft.data, [{ id: shape.id, at: [19, 1] }], [30, 5], "inferred")).toEqual({ type: "majorRadius", refs: [shape.id] });
    expect(inferDimension(draft.data, [{ id: shape.id, at: [1, 10] }], [5, 20], "inferred")).toEqual({ type: "minorRadius", refs: [shape.id] });
    expect(inferDimension(draft.data, [{ id: shape.id, at: [1, 10] }], [5, 20], "angular")).toEqual({ type: "ellipseAngle", refs: [shape.id] });

    const turned = draft.ellipse([40, 0], 20, 10, 30);
    const images = copyCurves(draft, [turned.id], ([x, y]) => [-x, y], true);
    const copy = draft.entity(images.get(turned.id))!;
    expect(copy.type).toBe("ellipse");
    expect(pointAt(draft.data.entities, copy.center)).toEqual([-40, 0]);
    expect(copy.radius).toBeCloseTo(20, 9);
    expect(copy.rotation).toBeCloseTo(150, 9);
  });

  it("is kept the image of its original by Mirror Curve and Pattern Curve, its radii and rotation with it", () => {
    const draft = new Draft(openSketch(undefined));
    const shape = draft.ellipse([40, 10], 20, 10, 30, [[60, 10], [40, 20]]);
    expect(mirror(draft, [shape.id], draft.data.csys.y, false)).toBeNull();
    const image = ellipses(draft).find((entity) => entity.id !== shape.id)!;
    expect(draft.data.constraints).toContainEqual(expect.objectContaining({ type: "symmetric", refs: [shape.id, image.id, draft.data.csys.y] }));
    // The ends trade places: the image runs counter-clockwise too.
    expect(pointAt(draft.data.entities, image.p1)).toEqual([-40, 20]);

    const patterned = new Draft(openSketch(undefined));
    const source = patterned.ellipse([0, 30], 20, 10, 30);
    expect(pattern(patterned, [source.id], 3, { kind: "linear", line: patterned.data.csys.x, pitch: 50 })).toBeNull();
    const placed = patterned.data.constraints.filter((constraint) => constraint.type === "translated" && constraint.refs[0] === source.id);
    expect(placed.map((constraint) => Number(constraint.value)).sort((p, q) => p - q)).toEqual([50, 100]);
  });
});

describe("ellipse relations and curve commands", () => {
  it("is made concentric, equal, fixed whole and dimensioned from its centre", () => {
    const draft = new Draft(openSketch(undefined));
    const shape = draft.ellipse([0, 0], 20, 10, 0);
    const other = draft.ellipse([50, 0], 15, 5, 20);
    const round = draft.circle([3, 2], 4);
    const point = draft.point([30, 30]);
    expect(planConstraints(draft.data, "concentric", [round.id, shape.id])).toEqual([{ type: "concentric", refs: [round.id, shape.id] }]);
    expect(planConstraints(draft.data, "equalRadius", [other.id, shape.id])).toEqual([{ type: "equalRadius", refs: [other.id, shape.id] }]);
    expect(planConstraints(draft.data, "equalRadius", [round.id, shape.id])).toBe("An ellipse can be made equal only to another ellipse");
    expect(planConstraints(draft.data, "tangent", [other.id, shape.id])).toEqual([{ type: "tangent", refs: [shape.id, other.id] }]);
    // Held whole by one relation on the ellipse itself, not on its centre.
    expect(planConstraints(draft.data, "fixed", [shape.id])).toEqual([{ type: "fixed", refs: [shape.id] }]);
    expect(inferDimension(draft.data, [{ id: shape.id, at: [19, 1] }, { id: point, at: [30, 30] }], [20, 20], "pointToPoint")).toEqual({ type: "distance", refs: [shape.center, point] });
  });

  it("is extended along itself to the next curve, from the end picked near", () => {
    const draft = new Draft(openSketch(undefined));
    // The upper half, from (20, 30) to (-20, 30); carried on clockwise from its start it meets the wall before the Y axis.
    const shape = draft.ellipse([0, 30], 20, 10, 0, [[20, 30], [-20, 30]]);
    const wall = draft.line([10, 0], [10, 28]);
    const found = extension(draft.data, shape.id, [19, 31]);
    expect(found?.end).toBe("p1");
    expect(found?.cut.by).toBe(wall.id);
    expect(extend(draft, found!)).toBe(true);
    const start = pointAt(draft.data.entities, draft.entity(shape.id)!.p1);
    expect(start[0]).toBeCloseTo(10, 6);
    expect(start[1]).toBeCloseTo(30 - Math.sqrt(75), 6);
    expect(draft.data.constraints).toContainEqual(expect.objectContaining({ type: "pointOnLine", refs: [draft.entity(shape.id)!.p1, wall.id] }));
  });

  it("is filleted to a line, the arc as far from both as its radius and the part trimmed to it", () => {
    const draft = new Draft(openSketch(undefined));
    const shape = draft.ellipse([0, 0], 20, 10, 0, [[20, 0], [-20, 0]]);
    const line = draft.line([23, -10], [23, 30]);
    const oval = ellipseOf(draft.data.entities, shape);
    const made = fillet(draft, { id: shape.id, at: [19, 3] }, { id: line.id, at: [23, 5] }, 2, true, { cursor: [21.5, 3] });
    expect(typeof made).not.toBe("string");
    const arc = made as SketchEntity;
    const centre = pointAt(draft.data.entities, arc.center);
    expect(centre[0]).toBeCloseTo(21, 6);
    expect(centre[1]).toBeGreaterThan(0);
    const touch = nearestOnEllipse(oval, centre);
    expect(touch.distance).toBeCloseTo(2, 6);
    expect(distance(pointAt(draft.data.entities, draft.entity(shape.id)!.p1), touch.at)).toBeLessThan(1e-6);
    expect(draft.data.constraints.filter((constraint) => constraint.type === "tangent" && constraint.refs.includes(arc.id))).toHaveLength(2);
  });

  it("is offset as a spline through points of its true offset, within the tolerance", () => {
    const draft = new Draft(openSketch(undefined));
    const shape = draft.ellipse([0, 0], 20, 10, 30);
    expect(offset(draft, [shape.id], 3, [40, 40], false)).toBeNull();
    const spline = draft.data.entities.find((entity) => entity.type === "spline")!;
    expect(spline.closed).toBe(true);
    const oval = ellipseOf(draft.data.entities, shape);
    for (const at of splinePolyline(draft.data.entities, spline)) expect(Math.abs(nearestOnEllipse(oval, at).distance - 3)).toBeLessThan(ELLIPSE_OFFSET_TOLERANCE);
    // Inwards no further than the smallest radius of curvature, b² / a = 5.
    expect(offset(draft, [shape.id], 6, [0, 0], false)).toMatch(/fold/);
    expect(offset(draft, [shape.id], 4, [0, 0], false)).toBeNull();
  });
});
