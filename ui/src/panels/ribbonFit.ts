// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later

/** The width the overflow button takes at the right end of the ribbon, its margin included. */
export const OVERFLOW_BUTTON = 30;

/** The part of a box, `left` and `width` in client pixels, that lies inside a window `inner` wide. */
export function visibleWidth(left: number, width: number, inner: number): number {
  return Math.max(0, Math.min(left + width, inner) - Math.max(left, 0));
}

/**
 * The room the groups share: the ribbon's width less what else stands in its row, and a pixel for
 * the fractions of a scaled screen, so that a row measured as fitting never overflows.
 */
export function ribbonRoom(width: number, aside: readonly number[] = []): number {
  return Math.max(0, Math.floor(width) - 1 - aside.reduce((sum, each) => sum + each, 0));
}

/**
 * As designed with every label on one line, long small labels folded on two narrow lines, small
 * buttons with their label, icons only, the group collapsed into one button.
 */
export const STAGES = ["large", "folded", "small", "icon", "collapsed"] as const;
export const COLLAPSED = STAGES.length - 1;

/**
 * How many groups, from the left, fit in `room` pixels; the others go to the overflow menu, whose
 * button then takes `button` pixels of the room. Groups leave from the right, in order.
 */
export function shownGroups(widths: readonly number[], room: number, button = OVERFLOW_BUTTON): number {
  if (widths.reduce((sum, width) => sum + width, 0) <= room) return widths.length;
  let used = button;
  let count = 0;
  for (const width of widths) {
    if (used + width > room) break;
    used += width;
    count += 1;
  }
  return count;
}

export interface RibbonFit {
  /** The stage of each group, an index of `STAGES`. */
  stages: number[];
  /** How many groups, from the left, stay in the row; the others are in the overflow menu. */
  shown: number;
}

/**
 * `widths[group][stage]` for the five `STAGES`. Round after round, one stage a round, the groups
 * shrink one at a time from the right until the row fits; a stage no narrower than the group's
 * current width is passed over, so a group keeps its labels where they gain nothing. Only when every
 * group has gone as far as it can do groups leave for the overflow menu, collapsed widths counted.
 */
export function fitRibbon(widths: readonly (readonly number[])[], room: number, button = OVERFLOW_BUTTON): RibbonFit {
  const stages = widths.map(() => 0);
  const width = (group: number) => widths[group]?.[stages[group] ?? 0] ?? 0;
  let total = widths.reduce((sum, _, group) => sum + width(group), 0);
  for (let stage = 1; stage <= COLLAPSED; stage += 1) {
    for (let group = widths.length - 1; group >= 0; group -= 1) {
      if (total <= room) return { stages, shown: widths.length };
      const narrower = widths[group]?.[stage];
      if (narrower === undefined || narrower >= width(group)) continue;
      total += narrower - width(group);
      stages[group] = stage;
    }
  }
  if (total <= room) return { stages, shown: widths.length };
  return { stages, shown: shownGroups(widths.map((_, group) => width(group)), room, button) };
}
