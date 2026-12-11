// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import type { SketchConstraint, SketchEntity, Vec2 } from "../engine/types";
import { TAU, curveOf, polylineOf, type Curve } from "./geometry";

type Obstacle = { kind: "polyline"; points: Vec2[] } | Exclude<Curve, { kind: "line" }>;

function segmentsCross(a: Vec2, b: Vec2, c: Vec2, d: Vec2): boolean {
  const side = (p: Vec2, q: Vec2, r: Vec2) => (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]);
  return side(a, b, c) * side(a, b, d) < 0 && side(c, d, a) * side(c, d, b) < 0;
}

function crossesCircle(a: Vec2, b: Vec2, circle: Exclude<Obstacle, { kind: "polyline" }>): boolean {
  const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
  const [fx, fy] = [a[0] - circle.centre[0], a[1] - circle.centre[1]];
  const qa = dx * dx + dy * dy;
  const qb = 2 * (fx * dx + fy * dy);
  const qc = fx * fx + fy * fy - circle.radius * circle.radius;
  const discriminant = qb * qb - 4 * qa * qc;
  if (qa === 0 || discriminant <= 0) return false;
  const root = Math.sqrt(discriminant);
  for (const t of [(-qb - root) / (2 * qa), (-qb + root) / (2 * qa)]) {
    if (t <= 0 || t >= 1) continue;
    if (circle.kind === "circle") return true;
    const angle = Math.atan2(fy + t * dy, fx + t * dx);
    if ((((angle - circle.start) % TAU) + TAU) % TAU < circle.sweep) return true;
  }
  return false;
}

/**
 * The region of a sketch holding `at`: the first whose inner point is reached by a path crossing no
 * curve, through the points of a grid, a region with a hole not being reached in a straight line.
 * Arcs are crossed exactly: an inner point lies nearer a side than an arc's chords stray from it.
 */
export function regionIndexAt(entities: SketchEntity[], constraints: SketchConstraint[], points: Vec2[], at: Vec2): number {
  if (points.length === 0) return -1;
  const obstacles: Obstacle[] = [];
  const all: Vec2[] = [];
  for (const entity of entities) {
    if (entity.type === "point" || entity.construction) continue;
    const polyline = polylineOf(entities, entity, constraints);
    all.push(...polyline);
    const curve = entity.type === "arc" || entity.type === "circle" ? curveOf(entities, entity) : null;
    if (curve && curve.kind !== "line") obstacles.push(curve);
    else obstacles.push({ kind: "polyline", points: polyline });
  }
  const clear = (from: Vec2, to: Vec2): boolean => {
    for (const obstacle of obstacles) {
      if (obstacle.kind !== "polyline") {
        if (crossesCircle(from, to, obstacle)) return false;
        continue;
      }
      const line = obstacle.points;
      for (let k = 0; k + 1 < line.length; k++) if (segmentsCross(from, to, line[k]!, line[k + 1]!)) return false;
    }
    return true;
  };
  const [low, high]: [Vec2, Vec2] = [[Infinity, Infinity], [-Infinity, -Infinity]];
  for (const [x, y] of all) [low[0], low[1], high[0], high[1]] = [Math.min(low[0], x), Math.min(low[1], y), Math.max(high[0], x), Math.max(high[1], y)];
  const GRID = 14;
  const nodes: Vec2[] = [at, ...points];
  for (let i = 0; i <= GRID; i++) for (let j = 0; j <= GRID; j++) nodes.push([low[0] + ((high[0] - low[0]) * (i + 0.37)) / (GRID + 1), low[1] + ((high[1] - low[1]) * (j + 0.41)) / (GRID + 1)]);
  const reached = new Set([0]);
  const queue = [0];
  while (queue.length > 0) {
    const from = queue.shift()!;
    for (let to = 1; to < nodes.length; to++) {
      if (reached.has(to) || !clear(nodes[from]!, nodes[to]!)) continue;
      reached.add(to);
      if (to <= points.length) return to - 1;
      queue.push(to);
    }
  }
  return -1;
}
