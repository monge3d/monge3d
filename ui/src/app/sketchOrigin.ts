// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Picked } from "../commands/model";
import type { Pick } from "../viewport/picking";
import type { SketchCommand } from "./store";

/** Whether the Create Sketch dialog waits for the point its origin is put on, which snaps as any step of points. */
export const sketchOriginSnaps = (command: SketchCommand): boolean => command.originMethod === "point" && command.step === "origin";

/**
 * What the Specify Point step of the Create Sketch dialog takes for an object under the cursor: a
 * vertex of a body, a point the step offers (`held`, by its id from `firstHeld` on), or an edge,
 * whose ends, middle and centre are the points.
 */
export function sketchOriginTaken(target: Pick, held: (id: number) => Picked | undefined, firstHeld: number, wireEdge: (id: number) => Picked | undefined, firstWireEdge: number): Picked | undefined {
  if (target.kind === "vertex") return target.id < firstHeld ? { kind: "vertex", id: target.id } : held(target.id);
  if (target.kind === "edge") return target.id < firstWireEdge ? { kind: "edge", id: target.id } : wireEdge(target.id);
  return undefined;
}

/** A whole edge is no point: the origin takes it only with the end, middle or centre (`at`) the snap gave. */
export const sketchOriginAccepts = (taken: Picked): boolean => (taken.kind !== "edge" && taken.kind !== "wireEdge") || !!taken.at;
