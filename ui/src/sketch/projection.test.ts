// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from "vitest";
import type { ProjectedCurve, SketchEntity } from "../engine/types";
import { alreadyProjected, lostProjections, onProjectedOnly, projectedEntities, withSolvedPositions } from "./projection";

const edge = (name: string) => ({ type: "edge", body: "2", name });

describe("Project Curve", () => {
  const curves: ProjectedCurve[] = [
    { object: edge("a"), type: "line", start: [0, 0], end: [40, 0] },
    { object: edge("b"), type: "circle", center: [5, 5], radius: 3 },
    { object: edge("c"), type: "arc", center: [0, 0], start: [10, 0], end: [0, 10], radius: 10 },
    { object: edge("a"), type: "line", start: [0, 0], end: [40, 0] },
  ];

  it("makes each curve after its points, projected with the reference of its edge", () => {
    const made = projectedEntities(curves, true);
    expect(made.map((entity) => entity.type)).toEqual(["point", "point", "line", "point", "circle", "point", "point", "point", "arc"]);
    expect(made[2]).toMatchObject({ p1: 1, p2: 2, projected: { object: edge("a"), associative: true } });
    expect(made[4]).toMatchObject({ center: 4, radius: 3 });
    expect(made[8]).toMatchObject({ center: 6, p1: 7, p2: 8 });
    expect(made[7]).toMatchObject({ x: 0, y: 10 });
  });

  it("makes an intersection point a point kept by its rank, each crossing once", () => {
    const crossings: ProjectedCurve[] = [
      { object: edge("d"), type: "point", intersect: 0, start: [10, 20] },
      { object: edge("d"), type: "point", intersect: 1, start: [-10, 20] },
      { object: edge("d"), type: "point", intersect: 1, start: [-10, 20] },
    ];
    const made = projectedEntities(crossings, true);
    expect(made).toEqual([
      { id: 1, type: "point", x: 10, y: 20, projected: { object: edge("d"), associative: true, intersect: 0 } },
      { id: 2, type: "point", x: -10, y: 20, projected: { object: edge("d"), associative: true, intersect: 1 } },
    ]);
    expect(projectedEntities(crossings, true, made)).toEqual([]);
    expect(alreadyProjected(made, edge("d"))).toBe(false);
  });

  it("leaves out what the sketch holds already, and keeps the option of associativity", () => {
    const held: SketchEntity[] = [{ id: 50, type: "line", p1: 51, p2: 52, projected: { object: edge("a"), associative: false } }];
    expect(alreadyProjected(held, edge("a"))).toBe(true);
    expect(alreadyProjected(held, edge("b"))).toBe(false);
    const made = projectedEntities(curves, false, held);
    expect(made.filter((entity) => entity.type !== "point").map((entity) => entity.type)).toEqual(["circle", "arc"]);
    expect(made.every((entity) => entity.type === "point" || entity.projected?.associative === false)).toBe(true);
  });

  it("shows a sketch where the last update put its projected curves", () => {
    const stored: SketchEntity[] = [
      { id: 1, type: "point", x: 40, y: 0 },
      { id: 2, type: "circle", center: 1, radius: 2, projected: { object: edge("b"), associative: true } },
    ];
    const moved = withSolvedPositions(stored, [{ id: 1, type: "point", x: 60, y: 0 }, { id: 2, type: "circle", center: 1, radius: 3 }]);
    expect(moved[0]).toMatchObject({ x: 60, y: 0 });
    expect(moved[1]).toMatchObject({ radius: 3, projected: { associative: true } });
    expect(withSolvedPositions(stored, undefined)).toEqual(stored);
  });
});

describe("projected curves in dimensions and updates", () => {
  const held = { object: edge("a"), associative: true };
  const entities: SketchEntity[] = [
    { id: 1, type: "point", x: 0, y: 0 },
    { id: 2, type: "point", x: 40, y: 0 },
    { id: 3, type: "line", p1: 1, p2: 2, projected: held },
    { id: 4, type: "point", x: 0, y: 10 },
    { id: 5, type: "point", x: 40, y: 10 },
    { id: 6, type: "line", p1: 4, p2: 5 },
  ];

  it("a dimension of projected curves and their points alone is told apart", () => {
    expect(onProjectedOnly(entities, [3])).toBe(true);
    expect(onProjectedOnly(entities, [1, 2])).toBe(true);
    expect(onProjectedOnly(entities, [3, 6])).toBe(false);
    expect(onProjectedOnly(entities, [1, 4])).toBe(false);
    expect(onProjectedOnly(entities, [])).toBe(false);
  });

  it("the lost projections are those the sketch still holds as projected", () => {
    expect(lostProjections(entities, [3, 6, 9])).toEqual([3]);
    expect(lostProjections(entities, undefined)).toEqual([]);
  });
});
