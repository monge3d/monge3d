// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import type { NamedViewSettings, Vec3, ViewSectionSettings } from "../engine/types";

/** The drag modes of the View tab: the left button turns, pans, zooms or draws the rectangle to zoom to. */
export type ViewMode = "rotate" | "pan" | "zoom" | "zoomRectangle";

/** One press of Zoom In or Zoom Out. */
export const ZOOM_STEP = 1.25;

/** Below this many pixels on a side a rectangle is taken as a slip, not a zoom. */
const SMALLEST_RECTANGLE = 4;

/**
 * Zoom (F6): the rectangle dragged becomes the view. The result is the rectangle's centre in
 * viewport pixels and the factor that scales the half height of the view, so that the whole
 * rectangle shows, the longer side against the edges of the window.
 */
export function rectangleZoom(x0: number, y0: number, x1: number, y1: number, width: number, height: number): { x: number; y: number; factor: number } | null {
  const [w, h] = [Math.abs(x1 - x0), Math.abs(y1 - y0)];
  if (w < SMALLEST_RECTANGLE || h < SMALLEST_RECTANGLE || width <= 0 || height <= 0) return null;
  return { x: (x0 + x1) / 2, y: (y0 + y1) / 2, factor: Math.max(w / width, h / height) };
}

// --- named views ---------------------------------------------------------------------------

/** A view saved under a name with the part, as the engine keeps it. */
export type NamedView = NamedViewSettings;

const finiteList = (value: unknown, length: number): value is number[] => Array.isArray(value) && value.length === length && value.every((each) => typeof each === "number" && Number.isFinite(each));

/** The named views an earlier version kept in the browser: what is not a well-formed view is dropped. */
export function readNamedViews(value: unknown): NamedView[] {
  if (!Array.isArray(value)) return [];
  const views: NamedView[] = [];
  for (const entry of value) {
    const view = entry as Partial<NamedView> | null;
    if (!view || typeof view.name !== "string" || !view.name.trim()) continue;
    if (!finiteList(view.orientation, 4) || !finiteList(view.centre, 3) || typeof view.half !== "number" || !(view.half > 0)) continue;
    if (views.some((other) => sameName(other.name, view.name!))) continue;
    views.push({ name: view.name.trim(), orientation: view.orientation as NamedView["orientation"], centre: view.centre as Vec3, half: view.half });
  }
  return views;
}

const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** Whether the name is taken by one of standard views, which cannot be replaced. */
export const reservedName = (name: string, standard: readonly string[]): boolean => standard.some((other) => sameName(other, name));

// --- draft analysis ------------------------------------------------------------------------

export type DraftClass = "positive" | "negative" | "within";

/**
 * Face Analysis by draft: the angle between a face and the draw direction, from its normal. A face
 * whose normal leans towards the direction by more than `limit` degrees draws out (positive), one
 * that leans away by more than `limit` is an undercut (negative), and the rest is too steep to tell.
 */
export function draftClass(normal: Vec3, direction: Vec3, limit: number): DraftClass {
  const length = Math.hypot(...normal) * Math.hypot(...direction);
  if (length === 0) return "within";
  const cosine = (normal[0] * direction[0] + normal[1] * direction[1] + normal[2] * direction[2]) / length;
  const angle = (Math.asin(Math.min(1, Math.max(-1, cosine))) * 180) / Math.PI;
  return angle > limit ? "positive" : angle < -limit ? "negative" : "within";
}

/** Draft analysis colours: green draws out, red is an undercut, yellow is within the limit. */
export const DRAFT_COLOURS: Record<DraftClass, [number, number, number]> = {
  positive: [0.2, 0.75, 0.3],
  negative: [0.85, 0.2, 0.2],
  within: [0.95, 0.8, 0.15],
};

// --- view section --------------------------------------------------------------------------

export type ViewSection = ViewSectionSettings;
export type SectionType = ViewSection["type"];
/** A colour of the cut: that of the body cut, or one chosen, as RGB from 0 to 1. */
export type SectionColour = ViewSection["cap"]["colour"];

/** A half-space kept: the points where `normal . p + constant >= 0`, as three.js clips. */
export interface ClipPlane {
  normal: Vec3;
  constant: number;
}

const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const scaled = (a: Vec3, k: number): Vec3 => [a[0] * k, a[1] * k, a[2] * k];
export const unitVector = (a: Vec3): Vec3 => {
  const length = Math.hypot(...a);
  return length > 0 ? scaled(a, 1 / length) : [0, 0, 1];
};

/** An X axis square to `normal`: `hint` made perpendicular, or another absolute axis where `hint` is along it. */
export function squareAxis(normal: Vec3, hint: Vec3 = [1, 0, 0]): Vec3 {
  const z = unitVector(normal);
  for (const candidate of [hint, [1, 0, 0], [0, 1, 0]] as Vec3[]) {
    const along = scaled(z, dot(candidate, z));
    const x: Vec3 = [candidate[0] - along[0], candidate[1] - along[1], candidate[2] - along[2]];
    if (Math.hypot(...x) > 1e-6 * Math.max(1, Math.hypot(...candidate))) return unitVector(x);
  }
  return [1, 0, 0];
}

