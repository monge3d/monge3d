// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import type { SolveResult, Vec2 } from "../engine/types";
import { add, distance, radiusOf, scale, sub, unit, pointAt } from "./geometry";
import { isCsysEntity, type Constraint, type SketchData } from "./model";

export interface EqualSize {
  type: "equal" | "equalRadius";
  /** The curve whose size is matched. */
  other: number;
  /** The position that gives the curve being drawn that size. */
  at: Vec2;
}

const EQUAL_SHARE = 0.03;

/**
 * Equal Length or Equal Radius inferred for the curve being drawn: the line from `from`, or the
 * arc or circle about `from`, whose free end is at `at`, takes the size of the existing curve
 * nearest to its own within `tolerance`, its direction kept.
 */
export function inferEqual(data: SketchData, kind: "line" | "round", from: Vec2, at: Vec2, tolerance: number): EqualSize | null {
  const size = distance(from, at);
  if (size < 1e-9) return null;
  let best: EqualSize | null = null;
  // A share of the size as well as the snap distance: a size a few pixels off on a small curve is another size.
  let nearest = Math.min(tolerance, size * EQUAL_SHARE);
  for (const entity of data.entities) {
    if (isCsysEntity(data, entity.id)) continue;
    let other: number;
    if (kind === "line" && entity.type === "line") other = distance(pointAt(data.entities, entity.p1), pointAt(data.entities, entity.p2));
    else if (kind === "round" && (entity.type === "circle" || entity.type === "arc")) other = radiusOf(data.entities, entity);
    else continue;
    const off = Math.abs(other - size);
    if (other > 1e-9 && off < nearest) {
      nearest = off;
      best = { type: kind === "line" ? "equal" : "equalRadius", other: entity.id, at: add(from, scale(unit(sub(at, from)), other)) };
    }
  }
  return best;
}

export interface Dropped {
  constraints: Constraint[];
  result: SolveResult;
  /** The inferred relations deleted, the most recent first. */
  dropped: Constraint[];
}

/**
 * Deletes the inferred Equal Length and Equal Radius relations that the other constraints repeat
 * or contradict, the most recent first, solving again after each, so that a sketch is never over
 * constrained by what the sketcher guessed. A relation the user added is never deleted.
 * `solve` solves the entities with the stored constraints given.
 */
export async function dropInferred(constraints: Constraint[], result: SolveResult, solve: (constraints: Constraint[]) => Promise<SolveResult>): Promise<Dropped> {
  let kept = constraints;
  let current = result;
  const dropped: Constraint[] = [];
  const take = (taken: Constraint[]) => {
    kept = kept.filter((constraint) => !taken.includes(constraint));
    dropped.push(...taken);
  };
  for (;;) {
    // The engine reports redundancy only for a sketch that solves, and a conflict only for one that does not.
    const blamed = new Set(current.solved ? (current.redundant ?? []) : current.failed);
    const inferred = kept.filter((constraint) => constraint.inferred && blamed.has(constraint.id)).sort((a, b) => b.id - a.id);
    if (inferred.length === 0) break;
    if (current.solved) {
      // A redundant relation is repeated by the others by definition.
      take([inferred[0]!]);
      current = await solve(kept);
      continue;
    }
    // In a conflict, a relation goes only when its absence settles it; failing one, all of them together.
    const tries = [...inferred.map((one) => [one]), ...(inferred.length > 1 ? [inferred] : [])];
    let settled = false;
    for (const taken of tries) {
      const trial = await solve(kept.filter((constraint) => !taken.includes(constraint)));
      if (!trial.solved) continue;
      take(taken);
      current = trial;
      settled = true;
      break;
    }
    if (!settled) break;
  }
  return { constraints: kept, result: current, dropped };
}

/** The status note of the inferred relations deleted. */
export function droppedMessage(dropped: Constraint[]): string {
  const kinds = [...new Set(dropped.map((constraint) => (constraint.type === "equal" ? "Equal Length" : "Equal Radius")))].join(" and ");
  return dropped.length === 1
    ? `${kinds} not kept: the sketch already sets this size; Undo restores it`
    : `${dropped.length} ${kinds} relations not kept: the sketch already sets these sizes; Undo restores them`;
}
