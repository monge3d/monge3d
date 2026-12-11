// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later

/** What the engine sends instead of an assembly state when the page holds the revision before. */
export interface AssemblyDelta {
  base: number;
  set: Record<string, unknown>;
  /** `patched`: an object item given as the keys it sets and the keys it drops. */
  items: Record<string, { length: number; changed: [number, unknown][]; patched?: [number, Record<string, unknown>, string[]][] }>;
  removed: string[];
}

/** The state `delta` makes of `held`; the items left unchanged stay the same objects. */
export function applyAssemblyDelta<T extends object>(held: T, delta: AssemblyDelta): T {
  const next: Record<string, unknown> = { ...(held as Record<string, unknown>) };
  for (const key of delta.removed) delete next[key];
  Object.assign(next, delta.set);
  for (const [key, { length, changed, patched = [] }] of Object.entries(delta.items)) {
    const before = Array.isArray(next[key]) ? (next[key] as unknown[]) : [];
    const items = before.slice(0, length);
    for (const [index, value] of changed) items[index] = value;
    for (const [index, keys, gone] of patched) {
      const item: Record<string, unknown> = { ...(items[index] as Record<string, unknown>), ...keys };
      for (const name of gone) delete item[name];
      items[index] = item;
    }
    next[key] = items;
  }
  return next as T;
}
