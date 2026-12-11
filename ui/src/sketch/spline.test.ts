// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";
import type { SketchConstraint, SketchEntity } from "../engine/types";
import { glyphsOf, planConstraints } from "./constraints";
import { mirror, offset, pattern, trimPortion } from "./curves";
import { describeEntity } from "./editor";
import { polylineOf } from "./geometry";
import { Draft, openSketch, type SketchData } from "./model";
import { byPoles, samples, splinePolyline, splineShape, throughPoints } from "./spline";

const point = (id: number, x: number, y: number): SketchEntity => ({ id, type: "point", x, y });

describe("sketch splines", () => {
  it("pass through their points, and are straight through points in a line", () => {
    const shape = throughPoints([[0, 0], [10, 6], [20, 2], [30, 8]], false)!;
    expect(shape.poles).toHaveLength(10);
    expect(shape.multiplicities).toEqual([4, 3, 3, 4]);
    expect(shape.poles[3]).toEqual([10, 6]);
    const curve = samples(shape);
    expect(curve[0]).toEqual([0, 0]);
    expect(curve.at(-1)![0]).toBeCloseTo(30, 9);
    const straight = samples(throughPoints([[0, 0], [10, 0], [30, 0]], false)!);
    expect(straight.every(([, y]) => Math.abs(y) < 1e-12)).toBe(true);
  });

  it("close smoothly on their first point, and refuse too few points or two at one place", () => {
    const shape = throughPoints([[6, 0], [0, 4], [-5, 0], [0, -3]], true)!;
    expect(shape.poles.at(-1)).toEqual([6, 0]);
    const [a, b] = [shape.poles[1]!, shape.poles.at(-2)!];
    // The tangent leaving the first point is the one arriving at it.
    expect((a[0] - 6) * -(b[1] - 0) - (a[1] - 0) * -(b[0] - 6)).toBeCloseTo(0, 9);
    expect(throughPoints([[0, 0], [1, 1]], true)).toBeNull();
    expect(throughPoints([[0, 0], [0, 0], [1, 1]], false)).toBeNull();
  });

  it("by poles lower their degree to fit, and are periodic closed", () => {
    expect(byPoles([[0, 0], [10, 10], [20, 0]], false, 3)!.degree).toBe(2);
    const closed = byPoles([[0, 0], [10, 0], [10, 10], [0, 10]], true, 3)!;
    expect(closed.periodic).toBe(true);
    const loop = samples(closed);
    expect(loop[0]![0]).toBeCloseTo(loop.at(-1)![0], 6);
    expect(loop[0]![1]).toBeCloseTo(loop.at(-1)![1], 6);
  });

  it("leave an end along a line they are made tangent to", () => {
    const entities: SketchEntity[] = [point(1, 0, -10), point(2, 10, 0), point(3, 20, 8), point(4, 30, 0), { id: 11, type: "line", p1: 1, p2: 2 }, { id: 10, type: "spline", points: [2, 3, 4] }];
    const constraints: SketchConstraint[] = [{ id: 20, type: "splineTangent", refs: [10, 11], ends: "start" }];
    const pole = splineShape(entities, entities[5]!, constraints)!.poles[1]!;
    expect((pole[1] - 0) / (pole[0] - 10)).toBeCloseTo(1, 9);
    expect(splinePolyline(entities, entities[5]!, constraints).at(-1)).toEqual([30, 0]);
  });

  it("keep the sense of an end tangency stored when made, whichever side the next point goes", () => {
    const draft = new Draft(openSketch(undefined));
    const line = draft.line([0, 0], [10, 0]);
    const spline = draft.spline([[10, 0], [20, 8], [30, 0]], { closed: false, poles: false, degree: 3 });
    const plan = planConstraints(draft.data, "tangent", [spline.id, line.id]);
    expect(plan).toEqual([{ type: "splineTangent", refs: [spline.id, line.id], ends: "start", sector: [1, 1] }]);
    if (typeof plan === "string") throw new Error(plan);
    const constraints: SketchConstraint[] = [{ id: 99, ...plan[0]! }];
    const second = draft.data.entities.find((entity) => entity.id === spline.points![1])!;
    second.x = 4;
    expect(splineShape(draft.data.entities, spline, constraints)!.poles[1]![0]).toBeGreaterThan(10);
  });

  it("show their constraint symbols beside the curve, a tangency included", () => {
    const draft = new Draft(openSketch(undefined));
    const line = draft.line([0, 0], [10, 0]);
    const spline = draft.spline([[10, 0], [20, 8], [30, 0]], { closed: false, poles: false, degree: 3 });
    draft.constrain("splineTangent", [spline.id, line.id], { ends: "start", sector: [1, 1] });
    draft.constrain("fixed", [spline.points![1]!]);
    const glyphs = glyphsOf(draft.data, true);
    const onSpline = glyphs.filter((glyph) => glyph.kind === "tangent");
    expect(onSpline).toHaveLength(2);
    const middle = polylineOf(draft.data.entities, spline, draft.data.constraints);
    expect(onSpline[0]!.at).toEqual(middle[Math.floor(middle.length / 2)]);
    expect(describeEntity(draft.data, spline)).toBe(`Studio Spline ${spline.id}`);
    expect(describeEntity(draft.data, draft.data.entities.find((entity) => entity.id === spline.points![1])!)).toBe(`Point 2 of Studio Spline ${spline.id}`);
  });

  it("are mirrored and patterned point by point, their copies whole splines", () => {
    const draft = new Draft(openSketch(undefined));
    const axis = draft.line([0, -50], [0, 50]);
    const spline = draft.spline([[10, 0], [20, 8], [30, 0], [20, -6]], { closed: true, poles: false, degree: 3 });
    expect(mirror(draft, [spline.id], axis.id, false)).toBeNull();
    const copies = draft.data.entities.filter((entity) => entity.type === "spline");
    expect(copies).toHaveLength(2);
    const copy = copies[1]!;
    expect(copy.closed).toBe(true);
    expect(copy.points!.map((id) => draft.at(id))).toEqual([[-10, 0], [-20, 8], [-30, 0], [-20, -6]]);
    const symmetric = draft.data.constraints.filter((constraint) => constraint.type === "symmetric");
    expect(symmetric).toHaveLength(4);
    expect(draft.data.constraints.every((constraint) => constraint.refs.every((ref) => typeof ref === "number"))).toBe(true);
    expect(pattern(draft, [spline.id], 2, { kind: "linear", line: axis.id, pitch: 100 })).toBeNull();
    expect(draft.data.entities.filter((entity) => entity.type === "spline")).toHaveLength(3);
    expect(draft.data.constraints.every((constraint) => constraint.refs.every((ref) => typeof ref === "number"))).toBe(true);
  });

  it("are fixed by their points, refused by Make Symmetric and Offset", () => {
    const draft = new Draft(openSketch(undefined));
    const axis = draft.line([0, -50], [0, 50]);
    const one = draft.spline([[10, 0], [20, 8], [30, 0]], { closed: false, poles: false, degree: 3 });
    const two = draft.spline([[-10, 0], [-20, 8], [-30, 0]], { closed: false, poles: false, degree: 3 });
    expect(planConstraints(draft.data, "fixed", [one.id])).toEqual(one.points!.map((id) => ({ type: "fixed", refs: [id] })));
    expect(typeof planConstraints(draft.data, "symmetric", [one.id, two.id, axis.id])).toBe("string");
    expect(offset(draft, [one.id], 2, [20, 20], false)).toBe("Splines cannot be offset yet");
  });

  it("cut a line they cross for Quick Trim", () => {
    const draft = new Draft(openSketch(undefined));
    const line = draft.line([-40, 4], [40, 4]);
    draft.spline([[-10, 0], [0, 10], [10, 0]], { closed: false, poles: false, degree: 3 });
    const portion = trimPortion(draft.data, line.id, [0, 4])!;
    expect(portion.lower).not.toBeNull();
    expect(portion.upper).not.toBeNull();
    expect(portion.lower!.at[0]).toBeLessThan(0);
    expect(portion.upper!.at[0]).toBeGreaterThan(0);
  });

  it("with two points at one place are drawn as their control polygon, empty to regions", () => {
    const data: SketchData = openSketch(undefined);
    const draft = new Draft(data);
    const spline = draft.spline([[0, 0], [0, 0], [10, 5]], { closed: false, poles: false, degree: 3 });
    expect(splineShape(draft.data.entities, spline)).toBeNull();
    expect(polylineOf(draft.data.entities, spline)).toEqual([[0, 0], [0, 0], [10, 5]]);
    expect(polylineOf(draft.data.entities, spline, [], true)).toEqual([]);
  });
});
