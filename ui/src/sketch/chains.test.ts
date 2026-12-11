// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";

import { curveChain } from "./chains";
import { Draft, openSketch } from "./model";

/** A slot: two lines joined by two half circles, tangent all round, and a square apart. */
function slotAndSquare() {
  const draft = new Draft(openSketch(undefined));
  const top = draft.line([0, 10], [40, 10]);
  const right = draft.arc([40, 0], [40, -10], [40, 10]);
  const bottom = draft.line([40, -10], [0, -10]);
  const left = draft.arc([0, 0], [0, 10], [0, -10]);
  const square = [draft.line([100, 0], [120, 0]), draft.line([120, 0], [120, 20]), draft.line([120, 20], [100, 20]), draft.line([100, 20], [100, 0])];
  const circle = draft.circle([60, 50], 5);
  return { data: draft.data, slot: [top, right, bottom, left].map((curve) => curve.id), square: square.map((curve) => curve.id), circle: circle.id };
}

describe("curve chains of a sketch", () => {
  it("Connected Curves takes a closed profile from any of its curves", () => {
    const { data, slot, square } = slotAndSquare();
    expect(curveChain(data, slot[2]!, "connected").sort()).toEqual([...slot].sort());
    expect(curveChain(data, square[1]!, "connected").sort()).toEqual([...square].sort());
  });

  it("Tangent Curves follows a slot all round but stops at the corners of a square", () => {
    const { data, slot, square } = slotAndSquare();
    expect(curveChain(data, slot[0]!, "tangent").sort()).toEqual([...slot].sort());
    expect(curveChain(data, square[0]!, "tangent")).toEqual([square[0]]);
  });

  it("Tangent Curves takes the tangent run of an open chain and leaves the corner out", () => {
    const draft = new Draft(openSketch(undefined));
    const a = draft.line([0, 0], [10, 0]);
    const b = draft.arc([10, 5], [10, 0], [15, 5]);
    const c = draft.line([15, 5], [15, 20]);
    const d = draft.line([15, 20], [0, 20]);
    expect(curveChain(draft.data, a.id, "tangent").sort()).toEqual([a.id, b.id, c.id].sort());
    expect(curveChain(draft.data, a.id, "connected").sort()).toEqual([a.id, b.id, c.id, d.id].sort());
  });

  it("Connected Curves stops at a branch", () => {
    const draft = new Draft(openSketch(undefined));
    const a = draft.line([0, 0], [10, 0]);
    const b = draft.line([10, 0], [20, 0]);
    draft.line([10, 0], [10, 10]);
    expect(curveChain(draft.data, a.id, "connected")).toEqual([a.id]);
    expect(curveChain(draft.data, b.id, "connected")).toEqual([b.id]);
  });

  it("joins ends held by a coincident relation though they stand apart", () => {
    const draft = new Draft(openSketch(undefined));
    const a = draft.line([0, 0], [10, 0]);
    const b = draft.line([10.5, 0], [20, 5]);
    draft.constrain("coincident", [a.p2!, b.p1!]);
    expect(curveChain(draft.data, a.id, "connected").sort()).toEqual([a.id, b.id].sort());
  });

  it("a circle is alone; Feature Curves is every curve; Single Curve is the pick", () => {
    const { data, slot, square, circle } = slotAndSquare();
    expect(curveChain(data, circle, "connected")).toEqual([circle]);
    expect(curveChain(data, slot[0]!, "single")).toEqual([slot[0]]);
    expect(curveChain(data, slot[0]!, "feature").sort()).toEqual([...slot, ...square, circle].sort());
  });
});
