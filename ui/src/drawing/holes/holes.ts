// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import type { AnnotationKind, AnnotationRequest, DrawingCurve, LaidAnnotation, Vec2 } from "../../engine/types";
import { referenceOf, type CurvePick } from "../dimension";

/** The two annotations of holes the engine lays out: Hole and Thread Callout and Hole Table. */
export const isHoleKind = (kind: AnnotationKind): kind is "holeCallout" | "holeTable" => kind === "holeCallout" || kind === "holeTable";

/** What the command asks for at each step, as cue line. */
export function holePrompt(kind: "holeCallout" | "holeTable", picked: number, editing: boolean): string {
  if (kind === "holeTable") return editing ? "Hole Table: select a new origin in the view, or drag the table on the sheet to move it" : "Hole Table: select the origin, a vertex or the centre of an arc of the view whose holes it lists";
  if (editing) return "Hole and Thread Callout: drag the callout to move it; a pick on the hole replaces its leader";
  return picked === 0 ? "Hole and Thread Callout: select a hole, by its circle or its walls, inside it or between them" : "Hole and Thread Callout: click to place the callout";
}

/** What a callout may pick: any curve but a whole circle the engine does not mark as the outline of a hole it describes. */
export const calloutCurve = (curve: DrawingCurve): boolean => curve.type !== "circle" || curve.hole === true || Math.abs(curve.endAngle - curve.startAngle) < 359.999;

/** A callout ends on the curve of its hole: a centre or an end snapped to would make it a point, which it is not. */
export const calloutPick = (pick: CurvePick): CurvePick => ({ ...pick, snap: null });

/** The origin of a hole table: a point snapped to, or a circle, which stands for its centre; a line alone is no point. */
export function holeTableRequest(pick: CurvePick): AnnotationRequest | string {
  if (!pick.snap && pick.curve.type !== "circle") return "Select a vertex, an end or the centre of an arc as the origin";
  return { kind: "holeTable", view: pick.view, references: [referenceOf(pick)] };
}

/** How the Part Navigator names a hole annotation: its first line, or the rows of the table. */
export function holeLabel(annotation: Pick<LaidAnnotation, "kind" | "lines" | "rows">): string {
  if (annotation.kind === "holeTable") return annotation.rows ? `Hole Table (${annotation.rows.length} hole${annotation.rows.length === 1 ? "" : "s"})` : "Hole Table";
  const first = annotation.lines?.[0];
  return first ? `Hole Callout "${first}"` : "Hole and Thread Callout";
}

/**
 * A click inside the outline of a hole picks the hole, as Hole and Thread Callout selects a hole feature: the
 * smallest circle the engine marks `hole` around the point, its leader ending on the circle towards the click (up and
 * to the right from the very centre). Null when no such circle surrounds the point.
 */
export function holeAround(views: readonly { view: number; curves: readonly DrawingCurve[] }[], at: Vec2): CurvePick | null {
  let best: { view: number; curve: Extract<DrawingCurve, { type: "circle" }> } | null = null;
  for (const { view, curves } of views) {
    for (const curve of curves) {
      if (curve.type !== "circle" || !curve.hole || !curve.source) continue;
      if (Math.hypot(at[0] - curve.center[0], at[1] - curve.center[1]) >= curve.radius) continue;
      if (!best || curve.radius < best.curve.radius) best = { view, curve };
    }
  }
  if (!best) return wallsAround(views, at);
  const { center, radius } = best.curve;
  const dx = at[0] - center[0];
  const dy = at[1] - center[1];
  const away = Math.hypot(dx, dy);
  const [ux, uy] = away < 1e-9 ? [Math.SQRT1_2, Math.SQRT1_2] : [dx / away, dy / away];
  return { view: best.view, curve: best.curve, snap: null, at: [center[0] + ux * radius, center[1] + uy * radius] };
}

type HoleLine = Extract<DrawingCurve, { type: "line" }>;

/**
 * A click between two parallel lines of the same hole, as a section through its axis or a side view shows its walls,
 * picks that hole: the narrowest such pair whose common stretch spans the click, its leader on the nearer line, square
 * to it. Null when no such pair surrounds the point.
 */
function wallsAround(views: readonly { view: number; curves: readonly DrawingCurve[] }[], at: Vec2): CurvePick | null {
  let best: { view: number; line: HoleLine; foot: Vec2; width: number } | null = null;
  for (const { view, curves } of views) {
    const lines = curves.filter((curve): curve is HoleLine => curve.type === "line" && typeof curve.hole === "number" && curve.length > 1e-9 && curve.source !== null);
    for (const [index, first] of lines.entries()) {
      const ux = (first.end[0] - first.start[0]) / first.length;
      const uy = (first.end[1] - first.start[1]) / first.length;
      const along = (point: Vec2) => (point[0] - first.start[0]) * ux + (point[1] - first.start[1]) * uy;
      // Along the normal (-uy, ux).
      const across = (point: Vec2) => (point[1] - first.start[1]) * ux - (point[0] - first.start[0]) * uy;
      const t = along(at);
      if (t < 0 || t > first.length) continue;
      const side = across(at);
      for (const second of lines.slice(index + 1)) {
        if (second.hole !== first.hole) continue;
        const offset = across(second.start);
        if (Math.abs(offset - across(second.end)) > 1e-4 || Math.abs(offset) < 1e-9) continue;
        const low = Math.min(along(second.start), along(second.end));
        const high = Math.max(along(second.start), along(second.end));
        if (t < low || t > high) continue;
        if (side * offset <= 0 || Math.abs(side) >= Math.abs(offset)) continue;
        const width = Math.abs(offset);
        if (best && width >= best.width) continue;
        const onFirst = Math.abs(side) <= width / 2;
        const shift = onFirst ? side : side - offset;
        best = { view, line: onFirst ? first : second, foot: [at[0] + shift * uy, at[1] - shift * ux], width };
      }
    }
  }
  return best ? { view: best.view, curve: best.line, snap: null, at: best.foot } : null;
}
