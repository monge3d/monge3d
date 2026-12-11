// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import type { DrawingViewFrame, FrameBreak, Vec2, ViewBreak } from "../../engine/types";

/**
 * Where the breaks of a view put a point of the view at full scale, as the engine's `Frame::shifted`:
 * past a break it moves back by the span taken away less the gap, inside one to the nearer side of the
 * gap; within `TINY` of a break line, a point is on its side.
 */
const TINY = 1e-9;

export function shifted(breaks: readonly FrameBreak[], scale: number, point: Vec2): Vec2 {
  const out: Vec2 = [point[0], point[1]];
  for (const axis of [0, 1] as const) {
    let offset = 0;
    let placed = false;
    for (const one of breaks) {
      if (one.axis !== axis) continue;
      const gap = one.gap / scale;
      if (point[axis] >= one.to - TINY) offset += one.to - one.from - gap;
      else if (point[axis] > one.from + TINY) {
        out[axis] = one.from - offset + (point[axis] - one.from < one.to - point[axis] ? 0 : gap);
        placed = true;
        break;
      } else break;
    }
    if (!placed) out[axis] = point[axis] - offset;
  }
  return out;
}

/** Back from where the breaks put a point; a point in a gap goes to the nearer end of its break. */
export function unshifted(breaks: readonly FrameBreak[], scale: number, point: Vec2): Vec2 {
  const out: Vec2 = [point[0], point[1]];
  for (const axis of [0, 1] as const) {
    let offset = 0;
    let placed = false;
    for (const one of breaks) {
      if (one.axis !== axis) continue;
      const gap = one.gap / scale;
      const start = one.from - offset;
      if (point[axis] <= start) break;
      if (point[axis] < start + gap) {
        out[axis] = point[axis] - start < start + gap - point[axis] ? one.from : one.to;
        placed = true;
        break;
      }
      offset += one.to - one.from - gap;
    }
    if (!placed) out[axis] = point[axis] + offset;
  }
  return out;
}

const round = (value: number): number => Math.round(value * 1e4) / 1e4;

/** A point of the sheet in millimetres of a view at full scale, its breaks undone. */
export function sheetToView(frame: Pick<DrawingViewFrame, "origin" | "scale" | "breaks">, at: Vec2): Vec2 {
  const p = unshifted(frame.breaks ?? [], frame.scale, [(at[0] - frame.origin[0]) / frame.scale, (at[1] - frame.origin[1]) / frame.scale]);
  return [round(p[0]), round(p[1])];
}

/** A point of a view at full scale on the sheet, where its breaks draw it. */
export function viewToSheet(frame: Pick<DrawingViewFrame, "origin" | "scale" | "breaks">, at: Vec2): Vec2 {
  const p = shifted(frame.breaks ?? [], frame.scale, at);
  return [frame.origin[0] + frame.scale * p[0], frame.origin[1] + frame.scale * p[1]];
}

/** First break: horizontal when the view is wider than high. */
export function defaultDirection(bounds: { min: Vec2; max: Vec2 }): ViewBreak["direction"] {
  return bounds.max[0] - bounds.min[0] >= bounds.max[1] - bounds.min[1] ? "horizontal" : "vertical";
}

/** The span two points of the view at full scale give a break of a direction, from below to above. */
export function spanOf(direction: ViewBreak["direction"], a: Vec2, b: Vec2): { from: number; to: number } {
  const axis = direction === "horizontal" ? 0 : 1;
  return { from: round(Math.min(a[axis], b[axis])), to: round(Math.max(a[axis], b[axis])) };
}

/** The closed boundary of a break-out as the engine samples it: its corners, or a closed Catmull-Rom spline through them, 12 points a span. */
export function boundaryPoints(corners: readonly Vec2[], spline: boolean): Vec2[] {
  if (!spline || corners.length < 3) return corners.map((p): Vec2 => [p[0], p[1]]);
  const n = corners.length;
  const out: Vec2[] = [];
  for (let k = 0; k < n; k++) {
    const p0 = corners[(k + n - 1) % n]!;
    const p1 = corners[k]!;
    const p2 = corners[(k + 1) % n]!;
    const p3 = corners[(k + 2) % n]!;
    for (let s = 0; s < 12; s++) {
      const t = s / 12;
      const t2 = t * t;
      const t3 = t2 * t;
      const at = (i: 0 | 1) => 0.5 * (2 * p1[i] + (-p0[i] + p2[i]) * t + (2 * p0[i] - 5 * p1[i] + 4 * p2[i] - p3[i]) * t2 + (-p0[i] + 3 * p1[i] - 3 * p2[i] + p3[i]) * t3);
      out.push([at(0), at(1)]);
    }
  }
  return out;
}

/** Whether a click closes the boundary: on its first point, within `radius`, once it has three. */
export function closesBoundary(points: readonly Vec2[], at: Vec2, radius: number): boolean {
  const first = points[0];
  return points.length >= 3 && first !== undefined && Math.hypot(at[0] - first[0], at[1] - first[1]) <= radius;
}

/** The breaks of a view with one more, sorted as the engine stores them. */
export function withBreak(breaks: readonly ViewBreak[], added: ViewBreak): ViewBreak[] {
  return [...breaks, added].sort((a, b) => (a.direction === b.direction ? a.from - b.from : a.direction < b.direction ? -1 : 1));
}
