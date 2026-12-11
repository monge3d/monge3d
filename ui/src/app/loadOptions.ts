// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later

import { useSyncExternalStore } from "react";

import { currentLoadOptions, defaultLoadOptions, keepLoadOptions, LOAD_OPTIONS_DEFAULT_KEY, LOAD_OPTIONS_KEY, loadOptionsFileText, readLoadOptionsFile, type LoadOptions } from "./loadOptionsModel";

function safeStorage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

interface LoadOptionsState {
  /** The options of the dialog while it is open, applied by OK or Apply. */
  draft: LoadOptions | null;
  note: string;
}

let state: LoadOptionsState = { draft: null, note: "" };
const listeners = new Set<() => void>();
const set = (change: Partial<LoadOptionsState>) => {
  state = { ...state, ...change };
  for (const listener of listeners) listener();
};
const subscribe = (listener: () => void) => (listeners.add(listener), () => void listeners.delete(listener));
export const useLoadOptions = (): LoadOptionsState => useSyncExternalStore(subscribe, () => state);

/** The options every open follows, read again each time: another window of the application may have changed them. */
export const loadOptions = (): LoadOptions => currentLoadOptions(safeStorage());

export const openLoadOptions = () => set({ draft: loadOptions(), note: "" });
export const closeLoadOptions = () => set({ draft: null, note: "" });
export const changeLoadOptions = (patch: Partial<LoadOptions>) => state.draft && set({ draft: { ...state.draft, ...patch }, note: "" });

export function applyLoadOptions(close: boolean): void {
  if (!state.draft) return;
  keepLoadOptions(safeStorage(), LOAD_OPTIONS_KEY, state.draft);
  if (close) closeLoadOptions();
  else set({ note: "Applied: the next file opened follows these options" });
}

/** Save as Default: the options of the dialog become those Restore Default gives back. */
export function saveLoadOptionsAsDefault(): void {
  if (!state.draft) return;
  keepLoadOptions(safeStorage(), LOAD_OPTIONS_DEFAULT_KEY, state.draft);
  set({ note: "Saved as the default options" });
}

/** Restore Default: the dialog takes the saved default, or the options of a first start when none was saved. */
export const restoreDefaultLoadOptions = () => state.draft && set({ draft: defaultLoadOptions(safeStorage()), note: "The default options are restored: OK applies them" });

/** Save to File: the options of the dialog written to a file of the user's downloads. */
export function saveLoadOptionsToFile(): void {
  if (!state.draft) return;
  const url = URL.createObjectURL(new Blob([loadOptionsFileText(state.draft)], { type: "application/json" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = "load-options.json";
  link.click();
  URL.revokeObjectURL(url);
  set({ note: "Saved to load-options.json" });
}

/** Load from File: the dialog takes the options of the file chosen; OK applies them. */
export async function loadLoadOptionsFromFile(file: File): Promise<void> {
  if (!state.draft) return;
  const read = readLoadOptionsFile(await file.text(), state.draft);
  if (read === null) return set({ note: "This file does not hold load options" });
  set({ draft: read, note: "The options of the file are loaded: OK applies them" });
}

/**
 * The files opened with the structure only, kept so that a component left unloaded is loaded from the file it
 * came with: an assembly file holds its parts, a file of a work folder is that of one part.
 */
const heldFiles: { path: string; content: string }[] = [];
const HELD_FILES = 64;

export function holdForDemand(file: { path: string; content: string }): void {
  const at = heldFiles.findIndex((each) => each.path === file.path);
  if (at >= 0) heldFiles.splice(at, 1);
  heldFiles.unshift(file);
  heldFiles.length = Math.min(heldFiles.length, HELD_FILES);
}

/** The last file held that names the part's identity, or null: the engine refuses one that does not hold it. */
export const heldFileOf = (part: string): { path: string; content: string } | null => heldFiles.find((each) => each.content.includes(`"${part}"`)) ?? null;
