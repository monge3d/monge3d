// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import * as THREE from "three";

import type { SurfaceTexture } from "../engine/types";

/** The textures a visual material offers, with their labels. */
export const SURFACE_TEXTURES: readonly (readonly [SurfaceTexture, string])[] = [
  ["brushed", "Brushed"],
  ["spun", "Spun"],
  ["turned", "Turned"],
  ["milled", "Milled"],
  ["blasted", "Bead Blasted"],
  ["cast", "Sand Cast"],
  ["knurled", "Knurled"],
];

/**
 * Every pattern's marks run along v and vary along u. Texture coordinates are in mm: on a plane face
 * from its centre, on a curved one u along the axis found from its normals and v around it. A
 * concentric pattern is a disc about the centre of its tile, so a curved face samples it along the
 * row through the centre, where the rings cross the axis: the same disc gives facing rings on the
 * end of a turned part and turning marks around its diameter.
 */
export const concentric = (texture: SurfaceTexture): boolean => texture === "spun" || texture === "turned";

interface Pattern {
  size: number;
  /** The side of the tile in mm. */
  tile: number;
  /** Height from 0 to 1 at pixel (x, y) of the tile. */
  height(x: number, y: number): number;
  /** The depth in mm that a height of 1 stands for. */
  depth: number;
  /** The roughness factor at heights 0 and 1. */
  roughness: readonly [number, number];
  /** Across the marks; 0 for an isotropic pattern. */
  anisotropy: number;
}

function hash(i: number, j: number, seed: number): number {
  let h = Math.imul(i, 374761393) + Math.imul(j, 668265263) + Math.imul(seed, 2246822519);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

const smooth = (t: number) => t * t * (3 - 2 * t);
const wrap = (i: number, period: number) => ((i % period) + period) % period;

/** Value noise from 0 to 1 over cells of `cx` by `cy` pixels, repeating every `size` pixels. */
function noise(x: number, y: number, cx: number, cy: number, size: number, seed: number): number {
  const [px, py] = [size / cx, size / cy];
  const [fx, fy] = [x / cx, y / cy];
  const [i, j] = [Math.floor(fx), Math.floor(fy)];
  const [tx, ty] = [smooth(fx - i), smooth(fy - j)];
  const at = (di: number, dj: number) => hash(wrap(i + di, px), wrap(j + dj, py), seed);
  return (at(0, 0) * (1 - tx) + at(1, 0) * tx) * (1 - ty) + (at(0, 1) * (1 - tx) + at(1, 1) * tx) * ty;
}

function radialNoise(r: number, cell: number, seed: number): number {
  const f = r / cell;
  const i = Math.floor(f);
  const t = smooth(f - i);
  return hash(i, 0, seed) * (1 - t) + hash(i + 1, 0, seed) * t;
}

const octaves = (x: number, y: number, size: number, layers: readonly (readonly [number, number, number])[]) => {
  let [sum, total] = [0, 0];
  layers.forEach(([cx, cy, weight], k) => {
    sum += weight * noise(x, y, cx, cy, size, k + 1);
    total += weight;
  });
  return sum / total;
};

const frac = (t: number) => t - Math.floor(t);
const triangle = (t: number) => 1 - Math.abs(2 * frac(t) - 1);

// The sizes of the marks are a judgement of the look of usual shop finishes, not measured data.
export const PATTERNS: Record<SurfaceTexture, Pattern> = {
  brushed: {
    size: 512,
    tile: 8,
    height: (x, y) => octaves(x, y, 512, [[2, 64, 1], [4, 128, 0.6], [8, 256, 0.35]]),
    depth: 0.004,
    roughness: [1, 0.8],
    anisotropy: 0.7,
  },
  spun: {
    size: 1024,
    tile: 48,
    height: (x, y) => {
      const r = Math.hypot(x - 512, y - 512);
      return 0.6 * radialNoise(r, 1.5, 1) + 0.4 * radialNoise(r, 5, 2);
    },
    depth: 0.004,
    roughness: [1, 0.8],
    anisotropy: 0.8,
  },
  turned: {
    size: 1024,
    tile: 48,
    height: (x, y) => {
      const r = Math.hypot(x - 512, y - 512);
      return 0.8 * (0.5 + 0.5 * Math.cos((2 * Math.PI * r) / ((0.25 * 1024) / 48))) + 0.2 * radialNoise(r, 3, 3);
    },
    depth: 0.003,
    roughness: [0.85, 1],
    anisotropy: 0.6,
  },
  milled: {
    size: 512,
    tile: 12,
    height: (x, y) => {
      const perMm = 512 / 12;
      const [radius, pitch] = [10 * perMm, 1.5 * perMm];
      const across = y - 256;
      const bow = radius - Math.sqrt(radius * radius - across * across);
      const f = frac((x + bow) / pitch);
      return 0.85 * (2 * f - 1) ** 2 + 0.15 * noise(x, y, 4, 4, 512, 4);
    },
    depth: 0.03,
    roughness: [0.7, 1],
    anisotropy: 0.3,
  },
  blasted: {
    size: 512,
    tile: 2,
    height: (x, y) => octaves(x, y, 512, [[16, 16, 0.5], [8, 8, 1], [4, 4, 0.6]]),
    depth: 0.006,
    roughness: [0.85, 1],
    anisotropy: 0,
  },
  cast: {
    size: 512,
    tile: 16,
    height: (x, y) => octaves(x, y, 512, [[64, 64, 1], [32, 32, 0.7], [16, 16, 0.45], [4, 4, 0.3]]),
    depth: 0.12,
    roughness: [0.8, 1],
    anisotropy: 0,
  },
  knurled: {
    size: 512,
    tile: 4,
    height: (x, y) => Math.min(triangle((x + y) / 128), triangle((x - y) / 128)),
    depth: 0.25,
    roughness: [1, 0.8],
    anisotropy: 0,
  },
};

/** The tangent-space normal map of a pattern, as RGB bytes: the slope of its height in mm per mm. */
export function normalTexels(pattern: Pattern): Uint8Array {
  const { size } = pattern;
  const heights = new Float32Array(size * size);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) heights[y * size + x] = pattern.height(x + 0.5, y + 0.5);
  const slope = (pattern.depth * size) / pattern.tile / 2;
  const texels = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const at = (dx: number, dy: number) => heights[wrap(y + dy, size) * size + wrap(x + dx, size)]!;
      const [gx, gy] = [(at(1, 0) - at(-1, 0)) * slope, (at(0, 1) - at(0, -1)) * slope];
      const length = Math.hypot(gx, gy, 1);
      const k = (y * size + x) * 4;
      const h = heights[y * size + x]!;
      texels[k] = Math.round((0.5 - (0.5 * gx) / length) * 255);
      texels[k + 1] = Math.round((0.5 - (0.5 * gy) / length) * 255);
      texels[k + 2] = Math.round((0.5 + 0.5 / length) * 255);
      texels[k + 3] = Math.round((pattern.roughness[0] + (pattern.roughness[1] - pattern.roughness[0]) * h) * 255);
    }
  }
  return texels;
}

