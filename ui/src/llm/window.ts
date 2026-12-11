// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { replayingHistory, workPart } from "../app/assembly";
import { describeTarget, engine, refresh } from "../app/controller";
import { windowHost } from "../app/journal";
import { store } from "../app/store";
import { desktop } from "../desktop";
import { canRenderViews, viewRenderer } from "./renderView";
import { serveToolSet } from "./serve";
import { toolSet } from "./toolSet";
import type { LlmToolSet } from "./types";

let served = false;
let tools: LlmToolSet | null = null;
let shareSelection = true;

/** The selected faces, edges and vertices that have a persistent name, with their names in words. */
export function windowSelection(): { name: string; label: string }[] {
  const { selection, names } = store.get();
  if (!names) return [];
  return selection.flatMap((target) => {
    const list = target.kind === "face" ? names.faces : target.kind === "edge" ? names.edges : target.kind === "vertex" ? names.vertices : null;
    const name = list?.[target.id - 1];
    return name ? [{ name, label: describeTarget(target) }] : [];
  });
}

/** Send Selection of the Assistant's settings: off, no tool reports the selection either. */
export const setShareSelection = (on: boolean): void => void (shareSelection = on);

/** What the Assistant acts on: the work part of the assembly displayed, else the document displayed. */
export const windowDoc = (): number | null => workPart()?.doc ?? store.get().doc;

/** After a turn or its Undo: the window read again, an Undo not taken for a new step of the work part. */
export async function windowChanged(_doc: number, undone = false): Promise<void> {
  replayingHistory(undone);
  try {
    await refresh();
  } finally {
    replayingHistory(false);
  }
}

/** One tool set for the window, the panel's and an attached MCP client's alike: they act on the work part displayed at each call. */
export function windowTools(): LlmToolSet {
  tools ??= toolSet({
    engine,
    doc: windowDoc,
    displayed: () => store.get().doc,
    host: windowHost(),
    selection: () => (shareSelection ? windowSelection().map((each) => each.name) : []),
    changed: () => refresh(),
    ...(canRenderViews() ? { render: viewRenderer(engine) } : {}),
  });
  return tools;
}

/** The window's tools, for an MCP client attached to the desktop shell. */
export function serveWindowTools(): void {
  if (served || !desktop?.mcp) return;
  served = true;
  serveToolSet(desktop.mcp, windowTools());
}
