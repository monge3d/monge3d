// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Vec2, Vec3 } from "../engine/types";

const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
// `0 - a` rather than `-a`: no -0 comes out of a zero.
const negated = (a: Vec3): Vec3 => [0 - a[0], 0 - a[1], 0 - a[2]];

// Closer to edge-on than this, the cosine between the plane's normal and the sight line, a PMI is hidden.
const EDGE_ON = 0.1;

/** Whether a plane of this normal is seen edge-on from a view whose direction towards the viewer is `toward`. */
export const edgeOn = (normal: Vec3, toward: Vec3): boolean => Math.abs(dot(normal, toward)) < EDGE_ON * Math.hypot(...normal) * Math.hypot(...toward);

/**
 * The axes a text is drawn with so that it reads from the view: seen from behind its plane it is
 * turned about its own upright axis instead of mirrored, and upside down it is turned half a turn,
 * an upright text reading from bottom to top as on a drawing.
 */
export function readableAxes(x: Vec3, y: Vec3, right: Vec3, up: Vec3, toward: Vec3): { x: Vec3; y: Vec3 } {
  let [u, v] = [x, y];
  if (dot(cross(u, v), toward) < 0) u = negated(u);
  const across = dot(u, right);
  if (across < -0.2 || (Math.abs(across) <= 0.2 && dot(u, up) < 0)) [u, v] = [negated(u), negated(v)];
  return { x: u, y: v };
}

function segmentDistance(p: Vec2, a: Vec2, b: Vec2): number {
  const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
  const length = dx * dx + dy * dy;
  const t = length > 0 ? Math.min(1, Math.max(0, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / length)) : 0;
  return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy);
}

function inConvex(p: Vec2, corners: readonly Vec2[]): boolean {
  let sign = 0;
  for (let k = 0; k < corners.length; k++) {
    const [a, b] = [corners[k]!, corners[(k + 1) % corners.length]!];
    const side = (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]);
    if (side === 0) continue;
    if (sign !== 0 && Math.sign(side) !== sign) return false;
    sign = Math.sign(side);
  }
  return sign !== 0;
}

/** Whether a point of the screen is on a PMI drawn there: within `near` pixels of a line, or inside an arrowhead or the box of a text. */
export function hitsPmi(p: Vec2, shape: { lines: readonly Vec2[]; triangles: readonly Vec2[]; quads: readonly (readonly Vec2[])[] }, near = 5): boolean {
  for (let k = 0; k + 1 < shape.lines.length; k += 2) if (segmentDistance(p, shape.lines[k]!, shape.lines[k + 1]!) <= near) return true;
  for (let k = 0; k + 2 < shape.triangles.length; k += 3) if (inConvex(p, shape.triangles.slice(k, k + 3))) return true;
  return shape.quads.some((quad) => inConvex(p, quad));
}