export interface SurfaceMaps {
  normalMap: THREE.DataTexture;
  roughnessMap: THREE.DataTexture;
  anisotropy: number;
  anisotropyMap: THREE.DataTexture | null;
}

const made = new Map<SurfaceTexture, SurfaceMaps>();

function dataTexture(texels: Uint8Array, size: number, texture: SurfaceTexture): THREE.DataTexture {
  const map = new THREE.DataTexture(texels, size, size, THREE.RGBAFormat);
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.magFilter = THREE.LinearFilter;
  map.minFilter = THREE.LinearMipmapLinearFilter;
  map.generateMipmaps = true;
  map.anisotropy = 4;
  const scale = 1 / PATTERNS[texture].tile;
  map.repeat.set(scale, scale);
  if (concentric(texture)) map.offset.set(0.5, 0.5);
  map.needsUpdate = true;
  return map;
}

/**
 * The maps of a texture, made once and kept: the normal map, its alpha read by the roughness map's
 * green channel through a copy, and for a concentric pattern the radial direction of its anisotropy.
 */
export function surfaceMaps(texture: SurfaceTexture): SurfaceMaps {
  const known = made.get(texture);
  if (known) return known;
  const pattern = PATTERNS[texture];
  const { size } = pattern;
  const texels = normalTexels(pattern);
  const rough = new Uint8Array(size * size * 4);
  for (let k = 0; k < texels.length; k += 4) {
    rough[k] = rough[k + 1] = rough[k + 2] = texels[k + 3]!;
    rough[k + 3] = 255;
    texels[k + 3] = 255;
  }
  let anisotropyMap: THREE.DataTexture | null = null;
  if (concentric(texture)) {
    const direction = new Uint8Array(size * size * 4);
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const [dx, dy] = [x + 0.5 - size / 2, y + 0.5 - size / 2];
        const r = Math.hypot(dx, dy);
        const k = (y * size + x) * 4;
        direction[k] = Math.round((0.5 + (0.5 * dx) / r) * 255);
        direction[k + 1] = Math.round((0.5 + (0.5 * dy) / r) * 255);
        direction[k + 2] = 255;
        direction[k + 3] = 255;
      }
    }
    anisotropyMap = dataTexture(direction, size, texture);
  }
  const maps = { normalMap: dataTexture(texels, size, texture), roughnessMap: dataTexture(rough, size, texture), anisotropy: pattern.anisotropy, anisotropyMap };
  made.set(texture, maps);
  return maps;
}