/** The unit axes of the section, Z along its normal, and the point of its active plane. */
export function sectionFrame(section: Pick<ViewSection, "origin" | "normal" | "xAxis" | "offset">): { x: Vec3; y: Vec3; z: Vec3; at: Vec3 } {
  const z = unitVector(section.normal);
  const x = squareAxis(z, section.xAxis);
  const y = cross(z, x);
  const at: Vec3 = [section.origin[0] + z[0] * section.offset, section.origin[1] + z[1] * section.offset, section.origin[2] + z[2] * section.offset];
  return { x, y, z, at };
}

/** The half-spaces whose common part a section keeps: one, two or six. */
export function sectionPlanes(section: ViewSection): ClipPlane[] {
  const { x, y, z, at } = sectionFrame(section);
  const top = dot(z, at);
  const planes: ClipPlane[] = [{ normal: scaled(z, -1), constant: top }];
  if (section.type === "one") return planes;
  planes.push({ normal: z, constant: -(top - section.thickness) });
  if (section.type === "two") return planes;
  for (const [axis, size] of [[x, section.size[0]], [y, section.size[1]]] as [Vec3, number][]) {
    const middle = dot(axis, section.origin);
    planes.push({ normal: scaled(axis, -1), constant: middle + size / 2 }, { normal: axis, constant: -(middle - size / 2) });
  }
  return planes;
}

/** Whether two sections cut alike and show alike, whatever their names. */
export const sameSection = (a: ViewSection, b: ViewSection): boolean => JSON.stringify({ ...a, name: "" }) === JSON.stringify({ ...b, name: "" });

/**
 * The section curves: where the triangles `first` to `first + count` of the index cross each plane,
 * as segments of six numbers, kept to the part of the plane the other planes keep. `matrix`,
 * column-major, places the triangles.
 */
/** Whether every vertex of a mesh, placed by a column-major matrix, passes `inside`; an empty mesh is not. */
export function placedMeshWithin(positions: ArrayLike<number>, matrix: ArrayLike<number>, inside: (point: Vec3) => boolean): boolean {
  const m = matrix;
  for (let k = 0; k + 2 < positions.length; k += 3) {
    const [px, py, pz] = [positions[k]!, positions[k + 1]!, positions[k + 2]!];
    if (!inside([m[0]! * px + m[4]! * py + m[8]! * pz + m[12]!, m[1]! * px + m[5]! * py + m[9]! * pz + m[13]!, m[2]! * px + m[6]! * py + m[10]! * pz + m[14]!])) return false;
  }
  return positions.length >= 3;
}

export function sectionSegments(positions: ArrayLike<number>, indices: ArrayLike<number>, first: number, count: number, planes: readonly ClipPlane[], matrix?: ArrayLike<number>): number[] {
  const out: number[] = [];
  const m = matrix;
  const point = (index: number): Vec3 => {
    const [px, py, pz] = [positions[index * 3]!, positions[index * 3 + 1]!, positions[index * 3 + 2]!];
    if (!m) return [px, py, pz];
    return [m[0]! * px + m[4]! * py + m[8]! * pz + m[12]!, m[1]! * px + m[5]! * py + m[9]! * pz + m[13]!, m[2]! * px + m[6]! * py + m[10]! * pz + m[14]!];
  };
  const lerp = (a: Vec3, b: Vec3, t: number): Vec3 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
  for (let k = first; k + 2 < first + count; k += 3) {
    const corners = [point(indices[k]!), point(indices[k + 1]!), point(indices[k + 2]!)];
    planes.forEach((plane, which) => {
      const side = corners.map((corner) => dot(plane.normal, corner) + plane.constant);
      const ends: Vec3[] = [];
      for (let e = 0; e < 3; e++) {
        const [a, b] = [side[e]!, side[(e + 1) % 3]!];
        if ((a < 0 && b >= 0) || (a >= 0 && b < 0)) ends.push(lerp(corners[e]!, corners[(e + 1) % 3]!, a / (a - b)));
      }
      if (ends.length !== 2) return;
      let [t0, t1] = [0, 1];
      for (let other = 0; other < planes.length && t0 < t1; other++) {
        if (other === which) continue;
        const { normal, constant } = planes[other]!;
        const [d0, d1] = [dot(normal, ends[0]!) + constant, dot(normal, ends[1]!) + constant];
        if (d0 < 0 && d1 < 0) t0 = 1;
        else if (d0 < 0) t0 = Math.max(t0, d0 / (d0 - d1));
        else if (d1 < 0) t1 = Math.min(t1, d0 / (d0 - d1));
      }
      if (t1 - t0 <= 1e-9) return;
      out.push(...lerp(ends[0]!, ends[1]!, t0), ...lerp(ends[0]!, ends[1]!, t1));
    });
  }
  return out;
}

