// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Vec3 } from "../engine/types";
import { spreadVertices } from "./simulationModel";

// --- iso lines ------------------------------------------------------------------------------------

/** The levels between the bands of a legend of `bands`, from 0 to 1 exclusive. */
export const isoLevels = (bands: number): number[] => Array.from({ length: Math.max(0, bands - 1) }, (_, k) => (k + 1) / bands);

/**
 * Where a field linear over each triangle takes each level: pairs of points. A vertex at a level counts
 * as above it, so that a line through a vertex is drawn once and a triangle at one value draws none.
 */
export function isoLines(positions: ArrayLike<number>, triangles: ArrayLike<number>, values: ArrayLike<number>, levels: readonly number[]): Float32Array {
  const out: number[] = [];
  const at = (a: number, b: number, level: number) => {
    const t = (level - values[a]!) / (values[b]! - values[a]!);
    for (let axis = 0; axis < 3; ++axis) out.push(positions[3 * a + axis]! + t * (positions[3 * b + axis]! - positions[3 * a + axis]!));
  };
  for (let k = 0; k + 2 < triangles.length; k += 3) {
    const corners = [triangles[k]!, triangles[k + 1]!, triangles[k + 2]!];
    for (const level of levels) {
      const crossed: [number, number][] = [];
      for (let e = 0; e < 3; ++e) {
        const a = corners[e]!;
        const b = corners[(e + 1) % 3]!;
        if (values[a]! >= level !== values[b]! >= level) crossed.push([a, b]);
      }
      if (crossed.length !== 2) continue;
      for (const [a, b] of crossed) at(a, b, level);
    }
  }
  return new Float32Array(out);
}

// --- section -----------------------------------------------------------------------------------------

export type SectionAxis = "x" | "y" | "z" | "custom";

export interface SectionSettings {
  axis: SectionAxis;
  /** Where the plane stands across the part along its axis, 0 to 100. */
  offset: number;
  /** The side kept: below the plane along the axis, or above it reversed. */
  reversed: boolean;
  /** A plane of any orientation, "custom": a point of it and its normal, unit, in the axes of the part. */
  origin: Vec3 | null;
  normal: Vec3 | null;
}

export const DEFAULT_SECTION: SectionSettings = { axis: "x", offset: 50, reversed: false, origin: null, normal: null };

export interface Plane {
  origin: Vec3;
  /** The side removed: the points ahead of the plane along it. */
  normal: Vec3;
}

const unit = (v: Vec3): Vec3 => {
  const length = Math.hypot(...v) || 1;
  return [v[0] / length + 0, v[1] / length + 0, v[2] / length + 0];
};
const crossed = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

/** The plane of a section: across the box of `positions` along an axis, or the custom plane as given. */
export function sectionPlane(positions: ArrayLike<number>, settings: SectionSettings): Plane {
  if (settings.axis === "custom" && settings.origin && settings.normal) {
    const n = unit(settings.normal);
    return { origin: [...settings.origin], normal: settings.reversed ? [-n[0] + 0, -n[1] + 0, -n[2] + 0] : n };
  }
  const axis = settings.axis === "y" ? 1 : settings.axis === "z" ? 2 : 0;
  let low = Infinity;
  let high = -Infinity;
  const centre: Vec3 = [0, 0, 0];
  const count = positions.length / 3;
  for (let k = 0; k < count; ++k) {
    const value = positions[3 * k + axis]!;
    low = Math.min(low, value);
    high = Math.max(high, value);
    for (let i = 0; i < 3; ++i) centre[i] = centre[i]! + positions[3 * k + i]! / count;
  }
  const origin: Vec3 = [...centre];
  origin[axis] = count > 0 ? low + ((high - low) * Math.min(100, Math.max(0, settings.offset))) / 100 : 0;
  const normal: Vec3 = [0, 0, 0];
  normal[axis] = settings.reversed ? -1 : 1;
  return { origin, normal };
}

/** Two unit axes square to each other in a plane of normal `normal`: the turning axes of its handles. */
export function planeAxes(normal: Vec3): { x: Vec3; y: Vec3 } {
  const n = unit(normal);
  const least = [0, 1, 2].reduce((best, k) => (Math.abs(n[k]!) < Math.abs(n[best]!) ? k : best), 0);
  const hint: Vec3 = [0, 0, 0];
  hint[least] = 1;
  const x = unit(crossed(hint, n));
  return { x, y: crossed(n, x) };
}

