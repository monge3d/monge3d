// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later

export const RECENT_KEPT = 20;

/** A part file opened before: by its absolute path on the desktop, by its name alone in a browser. */
export interface RecentEntry {
  name: string;
  path?: string;
}

/** Windows paths differ by case only when they name one file. */
export function recentKey(entry: RecentEntry, caseless: boolean): string {
  const key = entry.path ?? entry.name;
  return caseless ? key.toLowerCase() : key;
}

export function nameOfPath(path: string): string {
  return path.split(/[\\/]/).pop() ?? path;
}

/** `entry` first, any earlier line for the same file dropped, the oldest beyond twenty forgotten. */
export function noteOpened(list: readonly RecentEntry[], entry: RecentEntry, caseless = false): RecentEntry[] {
  const key = recentKey(entry, caseless);
  return [entry, ...list.filter((each) => recentKey(each, caseless) !== key)].slice(0, RECENT_KEPT);
}

export function removeEntry(list: readonly RecentEntry[], entry: RecentEntry, caseless = false): RecentEntry[] {
  const key = recentKey(entry, caseless);
  return list.filter((each) => recentKey(each, caseless) !== key);
}

export const serializeRecent = (list: readonly RecentEntry[]): string => JSON.stringify(list.slice(0, RECENT_KEPT));

/** What was kept; anything that is not a list of named files is no list. */
export function parseRecent(text: string | null): RecentEntry[] {
  if (text === null) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  const list: RecentEntry[] = [];
  for (const each of parsed as unknown[]) {
    const { name, path } = (each ?? {}) as { name?: unknown; path?: unknown };
    if (typeof path === "string" && path !== "") list.push({ name: typeof name === "string" && name !== "" ? name : nameOfPath(path), path });
    else if (typeof name === "string" && name !== "") list.push({ name });
  }
  return list.slice(0, RECENT_KEPT);
}
