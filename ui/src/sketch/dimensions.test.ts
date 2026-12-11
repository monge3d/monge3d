// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";

import type { Vec2 } from "../engine/types";
import { dimensionHandles, dimensionShape, draggedValue, formatDimension, inferDimension, inferLinear, measure, proposeDimension, roundedDimension, sectorAt, type PlannedDimension, type Sector } from "./dimensions";
import { Draft, openSketch } from "./model";

function sketch() {
  const draft = new Draft(openSketch(undefined));
  const bottom = draft.line([0, 0], [40, 0]);
  const top = draft.line([0, 30], [40, 30]);
  const slanted = draft.line([0, 0], [30, 30]);
  const circle = draft.circle([10, 10], 5);
  const arc = draft.arc([0, 0], [8, 0], [0, 8]);
  return { data: draft.data, bottom, top, slanted, circle, arc };
}

describe("dimensions", () => {
  it("infers horizontal, vertical or point-to-point from where the text is placed", () => {
    expect(inferLinear([0, 0], [30, 30], [15, -10])).toBe("hdistance");
    expect(inferLinear([0, 0], [30, 30], [-10, 15])).toBe("vdistance");
    expect(inferLinear([0, 0], [30, 30], [40, 40])).toBe("distance");
  });

  it("gives one line its length, or its horizontal or vertical extent by the cursor", () => {
    const { data, slanted, bottom } = sketch();
    const pick = [{ id: slanted.id, at: [15, 15] as [number, number] }];
    expect(inferDimension(data, pick, [50, 50], "inferred")).toEqual({ type: "length", refs: [slanted.id] });
    expect(inferDimension(data, pick, [15, -10], "inferred")).toEqual({ type: "hdistance", refs: [slanted.p1, slanted.p2] });
    expect(inferDimension(data, pick, [15, -10], "pointToPoint")).toEqual({ type: "length", refs: [slanted.id] });
    expect(inferDimension(data, [{ id: bottom.id, at: [20, 0] }], [20, -10], "inferred")).toMatchObject({ type: "hdistance" });
    // Along its normal, within its ends, a slanted line gives its true length.
    expect(inferDimension(data, pick, [5, 25], "inferred")).toEqual({ type: "length", refs: [slanted.id] });
    expect(inferDimension(data, pick, [15, 40], "inferred")).toEqual({ type: "hdistance", refs: [slanted.p1, slanted.p2] });
  });

  it("gives a circle its diameter and an arc its radius, unless the method says otherwise", () => {
    const { data, circle, arc } = sketch();
    expect(inferDimension(data, [{ id: circle.id, at: [15, 10] }], [30, 30], "inferred")).toEqual({ type: "diameter", refs: [circle.id] });
    expect(inferDimension(data, [{ id: arc.id, at: [5, 5] }], [30, 30], "inferred")).toEqual({ type: "radius", refs: [arc.id] });
    expect(inferDimension(data, [{ id: arc.id, at: [5, 5] }], [30, 30], "diametral")).toEqual({ type: "diameter", refs: [arc.id] });
  });

  it("gives two parallel lines their distance and two others their angle", () => {
    const { data, bottom, top, slanted } = sketch();
    const parallel = inferDimension(data, [{ id: bottom.id, at: [20, 0] }, { id: top.id, at: [35, 30] }], [50, 15], "inferred");
    expect(parallel).toEqual({ type: "pointLineDistance", refs: [top.p2, bottom.id] });
    expect(inferDimension(data, [{ id: bottom.id, at: [20, 0] }, { id: slanted.id, at: [15, 15] }], [30, 10], "inferred")).toEqual({ type: "angle", refs: [bottom.id, slanted.id] });
    expect(measure(data.entities, "angle", [bottom.id, slanted.id])).toBeCloseTo(45);
    expect(typeof inferDimension(data, [{ id: bottom.id, at: [20, 0] }, { id: top.id, at: [35, 30] }], [50, 15], "angular")).toBe("string");
  });

  it("measures the angle in the sector of the two lines, taken whole, that holds the text", () => {
    // Two lines meeting at (10, 0), outside both: one along x from 20 to 40, one at 60 degrees from (12, 2sqrt3) on.
    const draft = new Draft(openSketch(undefined));
    const along = draft.line([20, 0], [40, 0]);
    const s = Math.sqrt(3);
    const rising = draft.line([12, 2 * s], [16, 6 * s]);
    const { data } = draft;
    const refs = [along.id, rising.id];
    const picks = [{ id: along.id, at: [30, 0] as Vec2 }, { id: rising.id, at: [14, 4 * s] as Vec2 }];
    const at = (degrees: number): Vec2 => [10 + 5 * Math.cos((degrees * Math.PI) / 180), 5 * Math.sin((degrees * Math.PI) / 180)];
    const cases: [number, Sector, number][] = [
      [30, [1, 1], 60],
      [120, [1, -1], 120],
      [210, [1, 1], 60],
      [300, [1, -1], 120],
    ];
    for (const [direction, sector, angle] of cases) {
      expect(sectorAt(data.entities, refs, at(direction))).toEqual(sector);
      const planned = inferDimension(data, picks, at(direction), "angular") as PlannedDimension;
      expect(planned).toEqual({ type: "angle", refs, ...(sector[1] < 0 ? { sector } : {}) });
      expect(measure(data.entities, "angle", refs, planned.sector)).toBeCloseTo(angle);
    }
    expect(sectorAt(data.entities, [along.id, draft.line([0, 5], [9, 5]).id], [3, 3])).toBeNull();
  });

  it("draws an angle in its supplementary sector between the line on one side and the other line turned round", () => {
    const { data, bottom, slanted } = sketch();
    const shape = dimensionShape(data.entities, { id: 97, type: "angle", refs: [bottom.id, slanted.id], value: 135, sector: [1, -1], label: [-5, 10] }, 1)!;
    /** The angular span of an arc, its ends in degrees from 0 to 360, the arc lying between them. */
    const span = (arc: Vec2[]): [number, number] => {
      const degrees = arc.map((p) => (((Math.atan2(p[1], p[0]) * 180) / Math.PI + 360 + 1e-6) % 360) - 1e-6);
      return [Math.min(...degrees), Math.max(...degrees)];
    };
    const [low, high] = span(shape.lines[0]!);
    expect(low).toBeCloseTo(45);
    expect(high).toBeCloseTo(180);
    const across = dimensionShape(data.entities, { id: 97, type: "angle", refs: [bottom.id, slanted.id], value: 135, sector: [1, -1], label: [5, -10] }, 1)!;
    const [lowAcross, highAcross] = span(across.lines[0]!.map((p) => [-p[0], -p[1]] as Vec2));
    expect(lowAcross).toBeCloseTo(45);
    expect(highAcross).toBeCloseTo(180);
    const handles = dimensionHandles(data.entities, { id: 97, type: "angle", refs: [bottom.id, slanted.id], value: 135, sector: [1, -1], label: [-5, 10] }, 0.3);
    const opening = handles.find((handle) => handle.tip[1] < 1)!;
    const opened = [opening.tip[0] * Math.cos(0.2) - opening.tip[1] * Math.sin(0.2), opening.tip[0] * Math.sin(0.2) + opening.tip[1] * Math.cos(0.2)] as Vec2;
    expect(draggedValue(opening, 135, opening.tip, opened)).toBe(146);
  });

  it("carries the arc of an angle stored without a sector on to its text beside the corner, and its arrowheads still open it", () => {
    const { data, bottom, slanted } = sketch();
    const old = { id: 97, type: "angle", refs: [bottom.id, slanted.id], value: 45, label: [-5, 10] as Vec2 };
    const shape = dimensionShape(data.entities, old, 1)!;
    const degrees = (p: Vec2) => (((Math.atan2(p[1], p[0]) * 180) / Math.PI + 360 + 1e-6) % 360) - 1e-6;
    const [arc, extension] = shape.lines;
    expect(Math.min(...arc!.map(degrees))).toBeCloseTo(180);
    expect(Math.max(...arc!.map(degrees))).toBeCloseTo(225);
    const reach = extension!.map(degrees);
    expect(Math.min(...reach)).toBeCloseTo((Math.atan2(10, -5) * 180) / Math.PI);
    expect(Math.max(...reach)).toBeCloseTo(180);
    const opening = dimensionHandles(data.entities, old, 0.3).find((handle) => handle.tip[1] < 1)!;
    const opened = [opening.tip[0] * Math.cos(-0.2) - opening.tip[1] * Math.sin(-0.2), opening.tip[0] * Math.sin(-0.2) + opening.tip[1] * Math.cos(-0.2)] as Vec2;
    expect(draggedValue(opening, 45, opening.tip, opened)).toBe(56);
  });

  it("measures between the ends nearest to where two lines were picked when a point method is forced", () => {
    const { data, bottom, top } = sketch();
    expect(inferDimension(data, [{ id: bottom.id, at: [38, 0] }, { id: top.id, at: [2, 30] }], [50, 15], "pointToPoint")).toEqual({ type: "distance", refs: [bottom.p2, top.p1] });
  });

  it("draws a linear dimension with two extension lines, a dimension line and two arrowheads pointing outwards", () => {
    const { data, bottom } = sketch();
    const shape = dimensionShape(data.entities, { id: 99, type: "length", refs: [bottom.id], value: 40, label: [20, -10] }, 1)!;
    expect(shape.lines).toHaveLength(3);
    expect(shape.lines[2]).toEqual([[0, -10], [40, -10]]);
    expect(shape.lines[0]![0]![1]).toBeCloseTo(-1);
    expect(shape.lines[0]![1]![1]).toBeCloseTo(-11);
    expect(shape.arrows.map((arrow) => arrow.tip)).toEqual([[0, -10], [40, -10]]);
    expect(shape.arrows[0]!.direction[0]).toBeLessThan(0);
    expect(shape.arrows[1]!.direction[0]).toBeGreaterThan(0);
  });

  it("draws an angle as an arc about the corner, and a radius as a leader from the centre", () => {
    const { data, bottom, slanted, arc } = sketch();
    const angle = dimensionShape(data.entities, { id: 99, type: "angle", refs: [bottom.id, slanted.id], value: 45, label: [20, 8] }, 1)!;
    const sweep = angle.lines[0]!;
    expect(Math.hypot(...sweep[0]!)).toBeCloseTo(Math.hypot(20, 8));
    expect(Math.atan2(sweep.at(-1)![1], sweep.at(-1)![0])).toBeCloseTo(Math.PI / 4);
    expect(angle.arrows).toHaveLength(2);
    const radius = dimensionShape(data.entities, { id: 98, type: "radius", refs: [arc.id], value: 8, label: [12, 12] }, 1)!;
    expect(radius.lines[0]![0]).toEqual([0, 0]);
    expect(Math.hypot(...radius.arrows[0]!.tip)).toBeCloseTo(8);
  });

  it("writes a dimension as its expression, its name or its value", () => {
    const constraint = { id: 7, type: "diameter", refs: [1], value: 12.5, name: "p7" };
    expect(formatDimension(constraint, 12.5, "expression")).toBe("p7=Ø12.5");
    expect(formatDimension(constraint, 12.5, "name")).toBe("p7");
    expect(formatDimension(constraint, 12.5, "value")).toBe("Ø12.5");
  });
  it("proposes a dimension for one or two selected objects, unless it already exists", () => {
    const { data, bottom, top, slanted, circle, arc } = sketch();
    expect(proposeDimension(data, [bottom.id])).toEqual({ type: "length", refs: [bottom.id] });
    expect(proposeDimension(data, [circle.id])).toEqual({ type: "diameter", refs: [circle.id] });
    expect(proposeDimension(data, [arc.id])).toEqual({ type: "radius", refs: [arc.id] });
    expect(proposeDimension(data, [bottom.id, slanted.id])).toEqual({ type: "angle", refs: [bottom.id, slanted.id] });
    expect(proposeDimension(data, [bottom.id, top.id])?.type).toBe("pointLineDistance");
    expect(proposeDimension(data, [bottom.p1!])).toBeNull();
    expect(proposeDimension(data, [bottom.id, top.id, slanted.id])).toBeNull();
    const draft = new Draft(data);
    draft.dimension("length", [bottom.id], 40);
    expect(proposeDimension(draft.data, [bottom.id])).toBeNull();
  });
});

