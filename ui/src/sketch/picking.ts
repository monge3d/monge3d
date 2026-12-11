// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import type { SketchItem } from "./editor";

/** What a click may designate: an object of the sketch, or a found relation's symbol, which is not selectable. */
export type PickItem = SketchItem | { kind: "found"; key: string };

/**
 * `annotation` is a constraint symbol beside a curve or a dimension text; `box` a connection's box,
 * drawn on the point it joins; `hidden` an arrowhead handle of a dimension that is not drawn because
 * its dimension is neither selected nor preselected.
 */
export type PickTier = "point" | "curve" | "axis" | "annotation" | "box" | "hidden";

export interface PickCandidate {
  item: PickItem;
  tier: PickTier;
  /** Distance to the cursor, in pixels; 0 for what is drawn under it. */
  d: number;
  /** Gives way to another candidate as near: the sketch origin and axes, reference curves. */
  minor?: boolean;
}

export const samePick = (a: PickItem, b: PickItem): boolean => a.kind === b.kind && (a.kind === "found" ? a.key === (b as { key: string }).key : a.id === (b as SketchItem).id);

/** Candidates within the same band of this width count as equally near. */
const TIE_PX = 1;
/** A point this near the cursor is drawn under it, and beats a symbol or a text drawn over it. */
const POINT_UNDER_PX = 4;

type Rank = "under" | PickTier;
const GEOMETRY_ORDER: Rank[] = ["under", "annotation", "point", "box", "curve", "axis", "hidden"];
const CONSTRAINT_ORDER: Rank[] = ["annotation", "box", "under", "point", "curve", "axis", "hidden"];

/** Orders what lies under the cursor so that the first one is what a click takes (decision 124). */
export function rankPicks(candidates: readonly PickCandidate[], selection: readonly SketchItem[], remove = false): PickItem[] {
  const constraints = !selection.some((item) => item.kind === "entity") && selection.some((item) => item.kind === "constraint");
  const order = constraints ? CONSTRAINT_ORDER : GEOMETRY_ORDER;
  const selected = (item: PickItem) => item.kind !== "found" && selection.some((other) => samePick(other, item));
  const key = (candidate: PickCandidate): number[] => [
    remove && selected(candidate.item) ? 0 : 1,
    order.indexOf(candidate.tier === "point" && candidate.d <= POINT_UNDER_PX ? "under" : candidate.tier),
    Math.floor(candidate.d / TIE_PX),
    candidate.minor ? 1 : 0,
    candidate.d,
  ];
  const keyed = candidates.map((candidate) => ({ candidate, key: key(candidate) }));
  keyed.sort((a, b) => {
    for (let index = 0; index < a.key.length; index += 1) if (a.key[index] !== b.key[index]) return a.key[index]! - b.key[index]!;
    return 0;
  });
  const ranked: PickItem[] = [];
  for (const { candidate } of keyed) if (!ranked.some((other) => samePick(other, candidate.item))) ranked.push(candidate.item);
  return ranked;
}

/** The QuickPick list: what can be selected among the candidates, in the order a click would take them; hidden handles stand for nothing. */
export function quickPickList(candidates: readonly PickCandidate[], selection: readonly SketchItem[]): SketchItem[] {
  const shown = candidates.filter((candidate) => candidate.tier !== "hidden" && candidate.item.kind !== "found");
  return rankPicks(shown, selection) as SketchItem[];
}
