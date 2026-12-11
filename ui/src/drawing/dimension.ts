// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import type { DimensionReference, DimensionStyle, DimensionType, DrawingCurve, DrawingCurveSource, LaidDimension, Segment2, Vec2 } from "../engine/types";

/** The filled closed arrowhead of ISO 129-1: the tip, then the two corners of its base. */
export function arrowPolygon(tip: Vec2, direction: Vec2, style: Pick<DimensionStyle, "arrowLength" | "arrowAngle">): [Vec2, Vec2, Vec2] {
  const length = Math.hypot(direction[0], direction[1]) || 1;
  const d: Vec2 = [direction[0] / length, direction[1] / length];
  const half = style.arrowLength * Math.tan((style.arrowAngle * Math.PI) / 360);
  const base: Vec2 = [tip[0] - d[0] * style.arrowLength, tip[1] - d[1] * style.arrowLength];
  return [tip, [base[0] - d[1] * half, base[1] + d[0] * half], [base[0] + d[1] * half, base[1] - d[0] * half]];
}

/** SVG coordinates are y down: the text sits with the middle of its foot at `textPosition`, turned counterclockwise by `textAngle` on the sheet. */
export function textTransform(laid: Pick<LaidDimension, "textPosition" | "textAngle">, height: number): string {
  const x = round(laid.textPosition[0]);
  const y = round(height - laid.textPosition[1]);
  return laid.textAngle === 0 ? `translate(${x} ${y})` : `translate(${x} ${y}) rotate(${round(-laid.textAngle)})`;
}

const round = (value: number): number => Math.round(value * 1000) / 1000;

export interface Snap {
  kind: "end" | "center";
  at: Vec2;
  point: "start" | "end" | "center";
}

/** What the cursor designates on a view: a curve, or one of its ends or its centre. */
export interface CurvePick {
  view: number;
  curve: DrawingCurve;
  snap: Snap | null;
  /** The cursor, kept as `near` for a silhouette. */
  at: Vec2;
}

const distance = (a: Vec2, b: Vec2): number => Math.hypot(a[0] - b[0], a[1] - b[1]);

function toSegment(point: Vec2, a: Vec2, b: Vec2): number {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const length2 = dx * dx + dy * dy;
  const t = length2 === 0 ? 0 : Math.max(0, Math.min(1, ((point[0] - a[0]) * dx + (point[1] - a[1]) * dy) / length2));
  return distance(point, [a[0] + t * dx, a[1] + t * dy]);
}

/** Whether `angle` (degrees) lies on the arc from `start` counterclockwise to `end`. */
function onArc(angle: number, start: number, end: number): boolean {
  if (end - start >= 360 - 1e-9) return true;
  const turned = (((angle - start) % 360) + 360) % 360;
  return turned <= end - start + 1e-9;
}

/** How far a point of the sheet is from a curve laid on it. */
export function distanceToCurve(curve: DrawingCurve, point: Vec2): number {
  switch (curve.type) {
    case "line":
      return toSegment(point, curve.start, curve.end);
    case "polyline": {
      let best = Infinity;
      curve.points.forEach((at, index) => {
        const before = curve.points[index - 1];
        if (before) best = Math.min(best, toSegment(point, before, at));
      });
      return best;
    }
    case "circle": {
      const angle = (Math.atan2(point[1] - curve.center[1], point[0] - curve.center[0]) * 180) / Math.PI;
      if (onArc(angle, curve.startAngle, curve.endAngle)) return Math.abs(distance(point, curve.center) - curve.radius);
      return Math.min(distance(point, curve.start), distance(point, curve.end));
    }
    case "ellipse": {
      const rotation = (curve.rotation * Math.PI) / 180;
      let best = Infinity;
      let previous: Vec2 | null = null;
      const span = curve.endAngle - curve.startAngle;
      const steps = 72;
      for (let index = 0; index <= steps; index++) {
        const t = ((curve.startAngle + (span * index) / steps) * Math.PI) / 180;
        const u = curve.majorRadius * Math.cos(t);
        const v = curve.minorRadius * Math.sin(t);
        const at: Vec2 = [curve.center[0] + u * Math.cos(rotation) - v * Math.sin(rotation), curve.center[1] + u * Math.sin(rotation) + v * Math.cos(rotation)];
        if (previous) best = Math.min(best, toSegment(point, previous, at));
        previous = at;
      }
      return best;
    }
  }
}

