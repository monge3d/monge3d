// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later

/** A column never gets narrower than this, so its border stays within reach. */
export const MIN_COLUMN_WIDTH = 24;
export const MAX_COLUMN_WIDTH = 600;
const FIT_PADDING = 8;

export type ColumnWidths = Record<string, number>;

export function clampWidth(width: number): number {
  return Math.min(MAX_COLUMN_WIDTH, Math.max(MIN_COLUMN_WIDTH, Math.round(width)));
}

/**
 * A border dragged by `delta` pixels moves with the pointer when the column on its right gives way: Name, on the
 * left, takes what is left of the panel, so a column grows as its left border goes left.
 */
export function draggedWidth(start: number, delta: number): number {
  return clampWidth(start - delta);
}

/** The width that shows a column's widest content whole. */
export function fittedWidth(contents: readonly number[]): number {
  return clampWidth(Math.ceil(Math.max(0, ...contents)) + FIT_PADDING);
}

const key = (navigator: string) => `monge3d.columnWidths.${navigator}`;

/** The widths kept for a navigator, the defaults standing for a column with no usable kept width. */
export function storedWidths(navigator: string, defaults: ColumnWidths, storage?: Pick<Storage, "getItem"> | null): ColumnWidths {
  const widths = { ...defaults };
  try {
    const kept: unknown = JSON.parse((storage === undefined ? window.localStorage : storage)?.getItem(key(navigator)) ?? "null");
    if (kept && typeof kept === "object") {
      for (const id of Object.keys(defaults)) {
        const width = (kept as Record<string, unknown>)[id];
        if (typeof width === "number" && Number.isFinite(width)) widths[id] = clampWidth(width);
      }
    }
  } catch {
    // Blocked site data or a damaged entry: the defaults stand.
  }
  return widths;
}

export function keepWidths(navigator: string, widths: ColumnWidths, storage?: Pick<Storage, "setItem"> | null): void {
  try {
    (storage === undefined ? window.localStorage : storage)?.setItem(key(navigator), JSON.stringify(widths));
  } catch {
    // A private window: the widths last for the visit.
  }
}
