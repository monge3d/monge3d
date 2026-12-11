// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import type { DrawingCurve, DrawingViewFrame, Vec2, ViewSide } from "../engine/types";
import { shifted, unshifted } from "./breaks/break";

/** A point of a projected view a section line or a detail boundary snaps to, as Inferred Point: an arc centre, the middle or an end of a line. */
export interface CutSnap {
  kind: "center" | "mid" | "end";
  at: Vec2;
}

const distance = (a: Vec2, b: Vec2): number => Math.hypot(a[0] - b[0], a[1] - b[1]);

/** The snap points of a curve, centres first. */
export function cutSnaps(curve: DrawingCurve): CutSnap[] {
  if (curve.type === "circle" || curve.type === "ellipse") return [{ kind: "center", at: curve.center }];
  const ends: CutSnap[] = [
    { kind: "end", at: curve.start },
    { kind: "end", at: curve.end },
  ];
  if (curve.type === "line") return [{ kind: "mid", at: [(curve.start[0] + curve.end[0]) / 2, (curve.start[1] + curve.end[1]) / 2] }, ...ends];
  return ends;
}

/** The snap point nearest `at` within `radius`, in sheet millimetres; null when none. */
export function snapCutPoint(curves: readonly DrawingCurve[], at: Vec2, radius: number): CutSnap | null {
  let best: { snap: CutSnap; gap: number } | null = null;
  for (const curve of curves) {
    for (const snap of cutSnaps(curve)) {
      const gap = distance(snap.at, at);
      if (gap <= radius && (!best || gap < best.gap - 1e-9)) best = { snap, gap };
    }
  }
  return best?.snap ?? null;
}

/** A point of the sheet in millimetres of a view at full scale, as the engine stores section lines and detail centres. */
export function toView(frame: Pick<DrawingViewFrame, "origin" | "scale" | "breaks">, at: Vec2): Vec2 {
  const p = unshifted(frame.breaks ?? [], frame.scale, [(at[0] - frame.origin[0]) / frame.scale, (at[1] - frame.origin[1]) / frame.scale]);
  return [round(p[0]), round(p[1])];
}

export function toSheet(frame: Pick<DrawingViewFrame, "origin" | "scale" | "breaks">, at: Vec2): Vec2 {
  const p = shifted(frame.breaks ?? [], frame.scale, at);
  return [frame.origin[0] + frame.scale * p[0], frame.origin[1] + frame.scale * p[1]];
}

const round = (value: number): number => Math.round(value * 1e4) / 1e4;

/**
 * The section line as the engine draws it, in sheet millimetres: through each cut point, the line
 * vertical for a view placed right or left of the parent, horizontal above or below, the bends
 * halfway between two points, reaching `overhang` past `bounds`.
 */
export function sectionPolyline(points: readonly Vec2[], side: ViewSide, bounds: { min: Vec2; max: Vec2 }, overhang: number): Vec2[] {
  const vertical = side === "right" || side === "left";
  // Each point as [along the line, across it].
  const local = points.map(([x, y]): Vec2 => (vertical ? [y, x] : [x, y])).sort((a, b) => a[0] - b[0]);
  const first = local[0];
  const last = local[local.length - 1];
  if (!first || !last) return [];
  const at = (t: number, s: number): Vec2 => (vertical ? [s, t] : [t, s]);
  const [low, high] = vertical ? [bounds.min[1], bounds.max[1]] : [bounds.min[0], bounds.max[0]];
  const out: Vec2[] = [at(Math.min(low, first[0]) - overhang, first[1])];
  local.forEach((point, k) => {
    const next = local[k + 1];
    if (!next || Math.abs(next[1] - point[1]) < 1e-9) return;
    const bend = (point[0] + next[0]) / 2;
    out.push(at(bend, point[1]), at(bend, next[1]));
  });
  out.push(at(Math.max(high, last[0]) + overhang, last[1]));
  return out;
}

/** A simple or stepped section line along the unit `along` (an inclined hinge), as `sectionPolyline` draws one along an axis. */
export function inclinedPolyline(points: readonly Vec2[], along: Vec2, bounds: { min: Vec2; max: Vec2 }, overhang: number): Vec2[] {
  const across: Vec2 = [-along[1], along[0]];
  const dot = (p: Vec2, v: Vec2): number => p[0] * v[0] + p[1] * v[1];
  const local = points.map((p): Vec2 => [dot(p, along), dot(p, across)]).sort((a, b) => a[0] - b[0]);
  const first = local[0];
  const last = local[local.length - 1];
  if (!first || !last) return [];
  const corners: Vec2[] = [bounds.min, bounds.max, [bounds.min[0], bounds.max[1]], [bounds.max[0], bounds.min[1]]];
  const low = Math.min(...corners.map((c) => dot(c, along)));
  const high = Math.max(...corners.map((c) => dot(c, along)));
  const at = (t: number, w: number): Vec2 => [along[0] * t + across[0] * w, along[1] * t + across[1] * w];
  const out: Vec2[] = [at(Math.min(low, first[0]) - overhang, first[1])];
  local.forEach((point, k) => {
    const next = local[k + 1];
    if (!next || Math.abs(next[1] - point[1]) < 1e-9) return;
    const bend = (point[0] + next[0]) / 2;
    out.push(at(bend, point[1]), at(bend, next[1]));
  });
  out.push(at(Math.max(high, last[0]) + overhang, last[1]));
  return out;
}

/**
 * The section line of a half or revolved section as the engine draws it, in sheet millimetres.
 * Half: from outside along the cut to the bend, then out across towards the arrow (`look` points the
 * way of sight). Revolved: the first leg along the line on the side away from the second, the
 * rotation point, the second leg towards its point.
 */