/**
 * Default section across the middle of the model box, normal to `normal` through its centre:
 * Two Parallel Planes start at the model's extents along it, Box spans the model on every side,
 * 1 mm beyond them: a plane lying on a face would fight it for depth.
 */
export function defaultSection(name: string, box: { min: Vec3; max: Vec3 } | null, normal: Vec3 = [0, 0, 1], xAxis: Vec3 = [1, 0, 0]): ViewSection {
  const [min, max] = box ? [box.min, box.max] : [[-50, -50, -50] as Vec3, [50, 50, 50] as Vec3];
  const centre: Vec3 = [(min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2];
  const z = unitVector(normal);
  const x = squareAxis(z, xAxis);
  const y = cross(z, x);
  const extent = (axis: Vec3) => {
    let half = 0;
    for (const corner of [0, 1, 2, 3, 4, 5, 6, 7]) {
      const p: Vec3 = [corner & 1 ? max[0] : min[0], corner & 2 ? max[1] : min[1], corner & 4 ? max[2] : min[2]];
      half = Math.max(half, Math.abs(dot(axis, [p[0] - centre[0], p[1] - centre[1], p[2] - centre[2]])));
    }
    return Math.max(round(half), 0.5);
  };
  return {
    name,
    type: "one",
    origin: centre.map(round) as Vec3,
    normal: z,
    xAxis: x,
    offset: 0,
    thickness: 2 * extent(z) + 2,
    size: [2 * extent(x) + 2, 2 * extent(y) + 2],
    cap: { show: true, colour: "body" },
    curves: { show: true, colour: [1, 0.55, 0.1], width: 2 },
    manipulator: true,
  };
}

const round = (value: number) => Math.round(value * 100) / 100 + 0;

/** The extremes of ids, by a loop: a facet body has more ids than a spread call takes as arguments. */
export function idBounds(ids: Iterable<number>): { low: number; high: number } {
  let [low, high] = [Infinity, -Infinity];
  for (const id of ids) [low, high] = [Math.min(low, id), Math.max(high, id)];
  return { low, high };
}

type BodyMesh = { positions: ArrayLike<number>; indices: ArrayLike<number>; faceRanges: ArrayLike<number>; bodyRanges: ArrayLike<number> };

/**
 * The triangles of each closed body of a mesh, in the index: a body whose triangle edges are all
 * shared by an even number of its triangles, positions matched to 1e-5, encloses a volume; a sheet
 * has free edges. A thousandth of odd edges is let through for slivers of the tessellation.
 */
export function closedBodyRanges(mesh: BodyMesh): { first: number; count: number }[] {
  const faces = new Map<number, [number, number]>();
  for (let k = 0; k + 2 < mesh.faceRanges.length; k += 3) faces.set(mesh.faceRanges[k]!, [mesh.faceRanges[k + 1]!, mesh.faceRanges[k + 2]!]);
  const bodies: [number, number][] = [];
  if (mesh.bodyRanges.length >= 4) for (let b = 0; b + 3 < mesh.bodyRanges.length; b += 4) bodies.push([mesh.bodyRanges[b]!, mesh.bodyRanges[b + 1]!]);
  else bodies.push([idBounds(faces.keys()).low, faces.size]);
  const closed: { first: number; count: number }[] = [];
  for (const [firstFace, faceCount] of bodies) {
    let [low, high] = [Infinity, 0];
    for (let id = firstFace; id < firstFace + faceCount; id++) {
      const range = faces.get(id);
      if (!range) continue;
      low = Math.min(low, range[0]);
      high = Math.max(high, range[0] + range[1]);
    }
    if (!(high > low)) continue;
    const ids = new Map<string, number>();
    const idOf = (index: number) => {
      const key = `${Math.round(mesh.positions[index * 3]! * 1e5)},${Math.round(mesh.positions[index * 3 + 1]! * 1e5)},${Math.round(mesh.positions[index * 3 + 2]! * 1e5)}`;
      let found = ids.get(key);
      if (found === undefined) ids.set(key, (found = ids.size));
      return found;
    };
    const edges = new Map<number, number>();
    for (let t = low; t + 2 < high; t += 3) {
      const corners = [idOf(mesh.indices[t]!), idOf(mesh.indices[t + 1]!), idOf(mesh.indices[t + 2]!)];
      for (let e = 0; e < 3; e++) {
        const [a, b] = [corners[e]!, corners[(e + 1) % 3]!];
        if (a === b) continue;
        const key = Math.min(a, b) * 4194304 + Math.max(a, b);
        edges.set(key, (edges.get(key) ?? 0) + 1);
      }
    }
    let odd = 0;
    for (const count of edges.values()) if (count % 2 === 1) odd++;
    if (edges.size > 0 && odd <= edges.size / 1000) closed.push({ first: low, count: high - low });
  }
  return closed;
}
