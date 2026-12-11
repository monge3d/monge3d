// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { useSyncExternalStore } from "react";

import type { ComponentFreedom, Vec3 } from "../engine/types";
import type { SpaceMotion } from "../viewport/spacemouse";
import { applySpaceMotion, componentCentre, dragMoveTo, movedLabel, showSpaceMotion, spaceMoveTargets } from "./assembly";
import { currentView } from "./controller";
import { leaveExplodedView } from "./explosions";
import { routeSpaceMouse } from "./spacemouse";
import { freeStep, movedBy, movedPoint, MOVE_PAUSE_MS, MoveGesture, stepMatrix, viewStep } from "./spaceMoveModel";
import { store } from "./store";

let on = false;
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};
export const useSpaceMove = (): boolean => useSyncExternalStore(subscribe, () => on);
export const spaceMoveOn = (): boolean => on;

interface Held {
  ids: number[];
  start: Map<number, number[]>;
  /** Where the turn is about before the move: it goes with the component unless the constraints fix it. */
  centre: Vec3;
  fixedPivot: boolean;
  /** Only one component moved alone has its freedoms honoured as it goes. */
  freedom: ComponentFreedom | null;
  /** Inside Move Component the cap drags as a handle does: nothing reaches the engine before Apply or OK, so Cancel leaves the components where they were. */
  inDialog: boolean;
  handle: number[] | null;
}

const gesture = new MoveGesture();
let held: Held | null = null;
let timer: ReturnType<typeof setTimeout> | undefined;
let sending: Promise<void> | null = null;

function begin(): Held | "none" | "fixed" {
  const targets = spaceMoveTargets();
  if (!targets) return "none";
  const free = targets.components.filter((each) => each.position !== "fixed");
  if (free.length === 0) {
    store.set({ status: targets.components.length === 1 ? `${targets.components.map((each) => movedLabel(each.id)).join(", ")} is fixed` : `${targets.components.map((each) => movedLabel(each.id)).join(", ")} are fixed` });
    return "fixed";
  }
  leaveExplodedView("SpaceMouse Move");
  const first = free[0]!;
  const start = targets.start.get(first.id) ?? first.matrix;
  const freedom = free.length === 1 && first.position !== "unconstrained" ? (first.dof ?? null) : null;
  return { ids: free.map((each) => each.id), start: targets.start, centre: targets.pivot ?? componentCentre(first.id, start), fixedPivot: targets.pivotFixed, freedom, inDialog: targets.inDialog, handle: targets.handle };
}

function finish(): void {
  clearTimeout(timer);
  timer = undefined;
  const motion = gesture.take();
  const moved = held;
  held = null;
  if (!moved || !motion || moved.inDialog) return showSpaceMotion(null);
  const from = moved.start.get(moved.ids[0]!)!;
  sending = applySpaceMotion(moved.ids, from, movedBy(motion, from)).finally(() => (sending = null));
}

/** Takes a motion of the cap for the components; false leaves it to the camera. */
export function moveWithSpaceMouse(motion: SpaceMotion, now: number): boolean {
  if (!on) return false;
  // A move still being sent has not come back yet: a new one would start from where it was.
  if (sending) return true;
  if (!held && !gesture.moving) {
    const started = begin();
    if (started === "none") return false;
    if (started === "fixed") return true;
    held = started;
  }
  const view = currentView();
  if (!held || !view) return false;
  let step = viewStep(motion, view);
  const sofar = gesture.current;
  let pivot = held.fixedPivot || !sofar ? held.centre : movedPoint(sofar, held.centre);
  if (held.freedom) {
    const free = freeStep(step, held.freedom);
    step = free.step;
    pivot = free.pivot ?? pivot;
  }
  gesture.add(stepMatrix(step, pivot), now);
  const total = gesture.current!;
  if (held.inDialog) {
    const from = held.start.get(held.ids[0]!)!;
    dragMoveTo(movedBy(total, from), held.handle ? movedBy(total, held.handle) : null);
  } else showSpaceMotion({ ids: held.ids, motion: total });
  clearTimeout(timer);
  timer = setTimeout(finish, MOVE_PAUSE_MS);
  return true;
}

export function setSpaceMove(next: boolean): void {
  if (next === on) return;
  if (!next) finish();
  on = next;
  routeSpaceMouse(on ? moveWithSpaceMouse : null);
  store.set({ status: on ? "SpaceMouse moves components" : "SpaceMouse moves the view" });
  for (const listener of listeners) listener();
}

export const toggleSpaceMove = (): void => setSpaceMove(!on);
