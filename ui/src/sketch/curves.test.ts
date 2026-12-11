// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";

import { planConstraints, offersFor, glyphsOf } from "./constraints";
import { createRectangle } from "./create";
import { chamfer, copySet, copySetOf, editCopies, extend, extension, fillet, filletShape, filletThree, makeCorner, mirror, offset, pattern, trim, trimPortion } from "./curves";
import { DRAW_TOOLS, arcThrough, type DrawInput, type DrawOptions } from "./draw";
import { curveOf, distance, pointAt, sweepOf } from "./geometry";
import { Draft, drawnEntities, isCsysEntity, openSketch, storeSketch, type SketchData } from "./model";

const types = (data: SketchData, since: number) => data.constraints.filter((constraint) => constraint.id >= since).map((constraint) => constraint.type);
const at = (data: SketchData, point: number | undefined) => pointAt(data.entities, point);

function cross() {
  const draft = new Draft(openSketch(undefined));
  const horizontal = draft.line([-20, 5], [20, 5]);
  const left = draft.line([-10, -10], [-10, 20]);
  const right = draft.line([10, -10], [10, 20]);
  return { draft, horizontal, left, right };
}

describe("sketch model", () => {
  it("gives every sketch a coordinate system of fixed, real entities", () => {
    const data = openSketch(undefined, [12, 7]);
    expect(at(data, data.csys.origin)).toEqual([12, 7]);
    expect(at(data, data.csys.xEnd)[1]).toBe(7);
    expect(at(data, data.csys.yEnd)[0]).toBe(12);
    expect(data.constraints.map((constraint) => constraint.type)).toEqual(["fixed", "fixed", "fixed"]);
    expect(drawnEntities(data)).toEqual([]);
  });

  it("never gives an identifier twice, even after a deletion", () => {
    const draft = new Draft(openSketch(undefined));
    const line = draft.line([0, 0], [10, 0]);
    draft.remove([line.id]);
    const again = draft.line([0, 0], [10, 0]);
    expect(again.id).toBeGreaterThan(line.id);
    const reopened = openSketch({ plane: { type: "datum", name: "XY" }, ...storeSketch(draft.data) });
    expect(reopened.nextId).toBe(draft.data.nextId);
    expect(reopened.csys).toEqual(draft.data.csys);
  });

  it("removes a curve with its own points and constraints, and nothing that belongs to another curve", () => {
    const draft = new Draft(openSketch(undefined));
    const free = draft.point([5, 5]);
    const circle = draft.circle([5, 5], 3);
    draft.constrain("coincident", [circle.center!, free]);
    draft.remove([circle.id, draft.data.csys.x]);
    expect(draft.entity(circle.id)).toBeUndefined();
    expect(draft.entity(circle.center)).toBeUndefined();
    expect(draft.entity(free)).toBeDefined();
    expect(draft.entity(draft.data.csys.x)).toBeDefined();
    expect(draft.data.constraints.some((constraint) => constraint.type === "coincident")).toBe(false);
  });
});

