// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later

import type { AnnotationKind, DimensionReference } from "../../engine/types";
import { referenceOf, type CurvePick } from "../dimension";

/** Centerline gallery, in its order; Automatic Centerline is a command on views, not a kind. */
export const CENTRE_KINDS = ["centerMark", "boltCircle", "circularCenterline", "symmetricalCenterline", "centerline", "centerline3d"] as const;
export type CentreKind = (typeof CENTRE_KINDS)[number];

export const isCentreKind = (kind: AnnotationKind): kind is CentreKind => (CENTRE_KINDS as readonly string[]).includes(kind);

/** Bolt Circle and Circular take 3 to 32 centres and a Create, as OK ends their selection. */
export const isCircularKind = (kind: AnnotationKind): kind is "boltCircle" | "circularCenterline" => kind === "boltCircle" || kind === "circularCenterline";

/** How many picks place the centre line at once; null when it waits for Create. */
const PICKS: Record<CentreKind, number | null> = { centerMark: 1, centerline: 2, centerline3d: 1, symmetricalCenterline: 2, boltCircle: null, circularCenterline: null };

export const MOST_ON_CIRCLE = 32;

export const AUTOMATIC_CENTERLINE = "Automatic Centerline";

/** What the next pick of a centre line command is, as cue line says it. */
export function centrePrompt(kind: CentreKind, picked: number): string {
  switch (kind) {
    case "centerMark":
      return "select a circle or an arc of a view";
    case "centerline":
      return picked === 0 ? "select the first of two parallel lines" : "select the second line";
    case "centerline3d":
      return "select an outline of a cylindrical or conical face seen from the side";
    case "symmetricalCenterline":
      return picked === 0 ? "select the start point: an end, or the centre of a circle or arc" : "select the end point";
    default:
      return picked < 3 ? `select the holes counterclockwise, ${3 - picked} more at least` : `${picked} selected: select another, or Create`;
  }
}

/**
 * A pick in a centre line command: the picks it then holds and whether they place it, or what is wrong
 * with the pick. Picks are in one view.
 */
export function centrePick(kind: CentreKind, picks: CurvePick[], pick: CurvePick): { picks: CurvePick[]; place: boolean } | string {
  if (picks.length > 0 && picks[0]?.view !== pick.view) return "Select in the view of the first selection";
  if (kind === "centerMark" && pick.curve.type !== "circle") return "Select a circle or an arc";
  if (kind === "centerline" && pick.curve.type !== "line") return "Select a line";
  if (kind === "centerline3d" && pick.curve.type !== "line") return "Select an outline of a cylinder or cone seen from the side";
  if ((kind === "symmetricalCenterline" || isCircularKind(kind)) && !pick.snap && pick.curve.type !== "circle") return "Select a circle, an arc, or a point";
  // A circle is one hole whether its rim or its centre was clicked; an end of a line is one point.
  const key = (one: CurvePick) => JSON.stringify(one.curve.type === "circle" ? [one.curve.source] : [one.curve.source, one.snap?.point ?? null]);
  // A centre picked again is taken away.
  if (isCircularKind(kind) && picks.some((one) => key(one) === key(pick))) return { picks: picks.filter((one) => key(one) !== key(pick)), place: false };
  if (isCircularKind(kind) && picks.length >= MOST_ON_CIRCLE) return `At most ${MOST_ON_CIRCLE} centres`;
  const next = [...picks, pick];
  const needed = PICKS[kind];
  return { picks: next, place: needed !== null && next.length >= needed };
}

/** The reference a pick stands for: a circle whole (a centre mark, or a hole of a bolt circle, whose size its mark spans), else the point snapped to or the centre. */
export function centreReference(kind: CentreKind, pick: CurvePick): DimensionReference {
  if (kind === "symmetricalCenterline" || isCircularKind(kind)) {
    if (pick.snap && !(pick.curve.type === "circle" && pick.snap.point === "center" && kind === "boltCircle")) return referenceOf(pick);
    if (kind === "symmetricalCenterline") return { ...referenceOf({ ...pick, snap: null }), point: "center" };
  }
  return referenceOf({ ...pick, snap: null });
}
