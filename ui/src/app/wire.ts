// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Place } from "../commands/model";
import type { Frame, Vec2, Vec3, Wireframe, WireframeCurve, WireframeEdge, WireframeMesh } from "../engine/types";

// Curves in space in the graphics window. Their edges are designated like the edges of a body,
// by picks of kind "edge": the engine numbers them from `firstEdge`, far above what a pick can
// carry, so each takes the id below plus its rank.

/** Picks of kind "edge" from this id on are edges of curves in space. */
export const WIRE_EDGE = 1_000_000;

export interface WireEdge {
  curve: WireframeCurve;
  edge: WireframeEdge;
}

export const wireEdgePick = (wire: Wireframe, edge: WireframeEdge): number => WIRE_EDGE + (edge.id - wire.firstEdge);

export function wireEdgeOf(wire: Wireframe | null | undefined, pick: number): WireEdge | undefined {
  if (!wire || pick < WIRE_EDGE) return undefined;
  const id = pick - WIRE_EDGE + wire.firstEdge;
  for (const curve of wire.curves) {
    const edge = curve.edges.find((candidate) => candidate.id === id);
    if (edge) return { curve, edge };
  }
  return undefined;
}

export function wireEdgeNamed(wire: Wireframe | null | undefined, curve: number, name: string): WireEdge | undefined {
  const found = wire?.curves.find((candidate) => candidate.feature === curve);
  const edge = found?.edges.find((candidate) => candidate.name === name);
  return found && edge ? { curve: found, edge } : undefined;
}

const distance = (a: Vec3, b: Vec3): number => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const TOUCHING = 1e-5;

/** The direction of an edge at one of its ends, not oriented: exact for lines and circles, read on the polyline otherwise. */
function tangentAt(wire: Wireframe, edge: WireframeEdge, end: "start" | "end"): Vec3 | null {
  const at = edge[end];
  if (edge.kind === "line") return [edge.end[0] - edge.start[0], edge.end[1] - edge.start[1], edge.end[2] - edge.start[2]];
  if (edge.kind === "circle" && edge.center && edge.axis) {
    const r: Vec3 = [at[0] - edge.center[0], at[1] - edge.center[1], at[2] - edge.center[2]];
    const k = edge.axis;
    return [k[1] * r[2] - k[2] * r[1], k[2] * r[0] - k[0] * r[2], k[0] * r[1] - k[1] * r[0]];
  }
  const positions = (wire as Partial<WireframeMesh>).positions;
  if (!positions || edge.first === undefined || edge.count === undefined || edge.count < 2) return null;
  const k = (end === "start" ? edge.first : edge.first + edge.count - 2) * 3;
  return [positions[k + 3]! - positions[k]!, positions[k + 4]! - positions[k + 1]!, positions[k + 5]! - positions[k + 2]!];
}

function parallel(u: Vec3 | null, v: Vec3 | null, tolerance: number): boolean {
  if (!u || !v) return false;
  const cross = Math.hypot(u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]);
  const scale = Math.hypot(...u) * Math.hypot(...v);
  return scale > 0 && cross / scale < tolerance;
}

/**
 * The edges of curves in space that continue an edge from end to end, whatever feature made each:
 * Connected Curves, and with `tangent` its Tangent Curves, which stop at a corner.
 */
export function wireChain(wire: Wireframe, start: WireEdge, tangent: boolean): WireEdge[] {
  const all = wire.curves.flatMap((curve) => curve.edges.map((edge): WireEdge => ({ curve, edge })));
  const chain = new Set<WireEdge>([all.find((candidate) => candidate.edge.id === start.edge.id) ?? start]);
  const queue = [...chain];
  // A polyline tangent is only as good as the tessellation; exact ones are compared closely.
  const tolerance = (a: WireframeEdge, b: WireframeEdge) => (a.kind === "other" || b.kind === "other" ? 0.05 : 1e-4);
  while (queue.length > 0) {
    const current = queue.pop()!;
    for (const other of all) {
      if (chain.has(other)) continue;
      const joined = (["start", "end"] as const).some((a) =>
        (["start", "end"] as const).some((b) => distance(current.edge[a], other.edge[b]) < TOUCHING && (!tangent || parallel(tangentAt(wire, current.edge, a), tangentAt(wire, other.edge, b), tolerance(current.edge, other.edge)))),
      );
      if (!joined) continue;
      chain.add(other);
      queue.push(other);
    }
  }
  return all.filter((candidate) => chain.has(candidate));
}