/** `v` turned by `degrees` about the unit `axis`, right hand. */
export function turned(v: Vec3, axis: Vec3, degrees: number): Vec3 {
  const a = (degrees * Math.PI) / 180;
  const [c, s] = [Math.cos(a), Math.sin(a)];
  const k = unit(axis);
  const along = k[0] * v[0] + k[1] * v[1] + k[2] * v[2];
  const across = crossed(k, v);
  return [0, 1, 2].map((i) => v[i]! * c + across[i]! * s + k[i]! * along * (1 - c) + 0) as Vec3;
}

/**
 * A custom plane taken at `base` and dragged by a handle: `step` millimetres along its normal, or
 * `step` degrees about `axis` when one is given. The end of a drag carries no distance and moves nothing.
 */
export function sectionMoved(phase: "start" | "move" | "end", base: { origin: Vec3; normal: Vec3 }, step: number, axis?: Vec3): Partial<SectionSettings> | null {
  if (phase === "end") return null;
  if (axis) return { normal: turned(base.normal, axis, step) };
  return { origin: base.origin.map((value, k) => Math.round((value + base.normal[k]! * step) * 1e6) / 1e6 + 0) as Vec3 };
}

/**
 * The custom plane of a section on a facet of the drawn surface: through `point`, square to the facet,
 * its normal toward the eye so that a section on an outer face removes nothing until it is moved in.
 */
export function facetPlane(positions: ArrayLike<number>, triangles: ArrayLike<number>, triangle: number, point: Vec3, sight: Vec3): Plane | null {
  const p = (k: number): Vec3 => {
    const vertex = triangles[3 * triangle + k]!;
    return [positions[3 * vertex]!, positions[3 * vertex + 1]!, positions[3 * vertex + 2]!];
  };
  const [a, b, c] = [p(0), p(1), p(2)];
  const n = crossed([b[0] - a[0], b[1] - a[1], b[2] - a[2]], [c[0] - a[0], c[1] - a[1], c[2] - a[2]]);
  if (Math.hypot(...n) < 1e-12) return null;
  const toward = n[0] * sight[0] + n[1] * sight[1] + n[2] * sight[2] > 0 ? -1 : 1;
  return { origin: [...point], normal: unit([toward * n[0], toward * n[1], toward * n[2]]) };
}

/** A plane through `origin` square to `normal`, the normal toward the eye when a sight is given; null for a normal of no length. */
export function referencePlane(origin: Vec3, normal: Vec3, sight?: Vec3): Plane | null {
  const size = Math.hypot(...normal);
  if (size < 1e-12) return null;
  const flip = sight && normal[0] * sight[0] + normal[1] * sight[1] + normal[2] * sight[2] > 0 ? -1 : 1;
  const round = (value: number, scale: number) => Math.round(value * scale) / scale + 0;
  return { origin: origin.map((value) => round(value, 1e6)) as Vec3, normal: normal.map((value) => round((flip * value) / size, 1e9)) as Vec3 };
}

const ahead = (plane: Plane, x: number, y: number, z: number) => (x - plane.origin[0]) * plane.normal[0] + (y - plane.origin[1]) * plane.normal[1] + (z - plane.origin[2]) * plane.normal[2];

export interface ClippedSurface {
  positions: Float32Array;
  triangles: Uint32Array;
  /** Each attribute given, carried to the vertices kept and made. */
  attributes: (Float32Array | null)[];
}

/**
 * The triangles of a surface on the kept side of `plane`, those it crosses cut along it. A point made on
 * an edge is shared by the triangles on either side, and every attribute is interpolated as the point is.
 */
