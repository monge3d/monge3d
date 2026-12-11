// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Frame, Vec3, WcsPlacement } from "../engine/types";
import { movedFrame } from "./wire";

export type AxisIndex = 0 | 1 | 2;

export const ABSOLUTE_FRAME: Frame = { origin: [0, 0, 0], x: [1, 0, 0], y: [0, 1, 0], normal: [0, 0, 1] };

export const axisOf = (frame: Frame, axis: AxisIndex): Vec3 => (axis === 0 ? frame.x : axis === 1 ? frame.y : frame.normal);

const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (v: Vec3): Vec3 | null => {
  const length = Math.hypot(...v);
  return length < 1e-12 ? null : [v[0] / length, v[1] / length, v[2] / length];
};

/** The frame turned about one of its own axes through its origin, counter-clockwise seen from the head of the axis. */
export function rotatedFrame(frame: Frame, axis: AxisIndex, degrees: number): Frame {
  const rotation: Vec3 = [0, 0, 0];
  rotation[axis] = degrees;
  return movedFrame(frame, [0, 0, 0], rotation);
}

/** The frame with the same axes at another origin. */
export const frameAt = (frame: Frame, origin: Vec3): Frame => ({ ...frame, origin: [...origin] });

/** The frame with the axis `axis` exactly `first` and the next one as near `second` as is square to it; the third follows. */
function squaredFrame(frame: Frame, axis: AxisIndex, first: Vec3, second: Vec3): Frame | null {
  const a = unit(first);
  if (!a) return null;
  const side = unit([0, 1, 2].map((k) => second[k]! - dot(second, a) * a[k]!) as Vec3);
  if (!side) return null;
  const axes: [Vec3, Vec3, Vec3] = [frame.x, frame.y, frame.normal];
  axes[axis] = a;
  axes[(axis + 1) % 3] = side;
  axes[(axis + 2) % 3] = cross(a, side);
  return { origin: frame.origin, x: axes[0], y: axes[1], normal: axes[2] };
}

/** The frame with its axes unit, square to each other and right-handed again, X kept as it is. */
export const squaredAxes = (frame: Frame): Frame => squaredFrame(frame, 0, frame.x, frame.y) ?? frame;

/**
 * The frame turned the least that puts one of its axes along `direction`; a direction opposite the
 * axis is reached by half a turn about the next axis. `null` for a null direction.
 */
export function alignedFrame(frame: Frame, axis: AxisIndex, direction: Vec3): Frame | null {
  const to = unit(direction);
  const from = unit(axisOf(frame, axis));
  if (!to || !from) return null;
  const turn = cross(from, to);
  const sine = Math.hypot(...turn);
  const cosine = dot(from, to);
  if (sine < 1e-9) return cosine > 0 ? frame : rotatedFrame(frame, ((axis + 1) % 3) as AxisIndex, 180);
  const k = [turn[0] / sine, turn[1] / sine, turn[2] / sine] as Vec3;
  const angle = Math.atan2(sine, cosine);
  const [c, s] = [Math.cos(angle), Math.sin(angle)];
  const turned = (v: Vec3): Vec3 => {
    const along = dot(k, v);
    const side = cross(k, v);
    return [0, 1, 2].map((a) => v[a]! * c + side[a]! * s + k[a]! * along * (1 - c)) as Vec3;
  };
  // The aligned axis is `to` itself, so that a direction on a base axis stays exact; the others are squared to it.
  const next = turned(axisOf(frame, ((axis + 1) % 3) as AxisIndex));
  return squaredFrame(frame, axis, to, next);
}

/** One axis reversed by half a turn about the axis before it, which keeps the frame right-handed. */
export const reversedFrame = (frame: Frame, axis: AxisIndex): Frame => rotatedFrame(frame, ((axis + 2) % 3) as AxisIndex, 180);

/** What `wcs.set` places the WCS at for a frame known in numbers. */
export const framePlacement = (frame: Frame): WcsPlacement => ({ origin: [...frame.origin], xAxis: [...frame.x], yAxis: [...frame.y] });
