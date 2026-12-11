// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import type { SketchEntity, Vec2 } from "../engine/types";
import { cross, curveOf, distance, pointAt, tangentAt, unit } from "./geometry";
import { coincidentWith, drawnEntities, type SketchData } from "./model";

/** The Curve Rule of a sketch step: what one pick on a curve collects. */
export type SketchCurveRule = "infer" | "single" | "connected" | "tangent" | "feature";

export const SKETCH_CURVE_RULES: [SketchCurveRule, string][] = [
  ["infer", "Inferred Curve"],
  ["single", "Single Curve"],
  ["connected", "Connected Curves"],
  ["tangent", "Tangent Curves"],
  ["feature", "Feature Curves"],
];

/** Sine of the largest angle between two tangents still taken as one direction (G1). */
const TANGENT_SINE = 1e-4;

interface End {
  curve: SketchEntity;
  point: number;
  at: Vec2;
}

function endsOf(data: SketchData): End[] {
  return drawnEntities(data)
    .filter((entity) => entity.type === "line" || entity.type === "arc")
    .flatMap((curve) => [curve.p1!, curve.p2!].map((point) => ({ curve, point, at: pointAt(data.entities, point) })));
}

/** Ends within a millionth of the sketch's extent count as joined, as `closedRegions` takes them. */
function joinTolerance(ends: End[]): number {
  if (ends.length === 0) return 1e-9;
  const xs = ends.map((end) => end.at[0]);
  const ys = ends.map((end) => end.at[1]);
  return Math.max(1e-9, Math.hypot(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)) * 1e-6);
}

function tangentThere(data: SketchData, end: End): Vec2 | null {
  const curve = curveOf(data.entities, end.curve);
  return curve ? unit(tangentAt(curve, end.at)) : null;
}

/**
 * The curves a pick on `start` collects under a rule. Connected Curves follows ends shared with
 * exactly one other curve (by the same point, a coincident relation or the same place) and stops
 * at a branch, where the way on is not one curve; Tangent Curves also stops where the next curve
 * leaves at an angle. A circle has no end and stays alone. Feature Curves is every curve drawn.
 */
export function curveChain(data: SketchData, start: number, rule: Exclude<SketchCurveRule, "infer">): number[] {
  const first = data.entities.find((entity) => entity.id === start);
  if (!first || first.type === "point") return [];
  if (rule === "single") return [start];
  if (rule === "feature") return drawnEntities(data).filter((entity) => entity.type !== "point").map((entity) => entity.id);
  const ends = endsOf(data);
  const tolerance = joinTolerance(ends);
  const joined = (a: End, b: End) => a.point === b.point || coincidentWith(data, a.point).has(b.point) || distance(a.at, b.at) <= tolerance;
  const chain = new Set<number>([start]);
  const queue = [first];
  while (queue.length > 0) {
    const current = queue.pop()!;
    for (const end of ends.filter((candidate) => candidate.curve.id === current.id)) {
      const others = ends.filter((other) => other.curve.id !== current.id && joined(end, other));
      if (others.length !== 1) continue;
      const next = others[0]!;
      if (chain.has(next.curve.id)) continue;
      if (rule === "tangent") {
        const [u, v] = [tangentThere(data, end), tangentThere(data, next)];
        if (!u || !v || Math.abs(cross(u, v)) > TANGENT_SINE) continue;
      }
      chain.add(next.curve.id);
      queue.push(next.curve);
    }
  }
  return data.entities.filter((entity) => chain.has(entity.id)).map((entity) => entity.id);
}
