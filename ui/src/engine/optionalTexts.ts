// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The keys of facets and pictures a saved part or assembly names: texts it can do without, unlike its
 * imported files, so that a store that lost one still reopens it.
 */
export function optionalTextKeys(content: string): Set<string> {
  const keys = new Set<string>();
  let file: unknown;
  try {
    file = JSON.parse(content);
  } catch {
    return keys;
  }
  const take = (part: unknown) => {
    if (typeof part !== "object" || part === null) return;
    for (const member of ["facets", "picture"]) {
      const held = (part as Record<string, unknown>)[member];
      const key = typeof held === "object" && held !== null ? (held as { key?: unknown }).key : undefined;
      if (typeof key === "string") keys.add(key);
    }
  };
  take(file);
  const parts = typeof file === "object" && file !== null ? (file as { parts?: unknown }).parts : undefined;
  if (Array.isArray(parts)) for (const part of parts) take(typeof part === "object" && part !== null ? (part as { content?: unknown }).content : undefined);
  return keys;
}
