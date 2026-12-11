// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import type { AssemblyConstraintType, AssemblyRef, Vec2, Vec3 } from "../engine/types";
import type { AssemblyDialog } from "./assemblyModel";
import { nearestSnap, type PointSnapType, type SnapCandidate, type SnapSpot } from "./snapPoints";
import type { Measure } from "./store";

/**
 * A step outside the feature dialogs that waits for a point and takes it where the snap puts it,
 * as coordinates: the Snap Point bar shows for it and its options choose what the click takes.
 */
export type LocationStep = "moveComponent" | "addComponent" | "measure";

export function locationStep(dialog: AssemblyDialog | null, measure: Measure | null): LocationStep | null {
  if (measure?.kind === "objects" && (measure.what === "point" || measure.what === "pointSet" || measure.what === "vectorPoints")) return "measure";
  if (dialog?.kind === "moveComponent") return dialog.components.length > 0 && (dialog.step === "axisPoint" || dialog.step === "from" || dialog.step === "to") ? "moveComponent" : null;
  if (dialog?.kind === "addComponent") return dialog.location === "snap" && dialog.parts.length > 0 ? "addComponent" : null;
  return null;
}

/**
 * Whether Assembly Constraints waits for an object that may be a point: then the Snap Point bar
 * shows, and a snap point in reach takes the place of the face or edge under the cursor.
 */
export const constraintPointStep = (dialog: AssemblyDialog | null): boolean => dialog?.kind === "constraints" && POINT_CONSTRAINTS.has(dialog.type);

/**
 * Whether Measure takes objects with the Snap Point bar shown: a definite snap point of a body edge
 * in reach of the cursor then takes the place of the edge or face under it.
 */
export const measureObjectStep = (measure: Measure | null): boolean => measure?.kind === "objects" && (measure.what === "object" || measure.what === "objectSet");

/**
 * The snap points Measure takes in place of an object: ends, middles and centres of body edges, of the
 * part or of a component. A vertex stays the vertex picked, and a curve stays a curve.
 */
const bodyEdgeSnap = (spot: SnapSpot, wireEdge: number): boolean => spot.target?.kind === "edge" && spot.target.id < wireEdge && spot.on !== "along" && spot.on !== "face" && spot.on !== "vertex";

/** Of the snap candidates under the cursor, the definite point of a body edge within `reach` pixels that Measure takes, if any. */
export function measureEdgeSnap(list: readonly SnapCandidate<SnapSpot>[], cursor: Vec2, enabled: ReadonlySet<PointSnapType>, reach: number, wireEdge: number): SnapCandidate<SnapSpot> | null {
  const definite = new Set(enabled);
  definite.delete("onCurve");
  definite.delete("onFace");
  return nearestSnap(list.filter((candidate) => bodyEdgeSnap(candidate.payload, wireEdge)), cursor, definite, reach);
}

/** The constraints of the dialog whose objects may be points; the others hold faces, edges and axes by their directions, or whole components. */
const POINT_CONSTRAINTS: ReadonlySet<AssemblyConstraintType> = new Set(["touchAlign", "distance"]);

/** A point of the assembly in the coordinates of a part placed by a rigid matrix, column by column. */
export function inPart(m: readonly number[], p: Vec3): Vec3 {
  const d = [p[0] - m[12]!, p[1] - m[13]!, p[2] - m[14]!];
  return [m[0]! * d[0]! + m[1]! * d[1]! + m[2]! * d[2]!, m[4]! * d[0]! + m[5]! * d[1]! + m[6]! * d[2]!, m[8]! * d[0]! + m[9]! * d[1]! + m[10]! * d[2]!];
}

/**
 * What a constraint holds for a snap point of a component: an end, the middle of a straight or
 * open edge, or the centre of a circular one by the edge, which follows the part when it changes;
 * any other point (a quadrant, an intersection, the middle of a circle) as coordinates of the part,
 * which move with the component but not with its geometry.
 */
export function constraintPointRef(spot: Pick<SnapSpot, "on" | "circle">, edge: number | null, occurrence: { path: number[]; matrix: readonly number[] }, at: Vec3): AssemblyRef {
  const place = spot.on === "start" || spot.on === "end" ? spot.on : spot.on === "middle" && !spot.circle ? "middle" : spot.on === "centre" && spot.circle ? "centre" : null;
  if (place && edge !== null) return { type: "edge", assemblyId: edge, at: place };
  return { occurrence: occurrence.path, ref: { type: "point", at: inPart(occurrence.matrix, at).map((value) => Math.round(value * 1e6) / 1e6 + 0) as Vec3 } };
}