describe("the value of a new dimension", () => {
  it("is rounded to the power of ten nearest to a hundredth of it", () => {
    expect(roundedDimension(1007.55)).toBe(1010);
    expect(roundedDimension(5.25)).toBe(5.3);
    expect(roundedDimension(47.3)).toBe(47);
    expect(roundedDimension(49.6)).toBe(50);
    expect(roundedDimension(37.4)).toBe(37);
    expect(roundedDimension(0.8)).toBe(0.8);
    expect(roundedDimension(0.8237)).toBe(0.82);
    expect(roundedDimension(12345.6)).toBe(12300);
  });

  it("keeps zero, the sign of a negative value, and a tiny value to its own scale", () => {
    expect(roundedDimension(0)).toBe(0);
    expect(roundedDimension(-5.25)).toBe(-5.3);
    expect(roundedDimension(-1007.55)).toBe(-1010);
    expect(roundedDimension(0.0012345)).toBe(0.00123);
    expect(roundedDimension(3.7e-7)).toBe(3.7e-7);
  });

  it("never rounds an angle to a step over one degree", () => {
    expect(roundedDimension(147.3, true)).toBe(147);
    expect(roundedDimension(1007.55, true)).toBe(1008);
    expect(roundedDimension(5.25, true)).toBe(5.3);
    expect(roundedDimension(-47.3, true)).toBe(-47);
  });
});

