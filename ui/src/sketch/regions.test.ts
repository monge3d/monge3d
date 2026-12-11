// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";
import type { SketchEntity, Vec2 } from "../engine/types";
import { closedRegions, type Region } from "./regions";

/** Builds entities: each polyline becomes lines between points of its own, as the editor draws them. */
class Builder {
  entities: SketchEntity[] = [];
  private next = 1;

  point(at: Vec2): number {
    const id = this.next++;
    this.entities.push({ id, type: "point", x: at[0], y: at[1] });
    return id;
  }

  polyline(...corners: Vec2[]): this {
    for (let k = 0; k + 1 < corners.length; k++) this.entities.push({ id: this.next++, type: "line", p1: this.point(corners[k]!), p2: this.point(corners[k + 1]!) });
    return this;
  }

  circle(centre: Vec2, radius: number): this {
    this.entities.push({ id: this.next++, type: "circle", center: this.point(centre), radius });
    return this;
  }

  arc(centre: Vec2, start: Vec2, end: Vec2): this {
    this.entities.push({ id: this.next++, type: "arc", center: this.point(centre), p1: this.point(start), p2: this.point(end) });
    return this;
  }

  regions(): Region[] {
    return closedRegions(
      this.entities.filter((entity) => entity.type !== "point"),
      this.entities,
    );
  }
}

const area = (points: Vec2[]): number => Math.abs(points.reduce((sum, [x1, y1], k) => sum + x1 * points[(k + 1) % points.length]![1] - points[(k + 1) % points.length]![0] * y1, 0)) / 2;
const shaded = (region: Region): number => area(region.outer) - region.holes.reduce((sum, hole) => sum + area(hole), 0);

describe("closed regions", () => {
  it("leaves an open chain unshaded", () => {
    expect(new Builder().polyline([0, 0], [10, 0], [10, 10]).regions()).toEqual([]);
  });

  it("shades a triangle once it is closed", () => {
    const regions = new Builder().polyline([0, 0], [10, 0], [0, 10], [0, 0]).regions();
    expect(regions).toHaveLength(1);
    expect(shaded(regions[0]!)).toBeCloseTo(50);
  });

  it("shades a circle alone, and a profile closed by an arc", () => {
    const circle = new Builder().circle([5, 5], 2).regions();
    expect(circle).toHaveLength(1);
    expect(shaded(circle[0]!)).toBeCloseTo(Math.PI * 4, 1);
    const slot = new Builder().polyline([10, 0], [-10, 0]).arc([0, 0], [10, 0], [-10, 0]).regions();
    expect(slot).toHaveLength(1);
    expect(shaded(slot[0]!)).toBeCloseTo((Math.PI * 100) / 2, 0);
  });

  it("makes a hole of a loop inside another, and shades an island inside the hole", () => {
    const plate = new Builder().polyline([0, 0], [100, 0], [100, 60], [0, 60], [0, 0]).circle([50, 30], 20);
    const regions = plate.regions();
    expect(regions).toHaveLength(1);
    expect(regions[0]!.holes).toHaveLength(1);
    // The circle is drawn as a polygon of 72 sides.
    expect(shaded(regions[0]!)).toBeCloseTo(6000 - 400 * 36 * Math.sin(Math.PI / 36), 1);
    const island = plate.circle([50, 30], 5).regions();
    expect(island).toHaveLength(2);
    expect(island.map(shaded).sort((a, b) => a - b)[0]).toBeCloseTo(Math.PI * 25, 0);
  });

  it("shades both of two loops that touch at a corner, and both halves of a loop split by a line", () => {
    const touching = new Builder().polyline([0, 0], [10, 0], [10, 10], [0, 0]).polyline([0, 0], [-10, 0], [-10, -10], [0, 0]).regions();
    expect(touching).toHaveLength(2);
    expect(touching.map(shaded)).toEqual([expect.closeTo(50), expect.closeTo(50)]);
    const split = new Builder().polyline([0, 0], [20, 0], [20, 10], [0, 10], [0, 0]).polyline([10, 0], [10, 10]);
    // The splitting line ends on the middles of the long sides, which are not ends: nothing is split.
    expect(split.regions().map(shaded)).toEqual([expect.closeTo(200)]);
    const halves = new Builder().polyline([0, 0], [10, 0], [20, 0], [20, 10], [10, 10], [0, 10], [0, 0]).polyline([10, 0], [10, 10]).regions();
    expect(halves.map(shaded)).toEqual([expect.closeTo(100), expect.closeTo(100)]);
  });

  it("shades a profile closed by an arc whose end stands off its radius, as on a sketch that does not solve", () => {
    const regions = new Builder().polyline([10, 0], [0, -5], [-12, 0]).arc([0, 0], [10, 0], [-12, 0]).regions();
    expect(regions).toHaveLength(1);
    expect(regions[0]!.outer).toContainEqual([-12, 0]);
  });

  it("shades a loop of two half arcs, and an arc whose ends meet", () => {
    const halves = new Builder().arc([0, 0], [10, 0], [-10, 0]).arc([0, 0], [-10, 0], [10, 0]).regions();
    expect(halves.map(shaded)).toEqual([expect.closeTo(Math.PI * 100, 0)]);
    const whole = new Builder().arc([0, 0], [10, 0], [10, 0]).regions();
    expect(whole.map(shaded)).toEqual([expect.closeTo(Math.PI * 100, 0)]);
  });

  it("shades both of two overlapping loops, neither a hole in the other", () => {
    const circles = new Builder().circle([0, 0], 10).circle([5, 0], 10).regions();
    expect(circles).toHaveLength(2);
    expect(circles.every((region) => region.holes.length === 0)).toBe(true);
    // The second rectangle starts inside the first: one point inside is not enough to be a hole.
    const rectangles = new Builder().polyline([0, 0], [10, 0], [10, 10], [0, 10], [0, 0]).polyline([5, 5], [20, 5], [20, 20], [5, 20], [5, 5]).regions();
    expect(rectangles.map(shaded)).toEqual([expect.closeTo(100), expect.closeTo(225)]);
  });

  it("leaves out the stem of a T-junction and a tail hanging off a loop", () => {
    const tee = new Builder().polyline([-10, 0], [0, 0], [10, 0]).polyline([0, 0], [0, -10]).regions();
    expect(tee).toEqual([]);
    const tailed = new Builder().polyline([0, 0], [10, 0], [10, 10], [0, 10], [0, 0]).polyline([10, 10], [20, 20]).regions();
    expect(tailed.map(shaded)).toEqual([expect.closeTo(100)]);
  });

  it("joins ends that are a millionth of the diagonal of the sketch apart, not further", () => {
    expect(new Builder().polyline([0, 0], [100, 0], [0, 100], [0, 0.00001]).regions()).toHaveLength(1);
    expect(new Builder().polyline([0, 0], [100, 0], [0, 100], [0, 0.01]).regions()).toEqual([]);
  });

  it("finds the regions of a few hundred curves quickly", () => {
    const grid = new Builder();
    for (let i = 0; i < 10; i++) for (let j = 0; j < 10; j++) grid.polyline([i * 20, j * 20], [i * 20 + 10, j * 20], [i * 20 + 10, j * 20 + 10], [i * 20, j * 20 + 10], [i * 20, j * 20]);
    const started = performance.now();
    const regions = grid.regions();
    expect(regions).toHaveLength(100);
    expect(performance.now() - started).toBeLessThan(1000);
  });
});