describe("creating curves", () => {
  const options: DrawOptions = { inputMode: "parameter", arcMethod: "threePoint", circleMethod: "centre", rectangleMethod: "twoPoint", polygonSides: 6, polygonSize: "circumscribed", splineMethod: "through", splineDegree: 3, splineClosed: false, ellipseClosed: true, ellipseStart: "0", ellipseEnd: "180" };
  const input = (draft: Draft, placed: [number, number][], more: Partial<DrawInput> = {}): DrawInput => ({
    options,
    origin: [0, 0],
    placed: placed.map((position) => ({ at: position, snap: null })),
    typed: [],
    sweep: 0,
    xAxis: draft.data.csys.x,
    ...more,
  });

  it("makes a rectangle of four lines held by coincident, horizontal and vertical constraints", () => {
    const draft = new Draft(openSketch(undefined));
    const since = draft.data.nextId;
    const lines = createRectangle(draft, [[0, 0], [40, 0], [40, 20], [0, 20]], [], true);
    expect(lines).toHaveLength(4);
    expect(types(draft.data, since).sort()).toEqual(["coincident", "coincident", "coincident", "coincident", "horizontal", "horizontal", "vertical", "vertical"]);
  });

  it("makes a polygon by its inscribed or circumscribed radius or its side, keeping typed values as dimensions", () => {
    const corners = (draft: Draft) => draft.data.entities.filter((entity) => entity.type === "line" && !entity.construction && !isCsysEntity(draft.data, entity.id)).map((line) => at(draft.data, line.p1));
    const make = (polygonSize: DrawOptions["polygonSize"], typed: (number | null)[], placed: [number, number]) => {
      const draft = new Draft(openSketch(undefined));
      const since = draft.data.nextId;
      const made = { ...input(draft, [[0, 0], placed], { typed: [[], typed] }), options: { ...options, polygonSize, polygonSides: 4 } };
      expect(DRAW_TOOLS.polygon.create(draft, made, null)).toBeUndefined();
      return { draft, since };
    };
    const inscribed = make("inscribed", [10, 0], [10, 0]);
    expect(corners(inscribed.draft).map(([x, y]) => [Math.round(x * 1e9) / 1e9, Math.round(y * 1e9) / 1e9])).toEqual([[10, -10], [10, 10], [-10, 10], [-10, -10]]);
    expect(inscribed.draft.data.constraints.find((constraint) => constraint.type === "pointLineDistance")).toMatchObject({ value: 10 });
    // A rotation of 0 puts the middle of the first side on XC: the line to it is horizontal.
    expect(types(inscribed.draft.data, inscribed.since)).toContain("horizontal");
    expect(types(inscribed.draft.data, inscribed.since)).toContain("midpoint");
    expect(types(inscribed.draft.data, inscribed.since)).not.toContain("angle");

    const circumscribed = make("circumscribed", [10, 30], [10 * Math.cos(Math.PI / 6), 5]);
    expect(distance(corners(circumscribed.draft)[0]!, [0, 0])).toBeCloseTo(10);
    expect(circumscribed.draft.data.constraints.find((constraint) => constraint.type === "radius")).toMatchObject({ value: 10 });
    // The typed rotation is that of the first corner, not that of the first side at 30 + 90 + 45 degrees.
    expect(circumscribed.draft.data.constraints.find((constraint) => constraint.type === "angle")).toMatchObject({ value: 30, sector: [1, 1] });

    const side = make("side", [8, 200], [(8 / Math.SQRT2) * Math.cos((200 * Math.PI) / 180), (8 / Math.SQRT2) * Math.sin((200 * Math.PI) / 180)]);
    const [first, second] = corners(side.draft) as [[number, number], [number, number]];
    expect(distance(first, second)).toBeCloseTo(8);
    expect(side.draft.data.constraints.find((constraint) => constraint.type === "length")).toMatchObject({ value: 8 });
    // At 200 degrees the line to the first corner runs down and to the left: its reversed ray is measured.
    expect(side.draft.data.constraints.find((constraint) => constraint.type === "angle")).toMatchObject({ value: 20, sector: [1, -1] });
  });

  it("refuses a rectangle without width, however thin the snapping reach", () => {
    const draft = new Draft(openSketch(undefined));
    expect(DRAW_TOOLS.rectangle.create(draft, input(draft, [[0, 0], [0, 20]]), null)).toMatch(/width/);
    expect(DRAW_TOOLS.rectangle.create(draft, input(draft, [[0, 0], [0.01, 20]]), null)).toBeUndefined();
  });

  it("draws an arc through three points whichever side the third is on, past half a turn too", () => {
    expect(arcThrough([10, 0], [0, 10], [7.07, 7.07])!.sweep).toBeCloseTo(Math.PI / 2);
    expect(arcThrough([10, 0], [0, 10], [-7.07, -7.07])!.sweep).toBeCloseTo((-3 * Math.PI) / 2);
    const draft = new Draft(openSketch(undefined));
    DRAW_TOOLS.arc.create(draft, input(draft, [[10, 0], [0, 10], [-7.0711, -7.0711]]), null);
    const arc = draft.data.entities.find((entity) => entity.type === "arc")!;
    expect(sweepOf(draft.data.entities, arc).sweep).toBeCloseTo((3 * Math.PI) / 2, 3);
  });

  it("turns an arc about its centre by the angle the cursor swept, more than half a turn if it did", () => {
    const draft = new Draft(openSketch(undefined));
    const centred: DrawOptions = { ...options, arcMethod: "centre" };
    DRAW_TOOLS.arc.create(draft, { ...input(draft, [[0, 0], [10, 0], [0, -10]]), options: centred, sweep: (3 * Math.PI) / 2 }, null);
    const arc = draft.data.entities.find((entity) => entity.type === "arc")!;
    expect(sweepOf(draft.data.entities, arc).sweep).toBeCloseTo((3 * Math.PI) / 2);
    expect(at(draft.data, arc.p2)[1]).toBeCloseTo(-10);
  });

  it("holds a line to the length and the angle typed, and keeps them as dimensions", () => {
    const draft = new Draft(openSketch(undefined));
    const typed = [[null, null], [50, 30]];
    const locked = DRAW_TOOLS.line.lock(input(draft, [[0, 0]], { typed }), 1, { at: [3, 9], snap: null, relation: null, helpers: [] }, [3, 9]);
    expect(locked.at[0]).toBeCloseTo(50 * Math.cos(Math.PI / 6));
    expect(locked.at[1]).toBeCloseTo(25);
    const since = draft.data.nextId;
    DRAW_TOOLS.line.create(draft, input(draft, [[0, 0], locked.at], { typed }), null);
    expect(types(draft.data, since)).toEqual(["length", "angle"]);
    expect(draft.data.constraints.at(-2)!.name).toBeUndefined();
  });
});

