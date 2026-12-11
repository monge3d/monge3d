// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import * as THREE from "three";
import { sectionSegments, type ClipPlane } from "../viewport/viewtools";

type Vec3 = [number, number, number];

const side = (plane: ClipPlane, p: ArrayLike<number>) => plane.normal[0] * p[0]! + plane.normal[1] * p[1]! + plane.normal[2] * p[2]! + plane.constant;

/** A world plane in the frame a column-major `matrix` places: what it keeps there, unnormalised. */
export function localPlane(plane: ClipPlane, matrix: ArrayLike<number>): ClipPlane {
  const [m, n] = [matrix, plane.normal];
  return {
    normal: [m[0]! * n[0] + m[1]! * n[1] + m[2]! * n[2], m[4]! * n[0] + m[5]! * n[1] + m[6]! * n[2], m[8]! * n[0] + m[9]! * n[1] + m[10]! * n[2]],
    constant: m[12]! * n[0] + m[13]! * n[1] + m[14]! * n[2] + plane.constant,
  };
}

/**
 * A convex polygon cut to what `plane` keeps (`n . p + c >= 0`, as the rasteriser's clipping
 * planes). A vertex is the position in its first three numbers, then the other attributes, all
 * interpolated along a cut edge.
 */
function clipPolygon(polygon: number[][], plane: ClipPlane): number[][] {
  const out: number[][] = [];
  for (let k = 0; k < polygon.length; k++) {
    const [a, b] = [polygon[k]!, polygon[(k + 1) % polygon.length]!];
    const [da, db] = [side(plane, a), side(plane, b)];
    if (da >= 0) out.push(a);
    if ((da >= 0) !== (db >= 0)) {
      const t = da / (da - db);
      out.push(a.map((value, c) => value + (b[c]! - value) * t));
    }
  }
  return out;
}

/**
 * An indexed geometry cut to what every plane keeps, as a geometry without index and with the same
 * attributes; null when nothing is kept. Planes are in the geometry's own frame.
 */
export function clipGeometry(geometry: THREE.BufferGeometry, planes: readonly ClipPlane[]): THREE.BufferGeometry | null {
  const attributes = Object.entries(geometry.attributes) as [string, THREE.BufferAttribute][];
  const position = geometry.getAttribute("position") as THREE.BufferAttribute;
  const sizes = attributes.map(([, attribute]) => Math.min(attribute.itemSize, 4));
  const getters = ["getX", "getY", "getZ", "getW"] as const;
  const vertex = (index: number): number[] => {
    const values: number[] = [position.getX(index), position.getY(index), position.getZ(index)];
    attributes.forEach(([, attribute], a) => {
      for (let c = 0; c < sizes[a]!; c++) values.push(attribute[getters[c]!](index));
    });
    return values;
  };
  const index = geometry.index;
  const count = index ? index.count : position.count;
  const out: number[][] = [];
  for (let k = 0; k + 2 < count; k += 3) {
    let polygon = [0, 1, 2].map((corner) => vertex(index ? index.getX(k + corner) : k + corner));
    for (const plane of planes) if (polygon.length >= 3) polygon = clipPolygon(polygon, plane);
    for (let f = 1; f + 1 < polygon.length; f++) out.push(polygon[0]!, polygon[f]!, polygon[f + 1]!);
  }
  if (out.length === 0) return null;
  const clipped = new THREE.BufferGeometry();
  let offset = 3;
  attributes.forEach(([name], a) => {
    const size = sizes[a]!;
    const values = new Float32Array(out.length * size);
    out.forEach((each, v) => {
      for (let c = 0; c < size; c++) values[v * size + c] = each[offset + c]!;
    });
    clipped.setAttribute(name, new THREE.BufferAttribute(values, size));
    offset += size;
  });
  return clipped;
}

