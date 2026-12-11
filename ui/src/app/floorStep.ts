// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Pick, PickKind } from "../viewport/picking";

/** What the floor's selection step of Ray Traced Studio Preferences waits for. */
export type FloorStep = "face" | "vector";

/** What the cursor may designate for the step, before the Type Filter narrows it. */
export function floorStepKinds(step: FloorStep): PickKind[] {
  return step === "face" ? ["face", "datum"] : ["face", "edge"];
}

/** Whether the step takes the pick, from the graphics window, QuickPick or the Part Navigator alike. */
export function floorStepTakes(step: FloorStep, pick: Pick | null): pick is Pick {
  return pick !== null && floorStepKinds(step).includes(pick.kind);
}
