// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";

import type { SketchStatus } from "../engine/types";
import { Draft, openSketch } from "./model";
import { dragAnchors, scaledForFirstDimension, stayedPut, valueAnchors } from "./settle";

function dimensionOf(draft: Draft, type: string, refs: number[], value: number) {
  const id = draft.dimension(type, refs, value);
  return draft.data.constraints.find((constraint) => constraint.id === id)!;
}

/** A rectangle of four lines whose corners are pairs of coincident points, as Rectangle draws it. */
function rectangle() {
  const draft = new Draft(openSketch(undefined));
  const bottom = draft.line([10, 10], [60, 10]);
  const right = draft.line([60, 10], [60, 40]);
  const top = draft.line([60, 40], [10, 40]);
  const left = draft.line([10, 40], [10, 10]);
  for (const [a, b] of [[bottom.p2, right.p1], [right.p2, top.p1], [top.p2, left.p1], [left.p2, bottom.p1]] as const) draft.constrain("coincident", [a!, b!]);
  return { draft, bottom, right, top, left };
}

describe("what stays when a value changes", () => {
  it("keeps the more firmly held side of two, then the one nearer the origin", () => {
    const { draft, bottom, top } = rectangle();
    const id = draft.dimension("distance", [top.p1!, bottom.p1!], 30);
    const dimension = draft.data.constraints.find((constraint) => constraint.id === id)!;
    expect(valueAnchors(draft.data, null, dimension)).toEqual([bottom.p1]);
    const status: SketchStatus = { points: [{ id: top.p1!, dof: 0, state: "fully" }, { id: bottom.p1!, dof: 2, state: "unconstrained" }], curves: [], constraints: [] };
    expect(valueAnchors(draft.data, status, dimension)).toEqual([]);
  });

  it("keeps the centre of a circle and the end of a line nearer the origin", () => {
    const { draft, right } = rectangle();
    const hole = draft.circle([30, 25], 5);
    const length = dimensionOf(draft, "length", [right.id], 30);
    const diameter = dimensionOf(draft, "diameter", [hole.id], 10);
    expect(valueAnchors(draft.data, null, length)).toEqual([right.p1]);
    expect(valueAnchors(draft.data, null, diameter)).toEqual([hole.center]);
  });
});

describe("what stays while curves are dragged", () => {
  it("holds the far corners once each, and neither the curve nor the points joined to it", () => {
    const { draft, bottom, right, top } = rectangle();
    expect(dragAnchors(draft.data, [bottom.id])).toEqual([right.p2, top.p2]);
  });

  it("leaves the points a relation ties to the curve and those already held", () => {
    const { draft, bottom, right, top } = rectangle();
    const free = draft.point([30, 25]);
    draft.constrain("pointOnLine", [free, bottom.id]);
    const status: SketchStatus = { points: [{ id: right.p2!, dof: 0, state: "fully" }], curves: [], constraints: [] };
    expect(dragAnchors(draft.data, [bottom.id], status)).toEqual([top.p1, top.p2]);
  });

  it("tells a drag that moved nothing", () => {
    const { draft, bottom } = rectangle();
    const moved = new Draft(draft.data);
    expect(stayedPut(draft.data, moved.data, [bottom.id])).toBe(true);
    moved.data.entities = moved.data.entities.map((entity) => (entity.id === bottom.p1 ? { ...entity, y: 5 } : entity));
    expect(stayedPut(draft.data, moved.data, [bottom.id])).toBe(false);
  });
});

describe("the first dimension of a sketch", () => {
  it("scales the sketch about its origin, radii included", () => {
    const { draft, bottom } = rectangle();
    const hole = draft.circle([30, 25], 5);
    const width = dimensionOf(draft, "length", [bottom.id], 50);
    const scaled = scaledForFirstDimension(draft.data, width, 100)!;
    expect(scaled.entities.find((entity) => entity.id === bottom.p2)).toMatchObject({ x: 120, y: 20 });
    expect(scaled.entities.find((entity) => entity.id === hole.id)?.radius).toBe(10);
  });

  it("leaves a sketch alone that has another dimension, a fixed point, or an angle asked", () => {
    const { draft, bottom, left } = rectangle();
    const width = dimensionOf(draft, "length", [bottom.id], 50);
    const angle = dimensionOf(draft, "angle", [bottom.id, left.id], 90);
    expect(scaledForFirstDimension(draft.data, angle, 80)).toBeNull();
    expect(scaledForFirstDimension(draft.data, width, 100)).toBeNull();
    const held = rectangle();
    held.draft.constrain("fixed", [held.bottom.p1!]);
    const only = dimensionOf(held.draft, "length", [held.bottom.id], 50);
    expect(scaledForFirstDimension(held.draft.data, only, 100)).toBeNull();
  });
});
