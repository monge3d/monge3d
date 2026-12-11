// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later

/** A row of a body list in a navigator. */
export interface BodyRow {
  /** The body's id in its part, `1:3`. */
  name: string;
  label: string;
  hidden: boolean;
  selected: boolean;
}

/** A part of one body needs no list: the body is the part. */
export const listsBodies = (count: number): boolean => count >= 2;

/** The name the file gave the body, else its rank in the part. */
export const bodyRowLabel = (given: string | undefined, index: number): string => given?.trim() || `Body (${index + 1})`;

/** The rows of the bodies a feature created, by their index among all rows; none when it created fewer than two. */
export function featureBodyIndices(created: readonly string[] | undefined, rows: readonly BodyRow[]): number[] {
  if (!created || !listsBodies(created.length)) return [];
  const own = new Set(created);
  const indices = rows.flatMap((row, index) => (own.has(row.name) ? [index] : []));
  return listsBodies(indices.length) ? indices : [];
}

export const BODY_ROW_HEIGHT = 20;
/** Rows a list shows before it scrolls by itself. */
export const BODY_ROWS_SHOWN = 12;
const OVERSCAN = 4;

/** The rows a list scrolled to `scrollTop` builds: those in sight and a few around them. */
export function bodyWindow(count: number, scrollTop: number, shown = BODY_ROWS_SHOWN): { start: number; end: number } {
  const first = Math.floor(Math.max(0, scrollTop) / BODY_ROW_HEIGHT);
  const start = Math.max(0, Math.min(first, count) - OVERSCAN);
  return { start, end: Math.min(count, first + shown + OVERSCAN) };
}

/** Where the list scrolls to bring row `index` into sight, or null when it is in sight. */
export function scrollToRow(index: number, scrollTop: number, shown = BODY_ROWS_SHOWN): number | null {
  const top = index * BODY_ROW_HEIGHT;
  if (top < scrollTop) return top;
  if (top + BODY_ROW_HEIGHT > scrollTop + shown * BODY_ROW_HEIGHT) return top - (shown - 1) * BODY_ROW_HEIGHT;
  return null;
}

/**
 * Whether a body of a component counts as selected: every one of its faces is, or one is while the
 * Solid Body filter makes a face stand for its body.
 */
export function bodySelected(faces: readonly number[], selectedFaces: ReadonlySet<number>, wholeBodies: boolean): boolean {
  if (faces.length === 0) return false;
  return wholeBodies ? faces.some((face) => selectedFaces.has(face)) : faces.every((face) => selectedFaces.has(face));
}
