// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";

import type { SketchEntity } from "../engine/types";
import { distanceToEntity, polylineOf, sweepOf, toWorld, worldSegments } from "./geometry";

const entities: SketchEntity[] = [
  { id: 1, type: "point", x: 0, y: 0 },
  { id: 2, type: "point", x: 10, y: 0 },
  { id: 3, type: "point", x: 0, y: 10 },
  { id: 11, type: "line", p1: 1, p2: 2 },
  { id: 12, type: "arc", center: 1, p1: 2, p2: 3 },
  { id: 13, type: "circle", center: 2, radius: 4 },
];
const byId = (id: number) => entities.find((entity) => entity.id === id)!;

describe("sketch geometry", () => {
  it("measures the distance to a line as to a segment, not to its infinite extension", () => {
    expect(distanceToEntity(entities, byId(11), [5, 3])).toBeCloseTo(3);
    expect(distanceToEntity(entities, byId(11), [13, 4])).toBeCloseTo(5);
  });

  it("sweeps an arc counter-clockwise from its start to its end", () => {
    expect(sweepOf(entities, byId(12)).sweep).toBeCloseTo(Math.PI / 2);
    expect(distanceToEntity(entities, byId(12), [8, 8])).toBeCloseTo(Math.hypot(8, 8) - 10);
    // Beyond the end of the arc, the distance is to its nearest end point.
    expect(distanceToEntity(entities, byId(12), [-10, 0])).toBeCloseTo(Math.hypot(10, 10));
  });

  it("measures the distance to a circle from its circumference", () => {
    expect(distanceToEntity(entities, byId(13), [10, 0])).toBeCloseTo(4);
    expect(distanceToEntity(entities, byId(13), [17, 0])).toBeCloseTo(3);
  });

  it("closes the polyline of a circle and ends an arc on its end point", () => {
    const circle = polylineOf(entities, byId(13));
    expect(circle[0]![0]).toBeCloseTo(circle.at(-1)![0]);
    const arc = polylineOf(entities, byId(12));
    expect(arc.at(-1)![0]).toBeCloseTo(0);
    expect(arc.at(-1)![1]).toBeCloseTo(10);
  });

  it("places sketch coordinates in space through the frame", () => {
    const frame = { origin: [1, 2, 3], x: [0, 1, 0], y: [0, 0, 1], normal: [1, 0, 0] } as const;
    expect(toWorld({ ...frame, origin: [1, 2, 3], x: [0, 1, 0], y: [0, 0, 1], normal: [1, 0, 0] }, [5, 7])).toEqual([1, 7, 10]);
    expect(worldSegments({ origin: [0, 0, 0], x: [1, 0, 0], y: [0, 1, 0], normal: [0, 0, 1] }, [byId(1), byId(2), byId(11)])).toEqual(
      new Float32Array([0, 0, 0, 10, 0, 0]),
    );
  });
});