describe("editing curves", () => {
  it("trims the portion between the two nearest crossings and cuts the line in two", () => {
    const { draft, horizontal, left, right } = cross();
    const portion = trimPortion(draft.data, horizontal.id, [0, 5])!;
    expect(portion.polyline).toEqual([[-10, 5], [10, 5]]);
    const since = draft.data.nextId;
    expect(trim(draft, portion)).toBe(true);
    const lines = draft.data.entities.filter((entity) => entity.type === "line" && entity.id >= horizontal.id);
    const pieces = lines.filter((line) => Math.abs(at(draft.data, line.p1)[1] - 5) < 1e-9 && Math.abs(at(draft.data, line.p2)[1] - 5) < 1e-9);
    expect(pieces.map((line) => [at(draft.data, line.p1)[0], at(draft.data, line.p2)[0]])).toEqual([[-20, -10], [10, 20]]);
    expect(types(draft.data, since).sort()).toEqual(["collinear", "pointOnLine", "pointOnLine"]);
    expect(draft.data.constraints.filter((constraint) => constraint.type === "pointOnLine").map((constraint) => constraint.refs[1])).toEqual([left.id, right.id]);
  });

  it("trims an end back to the crossing, and removes a curve that crosses nothing", () => {
    const { draft, horizontal, left } = cross();
    trim(draft, trimPortion(draft.data, horizontal.id, [-15, 5])!);
    expect(at(draft.data, horizontal.p1)).toEqual([-10, 5]);
    trim(draft, trimPortion(draft.data, left.id, [-10, 15])!);
    expect(at(draft.data, left.p2)).toEqual([-10, 5]);
    const lone = draft.line([100, 100], [120, 100]);
    trim(draft, trimPortion(draft.data, lone.id, [110, 100])!);
    expect(draft.entity(lone.id)).toBeUndefined();
  });

  it("turns a circle cut by two lines into the arc that is left", () => {
    const draft = new Draft(openSketch(undefined));
    const circle = draft.circle([0, 30], 10);
    draft.line([-20, 30], [20, 30]);
    const centre = circle.center!;
    trim(draft, trimPortion(draft.data, circle.id, [0, 40])!);
    const arc = draft.data.entities.find((entity) => entity.type === "arc")!;
    expect(arc.center).toBe(centre);
    expect(sweepOf(draft.data.entities, arc).sweep).toBeCloseTo(Math.PI);
    expect(at(draft.data, arc.p1)[0]).toBeCloseTo(-10);
  });

  it("extends an end to the next curve and puts it on that curve", () => {
    const draft = new Draft(openSketch(undefined));
    const short = draft.line([2, 5], [10, 5]);
    const wall = draft.line([30, -10], [30, 20]);
    const found = extension(draft.data, short.id, [9, 5])!;
    expect(found.cut.at).toEqual([30, 5]);
    extend(draft, found);
    expect(at(draft.data, short.p2)).toEqual([30, 5]);
    expect(draft.data.constraints.at(-1)).toMatchObject({ type: "pointOnLine", refs: [short.p2, wall.id] });
    expect(extension(draft.data, short.id, [1, 5])?.cut.by).toBe(draft.data.csys.y);
  });

  it("makes a corner of two lines, keeping the sides they were picked on", () => {
    const draft = new Draft(openSketch(undefined));
    const a = draft.line([0, 0], [10, 0]);
    const b = draft.line([20, 5], [20, 30]);
    expect(makeCorner(draft, { id: a.id, at: [5, 0] }, { id: b.id, at: [20, 25] })).toBeNull();
    expect(at(draft.data, a.p2)).toEqual([20, 0]);
    expect(at(draft.data, b.p1)).toEqual([20, 0]);
    expect(draft.data.constraints.at(-1)).toMatchObject({ type: "coincident", refs: [a.p2, b.p1] });
  });

  it("fillets a corner with an arc tangent to both lines, trimming them", () => {
    const draft = new Draft(openSketch(undefined));
    const a = draft.line([0, 0], [40, 0]);
    const b = draft.line([40, 0], [40, 30]);
    draft.constrain("coincident", [a.p2!, b.p1!]);
    const since = draft.data.nextId;
    const arc = fillet(draft, { id: a.id, at: [40, 0] }, { id: b.id, at: [40, 0] }, 5, true);
    if (typeof arc === "string") throw new Error(arc);
    expect(distance(at(draft.data, arc.center), [35, 5])).toBeCloseTo(0);
    expect(distance(at(draft.data, a.p2), [35, 0])).toBeCloseTo(0);
    expect(distance(at(draft.data, b.p1), [40, 5])).toBeCloseTo(0);
    expect(sweepOf(draft.data.entities, arc).sweep).toBeCloseTo(Math.PI / 2);
    expect(types(draft.data, since).sort()).toEqual(["coincident", "coincident", "tangent", "tangent"]);
    expect(draft.data.constraints.some((constraint) => constraint.type === "coincident" && constraint.refs.includes(a.p2!) && constraint.refs.includes(b.p1!))).toBe(false);
    expect(fillet(draft, { id: a.id, at: [10, 0] }, { id: b.id, at: [40, 20] }, 500, true)).toMatch(/too large/);
  });

  it("ties two curves trimmed at their crossing by one coincidence", () => {
    const { draft, horizontal, left } = cross();
    trim(draft, trimPortion(draft.data, horizontal.id, [-15, 5])!);
    trim(draft, trimPortion(draft.data, left.id, [-10, 15])!);
    const between = draft.data.constraints.filter((constraint) => constraint.refs.some((ref) => ref === horizontal.p1 || ref === horizontal.id) && constraint.refs.some((ref) => ref === left.p2 || ref === left.id));
    expect(between.map((constraint) => [constraint.type, ...constraint.refs])).toEqual([["coincident", horizontal.p1, left.p2]]);
  });

  it("trims back to the curves of the sketch, through the axes", () => {
    const draft = new Draft(openSketch(undefined));
    const vertical = draft.line([5, -10], [5, 20]);
    draft.line([0, 10], [20, 10]);
    const portion = trimPortion(draft.data, vertical.id, [5, 5])!;
    expect(portion.lower).toBeNull();
    expect(portion.upper?.at[1]).toBeCloseTo(10);
  });

  it("keeps the dimensions of a filleted or chamfered corner, measured to a point left at the sharp corner", () => {
    for (const make of ["fillet", "chamfer"] as const) {
      const draft = new Draft(openSketch(undefined));
      const a = draft.line([0, 0], [40, 0]);
      const b = draft.line([40, 0], [40, 30]);
      draft.constrain("coincident", [a.p2!, b.p1!]);
      const width = draft.dimension("hdistance", [a.p1!, a.p2!], 40);
      const height = draft.dimension("length", [b.id], 30);
      const picks = [{ id: a.id, at: [40, 0] as [number, number] }, { id: b.id, at: [40, 0] as [number, number] }] as const;
      const made = make === "fillet" ? fillet(draft, picks[0], picks[1], 5, true) : chamfer(draft, picks[0], picks[1], { method: "symmetric", distance: 5 }, true);
      if (typeof made === "string") throw new Error(made);
      const kept = (id: number) => draft.data.constraints.find((constraint) => constraint.id === id);
      const corner = kept(width)!.refs[1]!;
      expect(kept(width)).toMatchObject({ type: "hdistance", refs: [a.p1, corner], value: 40 });
      expect(kept(height)).toMatchObject({ type: "distance", refs: [corner, b.p2], value: 30 });
      expect(at(draft.data, corner)).toEqual([40, 0]);
      expect(draft.data.constraints.filter((constraint) => constraint.refs[0] === corner && constraint.type === "pointOnLine").map((constraint) => constraint.refs[1])).toEqual([a.id, b.id]);
    }
  });

  it("leaves no point at a corner that only the two lines held", () => {
    const draft = new Draft(openSketch(undefined));
    const a = draft.line([0, 0], [40, 0]);
    const b = draft.line([40, 0], [40, 30]);
    draft.constrain("coincident", [a.p2!, b.p1!]);
    const before = draft.data.entities.length;
    fillet(draft, { id: a.id, at: [40, 0] }, { id: b.id, at: [40, 0] }, 5, true);
    expect(draft.data.entities.length).toBe(before + 4);
  });

  it("fillets a line and an arc with an arc tangent to both, trimming the arc to its tangent point", () => {
    const draft = new Draft(openSketch(undefined));
    const line = draft.line([0, 0], [40, 0]);
    const arc = draft.arc([40, 14], [30, 14], [40, 4]);
    const since = draft.data.nextId;
    const made = fillet(draft, { id: line.id, at: [10, 0] }, { id: arc.id, at: [31, 10] }, 5, true, { cursor: [30, 4] });
    if (typeof made === "string") throw new Error(made);
    const centre = at(draft.data, made.center);
    expect(Math.abs(distance(centre, [40, 14]) - 15)).toBeLessThan(1e-9);
    expect(Math.abs(centre[1] - 5)).toBeLessThan(1e-9);
    expect(distance(centre, [28, 5])).toBeLessThan(1e-9);
    expect(distance(at(draft.data, line.p2), [28, 0])).toBeLessThan(1e-9);
    expect(distance(at(draft.data, arc.p2), [32, 8])).toBeLessThan(1e-9);
    expect(at(draft.data, arc.p1)).toEqual([30, 14]);
    expect(types(draft.data, since).sort()).toEqual(["coincident", "coincident", "tangent", "tangent"]);
  });

  it("fillets two arcs from outside, takes the radius through the cursor, and leaves a circle untrimmed", () => {
    const draft = new Draft(openSketch(undefined));
    const left = draft.arc([0, 0], [10, 0], [0, 10]);
    const right = draft.arc([24, 0], [24, 10], [14, 0]);
    const made = fillet(draft, { id: left.id, at: [6, 8] }, { id: right.id, at: [18, 8] }, 5, true, { cursor: [12, 5] });
    if (typeof made === "string") throw new Error(made);
    const centre = at(draft.data, made.center);
    for (const c of [[0, 0], [24, 0]] as [number, number][]) expect(Math.abs(distance(centre, c) - 15)).toBeLessThan(1e-9);
    expect(distance(centre, [12, 9])).toBeLessThan(1e-9);
    expect(distance(at(draft.data, left.p1), [8, 6])).toBeLessThan(1e-9);
    expect(distance(at(draft.data, right.p2), [16, 6])).toBeLessThan(1e-9);
    expect(sweepOf(draft.data.entities, made).sweep).toBeLessThan(Math.PI);

    const again = new Draft(openSketch(undefined));
    const a = again.arc([0, 0], [10, 0], [0, 10]);
    const b = again.arc([24, 0], [24, 10], [14, 0]);
    const shape = filletShape(again.data, { id: a.id, at: [6, 8] }, { id: b.id, at: [18, 8] }, null, { cursor: [12, 4] });
    if (typeof shape === "string") throw new Error(shape);
    expect(shape.radius).toBeCloseTo(5, 9);
    expect(distance(shape.centre, [12, 9])).toBeLessThan(1e-9);

    const round = new Draft(openSketch(undefined));
    const circle = round.circle([0, 0], 10);
    const line = round.line([-30, -8], [30, -8]);
    const since = round.data.nextId;
    const onCircle = fillet(round, { id: circle.id, at: [9, -4] }, { id: line.id, at: [14, -8] }, 3, true, { cursor: [11, -7] });
    if (typeof onCircle === "string") throw new Error(onCircle);
    const middle = at(round.data, onCircle.center);
    expect(Math.abs(distance(middle, [0, 0]) - 13)).toBeLessThan(1e-9);
    expect(Math.abs(middle[1] + 5)).toBeLessThan(1e-9);
    expect(distance(middle, [12, -5])).toBeLessThan(1e-9);
    expect([at(round.data, line.p1), at(round.data, line.p2)]).toEqual([[12, -8], [30, -8]]);
    expect(round.entity(circle.id)).toMatchObject({ type: "circle", radius: 10 });
    expect(types(round.data, since).sort()).toEqual(["coincident", "pointOnCircle", "tangent", "tangent"]);
  });

  it("draws the complementary arc of the same circle as the alternate fillet, trimming as the first one", () => {
    const build = (alternate: boolean) => {
      const draft = new Draft(openSketch(undefined));
      const left = draft.arc([0, 0], [10, 0], [0, 10]);
      const right = draft.arc([24, 0], [24, 10], [14, 0]);
      const made = fillet(draft, { id: left.id, at: [6, 8] }, { id: right.id, at: [18, 8] }, 5, true, { cursor: [12, 5], alternate });
      if (typeof made === "string") throw new Error(made);
      const centre = at(draft.data, made.center);
      const { start, sweep } = sweepOf(draft.data.entities, made);
      const middle: [number, number] = [centre[0] + 5 * Math.cos(start + sweep / 2), centre[1] + 5 * Math.sin(start + sweep / 2)];
      return { centre, sweep, middle, ends: [at(draft.data, left.p1), at(draft.data, right.p2)] };
    };
    const [first, other] = [build(false), build(true)];
    expect(distance(first.centre, other.centre)).toBeLessThan(1e-9);
    expect(first.sweep + other.sweep).toBeCloseTo(2 * Math.PI, 9);
    expect(first.middle[1]).toBeLessThan(first.centre[1]);
    expect(other.middle[1]).toBeGreaterThan(other.centre[1]);
    expect(other.ends).toEqual(first.ends);

    const corner = new Draft(openSketch(undefined));
    const a = corner.line([0, 0], [40, 0]);
    const b = corner.line([40, 0], [40, 30]);
    const shape = filletShape(corner.data, { id: a.id, at: [40, 0] }, { id: b.id, at: [40, 0] }, 5, { alternate: true });
    if (typeof shape === "string") throw new Error(shape);
    expect(distance(shape.tangents[0]!, [35, 0]) + distance(shape.tangents[1]!, [40, 5])).toBeLessThan(1e-9);
    expect(Math.min(...shape.polyline.map((point) => point[0]))).toBeLessThan(30.01);
    expect(shape.polyline.every((point) => Math.abs(distance(point, shape.centre) - 5) < 1e-9)).toBe(true);
  });

  it("between concentric circles, takes the radius of the ring or of the wrap only", () => {
    const draft = new Draft(openSketch(undefined));
    const outer = draft.circle([0, 0], 10);
    const inner = draft.circle([0, 0], 4);
    const picks = [{ id: outer.id, at: [10, 0] as [number, number] }, { id: inner.id, at: [4, 0] as [number, number] }] as const;
    // In the ring: radius (10 - 4) / 2 = 3, centre 7 from the common centre, towards the cursor.
    const ring = filletShape(draft.data, picks[0], picks[1], 3, { cursor: [8, 0] });
    if (typeof ring === "string") throw new Error(ring);
    expect(distance(ring.centre, [7, 0])).toBeLessThan(1e-9);
    expect(distance(ring.tangents[0]!, [10, 0]) + distance(ring.tangents[1]!, [4, 0])).toBeLessThan(1e-9);
    // Round the inner circle: radius (10 + 4) / 2 = 7, centre 3 from the common centre.
    const wrap = filletShape(draft.data, picks[0], picks[1], 7, { cursor: [8, 0] });
    if (typeof wrap === "string") throw new Error(wrap);
    expect(distance(wrap.centre, [3, 0])).toBeLessThan(1e-9);
    expect(distance(wrap.tangents[0]!, [10, 0]) + distance(wrap.tangents[1]!, [-4, 0])).toBeLessThan(1e-9);
    expect(filletShape(draft.data, picks[0], picks[1], 5, { cursor: [8, 0] })).toBe("Between concentric curves the fillet radius is 3 or 7");

    const made = fillet(draft, picks[0], picks[1], 3, true, { cursor: [7, 2] });
    if (typeof made === "string") throw new Error(made);
    const centre = at(draft.data, made.center);
    expect(Math.abs(distance(centre, [0, 0]) - 7)).toBeLessThan(1e-9);
    expect(Math.abs(distance(at(draft.data, made.p1), centre) - 3)).toBeLessThan(1e-9);
    expect(draft.entity(outer.id)).toMatchObject({ type: "circle", radius: 10 });
    expect(draft.entity(inner.id)).toMatchObject({ type: "circle", radius: 4 });
  });

  it("with Delete Third Curve, fillets tangent to three curves and deletes the middle one", () => {
    const draft = new Draft(openSketch(undefined));
    const left = draft.line([5, 0], [5, 25]);
    const right = draft.line([25, 0], [25, 25]);
    const bottom = draft.line([0, 5], [30, 5]);
    const made = filletThree(draft, [{ id: left.id, at: [5, 20] }, { id: right.id, at: [25, 20] }, { id: bottom.id, at: [15, 5] }], true);
    if (typeof made === "string") throw new Error(made);
    const centre = at(draft.data, made.center);
    expect(distance(centre, [15, 15])).toBeLessThan(1e-9);
    expect(sweepOf(draft.data.entities, made).sweep).toBeCloseTo(Math.PI, 9);
    const radius = distance(centre, at(draft.data, made.p1));
    for (const x of [5, 25]) expect(Math.abs(Math.abs(centre[0] - x) - radius)).toBeLessThan(1e-9);
    expect(Math.abs(centre[1] - 5 - radius)).toBeLessThan(1e-9);
    expect(draft.entity(bottom.id)).toBeUndefined();
    expect(distance(at(draft.data, left.p1), [5, 15]) + distance(at(draft.data, right.p1), [25, 15])).toBeLessThan(1e-9);
    expect([at(draft.data, left.p2), at(draft.data, right.p2)]).toEqual([[5, 25], [25, 25]]);
    expect(draft.data.constraints.filter((constraint) => constraint.type === "tangent").map((constraint) => constraint.refs)).toEqual([[left.id, made.id], [right.id, made.id]]);
  });

  it("refuses a chamfer between arcs", () => {
    const draft = new Draft(openSketch(undefined));
    const line = draft.line([0, 0], [40, 0]);
    const arc = draft.arc([40, 14], [30, 14], [40, 4]);
    expect(chamfer(draft, { id: line.id, at: [10, 0] }, { id: arc.id, at: [31, 10] }, { method: "symmetric", distance: 2 }, true)).toBe("Select two lines: chamfers between arcs are not available");
  });

  it("chamfers a corner with a line at the same distance on both sides", () => {
    const draft = new Draft(openSketch(undefined));
    const a = draft.line([0, 0], [40, 0]);
    const b = draft.line([40, 0], [40, 30]);
    const line = chamfer(draft, { id: a.id, at: [20, 0] }, { id: b.id, at: [40, 20] }, { method: "symmetric", distance: 4 }, true);
    if (typeof line === "string") throw new Error(line);
    expect([at(draft.data, line.p1), at(draft.data, line.p2)]).toEqual([[36, 0], [40, 4]]);
    expect(at(draft.data, a.p2)).toEqual([36, 0]);
  });

  it("chamfers a corner by two distances, or by a distance and the angle with the first line", () => {
    const corner = () => {
      const draft = new Draft(openSketch(undefined));
      return { draft, a: draft.line([0, 0], [40, 0]), b: draft.line([40, 0], [40, 30]) };
    };
    const two = corner();
    const asymmetric = chamfer(two.draft, { id: two.a.id, at: [20, 0] }, { id: two.b.id, at: [40, 20] }, { method: "asymmetric", first: 3, second: 6 }, false);
    if (typeof asymmetric === "string") throw new Error(asymmetric);
    expect([at(two.draft.data, asymmetric.p1), at(two.draft.data, asymmetric.p2)]).toEqual([[37, 0], [40, 6]]);
    expect(types(two.draft.data, asymmetric.id)).toEqual(["pointOnLine", "pointOnLine"]);

    const angled = corner();
    const line = chamfer(angled.draft, { id: angled.a.id, at: [20, 0] }, { id: angled.b.id, at: [40, 20] }, { method: "offsetAngle", distance: 5, angle: 30 }, true);
    if (typeof line === "string") throw new Error(line);
    const [p1, p2] = [at(angled.draft.data, line.p1), at(angled.draft.data, line.p2)];
    expect(p1).toEqual([35, 0]);
    expect(p2[0]).toBeCloseTo(40);
    expect(p2[1]).toBeCloseTo(5 * Math.tan(Math.PI / 6));
    const third = corner();
    expect(chamfer(third.draft, { id: third.a.id, at: [20, 0] }, { id: third.b.id, at: [40, 20] }, { method: "offsetAngle", distance: 5, angle: 90 }, true)).toMatch(/angle/);
    expect(chamfer(third.draft, { id: third.a.id, at: [20, 0] }, { id: third.b.id, at: [40, 20] }, { method: "asymmetric", first: 5, second: 31 }, true)).toMatch(/too large/);
  });

  it("mirrors curves about a line and keeps the images symmetric", () => {
    const draft = new Draft(openSketch(undefined));
    const line = draft.line([5, 0], [20, 10]);
    const arc = draft.arc([10, 20], [15, 20], [10, 25]);
    const axis = draft.line([0, -10], [0, 40]);
    const since = draft.data.nextId;
    expect(mirror(draft, [line.id, arc.id], axis.id, true)).toBeNull();
    const image = draft.data.entities.filter((entity) => entity.type === "arc" && entity.id !== arc.id)[0]!;
    expect(at(draft.data, image.center)).toEqual([-10, 20]);
    expect(sweepOf(draft.data.entities, image).sweep).toBeCloseTo(Math.PI / 2);
    expect(at(draft.data, image.p2)).toEqual([-15, 20]);
    expect(types(draft.data, since).filter((type) => type === "symmetric")).toHaveLength(5);
    expect(draft.entity(axis.id)!.construction).toBe(true);
  });

  it("patterns curves with copies placed by relations that keep pitch and count editable", () => {
    const draft = new Draft(openSketch(undefined));
    const circle = draft.circle([0, 0], 4);
    const x = draft.data.csys.x;
    const since = draft.data.nextId;
    expect(pattern(draft, [circle.id], 3, { kind: "linear", line: x, pitch: 15 })).toBeNull();
    const centres = () => draft.data.entities.filter((entity) => entity.type === "circle").map((entity) => at(draft.data, entity.center)[0]);
    expect(centres()).toEqual([0, 15, 30]);
    expect(types(draft.data, since)).toEqual(["translated", "equalRadius", "translated", "equalRadius"]);
    expect(draft.data.constraints.filter((constraint) => constraint.type === "translated").map((constraint) => constraint.value)).toEqual([15, 30]);
    const set = copySetOf(draft.data, circle.id)!;
    expect(set).toMatchObject({ kind: "linear", value: 15, count: 3 });
    expect(copySetOf(draft.data, draft.data.entities.filter((entity) => entity.type === "circle")[2]!.id)?.id).toBe(set.id);
    expect(editCopies(draft, set, 10, 5)).toBeNull();
    expect(centres()).toEqual([0, 15, 30, 30, 40]);
    expect(draft.data.constraints.filter((constraint) => constraint.type === "translated").map((constraint) => constraint.value)).toEqual([10, 20, 30, 40]);
    expect(editCopies(draft, copySet(draft.data, set.id)!, 10, 2)).toBeNull();
    expect(draft.data.entities.filter((entity) => entity.type === "circle")).toHaveLength(2);
    expect(copySet(draft.data, set.id)).toMatchObject({ count: 2, value: 10 });
    expect(pattern(draft, [circle.id], 1, { kind: "linear", line: x, pitch: 5 })).toMatch(/count/i);
  });

  it("patterns about a point with rotations, and plain copies when not associative", () => {
    const draft = new Draft(openSketch(undefined));
    const line = draft.line([10, 0], [20, 0]);
    const since = draft.data.nextId;
    expect(pattern(draft, [line.id], 4, { kind: "circular", centre: draft.data.csys.origin, pitch: 90 })).toBeNull();
    const copies = draft.data.entities.filter((entity) => entity.type === "line" && entity.id > line.id && !isCsysEntity(draft.data, entity.id));
    expect(at(draft.data, copies[0]!.p2)[0]).toBeCloseTo(0);
    expect(at(draft.data, copies[0]!.p2)[1]).toBeCloseTo(20);
    expect(types(draft.data, since).filter((type) => type === "rotated")).toHaveLength(6);
    const plain = new Draft(openSketch(undefined));
    const a = plain.line([0, 0], [10, 0]);
    const b = plain.line([10, 0], [10, 5]);
    plain.constrain("coincident", [a.p2!, b.p1!]);
    const before = plain.data.nextId;
    expect(pattern(plain, [a.id, b.id], 2, { kind: "linear", line: plain.data.csys.y, pitch: 8 }, false)).toBeNull();
    expect(types(plain.data, before)).toEqual(["coincident"]);
  });

  it("offsets a chain of lines held at the distance by offset relations, its free ends level", () => {
    const draft = new Draft(openSketch(undefined));
    const a = draft.line([0, 0], [40, 0]);
    const b = draft.line([40, 0], [40, 30]);
    draft.constrain("coincident", [a.p2!, b.p1!]);
    const since = draft.data.nextId;
    expect(offset(draft, [a.id, b.id], 5, [20, 10], true)).toBeNull();
    const copies = draft.data.entities.filter((entity) => entity.type === "line" && entity.id > b.id);
    expect(copies.map((copy) => [at(draft.data, copy.p1), at(draft.data, copy.p2)])).toEqual([[[0, 5], [35, 5]], [[35, 5], [35, 30]]]);
    const offsets = draft.data.constraints.filter((constraint) => constraint.id >= since && constraint.type === "offset");
    expect(offsets.map((constraint) => [constraint.value, constraint.ends])).toEqual([[5, "first"], [5, "second"]]);
    expect(types(draft.data, since).sort()).toEqual(["coincident", "offset", "offset"]);
    const set = copySetOf(draft.data, copies[1]!.id)!;
    expect(set).toMatchObject({ kind: "offset", value: 5 });
    expect(editCopies(draft, set, 8)).toBeNull();
    expect(draft.data.constraints.filter((constraint) => constraint.type === "offset").map((constraint) => constraint.value)).toEqual([8, 8]);

    const round = new Draft(openSketch(undefined));
    const circle = round.circle([0, 0], 10);
    offset(round, [circle.id], 3, [50, 0], false);
    const outer = round.data.entities.filter((entity) => entity.type === "circle")[1]!;
    expect(curveOf(round.data.entities, outer)).toMatchObject({ radius: 13 });
    expect(distance(at(round.data, outer.center), [0, 0])).toBe(0);
    expect(round.data.constraints.find((constraint) => constraint.type === "offset")).toMatchObject({ refs: [circle.id, outer.id], value: 3 });
    expect(editCopies(round, copySetOf(round.data, circle.id)!, 12)).toBeNull();
    const inner = new Draft(openSketch(undefined));
    const ring = inner.circle([0, 0], 10);
    offset(inner, [ring.id], 3, [0, 0], false);
    expect(editCopies(inner, copySetOf(inner.data, ring.id)!, 12)).toMatch(/too large/);
  });

  it("closes the offset of a closed chain and copies plainly when not associative", () => {
    const draft = new Draft(openSketch(undefined));
    const corners: [number, number][] = [[0, 0], [20, 0], [20, 10], [0, 10]];
    const sides = corners.map((corner, k) => draft.line(corner, corners[(k + 1) % 4]!));
    sides.forEach((side, k) => draft.constrain("coincident", [side.p2!, sides[(k + 1) % 4]!.p1!]));
    const since = draft.data.nextId;
    expect(offset(draft, sides.map((side) => side.id), 2, [10, 5], true)).toBeNull();
    expect(types(draft.data, since).filter((type) => type === "coincident")).toHaveLength(4);
    expect(draft.data.constraints.filter((constraint) => constraint.type === "offset").every((constraint) => constraint.ends === undefined)).toBe(true);
    const slot = new Draft(openSketch(undefined));
    const bottom = slot.line([0, 0], [20, 0]);
    const end = slot.arc([20, 5], [20, 0], [20, 10]);
    const top = slot.line([20, 10], [0, 10]);
    slot.constrain("coincident", [bottom.p2!, end.p1!]);
    slot.constrain("coincident", [end.p2!, top.p1!]);
    const from = slot.data.nextId;
    expect(offset(slot, [bottom.id, end.id, top.id], 2, [10, -5], true)).toBeNull();
    expect(types(slot.data, from).filter((type) => type === "coincident")).toHaveLength(0);
    expect(slot.data.constraints.filter((constraint) => constraint.type === "offset").map((constraint) => constraint.ends)).toEqual(["both", "both", "both"]);
    const plain = new Draft(openSketch(undefined));
    const line = plain.line([0, 0], [10, 0]);
    const before = plain.data.nextId;
    expect(offset(plain, [line.id], 2, [5, 5], true, false)).toBeNull();
    expect(types(plain.data, before)).toEqual(["pointLineDistance"]);
  });

  it("offsets copies at multiples of the distance, on both sides when symmetric, edited together", () => {
    const draft = new Draft(openSketch(undefined));
    const line = draft.line([0, 0], [10, 0]);
    expect(offset(draft, [line.id], 2, [5, 5], true, true, { copies: 3, symmetric: true })).toBeNull();
    const heights = draft.data.entities.filter((entity) => entity.type === "line" && entity.id !== line.id && !isCsysEntity(draft.data, entity.id)).map((copy) => at(draft.data, copy.p1)[1]);
    expect(heights.sort((p, q) => p - q)).toEqual([-6, -4, -2, 2, 4, 6]);
    const offsets = draft.data.constraints.filter((constraint) => constraint.type === "offset");
    expect(offsets.map((constraint) => [constraint.value, constraint.step]).sort((p, q) => Number(p[0]) - Number(q[0]))).toEqual([[-6, 3], [-4, 2], [-2, undefined], [2, undefined], [4, 2], [6, 3]]);
    const set = copySetOf(draft.data, line.id)!;
    expect(set).toMatchObject({ kind: "offset", value: 2 });
    expect(editCopies(draft, set, 3)).toBeNull();
    expect(draft.data.constraints.filter((constraint) => constraint.type === "offset").map((constraint) => constraint.value).sort((p, q) => Number(p) - Number(q))).toEqual([-9, -6, -3, 3, 6, 9]);
    expect(offset(draft, [line.id], 2, [5, 5], true, true, { copies: 0 })).toMatch(/number of copies/);
    const ring = new Draft(openSketch(undefined));
    const circle = ring.circle([0, 0], 5);
    expect(offset(ring, [circle.id], 2, [0, 0], false, true, { copies: 3 })).toMatch(/too large/);
  });
});

