// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";

import { alternateSolution } from "./alternate";
import { addDerived, derivedShape, type DerivedShape } from "./derived";
import { Draft, openSketch } from "./model";
import { autoConstraints, ALL_FOUND } from "./relations";

const near = (shape: DerivedShape | string, a: [number, number], b: [number, number]) => {
  if (typeof shape === "string") throw new Error(shape);
  for (const [got, want] of [
    [shape.a, a],
    [shape.b, b],
  ] as const) {
    expect(got[0]).toBeCloseTo(want[0], 9);
    expect(got[1]).toBeCloseTo(want[1], 9);
  }
};

describe("Derived Lines", () => {
  it("offsets a line through the cursor, or by the offset typed on the side of the cursor", () => {
    const draft = new Draft(openSketch(undefined));
    const line = draft.line([0, 0], [10, 0]);
    near(derivedShape(draft, line.id, null, [5, 3], null, null), [0, 3], [10, 3]);
    near(derivedShape(draft, line.id, null, [5, 3], 2, null), [0, 2], [10, 2]);
    near(derivedShape(draft, line.id, null, [5, -7], 2, null), [0, -2], [10, -2]);
    const shape = derivedShape(draft, line.id, null, [5, 3], 2, null) as DerivedShape;
    const held = draft.data.constraints.length;
    const made = addDerived(draft, line.id, shape, 2);
    expect(draft.data.constraints.slice(held).map((constraint) => [constraint.type, constraint.value])).toEqual([
      ["parallel", undefined],
      ["pointLineDistance", 2],
    ]);
    expect(draft.entity(made)?.type).toBe("line");
  });

  it("puts the mid line of two parallel lines half way between them, the length typed about its middle", () => {
    const draft = new Draft(openSketch(undefined));
    const one = draft.line([0, 0], [10, 0]);
    const two = draft.line([2, 10], [12, 10]);
    near(derivedShape(draft, one.id, two.id, [0, 0], null, null), [0, 5], [10, 5]);
    near(derivedShape(draft, one.id, two.id, [0, 0], null, 4), [3, 5], [7, 5]);
    expect(derivedShape(draft, one.id, draft.line([20, 0], [30, 0]).id, [0, 0], null, null)).toMatch(/collinear/);
  });

  it("draws the bisector of two lines from their corner into the angle they open", () => {
    const draft = new Draft(openSketch(undefined));
    const one = draft.line([2, 0], [10, 0]);
    const two = draft.line([0, 4], [0, 12]);
    near(derivedShape(draft, one.id, two.id, [0, 0], null, 10), [0, 0], [Math.SQRT1_2 * 10, Math.SQRT1_2 * 10]);
    const free = derivedShape(draft, one.id, two.id, [0, 0], null, null) as DerivedShape;
    expect(Math.hypot(free.b[0], free.b[1])).toBeCloseTo(8, 9);
    const held = draft.data.constraints.length;
    addDerived(draft, one.id, free, null);
    expect(draft.data.constraints).toHaveLength(held);
  });
});

describe("Alternate Solution", () => {
  it("measures the supplementary angle, the geometry kept", () => {
    const draft = new Draft(openSketch(undefined));
    const one = draft.line([0, 0], [10, 0]);
    const two = draft.line([0, 0], [10, 10]);
    const id = draft.dimension("angle", [one.id, two.id], 45, undefined, [1, 1]);
    const angle = draft.data.constraints.find((constraint) => constraint.id === id)!;
    expect(alternateSolution(draft, angle)).toBeNull();
    expect(angle).toMatchObject({ value: 135, sector: [1, -1] });
  });

  it("takes a point at a distance from a line, or a tangent circle, to the other side of the line", () => {
    const draft = new Draft(openSketch(undefined));
    const line = draft.line([0, 0], [10, 0]);
    const point = draft.point([4, 3]);
    const distance = draft.dimension("pointLineDistance", [point, line.id], 3);
    expect(alternateSolution(draft, draft.data.constraints.find((constraint) => constraint.id === distance)!)).toBeNull();
    expect(draft.at(point)).toEqual([4, -3]);
    const round = draft.circle([5, 2], 2);
    const tangent = draft.constrain("tangent", [line.id, round.id]);
    expect(alternateSolution(draft, draft.data.constraints.find((constraint) => constraint.id === tangent)!)).toBeNull();
    expect(draft.at(round.center)).toEqual([5, -2]);
    const length = draft.dimension("length", [line.id], 10);
    expect(alternateSolution(draft, draft.data.constraints.find((constraint) => constraint.id === length)!)).toMatch(/Only/);
  });

  it("moves a circle tangent outside another inside it, and back", () => {
    const draft = new Draft(openSketch(undefined));
    const big = draft.circle([0, 0], 10);
    const small = draft.circle([13, 0], 3);
    const tangent = draft.constrain("tangent", [big.id, small.id]);
    const relation = draft.data.constraints.find((constraint) => constraint.id === tangent)!;
    expect(alternateSolution(draft, relation)).toBeNull();
    expect(draft.at(small.center)[0]).toBeCloseTo(7, 9);
    expect(alternateSolution(draft, relation)).toBeNull();
    expect(draft.at(small.center)[0]).toBeCloseTo(13, 9);
  });
});

describe("Auto Constrain", () => {
  it("finds the relations within the tolerances among the curves given only", () => {
    const draft = new Draft(openSketch(undefined));
    const bottom = draft.line([5, 5], [45, 5.3]);
    const side = draft.line([45.05, 5.3], [45.2, 35]);
    const far = draft.line([100, 50], [140, 50.2]);
    const tight = autoConstraints(draft.data, [bottom.id, side.id], ALL_FOUND, { linear: 1e-6, angular: 1e-6 });
    expect(tight).toHaveLength(0);
    const found = autoConstraints(draft.data, [bottom.id, side.id], { ...ALL_FOUND, symmetric: false }, { linear: 0.1, angular: Math.sin(Math.PI / 180) });
    const types = found.map((relation) => relation.type).sort();
    expect(types).toEqual(["coincident", "horizontal", "vertical"]);
    expect(found.every((relation) => !relation.refs.includes(far.id))).toBe(true);
  });
});