/** The points Monge3D snaps to on a curve: its ends, and the centre of a circle, an arc or an ellipse. A closed curve has no ends. */
export function snapPoints(curve: DrawingCurve): Snap[] {
  const out: Snap[] = [];
  const closed = (curve.type === "circle" || curve.type === "ellipse") && curve.endAngle - curve.startAngle >= 360 - 1e-9;
  if (!closed && distance(curve.start, curve.end) > 1e-9) out.push({ kind: "end", at: curve.start, point: "start" }, { kind: "end", at: curve.end, point: "end" });
  if (curve.type === "circle" || curve.type === "ellipse") out.push({ kind: "center", at: curve.center, point: "center" });
  return out;
}

/**
 * The object under the cursor among the curves of the views: an end or a centre within `radius`
 * first, as snap points win over the curve they belong to, else the nearest curve within
 * `radius`. A centre is only offered for a curve the cursor is near or inside.
 */
export function pickNear(views: readonly { view: number; curves: readonly DrawingCurve[] }[], at: Vec2, radius: number, snaps = true): CurvePick | null {
  let snapped: { pick: CurvePick; distance: number } | null = null;
  let nearest: { pick: CurvePick; distance: number } | null = null;
  for (const { view, curves } of views) {
    for (const curve of curves) {
      // Made by the cut of a section view: nothing of the model to measure.
      if (!curve.source) continue;
      const away = distanceToCurve(curve, at);
      for (const snap of snaps ? snapPoints(curve) : []) {
        const gap = distance(snap.at, at);
        const reachable = snap.kind === "end" || away <= radius || (curve.type === "circle" && distance(curve.center, at) < curve.radius);
        if (gap <= radius && reachable && (!snapped || gap < snapped.distance)) snapped = { pick: { view, curve, snap, at }, distance: gap };
      }
      if (away <= radius && (!nearest || away < nearest.distance)) nearest = { pick: { view, curve, snap: null, at }, distance: away };
    }
  }
  return snapped?.pick ?? nearest?.pick ?? null;
}

const isSilhouette = (curve: DrawingCurve): boolean => typeof curve.source === "object" && curve.source !== null && "silhouette" in curve.source;

/**
 * A pick as a set takes it, a point: an end or centre snapped to stays, a line or polyline becomes
 * its end nearest the cursor, a circle, an arc or an ellipse its centre. A line square to the
 * measurement has both ends at the same distance along it, so the end chosen measures the edge.
 */
export function setPointOf(pick: CurvePick): CurvePick {
  if (pick.snap) return pick;
  const snaps = snapPoints(pick.curve);
  const centre = snaps.find((snap) => snap.kind === "center");
  if (centre) return { ...pick, snap: centre };
  const ends = snaps.filter((snap) => snap.kind === "end");
  const nearest = ends.reduce<Snap | null>((best, snap) => (!best || distance(snap.at, pick.at) < distance(best.at, pick.at) ? snap : best), null);
  return nearest ? { ...pick, snap: nearest } : pick;
}

/** The reference a pick stands for in a dimension request. */
export function referenceOf(pick: CurvePick): DimensionReference {
  const reference: DimensionReference = { source: pick.curve.source as DrawingCurveSource };
  if (pick.snap) reference.point = pick.snap.point;
  if (isSilhouette(pick.curve)) reference.near = [round(pick.at[0]), round(pick.at[1])];
  return reference;
}

/**
 * Whether a point reference, given as an end of its projected curve, was taken by the engine at
 * the end shown. The end of a projected curve is assumed to be the end of its edge of the same
 * name, which a piece of an edge partly hidden does not keep: when no extension line of the laid
 * out dimension starts within the gap of the end shown, the other end was measured.
 */
export function measuredAtMarker(laid: Pick<LaidDimension, "extensionLines">, marker: Vec2, gap: number): boolean {
  if (laid.extensionLines.length === 0) return true;
  return laid.extensionLines.some((line: Segment2) => distance(line.start, marker) <= gap + 0.05);
}

/** The extension lines of a laid out dimension, or of every member of a set as `drawingDimension.infer` gives it. */
export function allExtensionLines(laid: Pick<LaidDimension, "extensionLines"> & { members?: Pick<LaidDimension, "extensionLines">[] }): Segment2[] {
  return (laid.members ?? [laid]).flatMap((member) => member.extensionLines);
}

/** Whether a reference names the same object, and the same point of it, as one already picked: a set takes each point once. */
export const alreadyPicked = (references: readonly DimensionReference[], reference: DimensionReference): boolean =>
  references.some((each) => JSON.stringify(each.source) === JSON.stringify(reference.source) && each.point === reference.point);

export const otherEnd =(point: "start" | "end"): "start" | "end" => (point === "start" ? "end" : "start");

/** Measurement methods for each dimension command, with the type each asks the engine for. */
export type MeasurementMethod = "inferred" | "horizontal" | "vertical" | "pointToPoint" | "perpendicular" | "cylindrical" | "angular" | "radial" | "diametral" | "chamfer" | "thickness" | "arcLength";