export function clipSurface(positions: ArrayLike<number>, triangles: ArrayLike<number>, plane: Plane, attributes: readonly ({ values: ArrayLike<number>; size: number } | null)[]): ClippedSurface {
  const outPositions: number[] = [];
  const outAttributes = attributes.map(() => [] as number[]);
  const outTriangles: number[] = [];
  const kept = new Map<number, number>();
  const made = new Map<string, number>();
  const distance = (v: number) => ahead(plane, positions[3 * v]!, positions[3 * v + 1]!, positions[3 * v + 2]!);
  const push = (a: number, b: number, t: number) => {
    for (let axis = 0; axis < 3; ++axis) outPositions.push(positions[3 * a + axis]! + t * (positions[3 * b + axis]! - positions[3 * a + axis]!));
    attributes.forEach((attribute, index) => {
      if (!attribute) return;
      for (let c = 0; c < attribute.size; ++c) outAttributes[index]!.push(attribute.values[attribute.size * a + c]! + t * (attribute.values[attribute.size * b + c]! - attribute.values[attribute.size * a + c]!));
    });
    return outPositions.length / 3 - 1;
  };
  const vertex = (v: number) => {
    let index = kept.get(v);
    if (index === undefined) kept.set(v, (index = push(v, v, 0)));
    return index;
  };
  const onEdge = (a: number, b: number, da: number, db: number) => {
    const key = a < b ? `${a},${b}` : `${b},${a}`;
    let index = made.get(key);
    if (index === undefined) made.set(key, (index = push(a, b, da / (da - db))));
    return index;
  };
  for (let k = 0; k + 2 < triangles.length; k += 3) {
    const corners = [triangles[k]!, triangles[k + 1]!, triangles[k + 2]!];
    const d = corners.map(distance);
    if (d.every((each) => each > 0)) continue;
    const polygon: number[] = [];
    for (let e = 0; e < 3; ++e) {
      const a = corners[e]!;
      const b = corners[(e + 1) % 3]!;
      const [da, db] = [d[e]!, d[(e + 1) % 3]!];
      if (da <= 0) polygon.push(vertex(a));
      if (da <= 0 !== db <= 0) polygon.push(onEdge(a, b, da, db));
    }
    for (let i = 1; i + 1 < polygon.length; ++i) outTriangles.push(polygon[0]!, polygon[i]!, polygon[i + 1]!);
  }
  return { positions: new Float32Array(outPositions), triangles: new Uint32Array(outTriangles), attributes: attributes.map((attribute, index) => (attribute ? new Float32Array(outAttributes[index]!) : null)) };
}

/** Segments on the kept side of `plane`, those it crosses shortened to it. */
export function clipSegments(segments: ArrayLike<number>, plane: Plane): Float32Array {
  const out: number[] = [];
  for (let k = 0; k + 5 < segments.length; k += 6) {
    const p = [segments[k]!, segments[k + 1]!, segments[k + 2]!];
    const q = [segments[k + 3]!, segments[k + 4]!, segments[k + 5]!];
    const dp = ahead(plane, p[0]!, p[1]!, p[2]!);
    const dq = ahead(plane, q[0]!, q[1]!, q[2]!);
    if (dp > 0 && dq > 0) continue;
    const t = dp > 0 ? dp / (dp - dq) : dq > 0 ? dq / (dq - dp) : 0;
    if (dp > 0) for (let i = 0; i < 3; ++i) p[i] = p[i]! + t * (q[i]! - p[i]!);
    else if (dq > 0) for (let i = 0; i < 3; ++i) q[i] = q[i]! + t * (p[i]! - q[i]!);
    out.push(...p, ...q);
  }
  return new Float32Array(out);
}

// --- vector plots -----------------------------------------------------------------------------------

export interface Glyph {
  at: Vec3;
  /** Of unit length. */
  direction: Vec3;
  length: number;
  magnitude: number;
}

/** The densities offered: glyphs across the diagonal of the part. */
export const DENSITY_MIN = 4;
export const DENSITY_MAX = 40;
export const DEFAULT_DENSITY = 12;

/**
 * Glyphs at vertices spread over the surface, about `density` of them across its diagonal, centred on
 * their vertex. Their length grows with the vector from a third to the whole of a cell, so that a
 * small vector stays visible and the largest does not run into its neighbour.
 */