describe("geometric constraints", () => {
  it("marks a tangency where the two curves meet", () => {
    const draft = new Draft(openSketch(undefined));
    const line = draft.line([0, 0], [40, 0]);
    const arc = draft.arc([40, 10], [40, 0], [50, 10]);
    draft.constrain("tangent", [line.id, arc.id]);
    const glyphs = glyphsOf(draft.data, true).filter((glyph) => glyph.kind === "tangent");
    expect(glyphs).toHaveLength(1);
    expect(glyphs[0]!.at[0]).toBeCloseTo(40, 9);
    expect(glyphs[0]!.at[1]).toBeCloseTo(0, 9);
  });

  it("offers a selection only the constraints it can receive, greyed when already there", () => {
    const draft = new Draft(openSketch(undefined));
    const a = draft.line([0, 0], [40, 1]);
    const b = draft.line([0, 10], [40, 12]);
    const circle = draft.circle([60, 0], 5);
    expect(offersFor(draft.data, [a.id, b.id]).map((offer) => offer.kind)).toEqual(["parallel", "perpendicular", "horizontal", "vertical", "collinear", "equalLength", "fixed", "constantLength", "constantAngle", "rigidSet"]);
    expect(offersFor(draft.data, [a.id, circle.id]).map((offer) => offer.kind)).toEqual(["tangent", "fixed", "rigidSet"]);
    const level = new Draft(openSketch(undefined));
    const bottom = level.line([0, 0], [40, 0]);
    const upright = level.line([50, 0], [50, 30]);
    level.constrain("horizontal", [bottom.id]);
    level.constrain("parallel", [bottom.id, upright.id]);
    expect(offersFor(level.data, [bottom.id]).map((offer) => offer.kind)).not.toContain("vertical");
    expect(offersFor(level.data, [bottom.id, upright.id]).map((offer) => offer.kind)).not.toContain("perpendicular");
    expect(offersFor(draft.data, [a.p1!, circle.id]).map((offer) => offer.kind)).toEqual(["pointOnCurve", "fixed", "rigidSet"]);
    expect(offersFor(draft.data, [a.p1!, b.p1!]).map((offer) => offer.kind)).toEqual(["coincident", "horizontalAlignment", "verticalAlignment", "fixed", "rigidSet"]);
    // The constraints added with the engine: points in line with one another, a line that keeps its length or its angle, the middle of an arc.
    const arc = draft.arc([80, 0], [90, 0], [80, 10]);
    expect(planConstraints(draft.data, "horizontalAlignment", [a.p1!, b.p1!, b.p2!])).toEqual([{ type: "horizontalAlignment", refs: [a.p1, b.p2] }, { type: "horizontalAlignment", refs: [b.p1, b.p2] }]);
    expect(planConstraints(draft.data, "verticalAlignment", [a.p1!, a.id])).toBe("Select two points");
    expect(planConstraints(draft.data, "constantLength", [a.id, b.id])).toEqual([{ type: "constantLength", refs: [a.id] }, { type: "constantLength", refs: [b.id] }]);
    expect(planConstraints(draft.data, "constantAngle", [circle.id])).toBe("Select one or more lines");
    expect(planConstraints(draft.data, "midpoint", [a.p1!, arc.id])).toEqual([{ type: "midpoint", refs: [a.p1, arc.id] }]);
    expect(planConstraints(draft.data, "midpoint", [a.p1!, circle.id])).toBe("Select a point and a line or an arc");
    expect(planConstraints(draft.data, "rigidSet", [a.id, circle.id, arc.id])).toEqual([{ type: "rigidSet", refs: [a.id, circle.id, arc.id] }]);
    expect(planConstraints(draft.data, "rigidSet", [a.p1!])).toBe("Select points, lines, arcs, circles or splines");
    draft.constrain("parallel", [b.id, a.id]);
    expect(offersFor(draft.data, [a.id, b.id]).find((offer) => offer.kind === "parallel")!.exists).toBe(true);
  });

  it("constrains several objects to the last one, and reaches the sketch axes like any line", () => {
    const draft = new Draft(openSketch(undefined));
    const lines = [draft.line([0, 0], [40, 1]), draft.line([0, 10], [40, 12]), draft.line([0, 20], [40, 25])];
    expect(planConstraints(draft.data, "parallel", lines.map((line) => line.id))).toEqual([
      { type: "parallel", refs: [lines[0]!.id, lines[2]!.id] },
      { type: "parallel", refs: [lines[1]!.id, lines[2]!.id] },
    ]);
    const { csys } = draft.data;
    expect(planConstraints(draft.data, "pointOnCurve", [csys.y, lines[0]!.p1!])).toEqual([{ type: "pointOnLine", refs: [lines[0]!.p1, csys.y] }]);
    expect(planConstraints(draft.data, "collinear", [lines[0]!.id, csys.x])).toEqual([{ type: "collinear", refs: [lines[0]!.id, csys.x] }]);
    expect(planConstraints(draft.data, "symmetric", [lines[0]!.p1!, lines[1]!.p1!, csys.y])).toEqual([{ type: "symmetric", refs: [lines[0]!.p1, lines[1]!.p1, csys.y] }]);
    expect(planConstraints(draft.data, "tangent", [lines[0]!.id, lines[1]!.id])).toMatch(/arc or circle/);
  });

  it("shows a symbol per constrained object, side by side where several sit on one, and none for the axes being fixed", () => {
    const draft = new Draft(openSketch(undefined));
    const a = draft.line([0, 0], [40, 0]);
    const b = draft.line([0, 10], [40, 10]);
    draft.constrain("horizontal", [a.id]);
    draft.constrain("parallel", [a.id, b.id]);
    draft.constrain("coincident", [a.p1!, draft.data.csys.origin]);
    const all = glyphsOf(draft.data, true);
    expect(all.map((glyph) => [glyph.kind, glyph.at, glyph.slot])).toEqual([
      ["horizontal", [20, 0], 0],
      ["parallel", [20, 0], 1],
      ["parallel", [20, 10], 0],
      ["coincident", [0, 0], 0],
    ]);
    expect(glyphsOf(draft.data, false).map((glyph) => glyph.kind)).toEqual(["coincident"]);
  });
});
