// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import type { AppState } from "./store";

/** Ribbon tabs that belong to an application: a part that does not hold the application does not show them. */
const APPLICATION_TABS: ReadonlySet<AppState["tab"]> = new Set(["pmi", "sheetMetal", "simulation", "simResults"]);

type Workbench = Pick<AppState, "tab" | "pmiApplication" | "sheetMetalApplication" | "renderStyle" | "rayTraced" | "ribbonPeek" | "newFile">;

/**
 * The workbench with no part open: Modeling's Home tab, the default rendering style, no modal
 * tool. The Simulation application is left through `toggleSimulationApplication`, which also
 * drops its study context and result display.
 */
export function noPartWorkbench(): Workbench {
  return { tab: "home", pmiApplication: false, sheetMetalApplication: false, renderStyle: "shadedEdges", rayTraced: false, ribbonPeek: false, newFile: null };
}

/** A part displayed for the first time opens in Modeling, whatever application the previous part was in. */
export function newPartWorkbench(state: Pick<AppState, "tab">): Pick<Workbench, "tab" | "pmiApplication" | "sheetMetalApplication"> {
  return { tab: APPLICATION_TABS.has(state.tab) ? "home" : state.tab, pmiApplication: false, sheetMetalApplication: false };
}

const leavers: (() => void)[] = [];

/** An application holding state outside the store registers how it is left; registered by import, so no cycle with the controller. */
export function onNoPart(leave: () => void): void {
  leavers.push(leave);
}

export const leaveApplications = (): void => leavers.forEach((leave) => leave());
