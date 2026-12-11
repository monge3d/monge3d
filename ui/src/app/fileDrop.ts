// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later

import { desktop } from "../desktop";
import { openAddComponent, openComponentFiles } from "./assembly";
import { chooseStlFile, openFile, sketchInProgress } from "./controller";
import { planDrop, type DropTarget } from "./fileDropModel";
import { nameOfFile } from "./openFile";
import { openDroppedPart, openPartFile } from "./partFiles";
import { store } from "./store";

/** Files dropped from the system's file explorer: opened or imported as File > Open does, or added as components. */
export async function dropFiles(files: readonly File[], target: DropTarget): Promise<void> {
  const plan = planDrop(files.map((file) => file.name), target, sketchInProgress());
  if (plan.refused) return void store.set({ status: plan.refused });
  const components: { name: string; content: string }[] = [];
  for (const { index, kind } of plan.steps) {
    const file = files[index]!;
    if (kind === "component") components.push({ name: nameOfFile(file.name), content: await file.text() });
    else if (kind === "part") {
      // On the desktop the real path gives the work folder logic of File > Open; `File.path` no longer exists.
      const path = desktop?.pathOfFile?.(file);
      if (desktop && path) await openDroppedPart(path);
      else await openPartFile(await file.text(), file.name);
    } else if (kind === "stl") chooseStlFile(file);
    else openFile(file);
  }
  if (components.length > 0) {
    await openAddComponent();
    await openComponentFiles(components);
  }
  if (plan.notes.length > 0) store.set({ status: plan.notes.join("; ") });
}

let launchedListened = false;

/** Part files the system asks the desktop shell to open, taken once the session is started: each opens as a dropped part does. */
export function listenForLaunchedFiles(): void {
  if (launchedListened || !desktop?.onOpenFiles) return;
  launchedListened = true;
  desktop.onOpenFiles((paths) => void openLaunchedFiles(paths));
}

async function openLaunchedFiles(paths: readonly string[]): Promise<void> {
  const plan = planDrop(paths.map((path) => path.split(/[\\/]/).pop() ?? path), "open", sketchInProgress());
  if (plan.refused) return void store.set({ status: plan.refused });
  for (const { index, kind } of plan.steps) if (kind === "part") await openDroppedPart(paths[index]!);
}
