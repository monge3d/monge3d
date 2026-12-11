// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later

import { desktop } from "../desktop";
import { openPartPaths } from "./partFiles";
import { askBeforeClosing, openRoots } from "./saveParts";
import { store } from "./store";

/**
 * The Restart button of the status line: the files with changes are offered for saving, then the
 * shell starts again and opens the parts that were open.
 */
export function restartApplication(): void {
  const shell = desktop;
  if (!shell?.restart) return;
  const roots = openRoots();
  askBeforeClosing("Restart", roots, async () => {
    const files = await openPartPaths(roots);
    await shell.restart?.(files).catch((error: unknown) => store.set({ status: error instanceof Error ? error.message : "Not restarted" }));
  });
}
