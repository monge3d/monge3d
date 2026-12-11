// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import type { IconName } from "./icons";

export type NavigatorTab = "part" | "assembly" | "constraints" | "pmi" | "simulation" | "library";

/** The navigators of the left bar, each shown as an icon; the English name is the tooltip, the accessible name and the title line of the open navigator. */
export const NAVIGATOR_TABS: readonly { value: NavigatorTab; label: string; icon: IconName }[] = [
  { value: "part", label: "Part Navigator", icon: "part" },
  { value: "assembly", label: "Assembly Navigator", icon: "assembly" },
  { value: "constraints", label: "Constraint Navigator", icon: "constraints" },
  { value: "library", label: "Reuse Library", icon: "reuseLibrary" },
  { value: "pmi", label: "PMI Navigator", icon: "pmiNavigator" },
  { value: "simulation", label: "Simulation Navigator", icon: "simulation" },
];
