// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import type { SketchEntityState, SketchPointStatus, SketchStatus } from "../engine/types";
import { drawnEntities, ownerOf, pointsOf, type Constraint, type SketchData } from "./model";

/** How far the constraints define an object, in the words of Sketch Relations Browser. */
export type DefinitionState = "free" | "partial" | "full" | "over" | "conflicting";

export const STATE_LABELS: Record<DefinitionState, string> = {
  free: "Not Constrained",
  partial: "Partially Constrained",
  full: "Fully Constrained",
  over: "Over Constrained",
  conflicting: "Conflicting",
};

/** The engine's words for an object's state, in those of the browser. */
const ENGINE_STATES: Record<SketchEntityState, DefinitionState> = {
  fully: "full",
  partially: "partial",
  unconstrained: "free",
  overconstrained: "over",
  conflicting: "conflicting",
};

/** How a constraint's state reads: it is redundant or in conflict, not "over constrained" as an object is. */
export const CONSTRAINT_LABELS: Partial<Record<DefinitionState, string>> = { over: "Redundant", conflicting: "Conflicting" };

export interface SolveState {
  data: SketchData;
  solved: boolean;
  dof: number;
  failed: number[];
  redundant: number[];
  status: SketchStatus | null;
}

/** The constraints and dimensions, reference ones included, that name an object or one of its points. */
export function relationsOf(data: SketchData, id: number): Constraint[] {
  const entity = data.entities.find((candidate) => candidate.id === id);
  if (!entity) return [];
  const ids = new Set([id, ...pointsOf(entity)]);
  return [...data.constraints, ...data.references].filter((constraint) => constraint.refs.some((ref) => ids.has(ref)));
}

/**
 * The state of every object drawn: the engine's own when the sketch solves and sends one. The
 * deductions from the constraints that name an object (and from the freedoms the engine reports)
 * stay for a sketch that does not solve, where the status is ignored and conflicting and
 * redundant constraints flag every object they name.
 */
export function definitionStates(session: SolveState): Map<number, DefinitionState> {
  const { data } = session;
  const involved = (constraintIds: number[]): Set<number> => {
    const ids = new Set<number>();
    for (const constraint of data.constraints) {
      if (!constraintIds.includes(constraint.id)) continue;
      for (const ref of constraint.refs) ids.add(ref).add(ownerOf(data, ref)?.id ?? ref);
    }
    return ids;
  };
  const conflicting = involved(session.failed);
  const over = involved(session.redundant);
  const whole = session.solved && session.redundant.length === 0 && session.dof === 0;
  const status = session.solved ? session.status : null;
  const pointDof = new Map((status?.points ?? []).map((point) => [point.id, point.dof]));
  const curveDone = new Set((status?.curves ?? []).filter((curve) => curve.constrained).map((curve) => curve.id));
  const reported = new Map<number, DefinitionState>();
  if (session.solved) {
    for (const item of [...(status?.points ?? []), ...(status?.curves ?? [])]) if (item.state) reported.set(item.id, ENGINE_STATES[item.state]);
  }
  const states = new Map<number, DefinitionState>();
  for (const entity of drawnEntities(data)) {
    const told = reported.get(entity.id);
    if (told) {
      // The engine counts freedoms: a curve joined to others, or tied to one by Equal or a pattern,
      // keeps them all and reads "free", though a relation already names it.
      states.set(entity.id, told === "free" && relationsOf(data, entity.id).length > 0 ? "partial" : told);
      continue;
    }
    const done = entity.type === "point" ? pointDof.get(entity.id) === 0 : curveDone.has(entity.id);
    states.set(
      entity.id,
      conflicting.has(entity.id) ? "conflicting" : over.has(entity.id) ? "over" : whole || done ? "full" : relationsOf(data, entity.id).length === 0 ? "free" : "partial",
    );
  }
  return states;
}

/** The degrees of freedom the engine reports for a curve or a point, when the sketch solves. */
export function freedomOf(session: Pick<SolveState, "solved" | "status">, id: number): number | null {
  if (!session.solved) return null;
  const { status } = session;
  return status?.curves.find((curve) => curve.id === id)?.dof ?? status?.points.find((point) => point.id === id)?.dof ?? null;
}

/** The state of a constraint itself: the solver's verdict on it, the engine's own when it sends one. */
export function constraintState(session: Pick<SolveState, "failed" | "redundant"> & Partial<Pick<SolveState, "status">>, id: number): DefinitionState | null {
  const told = session.status?.constraints?.find((constraint) => constraint.id === id)?.state;
  if (told) return told === "conflicting" ? "conflicting" : told === "redundant" ? "over" : null;
  return session.failed.includes(id) ? "conflicting" : session.redundant.includes(id) ? "over" : null;
}

/** Which way a point is free, in words: along an axis of the sketch, or at an angle to its X axis. */
function wayOf(point: SketchPointStatus): string {
  if (point.dof === 2) return "free in any direction";
  const [x, y] = point.direction ?? [1, 0];
  if (Math.abs(y) < 1e-9) return "free along X";
  if (Math.abs(x) < 1e-9) return "free along Y";
  // A line of freedom has one angle whichever way its direction points: folded into (-90, 90].
  let degrees = (Math.atan2(y, x) * 180) / Math.PI;
  if (degrees > 90) degrees -= 180;
  else if (degrees <= -90) degrees += 180;
  const shown = Math.round(degrees);
  return `free along ${shown === -90 ? 90 : shown}° from X`;
}

/** The words for an object the solver flags, which outrank its count of freedoms. */
function flagged(state: SketchEntityState | undefined): string | null {
  return state === "conflicting" ? "conflicting" : state === "overconstrained" ? "over constrained" : null;
}

/**
 * Where an object can still move, in words: for a curve, each of its points that is not held, by its
 * role, and the radius of a circle when it can change; null when the engine has not said, or the
 * sketch does not solve.
 */
export function freedomText(data: SketchData, session: Pick<SolveState, "solved" | "status">, id: number): string | null {
  const { status } = session;
  if (!session.solved || !status) return null;
  const pointStatus = (point: number | undefined) => status.points.find((candidate) => candidate.id === point);
  const entity = data.entities.find((candidate) => candidate.id === id);
  if (!entity) return null;
  if (entity.type === "point") {
    const point = pointStatus(id);
    return point ? (flagged(point.state) ?? (point.dof === 0 ? "held" : wayOf(point))) : null;
  }
  const curve = status.curves.find((candidate) => candidate.id === id);
  if (!curve) return null;
  const told = flagged(curve.state);
  if (told) return told;
  if (curve.dof === 0) return "fully constrained";
  const roles: [string, number | undefined][] =
    entity.type === "line"
      ? [["start point", entity.p1], ["end point", entity.p2]]
      : entity.type === "arc" || (entity.type === "ellipse" && entity.p1 !== undefined)
        ? [["center", entity.center], ["start point", entity.p1], ["end point", entity.p2]]
        : [["center", entity.center]];
  const parts: string[] = [];
  let pointFreedoms = 0;
  for (const [role, point] of roles) {
    const held = pointStatus(point);
    if (!held || held.dof === 0) continue;
    pointFreedoms += held.dof;
    parts.push(`${role} ${wayOf(held)}`);
  }
  if (entity.type === "circle" && curve.dof > pointFreedoms) parts.push("radius free");
  if (entity.type === "ellipse" && curve.dof > pointFreedoms) parts.push("radii or rotation free");
  const count = `${curve.dof} degree${curve.dof === 1 ? "" : "s"} of freedom`;
  return parts.length > 0 ? `${parts.join(", ")} (${count})` : count;
}