export function bentPolyline(method: "half" | "revolved", points: readonly Vec2[], side: ViewSide, look: Vec2, half: "low" | "high", bounds: { min: Vec2; max: Vec2 }, overhang: number): Vec2[] {
  const along: Vec2 = side === "right" || side === "left" ? [0, 1] : [1, 0];
  const first = points[0];
  if (!first) return [];
  const dot = (a: Vec2, b: Vec2): number => a[0] * b[0] + a[1] * b[1];
  const corners: Vec2[] = [bounds.min, bounds.max, [bounds.min[0], bounds.max[1]], [bounds.max[0], bounds.min[1]]];
  const span = (direction: Vec2): [number, number] => [Math.min(...corners.map((c) => dot(c, direction))), Math.max(...corners.map((c) => dot(c, direction)))];
  if (method === "half") {
    const bend = dot(points[1] ?? first, along);
    const s = dot(first, look);
    const at = (t: number, w: number): Vec2 => [along[0] * t + look[0] * w, along[1] * t + look[1] * w];
    const [from, to] = span(along);
    const near = Math.min(span(look)[0], s);
    return [at(half === "high" ? Math.max(to, dot(first, along)) + overhang : Math.min(from, dot(first, along)) - overhang, s), at(bend, s), at(bend, near - overhang)];
  }
  const second = points[1];
  if (!second) return [];
  const length = Math.hypot(second[0] - first[0], second[1] - first[1]);
  if (length < 1e-9) return [];
  const d2: Vec2 = [(second[0] - first[0]) / length, (second[1] - first[1]) / length];
  const d1: Vec2 = dot(d2, along) > 1e-12 ? [-along[0], -along[1]] : along;
  const exit = (d: Vec2): number => {
    let reach = Infinity;
    for (const axis of [0, 1] as const) {
      if (Math.abs(d[axis]) > 1e-12) reach = Math.min(reach, ((d[axis] > 0 ? Math.max(bounds.max[axis], first[axis]) : Math.min(bounds.min[axis], first[axis])) - first[axis]) / d[axis]);
    }
    return Math.max(0, reach) + overhang;
  };
  const e1 = exit(d1);
  const e2 = exit(d2);
  return [[first[0] + d1[0] * e1, first[1] + d1[1] * e1], first, [first[0] + d2[0] * e2, first[1] + d2[1] * e2]];
}

/** The way a section placed on `side` of its parent is seen, on the sheet: towards the view in first angle, away from it in third, turned by Reverse Cut Direction. */
export function sightOf(side: ViewSide, firstAngle: boolean, reversed: boolean): Vec2 {
  const toward: Vec2 = side === "right" ? [1, 0] : side === "left" ? [-1, 0] : side === "above" ? [0, 1] : [0, -1];
  return firstAngle !== reversed ? toward : [-toward[0], -toward[1]];
}

/** How far past the start of the section line the handle of its arrows stands, in sheet millimetres. */
export const ARROW_HANDLE_REACH = 6;

/** The handle of the arrows of a section line: past its first point, along the way it is seen. */
export function arrowHandle(line: readonly Vec2[], sight: Vec2): Vec2 | null {
  const first = line[0];
  return first ? [first[0] + sight[0] * ARROW_HANDLE_REACH, first[1] + sight[1] * ARROW_HANDLE_REACH] : null;
}

/** Reverse Cut Direction once the arrows are dragged to `at`: turned over when dragged across the line, against the way it is seen. */
export function reversedByArrows(line: readonly Vec2[], sight: Vec2, reversed: boolean, at: Vec2): boolean {
  const first = line[0];
  if (!first) return reversed;
  return (at[0] - first[0]) * sight[0] + (at[1] - first[1]) * sight[1] < 0 ? !reversed : reversed;
}

/** The index of the handle within `radius` of `at`, the nearest. */
export function handleAt(handles: readonly Vec2[], at: Vec2, radius: number): number | null {
  let best: number | null = null;
  let nearest = radius;
  handles.forEach((handle, index) => {
    const distance = Math.hypot(handle[0] - at[0], handle[1] - at[1]);
    if (distance <= nearest) {
      best = index;
      nearest = distance;
    }
  });
  return best;
}

/** The cut points with one segment taken away: the last one stays, a section line has at least one. */
export const segmentRemoved = (points: readonly Vec2[], index: number): Vec2[] => (points.length > 1 ? points.filter((_, at) => at !== index) : [...points]);

/** The method a simple or stepped line is once its segments change: one point is Simple, more are Stepped. */
export const steppedMethod = (points: readonly Vec2[]): "simple" | "stepped" => (points.length > 1 ? "stepped" : "simple");

/** The ISO 5455 scale one step larger than `scale`, as the engine gives a detail view by default: 1:2 -> 1:1 -> 2:1 -> 5:1. */
export function enlargedScale(scale: number): number {
  for (let power = -4; power <= 4; power++) {
    for (const step of [1, 2, 5]) {
      const candidate = step * 10 ** power;
      if (candidate > scale * (1 + 1e-9)) return Number(candidate.toPrecision(6));
    }
  }
  return 1e4;
}

/** Whether a point of the sheet falls within the bounds of a view, give or take `gap`. */
export function within(bounds: { min: Vec2; max: Vec2 }, at: Vec2, gap: number): boolean {
  return at[0] >= bounds.min[0] - gap && at[0] <= bounds.max[0] + gap && at[1] >= bounds.min[1] - gap && at[1] <= bounds.max[1] + gap;
}