type Vec = [number, number, number];
const dot = (a: Vec, b: Vec) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec, b: Vec): Vec => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a: Vec): Vec => {
  const length = Math.hypot(...a);
  return length > 1e-12 ? [a[0] / length, a[1] / length, a[2] / length] : [0, 0, 0];
};
const minus = (a: Vec, b: Vec): Vec => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const along = (a: Vec, k: number): Vec => [a[0] * k, a[1] * k, a[2] * k];

/** Within 2 degrees of their mean, a face's normals make it a plane. */
const FLAT = Math.cos((2 * Math.PI) / 180);

/** The axis that a curved face's normals are most nearly square to: the least eigenvector of the sum of their outer products. */
function curvedAxis(normals: Vec[]): Vec {
  const m = [0, 0, 0, 0, 0, 0, 0, 0, 0];
  for (const n of normals) for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) m[r * 3 + c] = m[r * 3 + c]! + n[r]! * n[c]!;
  const trace = m[0]! + m[4]! + m[8]!;
  let squarest = normals[0]!;
  for (const n of normals) if (Math.abs(dot(n, normals[0]!)) < Math.abs(dot(squarest, normals[0]!))) squarest = n;
  let v = unit(cross(normals[0]!, squarest));
  if (dot(v, v) === 0) v = unit([1, 1, 1]);
  for (let k = 0; k < 24; k++) {
    const next = unit([0, 1, 2].map((r) => trace * v[r]! - (m[r * 3]! * v[0] + m[r * 3 + 1]! * v[1] + m[r * 3 + 2]! * v[2])) as Vec);
    if (dot(next, next) === 0) break;
    v = next;
  }
  return v;
}