export function vectorGlyphs(positions: ArrayLike<number>, vectors: ArrayLike<number>, density: number): Glyph[] {
  const size = Math.hypot(...[0, 1, 2].map((axis) => {
    let low = Infinity;
    let high = -Infinity;
    for (let k = axis; k < positions.length; k += 3) [low, high] = [Math.min(low, positions[k]!), Math.max(high, positions[k]!)];
    return positions.length > 0 ? high - low : 0;
  }));
  let largest = 0;
  for (let k = 0; k + 2 < vectors.length; k += 3) largest = Math.max(largest, Math.hypot(vectors[k]!, vectors[k + 1]!, vectors[k + 2]!));
  if (!(largest > 0) || !(size > 0)) return [];
  const cell = size / Math.min(DENSITY_MAX, Math.max(DENSITY_MIN, density));
  const out: Glyph[] = [];
  for (const vertex of spreadVertices(positions, cell)) {
    const q: Vec3 = [vectors[3 * vertex]!, vectors[3 * vertex + 1]!, vectors[3 * vertex + 2]!];
    const magnitude = Math.hypot(...q);
    if (magnitude < 1e-3 * largest) continue;
    out.push({ at: [positions[3 * vertex]!, positions[3 * vertex + 1]!, positions[3 * vertex + 2]!], direction: [q[0] / magnitude, q[1] / magnitude, q[2] / magnitude], length: cell * (0.35 + (0.65 * magnitude) / largest), magnitude });
  }
  return out;
}

const CONE_SIDES = 8;

