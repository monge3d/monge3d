// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import type { SketchConstraint, SketchEntity, Vec2 } from "../engine/types";
import { pointAt, polylineOf } from "./geometry";

/** A closed region to shade: its boundary and the boundaries of the holes in it. */
export interface Region {
  outer: Vec2[];
  holes: Vec2[][];
}

interface HalfEdge {
  from: number;
  to: number;
  points: Vec2[];
  angle: number;
  twin: number;
  visited: boolean;
}

interface Face {
  points: Vec2[];
  area: number;
  component: number;
}

function signedArea(points: Vec2[]): number {
  let sum = 0;
  for (let k = 0; k < points.length; k++) {
    const [x1, y1] = points[k]!;
    const [x2, y2] = points[(k + 1) % points.length]!;
    sum += x1 * y2 - x2 * y1;
  }
  return sum / 2;
}

function inside(at: Vec2, polygon: Vec2[]): boolean {
  let within = false;
  for (let k = 0, j = polygon.length - 1; k < polygon.length; j = k++) {
    const [xk, yk] = polygon[k]!;
    const [xj, yj] = polygon[j]!;
    if (yk > at[1] !== yj > at[1] && at[0] < ((xj - xk) * (at[1] - yk)) / (yj - yk) + xk) within = !within;
  }
  return within;
}

function segmentsCross(a: Vec2, b: Vec2, c: Vec2, d: Vec2): boolean {
  const side = (p: Vec2, q: Vec2, r: Vec2) => (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]);
  const [d1, d2, d3, d4] = [side(c, d, a), side(c, d, b), side(a, b, c), side(a, b, d)];
  return ((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0));
}

/** Whether a loop lies wholly within a polygon: all its vertices inside and no edge of one crossing an edge of the other. */
function within(loop: Vec2[], polygon: Vec2[]): boolean {
  if (!loop.every((at) => inside(at, polygon))) return false;
  for (let k = 0; k < loop.length; k++) {
    const [a, b] = [loop[k]!, loop[(k + 1) % loop.length]!];
    for (let j = 0; j < polygon.length; j++) if (segmentsCross(a, b, polygon[j]!, polygon[(j + 1) % polygon.length]!)) return false;
  }
  return true;
}

/**
 * The closed regions of a sketch, as a profile reads them: loops of curves joined end to end
 * (ends closer than a millionth of the diagonal of the sketch's bounding box count as joined), circles alone, and
 * the faces a curve across a loop splits it into. Curves that cross without sharing an end make
 * no region, and an open chain or a branch hanging off a loop is left out. A loop inside a
 * shaded region is a hole in it; a loop inside that hole is shaded again.
 */