export const METHOD_TYPES: Record<MeasurementMethod, DimensionType | "inferred"> = {
  inferred: "inferred",
  horizontal: "horizontal",
  vertical: "vertical",
  pointToPoint: "aligned",
  perpendicular: "perpendicular",
  cylindrical: "cylindrical",
  angular: "angular",
  radial: "radius",
  diametral: "diameter",
  chamfer: "chamfer",
  thickness: "thickness",
  arcLength: "arcLength",
};

export const METHOD_LABELS: Record<MeasurementMethod, string> = {
  inferred: "Inferred",
  horizontal: "Horizontal",
  vertical: "Vertical",
  pointToPoint: "Point-to-Point",
  perpendicular: "Perpendicular",
  cylindrical: "Cylindrical",
  angular: "Angular",
  radial: "Radial",
  diametral: "Diametral",
  chamfer: "Chamfer",
  thickness: "Thickness",
  arcLength: "Arc Length",
};

export type DimensionCommandName = "rapid" | "linear" | "radial" | "angular" | "ordinate" | "chamfer" | "thickness" | "arcLength";

export const COMMAND_METHODS: Record<DimensionCommandName, { title: string; methods: MeasurementMethod[] }> = {
  rapid: { title: "Quick Dimension", methods: ["inferred", "horizontal", "vertical", "pointToPoint", "perpendicular", "cylindrical", "angular", "radial", "diametral"] },
  linear: { title: "Linear Dimension", methods: ["horizontal", "vertical", "pointToPoint", "perpendicular", "cylindrical"] },
  radial: { title: "Radial Dimension", methods: ["radial", "diametral"] },
  angular: { title: "Angular Dimension", methods: ["angular"] },
  ordinate: { title: "Ordinate Dimension", methods: ["horizontal", "vertical"] },
  chamfer: { title: "Chamfer Dimension", methods: ["chamfer"] },
  thickness: { title: "Thickness Dimension", methods: ["thickness"] },
  arcLength: { title: "Arc Length Dimension", methods: ["arcLength"] },
};

/** The commands that pick whole curves, never an end or a centre: a chamfer line, the curves of a wall, an arc. */
export const curvesOnly = (name: DimensionCommandName): boolean => name === "chamfer" || name === "thickness" || name === "arcLength";
/** How many objects a dimension command takes before a click places it, and at most. */
export const picksOf = (name: DimensionCommandName, set: SetMethod): { least: number; most: number } =>
  name === "arcLength" ? { least: 1, most: 1 } : name === "thickness" ? { least: 2, most: 2 } : { least: set === "none" ? 1 : 2, most: mostPicks(set) };

/** What a dimension command asks for once `picked` objects are picked. */
export function nextPickPrompt(name: DimensionCommandName, set: SetMethod, picked: number): string {
  if (curvesOnly(name)) {
    const { least, most } = picksOf(name, set);
    if (picked < least) return "select the second curve";
    if (picked >= most) return "click to place the text";
  }
  if (set !== "none") return picked === 1 ? "select the next point" : "select the next point, or click (Ctrl+click over the part, or Enter) to place the set";
  return picked === 1 ? "select a second object, or click to place the text" : "click to place the text";
}

/** Limits and Fits are on a size: not on a radius, an angle or an arc length, which the engine refuses. */
export const takesFit = (type: DimensionType | undefined): boolean => type !== "radius" && type !== "angular" && type !== "arcLength";

/** Linear's Dimension Set method, and Ordinate's set. A set takes points only, measured horizontally or vertically. */
export type SetMethod = "none" | "chain" | "baseline" | "ordinate";
export const SET_METHODS: [SetMethod, string][] = [
  ["none", "None"],
  ["chain", "Chain"],
  ["baseline", "Baseline"],
];
export const SET_LINEAR_METHODS: MeasurementMethod[] = ["horizontal", "vertical"];
/** How many objects a command takes: a set up to the engine's 64, a chamfer its line and a reference line. */
export const mostPicks = (set: SetMethod): number => (set === "none" ? 2 : 64);

/** The Part Navigator node of a dimension: its kind, then what it reads, every member of a set in order. */
export function dimensionNode(set: SetMethod | undefined, texts: readonly string[]): { kind: string; text: string } {
  const kind = set === "chain" ? "Chain Dimension" : set === "baseline" ? "Baseline Dimension" : set === "ordinate" ? "Ordinate Dimension" : "Dimension";
  return { kind, text: texts.length > 0 ? `"${texts.join(", ")}"` : "" };
}
