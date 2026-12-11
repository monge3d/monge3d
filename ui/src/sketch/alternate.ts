// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Vec2 } from "../engine/types";
import { add, distance, dot, radiusOf, scale, sub, unit } from "./geometry";
import { pointsOf, type Constraint, type Draft } from "./model";

/** The relations Alternate Solution knows a second solution of. */
export const ALTERNATES: ReadonlySet<string> = new Set(["angle", "tangent", "pointLineDistance"]);

function reflectAcross(draft: Draft, line: number, moved: number): void {
  const axis = draft.entity(line)!;
  const a = draft.at(axis.p1);
  const d = unit(sub(draft.at(axis.p2), a));
  const entity = draft.entity(moved)!;
  for (const point of entity.type === "point" ? [entity.id] : pointsOf(entity)) {
    const p = draft.at(point);
    const foot = add(a, scale(d, dot(sub(p, a), d)));
    draft.movePoint(point, sub(scale(foot, 2), p));
  }
}

/**
 * Alternate Solution: puts the geometry of a relation where its other solution lies, for the solver
 * to settle there. An angle measures its supplement instead, the geometry kept, as Alternate Angle;
 * a tangent arc or circle goes to the other side of its line, or from outside its round to inside
 * and back; a point at a distance from a line goes to the other side of it. Returns why not.
 */
export function alternateSolution(draft: Draft, constraint: Constraint): string | null {
  const stored = draft.data.constraints.find((candidate) => candidate.id === constraint.id);
  if (!stored || !ALTERNATES.has(stored.type)) return "Only an angle, a tangent relation and a distance from a line have an alternate solution";
  if (stored.type === "angle") {
    if (typeof stored.value !== "number") return "The angle is given by a formula: edit it to the supplementary angle";
    const sector = stored.sector ?? [1, 1];
    stored.sector = [sector[0], sector[1] === 1 ? -1 : 1];
    stored.value = 180 - stored.value;
    return null;
  }
  const [first, second] = stored.refs.map((id) => draft.entity(id)) as [ReturnType<Draft["entity"]>, ReturnType<Draft["entity"]>];
  if (!first || !second) return "The relation has lost an object";
  if (stored.type === "pointLineDistance") {
    reflectAcross(draft, second.id, first.id);
    return null;
  }
  if (first.type === "line" || second.type === "line") {
    const [line, round] = first.type === "line" ? [first, second] : [second, first];
    if (round.type === "line") return "Two lines have no alternate tangency";
    reflectAcross(draft, line.id, round.id);
    return null;
  }
  const [c1, c2] = [draft.at(first.center), draft.at(second.center)];
  const [r1, r2] = [radiusOf(draft.data.entities, first), radiusOf(draft.data.entities, second)];
  const apart = distance(c1, c2);
  const outside = Math.abs(apart - (r1 + r2)) <= Math.abs(apart - Math.abs(r1 - r2));
  const target = outside ? Math.abs(r1 - r2) : r1 + r2;
  if (target < 1e-9 || apart < 1e-9) return "Equal rounds tangent inside each other would be one: there is no alternate solution";
  const shift: Vec2 = sub(add(c1, scale(unit(sub(c2, c1)), target)), c2);
  for (const point of pointsOf(second)) draft.movePoint(point, add(draft.at(point), shift));
  return null;
}