/** Each glyph as a cone, tip ahead, its base a third of its length wide, with a colour per vertex. */
export function cones(glyphs: readonly Glyph[], colourOf: (glyph: Glyph) => Vec3): { positions: Float32Array; indices: Uint32Array; colours: Float32Array } {
  const per = CONE_SIDES + 2;
  const positions = new Float32Array(glyphs.length * per * 3);
  const colours = new Float32Array(glyphs.length * per * 3);
  const indices = new Uint32Array(glyphs.length * CONE_SIDES * 6);
  glyphs.forEach((glyph, g) => {
    const d = glyph.direction;
    // Two directions square to the glyph's, for the rim of its base.
    const helper: Vec3 = Math.abs(d[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
    const u = normalize(cross(d, helper));
    const v = cross(d, u);
    const radius = glyph.length / 6;
    const half = glyph.length / 2;
    const base = g * per;
    const write = (index: number, p: Vec3) => {
      positions.set(p, 3 * (base + index));
      colours.set(colourOf(glyph), 3 * (base + index));
    };
    write(0, [glyph.at[0] + d[0] * half, glyph.at[1] + d[1] * half, glyph.at[2] + d[2] * half]);
    const foot: Vec3 = [glyph.at[0] - d[0] * half, glyph.at[1] - d[1] * half, glyph.at[2] - d[2] * half];
    write(1, foot);
    for (let s = 0; s < CONE_SIDES; ++s) {
      const angle = (2 * Math.PI * s) / CONE_SIDES;
      const [c, n] = [Math.cos(angle) * radius, Math.sin(angle) * radius];
      write(2 + s, [foot[0] + u[0] * c + v[0] * n, foot[1] + u[1] * c + v[1] * n, foot[2] + u[2] * c + v[2] * n]);
    }
    for (let s = 0; s < CONE_SIDES; ++s) {
      const [a, b] = [base + 2 + s, base + 2 + ((s + 1) % CONE_SIDES)];
      indices.set([base, a, b, base + 1, b, a], (g * CONE_SIDES + s) * 6);
    }
  });
  return { positions, indices, colours };
}

const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const normalize = (a: Vec3): Vec3 => {
  const length = Math.hypot(...a) || 1;
  return [a[0] / length, a[1] / length, a[2] / length];
};

// --- the legend ---------------------------------------------------------------------------------------

/** Where the legend sits in the graphics window, its top left corner in pixels from the window's. */
export interface LegendPlace {
  x: number;
  y: number;
}

export const DEFAULT_LEGEND_PLACE: LegendPlace = { x: 12, y: 12 };

/** The legend kept whole inside the window, a window smaller than it showing its top left. */
export function clampLegend(place: LegendPlace, legend: { width: number; height: number }, window: { width: number; height: number }): LegendPlace {
  return { x: Math.max(0, Math.min(place.x, window.width - legend.width)), y: Math.max(0, Math.min(place.y, window.height - legend.height)) };
}

export interface LegendContent {
  heading: string;
  notes: { text: string; error?: boolean }[];
  /** From the lowest band up, 0 to 1. */
  colours: Vec3[];
  banded: boolean;
  /** From the lowest up, one per band boundary. */
  ticks: string[];
  rows: [string, string][];
  /** A value marked across the scale, `at` from 0 at its foot to 1 at its top. */
  marker?: { at: number; label: string };
}

/** The legend painted into a frame drawn off screen, where the window shows it, scaled as the frame is. */
export function paintLegend(context: CanvasRenderingContext2D, legend: LegendContent, place: LegendPlace, size: { width: number; height: number }, window: { width: number; height: number }, look: { background: string; text: string; muted: string; error: string }): void {
  const scale = size.width / window.width;
  const font = (px: number, mono = false) => `${px * scale}px ${mono ? "monospace" : "sans-serif"}`;
  const line = 14 * scale;
  const pad = 8 * scale;
  const bar = { width: 14 * scale, height: 160 * scale };
  context.save();
  context.font = font(11, true);
  const tickWidth = Math.max(0, ...legend.ticks.map((tick) => context.measureText(tick).width));
  context.font = font(11);
  const textWidth = Math.max(0, ...[legend.heading, ...legend.notes.map((note) => note.text), ...legend.rows.map(([label, value]) => `${label}  ${value}`)].map((text) => context.measureText(text).width));
  const width = Math.max(textWidth, bar.width + 6 * scale + tickWidth) + 2 * pad;
  const height = pad * 2 + line * (1 + legend.notes.length + legend.rows.length) + bar.height + 10 * scale;
  const at = clampLegend({ x: place.x * scale, y: place.y * scale }, { width, height }, size);
  context.fillStyle = look.background;
  context.fillRect(at.x, at.y, width, height);
  context.textBaseline = "top";
  let y = at.y + pad;
  context.fillStyle = look.text;
  context.fillText(legend.heading, at.x + pad, y);
  y += line;
  for (const note of legend.notes) {
    context.fillStyle = note.error ? look.error : look.muted;
    context.fillText(note.text, at.x + pad, y);
    y += line;
  }
  y += 4 * scale;
  const n = legend.colours.length;
  const rgb = ([r, g, b]: Vec3) => `rgb(${Math.round(r * 255)}, ${Math.round(g * 255)}, ${Math.round(b * 255)})`;
  if (legend.banded) {
    legend.colours.forEach((colour, band) => {
      context.fillStyle = rgb(colour);
      context.fillRect(at.x + pad, y + bar.height * (1 - (band + 1) / n), bar.width, bar.height / n + 0.5);
    });
  } else {
    const gradient = context.createLinearGradient(0, y + bar.height, 0, y);
    legend.colours.forEach((colour, k) => gradient.addColorStop(n > 1 ? k / (n - 1) : 0, rgb(colour)));
    context.fillStyle = gradient;
    context.fillRect(at.x + pad, y, bar.width, bar.height);
  }
  if (legend.marker) {
    const markY = y + bar.height * (1 - legend.marker.at);
    context.strokeStyle = look.error;
    context.lineWidth = 2 * scale;
    context.beginPath();
    context.moveTo(at.x + pad - 3 * scale, markY);
    context.lineTo(at.x + pad + bar.width + 3 * scale, markY);
    context.stroke();
  }
  context.font = font(11, true);
  context.fillStyle = look.text;
  context.textBaseline = "middle";
  legend.ticks.forEach((tick, k) => context.fillText(tick, at.x + pad + bar.width + 6 * scale, y + bar.height * (1 - k / Math.max(1, legend.ticks.length - 1))));
  y += bar.height + 6 * scale;
  context.textBaseline = "top";
  for (const [label, value] of legend.rows) {
    context.fillStyle = look.muted;
    context.fillText(label, at.x + pad, y);
    context.fillStyle = look.text;
    context.fillText(value, at.x + pad + context.measureText(label).width + 8 * scale, y);
    y += line;
  }
  context.restore();
}

/** The vectors of the axes a custom section plane may be set square to. */
export const SECTION_VECTORS: readonly (readonly [string, Vec3])[] = [
  ["XC", [1, 0, 0]],
  ["YC", [0, 1, 0]],
  ["ZC", [0, 0, 1]],
  ["-XC", [-1, 0, 0]],
  ["-YC", [0, -1, 0]],
  ["-ZC", [0, 0, -1]],
];

/** The axis a normal lies along, or "" for another direction. */
export function sectionVector(normal: Vec3 | null): string {
  if (!normal) return "";
  const n = unit(normal);
  return SECTION_VECTORS.find(([, v]) => v.every((k, i) => Math.abs(k - n[i]!) < 1e-9))?.[0] ?? "";
}