/** A unit vector square to `n`, from the world axis least along it. */
function square(n: Vec): Vec {
  const reference: Vec = Math.abs(n[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0];
  return unit(minus(reference, along(n, dot(reference, n))));
}

export interface SurfaceCoordinates {
  uv: Float32Array;
  /** xyz, and w the side of the bitangent `cross(normal, tangent)` that v increases toward. */
  tangent: Float32Array;
}

/**
 * Texture coordinates in mm and tangents of the faces with a texture, the others left at zero.
 * Vertices are not shared between faces. Faces are triplets of face id, first index, index count.
 */
export function surfaceCoordinates(positions: ArrayLike<number>, normals: ArrayLike<number>, indices: ArrayLike<number>, faceRanges: ArrayLike<number>, textureOf: (face: number) => SurfaceTexture | undefined): SurfaceCoordinates | null {
  const vertexCount = positions.length / 3;
  let uv: Float32Array | null = null;
  let tangent: Float32Array | null = null;
  const point = (v: number): Vec => [positions[v * 3]!, positions[v * 3 + 1]!, positions[v * 3 + 2]!];
  const normal = (v: number): Vec => unit([normals[v * 3]!, normals[v * 3 + 1]!, normals[v * 3 + 2]!]);
  for (let f = 0; f + 2 < faceRanges.length; f += 3) {
    const texture = textureOf(faceRanges[f]!);
    const [first, count] = [faceRanges[f + 1]!, faceRanges[f + 2]!];
    if (!texture || count === 0) continue;
    uv ??= new Float32Array(vertexCount * 2);
    tangent ??= new Float32Array(vertexCount * 4);
    const vertices = [...new Set(Array.from({ length: count }, (_, k) => indices[first + k]!))];
    const ns = vertices.map(normal);
    const ps = vertices.map(point);
    const centre = along(ps.reduce((sum, p) => [sum[0] + p[0], sum[1] + p[1], sum[2] + p[2]] as Vec, [0, 0, 0]), 1 / ps.length);
    const mean = unit(ns.reduce((sum, n) => [sum[0] + n[0], sum[1] + n[1], sum[2] + n[2]] as Vec, [0, 0, 0]));
    const write = (k: number, u: number, v: number, t: Vec, w: number) => {
      const vertex = vertices[k]!;
      uv![vertex * 2] = u;
      uv![vertex * 2 + 1] = v;
      tangent!.set([t[0], t[1], t[2], w], vertex * 4);
    };
    if (ns.every((n) => dot(n, mean) >= FLAT)) {
      const e1 = square(mean);
      const e2 = cross(mean, e1);
      ps.forEach((p, k) => write(k, dot(minus(p, centre), e1), dot(minus(p, centre), e2), e1, 1));
      continue;
    }
    const axis = curvedAxis(ns);
    const radials = ns.map((n) => unit(minus(n, along(axis, dot(n, axis)))));
    const e1 = dot(radials[0]!, radials[0]!) > 0 ? radials[0]! : square(axis);
    const e2 = cross(axis, e1);
    const raw = radials.map((m) => Math.atan2(dot(m, e2), dot(m, e1)));
    const angle = unwrapped(raw, vertices, indices, first, count);
    const flat = ps.map((p) => minus(p, along(axis, dot(p, axis))));
    const [mq, mm] = [flat.reduce((s, q) => [s[0] + q[0], s[1] + q[1], s[2] + q[2]] as Vec, [0, 0, 0]), radials.reduce((s, m) => [s[0] + m[0], s[1] + m[1], s[2] + m[2]] as Vec, [0, 0, 0])].map((sum) => along(sum, 1 / ps.length)) as [Vec, Vec];
    let [covariance, spread] = [0, 0];
    flat.forEach((q, k) => {
      const dm = minus(radials[k]!, mm);
      covariance += dot(minus(q, mq), dm);
      spread += dot(dm, dm);
    });
    const radius = spread > 1e-9 ? Math.abs(covariance / spread) : 1;
    const ring = concentric(texture);
    ps.forEach((p, k) => {
      const around = cross(axis, radials[k]!);
      const side = dot(cross(ns[k]!, axis), around) >= 0 ? 1 : -1;
      write(k, dot(minus(p, centre), axis), ring ? 0 : angle[k]! * radius, axis, side);
    });
  }
  return uv && tangent ? { uv, tangent } : null;
}

/** Angles made continuous across the triangles of a face, so that a full turn has no jump inside a triangle but at its seam. */
function unwrapped(raw: number[], vertices: number[], indices: ArrayLike<number>, first: number, count: number): number[] {
  const local = new Map(vertices.map((vertex, k) => [vertex, k]));
  const neighbours: number[][] = vertices.map(() => []);
  for (let k = first; k + 2 < first + count; k += 3) {
    const [a, b, c] = [local.get(indices[k]!)!, local.get(indices[k + 1]!)!, local.get(indices[k + 2]!)!];
    neighbours[a]!.push(b, c);
    neighbours[b]!.push(a, c);
    neighbours[c]!.push(a, b);
  }
  const angle = new Array<number>(raw.length).fill(NaN);
  for (let start = 0; start < raw.length; start++) {
    if (!Number.isNaN(angle[start]!)) continue;
    angle[start] = raw[start]!;
    const queue = [start];
    while (queue.length > 0) {
      const at = queue.pop()!;
      for (const next of neighbours[at]!) {
        if (!Number.isNaN(angle[next]!)) continue;
        angle[next] = raw[next]! + 2 * Math.PI * Math.round((angle[at]! - raw[next]!) / (2 * Math.PI));
        queue.push(next);
      }
    }
  }
  return angle;
}

/**
 * Gives `geometry` the coordinates and tangents of the faces of `mesh` that `textureOf` gives a
 * texture, or takes them away when none has: made again only when what is textured changes.
 */
export function setSurfaceCoordinates(geometry: THREE.BufferGeometry, mesh: { positions: ArrayLike<number>; normals: ArrayLike<number>; indices: ArrayLike<number>; faceRanges: ArrayLike<number> }, textureOf: (face: number) => SurfaceTexture | undefined): void {
  const parts: string[] = [];
  for (let f = 0; f + 2 < mesh.faceRanges.length; f += 3) {
    const texture = textureOf(mesh.faceRanges[f]!);
    if (texture) parts.push(`${mesh.faceRanges[f]}${concentric(texture) ? "o" : "-"}`);
  }
  const key = parts.join(",");
  if (geometry.userData.surfaceKey === key) return;
  geometry.userData.surfaceKey = key;
  const made = key === "" ? null : surfaceCoordinates(mesh.positions, mesh.normals, mesh.indices, mesh.faceRanges, textureOf);
  if (made) {
    geometry.setAttribute("uv", new THREE.BufferAttribute(made.uv, 2));
    geometry.setAttribute("tangent", new THREE.BufferAttribute(made.tangent, 4));
  } else {
    geometry.deleteAttribute("uv");
    geometry.deleteAttribute("tangent");
  }
}

/** The texture coordinates of `source` shared with a geometry drawing part of it. */
export function shareSurfaceCoordinates(source: THREE.BufferGeometry, geometry: THREE.BufferGeometry): void {
  for (const name of ["uv", "tangent"]) {
    const attribute = source.getAttribute(name);
    if (attribute) geometry.setAttribute(name, attribute);
  }
}