/** Closed loops joined from segments of six numbers; a chain that does not close is left out. */
function loops(segments: readonly number[]): Vec3[][] {
  let extent = 0;
  for (const value of segments) extent = Math.max(extent, Math.abs(value));
  const step = 1e-7 * Math.max(1, extent);
  const key = (at: number) => `${Math.round(segments[at]! / step)},${Math.round(segments[at + 1]! / step)},${Math.round(segments[at + 2]! / step)}`;
  const ends = new Map<string, number[]>();
  const count = segments.length / 6;
  for (let s = 0; s < count; s++)
    for (const end of [s * 6, s * 6 + 3]) {
      const k = key(end);
      const list = ends.get(k);
      if (list) list.push(s);
      else ends.set(k, [s]);
    }
  const used = new Uint8Array(count);
  const point = (at: number): Vec3 => [segments[at]!, segments[at + 1]!, segments[at + 2]!];
  const found: Vec3[][] = [];
  for (let s = 0; s < count; s++) {
    if (used[s]) continue;
    used[s] = 1;
    const start = key(s * 6);
    const loop = [point(s * 6)];
    let at = s * 6 + 3;
    while (key(at) !== start) {
      loop.push(point(at));
      const next = ends.get(key(at))?.find((other) => !used[other]);
      if (next === undefined) break;
      used[next] = 1;
      at = key(next * 6) === key(at) ? next * 6 + 3 : next * 6;
    }
    if (key(at) === start && loop.length >= 3) found.push(loop);
  }
  return found;
}

function inside(point: THREE.Vector2, polygon: readonly THREE.Vector2[]): boolean {
  let within = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const [a, b] = [polygon[i]!, polygon[j]!];
    if (a.y > point.y !== b.y > point.y && point.x < ((b.x - a.x) * (point.y - a.y)) / (b.y - a.y) + a.x) within = !within;
  }
  return within;
}

/**
 * The caps of a closed solid where the planes cut it, as triangles of nine numbers in world space,
 * each facing away from what its plane keeps. The region inside the solid on a plane is found by
 * parity of the loops that hold it, as the stencil caps of the window find it, and kept to what the
 * other planes keep. `matrix`, column-major, places the triangles `first` to `first + count`.
 */
export function sectionCaps(positions: ArrayLike<number>, indices: ArrayLike<number>, first: number, count: number, planes: readonly ClipPlane[], matrix?: ArrayLike<number>): number[] {
  const out: number[] = [];
  planes.forEach((plane, which) => {
    const normal = new THREE.Vector3(...plane.normal);
    const length = normal.length();
    if (length === 0) return;
    normal.divideScalar(length);
    const origin = normal.clone().multiplyScalar(-plane.constant / length);
    const u = new THREE.Vector3().copy(Math.abs(normal.x) < 0.9 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0)).cross(normal).normalize();
    const v = new THREE.Vector3().crossVectors(normal, u);
    const flat = loops(sectionSegments(positions, indices, first, count, [plane], matrix)).map((loop) =>
      loop.map((p) => {
        const d = new THREE.Vector3(...p).sub(origin);
        return new THREE.Vector2(d.dot(u), d.dot(v));
      }),
    );
    const holders = flat.map((loop, a) => flat.flatMap((other, b) => (b !== a && inside(loop[0]!, other) ? [b] : [])));
    const others = planes.filter((_, k) => k !== which);
    flat.forEach((contour, a) => {
      if (holders[a]!.length % 2 === 1) return;
      const holes = flat.filter((_, b) => holders[b]!.length === holders[a]!.length + 1 && holders[b]!.includes(a));
      const all = [contour, ...holes].flat();
      for (const corners of THREE.ShapeUtils.triangulateShape(contour, holes)) {
        let polygon: number[][] = corners.map((at) => origin.clone().addScaledVector(u, all[at]!.x).addScaledVector(v, all[at]!.y).toArray());
        for (const other of others) if (polygon.length >= 3) polygon = clipPolygon(polygon, other);
        for (let f = 1; f + 1 < polygon.length; f++) {
          const [p0, p1, p2] = [polygon[0]!, polygon[f]!, polygon[f + 1]!];
          const facing = new THREE.Vector3(p1[0]! - p0[0]!, p1[1]! - p0[1]!, p1[2]! - p0[2]!).cross(new THREE.Vector3(p2[0]! - p0[0]!, p2[1]! - p0[1]!, p2[2]! - p0[2]!)).dot(normal);
          out.push(...p0, ...(facing > 0 ? p2 : p1), ...(facing > 0 ? p1 : p2));
        }
      }
    });
  });
  return out;
}