export function closedRegions(curves: SketchEntity[], entities: SketchEntity[], constraints: SketchConstraint[] = []): Region[] {
  const polylines: Vec2[][] = [];
  for (const curve of curves) {
    const points = polylineOf(entities, curve, constraints, true);
    if (points.length < 2) continue;
    // The polyline of an arc keeps the radius of its start: on a sketch that does not solve, its end
    // can stand off the end point, which the curve joined to it starts from.
    if (curve.type === "arc") {
      points[0] = pointAt(entities, curve.p1);
      points[points.length - 1] = pointAt(entities, curve.p2);
    }
    polylines.push(points);
  }
  if (polylines.length === 0) return [];
  const [low, high] = [[Infinity, Infinity], [-Infinity, -Infinity]];
  for (const points of polylines) {
    for (const [x, y] of points) {
      low[0] = Math.min(low[0]!, x);
      low[1] = Math.min(low[1]!, y);
      high[0] = Math.max(high[0]!, x);
      high[1] = Math.max(high[1]!, y);
    }
  }
  const tolerance = Math.max(1e-6 * Math.hypot(high[0]! - low[0]!, high[1]! - low[1]!), 1e-12);

  // Ends joined within the tolerance become one vertex: a grid of cells of that size, searched with its neighbours.
  const vertices: Vec2[] = [];
  const cells = new Map<string, number[]>();
  const vertexAt = (at: Vec2): number => {
    const [i, j] = [Math.floor(at[0] / tolerance), Math.floor(at[1] / tolerance)];
    for (let di = -1; di <= 1; di++) {
      for (let dj = -1; dj <= 1; dj++) {
        for (const index of cells.get(`${i + di},${j + dj}`) ?? []) {
          const [x, y] = vertices[index]!;
          if (Math.abs(x - at[0]) <= tolerance && Math.abs(y - at[1]) <= tolerance) return index;
        }
      }
    }
    vertices.push(at);
    const key = `${i},${j}`;
    cells.set(key, [...(cells.get(key) ?? []), vertices.length - 1]);
    return vertices.length - 1;
  };

  const faces: Face[] = [];
  const outerOf: Vec2[][] = [];
  const edges: { from: number; to: number; points: Vec2[] }[] = [];
  for (const points of polylines) {
    const from = vertexAt(points[0]!);
    const to = vertexAt(points[points.length - 1]!);
    const closed = from === to && signedArea(points) !== 0;
    if (closed && points.length > 3) {
      const loop = points.slice(0, -1);
      faces.push({ points: loop, area: Math.abs(signedArea(loop)), component: outerOf.length });
      outerOf.push(loop);
    } else if (from !== to) edges.push({ from, to, points });
  }

  // Branches that end nowhere bound nothing: they go, end by end, until every vertex left joins two curve ends.
  const degree = new Array<number>(vertices.length).fill(0);
  for (const edge of edges) {
    degree[edge.from]!++;
    degree[edge.to]!++;
  }
  const alive = edges.map(() => true);
  let pruned = true;
  while (pruned) {
    pruned = false;
    edges.forEach((edge, k) => {
      if (alive[k] && (degree[edge.from]! < 2 || degree[edge.to]! < 2)) {
        alive[k] = false;
        degree[edge.from]!--;
        degree[edge.to]!--;
        pruned = true;
      }
    });
  }

  // Each curve gives two half-edges; around each vertex they are ordered by the direction they leave
  // in, the first segment of an arc standing for its tangent. Turning to the next half-edge clockwise
  // at each vertex walks the faces counter-clockwise, and the outer boundary of each connected set of
  // curves clockwise.
  const halves: HalfEdge[] = [];
  const leaving = new Map<number, number[]>();
  for (let k = 0; k < edges.length; k++) {
    if (!alive[k]) continue;
    const { from, to, points } = edges[k]!;
    const reversed = [...points].reverse();
    for (const [start, end, along] of [[from, to, points], [to, from, reversed]] as [number, number, Vec2[]][]) {
      const [a, b] = [along[0]!, along[1]!];
      halves.push({ from: start, to: end, points: along, angle: Math.atan2(b[1] - a[1], b[0] - a[0]), twin: halves.length + (start === from ? 1 : -1), visited: false });
      leaving.set(start, [...(leaving.get(start) ?? []), halves.length - 1]);
    }
  }
  for (const list of leaving.values()) list.sort((a, b) => halves[a]!.angle - halves[b]!.angle);
  const position = new Map<number, number>();
  for (const list of leaving.values()) list.forEach((half, k) => position.set(half, k));

  // The connected sets of curves, by their vertices.
  const parent = vertices.map((_, k) => k);
  const root = (k: number): number => {
    while (parent[k] !== k) k = parent[k] = parent[parent[k]!]!;
    return k;
  };
  for (const half of halves) parent[root(half.from)] = root(half.to);
  const componentOf = new Map<number, number>();

  for (let start = 0; start < halves.length; start++) {
    if (halves[start]!.visited) continue;
    const loop: Vec2[] = [];
    let half = start;
    for (let guard = 0; guard <= halves.length && !halves[half]!.visited; guard++) {
      const current = halves[half]!;
      current.visited = true;
      loop.push(...current.points.slice(0, -1));
      const around = leaving.get(current.to)!;
      half = around[(position.get(current.twin)! - 1 + around.length) % around.length]!;
    }
    const key = root(halves[start]!.from);
    if (!componentOf.has(key)) {
      componentOf.set(key, outerOf.length);
      outerOf.push([]);
    }
    const component = componentOf.get(key)!;
    const area = signedArea(loop);
    if (area > tolerance * tolerance) faces.push({ points: loop, area, component });
    else if (outerOf[component]!.length === 0 || Math.abs(area) > Math.abs(signedArea(outerOf[component]!))) outerOf[component] = loop;
  }

  // Each connected set lies in the smallest face of another that holds it wholly; the depth of nesting
  // says whether its own faces are shaded or are holes. Two sets that overlap hold neither: both are
  // shaded, as a hole sticking out of its face would be no profile.
  const holder = outerOf.map((outer, component) => {
    if (outer.length === 0) return -1;
    let best = -1;
    faces.forEach((face, index) => {
      if (face.component !== component && (best < 0 || face.area < faces[best]!.area) && within(outer, face.points)) best = index;
    });
    return best;
  });
  const depthOf = new Map<number, number>();
  const depth = (component: number, seen = new Set<number>()): number => {
    const known = depthOf.get(component);
    if (known !== undefined) return known;
    const held = holder[component]!;
    const result = held < 0 || seen.has(component) ? 0 : depth(faces[held]!.component, seen.add(component)) + 1;
    depthOf.set(component, result);
    return result;
  };
  const regions: Region[] = [];
  faces.forEach((face, index) => {
    if (depth(face.component) % 2 !== 0) return;
    const holes = outerOf.filter((outer, component) => holder[component] === index && outer.length > 0);
    regions.push({ outer: face.points, holes });
  });
  return regions;
}
