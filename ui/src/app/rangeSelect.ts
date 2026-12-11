// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later

export type NavigatorName = "part" | "assembly" | "constraint";

/** What a click in a navigator row does to the selection: `replace` it, `toggle` the row, or `add` to it. */
export interface RowPick {
  keys: string[];
  mode: "replace" | "toggle" | "add";
}

// The anchor is the row of the last plain or Ctrl click; a Shift click extends from it and leaves it where it is.
const anchors = new Map<NavigatorName, string>();
// The lead is the row the last click or arrow key reached: Shift+arrow moves it while the anchor stays.
const leads = new Map<NavigatorName, string>();
export const leadOf = (navigator: NavigatorName): string | undefined => leads.get(navigator);
export const anchorOf = (navigator: NavigatorName): string | undefined => anchors.get(navigator);
export const setAnchor = (navigator: NavigatorName, key: string | undefined): void => void (key === undefined ? anchors.delete(navigator) : anchors.set(navigator, key));

/**
 * The visible rows between the anchor and the clicked row, both included, in the order shown. An anchor that is
 * no longer a visible row (collapsed under a parent, removed) leaves the clicked row alone.
 */
export function rowsBetween(rows: readonly string[], anchor: string | undefined, clicked: string): string[] {
  const from = anchor === undefined ? -1 : rows.indexOf(anchor);
  const to = rows.indexOf(clicked);
  if (to < 0) return [];
  if (from < 0) return [clicked];
  return rows.slice(Math.min(from, to), Math.max(from, to) + 1);
}

/** The effect of a click on `clicked` among the visible `rows`; a plain or Ctrl click moves the anchor, a Shift click does not. */
export function pickRow(navigator: NavigatorName, rows: readonly string[], clicked: string, keys: { shift: boolean; toggle: boolean }): RowPick {
  leads.set(navigator, clicked);
  if (!keys.shift) {
    setAnchor(navigator, clicked);
    return { keys: [clicked], mode: keys.toggle ? "toggle" : "replace" };
  }
  return { keys: rowsBetween(rows, anchors.get(navigator), clicked), mode: keys.toggle ? "add" : "replace" };
}

/**
 * What Up or Down does among the visible `rows` when `selected` rows are selected: the neighbour of the lead row
 * (of the last selected row going down, the first going up, when the lead is not selected) is picked like a click,
 * Shift extending from the anchor. Null with nothing selected or at the end of the list, where the arrow does nothing.
 */
export function arrowPick(navigator: NavigatorName, rows: readonly string[], selected: readonly string[], key: "ArrowUp" | "ArrowDown", shift: boolean): RowPick | null {
  const selectedSet = new Set(selected);
  const chosen = rows.flatMap((row, index) => (selectedSet.has(row) ? [index] : []));
  if (chosen.length === 0) return null;
  const lead = rows.indexOf(leads.get(navigator) ?? "");
  const from = lead >= 0 && chosen.includes(lead) ? lead : key === "ArrowDown" ? chosen[chosen.length - 1]! : chosen[0]!;
  const next = rows[from + (key === "ArrowDown" ? 1 : -1)];
  return next === undefined ? null : pickRow(navigator, rows, next, { shift, toggle: false });
}

/** The `rows` whose key is among `keys`, in the order of the rows; a set keeps a range over many rows linear. */
export function rowsPicked<T>(rows: readonly T[], keys: readonly string[], keyOf: (row: T) => string): T[] {
  const wanted = new Set(keys);
  return rows.filter((row) => wanted.has(keyOf(row)));
}
