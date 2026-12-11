// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The row the rollback bar lands under when it is dropped at `y`: the last row whose middle is
 * above the pointer. The bar never goes above the first row, since a part rolled back to nothing
 * has no current feature to insert after.
 *
 * @param middles the vertical middles of the feature rows, top to bottom, in screen pixels
 * @returns the index of that row, or -1 when there is no row
 */
export function rowAbove(middles: readonly number[], y: number): number {
  if (middles.length === 0) return -1;
  const below = middles.findIndex((middle) => middle >= y);
  return below === -1 ? middles.length - 1 : Math.max(0, below - 1);
}

/**
 * The feature to make current once the bar is dropped at `y`, or null when it is the current one
 * already, so that a drop where the bar started sends nothing to the engine.
 *
 * @param ids the features of the rows, in the order of `middles`
 * @param current the current feature, the last one when the part is not rolled back
 */
export function currentAfterDrop(ids: readonly number[], middles: readonly number[], y: number, current: number): number | null {
  const id = ids[rowAbove(middles, y)];
  return id === undefined || id === current ? null : id;
}
