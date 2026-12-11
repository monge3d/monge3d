// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { Matrix4 } from "three";

import type { CollisionAction, MoveOutcome } from "../engine/types";
import { draggedMatrix, type MoveComponentDialog } from "./assemblyModel";
import { movedBy } from "./spaceMoveModel";

/** The motion that takes placement `from` to `to`, both column-major: `movedBy(motionBetween(a, b), a)` is `b`. */
export const motionBetween = (from: readonly number[], to: readonly number[]): number[] => new Matrix4().fromArray(to).multiply(new Matrix4().fromArray(from).invert()).toArray();

/** Where a drag of a Dynamic handle by `amount` puts the component and the handles, from where they stood when it began. */
export function dynamicDragged(start: { component: readonly number[]; handle: readonly number[] | null }, handle: number, amount: number, handlesOnly: boolean): { component: number[] | null; handle: number[] | null } {
  const from = start.handle ?? start.component;
  const handles = draggedMatrix(from, handle, amount);
  if (handlesOnly) return { component: null, handle: handles };
  return { component: movedBy(motionBetween(from, handles), start.component), handle: start.handle ? handles : null };
}

/** The Collision Action a drag in the dialog is checked for: none for an explosion or a copy, as at Apply. */
export function dragCollision(dialog: MoveComponentDialog): CollisionAction {
  return dialog.explosion === undefined && dialog.copyMode !== "copy" ? (dialog.collision ?? "none") : "none";
}

/** The dialog once the engine has checked a drag to `asked`: Stop Before Collision holds the components where the check stopped them, the handles with them. */
export function checkedDrag(dialog: MoveComponentDialog, asked: { component: readonly number[]; handle: readonly number[] | null }, outcome: MoveOutcome): MoveComponentDialog {
  const collided = outcome.collisions ?? [];
  if (dialog.collision !== "stop") return { ...dialog, collided };
  const first = dialog.components[0];
  const reached = outcome.components.find((each) => each.id === first)?.matrix ?? [...asked.component];
  const handle = asked.handle ? movedBy(motionBetween(asked.component, reached), asked.handle) : null;
  return { ...dialog, motion: "dynamic", dragged: reached, handle, collided };
}
