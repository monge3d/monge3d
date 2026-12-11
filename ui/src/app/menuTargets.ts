// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * What a context-menu command opened on `clicked` acts on: the whole selection when the clicked row is part of a
 * selection of several, else the row alone. A menu is opened on one row, but a Shift range or a Ctrl selection
 * that includes it is what the user means.
 */
export function actedOn<T>(clicked: T, selected: readonly T[], same: (a: T, b: T) => boolean = Object.is): T[] {
  return selected.length > 1 && selected.some((each) => same(each, clicked)) ? [...selected] : [clicked];
}

/** The constraints hidden in the graphics window once `ids` are shown or hidden, the others as they were. */
export function constraintsHiddenAfter(hidden: readonly number[], ids: readonly number[], shown: boolean): number[] {
  const kept = hidden.filter((each) => !ids.includes(each));
  return shown ? kept : [...kept, ...ids];
}
