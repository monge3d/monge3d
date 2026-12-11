// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later

import { useSyncExternalStore } from "react";

import { desktop } from "../desktop";
import { noteOpened, parseRecent, removeEntry, serializeRecent, type RecentEntry } from "./recentModel";

/** The browser keeps names only: it is never told where a file is. */
export const RECENT_STORAGE_KEY = "monge3d.recentParts";

export interface RecentLine extends RecentEntry {
  /** The file is gone from the disk (desktop only). */
  missing: boolean;
  /** Base64 PNG the part file carries (decision 231). */
  thumbnail: string | null;
}

let entries: RecentEntry[] = [];
let lines: RecentLine[] = [];
let loaded = false;
const listeners = new Set<() => void>();
const publish = (next: RecentEntry[], info: ReadonlyMap<string, { missing: boolean; thumbnail: string | null }> = new Map()) => {
  entries = next;
  lines = next.map((each) => ({ ...each, missing: false, thumbnail: null, ...(each.path ? info.get(each.path) : undefined) }));
  for (const listener of listeners) listener();
};
const subscribe = (listener: () => void) => (listeners.add(listener), () => void listeners.delete(listener));

/** Windows file names ignore case. */
const caseless = desktop?.platform === "win32";

function readStored(): string | null {
  try {
    return localStorage.getItem(RECENT_STORAGE_KEY);
  } catch {
    return null;
  }
}

async function store(next: RecentEntry[]): Promise<void> {
  const text = serializeRecent(next);
  if (desktop?.writeRecent) await desktop.writeRecent(text).catch(() => undefined);
  else
    try {
      localStorage.setItem(RECENT_STORAGE_KEY, text);
    } catch {
      // No storage: the list lasts for the session.
    }
}

/** Reads the list again, with what the disk says of each file. */
export async function refreshRecent(): Promise<void> {
  const text = desktop?.readRecent ? await desktop.readRecent().catch(() => null) : readStored();
  const list = parseRecent(text);
  const paths = list.flatMap((each) => (each.path ? [each.path] : []));
  const info = new Map<string, { missing: boolean; thumbnail: string | null }>();
  if (desktop?.recentInfo && paths.length > 0) for (const each of await desktop.recentInfo(paths).catch(() => [])) info.set(each.path, each);
  loaded = true;
  publish(list, info);
}

/** A file was opened by the user: first in the list. */
export async function recordOpened(entry: RecentEntry): Promise<void> {
  if (!loaded) await refreshRecent();
  await store(noteOpened(entries, entry, caseless));
  await refreshRecent();
}

export async function removeRecent(entry: RecentEntry): Promise<void> {
  if (!loaded) await refreshRecent();
  await store(removeEntry(entries, entry, caseless));
  await refreshRecent();
}

export async function clearRecent(): Promise<void> {
  await store([]);
  await refreshRecent();
}

/** The files opened before, latest first. */
export const useRecent = (): readonly RecentLine[] => useSyncExternalStore(subscribe, () => lines);