describe("dimension handles", () => {
  it("are the arrowheads, each growing the value outwards, rounded to the millimetre", () => {
    const { data, bottom } = sketch();
    const length = { id: 90, type: "length", refs: [bottom.id], value: 40, label: [20, -10] as [number, number] };
    const handles = dimensionHandles(data.entities, length, 0.3);
    expect(handles.map((handle) => handle.tip)).toEqual([[0, -10], [40, -10]]);
    expect(draggedValue(handles[1]!, 40, [40, -10], [47.4, -3])).toBe(47);
    expect(draggedValue(handles[0]!, 40, [0, -10], [6.6, -10])).toBe(33);
    expect(draggedValue(handles[0]!, 40, [0, -10], [80, -10])).toBe(1);
  });

  it("count twice for a diameter and turn about the vertex for an angle", () => {
    const { data, circle, bottom, slanted } = sketch();
    const diameter = { id: 91, type: "diameter", refs: [circle.id], value: 10, label: [30, 10] as [number, number] };
    const rim = dimensionHandles(data.entities, diameter, 0.3).find((handle) => handle.tip[0] > 10)!;
    expect(draggedValue(rim, 10, rim.tip, [rim.tip[0] + 2, rim.tip[1]])).toBe(14);
    const angle = { id: 92, type: "angle", refs: [bottom.id, slanted.id], value: 45, label: [20, 8] as [number, number] };
    const handles = dimensionHandles(data.entities, angle, 0.3);
    expect(handles).toHaveLength(2);
    const opening = handles.find((handle) => handle.tip[1] > 1)!;
    const turned = [opening.tip[0] * Math.cos(0.2) - opening.tip[1] * Math.sin(0.2), opening.tip[0] * Math.sin(0.2) + opening.tip[1] * Math.cos(0.2)] as [number, number];
    expect(draggedValue(opening, 45, opening.tip, turned)).toBe(56);
  });

  it("are not offered for a value given by a formula", () => {
    const { data, bottom } = sketch();
    expect(dimensionHandles(data.entities, { id: 93, type: "length", refs: [bottom.id], value: "p1*2" }, 0.3)).toEqual([]);
  });
});
