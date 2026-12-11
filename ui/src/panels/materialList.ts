// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import type { MaterialRecord } from "../engine/types";

export type ListKind = "library" | "local";

/** A local material of the part's own: a library material, or one loaded from it, is inspected and copied, never edited. */
export const editable = (list: ListKind, record: MaterialRecord | null): boolean => list === "local" && record !== null && !record.library;

/** What a copy starts from: the record without the mark of a material loaded from the library. */
export function withoutLibrary(record: MaterialRecord): MaterialRecord {
  const copy = { ...record };
  delete copy.library;
  return copy;
}

/** `name` followed by the first count from 1 that no name of `taken` has, whatever its case. */
export function freeName(name: string, taken: readonly string[]): string {
  const used = new Set(taken.map((each) => each.toLowerCase()));
  let count = 1;
  while (used.has(`${name} ${count}`.toLowerCase())) count++;
  return `${name} ${count}`;
}