/** Which of the places offered is nearest to the cursor on screen. */
export function nearestPlace(places: { place: Place; at: Vec2 }[], cursor: Vec2): Place | undefined {
  let best: Place | undefined;
  let least = Infinity;
  for (const { place, at } of places) {
    const d = Math.hypot(at[0] - cursor[0], at[1] - cursor[1]);
    if (d < least) [best, least] = [place, d];
  }
  return best;
}

/** The middle of a polyline, half-way along its length. */
export function middleOf(positions: Float32Array): Vec3 {
  const at = (k: number): Vec3 => [positions[k * 3]!, positions[k * 3 + 1]!, positions[k * 3 + 2]!];
  const count = positions.length / 3;
  let total = 0;
  for (let k = 0; k + 1 < count; k++) total += distance(at(k), at(k + 1));
  let run = 0;
  for (let k = 0; k + 1 < count; k++) {
    const step = distance(at(k), at(k + 1));
    if (run + step >= total / 2 && step > 0) {
      const t = (total / 2 - run) / step;
      const [a, b] = [at(k), at(k + 1)];
      return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
    }
    run += step;
  }
  return count > 0 ? at(0) : [0, 0, 0];
}

/** Whether a frame is the absolute coordinate system. */
export function isAbsolute(frame: { origin: Vec3; x: Vec3; y: Vec3 } | null | undefined): boolean {
  if (!frame) return true;
  const near = (a: Vec3, b: Vec3) => distance(a, b) < 1e-9;
  return near(frame.origin, [0, 0, 0]) && near(frame.x, [1, 0, 0]) && near(frame.y, [0, 1, 0]);
}

/**
 * What a previewed feature adds to the points, curves and datums of the part: the entries of the
 * feature edited, or of features the part does not have yet.
 */
export function previewedEntries(preview: WireframeMesh, current: Wireframe | null, editing: number | null): WireframeMesh {
  const known = new Set<number>();
  if (current) for (const list of [current.points, current.curves, current.planes, current.axes, current.systems]) for (const entry of list) known.add(entry.feature);
  const fresh = <T extends { feature: number }>(list: T[]): T[] => list.filter((entry) => (editing !== null ? entry.feature === editing : !known.has(entry.feature)));
  return { ...preview, points: fresh(preview.points), curves: fresh(preview.curves), planes: fresh(preview.planes), axes: fresh(preview.axes), systems: fresh(preview.systems) };
}

/** A frame moved along its own axes, then turned about its X, its Y and its Z axis as they were. */
export function movedFrame(frame: Frame, translation: Vec3, rotation: Vec3): Frame {
  const axes: Vec3[] = [frame.x, frame.y, frame.normal];
  const origin = frame.origin.map((value, k) => value + translation[0] * frame.x[k]! + translation[1] * frame.y[k]! + translation[2] * frame.normal[k]!) as Vec3;
  let turned = axes;
  rotation.forEach((degrees, index) => {
    const angle = (degrees * Math.PI) / 180;
    const k = axes[index]!;
    const [c, s] = [Math.cos(angle), Math.sin(angle)];
    turned = turned.map((v): Vec3 => {
      const dot = k[0] * v[0] + k[1] * v[1] + k[2] * v[2];
      const cross: Vec3 = [k[1] * v[2] - k[2] * v[1], k[2] * v[0] - k[0] * v[2], k[0] * v[1] - k[1] * v[0]];
      return [0, 1, 2].map((a) => v[a]! * c + cross[a]! * s + k[a]! * dot * (1 - c)) as Vec3;
    });
  });
  return { origin, x: turned[0]!, y: turned[1]!, normal: turned[2]! };
}

/** Nearer to the press than this, the cursor points at no entry. */
const RADIAL_DEAD_PX = 22;

/** The entry a movement points at: 0 at the top, then clockwise by eighths of a turn. */
export function radialSector(dx: number, dy: number): number | null {
  if (Math.hypot(dx, dy) < RADIAL_DEAD_PX) return null;
  return ((Math.round(Math.atan2(dx, -dy) / (Math.PI / 4)) % 8) + 8) % 8;
}
