// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { createContext } from "react";

import type { CurveCategory, DrawingCurve, FrameItem, TitleBlockField, DrawingView, DrawingViewFrame, ProjectionAngle, StandardSheetSize, Vec2, Vec3, ViewSide } from "../engine/types";

/** ISO 216, portrait: width then height in millimetres. */
export const SHEET_SIZES: Record<StandardSheetSize, [number, number]> = {
  A4: [210, 297],
  A3: [297, 420],
  A2: [420, 594],
  A1: [594, 841],
  A0: [841, 1189],
};

/** ISO 5455 scales offered in lists. */
export const SCALES = ["10:1", "5:1", "2:1", "1:1", "1:2", "1:5", "1:10", "1:20", "1:50"];

/** "1:2" or "2" as a number; null when it is not a positive ratio. */
export function parseScale(text: string): number | null {
  const ratio = /^\s*(\d+(?:\.\d+)?)\s*(?::\s*(\d+(?:\.\d+)?))?\s*$/.exec(text);
  if (!ratio) return null;
  const value = Number(ratio[1]) / (ratio[2] === undefined ? 1 : Number(ratio[2]));
  return value > 0 && Number.isFinite(value) ? value : null;
}

/** A scale written: 1:2, 2:1, or 1:2.5 when neither side is whole. */
export function scaleLabel(scale: number): string {
  const round = (value: number) => String(Number(value.toFixed(4)));
  return scale >= 1 ? `${round(scale)}:1` : `1:${round(1 / scale)}`;
}

/**
 * The file a sheet is exported to: `<drawing>_<sheet>.<ext>`, the extension of a part file left
 * out of the drawing's name, characters a file system refuses and control characters made `_`.
 */
export function sheetFileName(fileName: string, sheetName: string, extension: string): string {
  return `${drawingFileName(fileName, "")}_${cleanFileName(sheetName) || "Sheet1"}.${extension}`;
}

// eslint-disable-next-line no-control-regex
const cleanFileName = (text: string) => text.replace(/[\u0000-\u001f\u007f\\/:*?"<>|\s]+/g, "_").replace(/^[_.]+|_+$/g, "");

/** The file a whole drawing is exported to, `<drawing>.<ext>`, cleaned as `sheetFileName`; without extension, the bare name. */
export function drawingFileName(fileName: string, extension: string): string {
  const base = cleanFileName(fileName.replace(/\.(mprt|step|stp|igs|iges|stl|pdf|svg|dxf)$/i, "")) || "drawing";
  return extension ? `${base}.${extension}` : base;
}

/** ISO 128-2 pair: 0.5 / 0.25 up to A3, 0.7 / 0.35 from A2. */
export function lineWeights(width: number, height: number): { thick: number; thin: number } {
  const thick = Math.max(width, height) >= SHEET_SIZES.A2[1] - 0.5 ? 0.7 : 0.5;
  return { thick, thin: thick / 2 };
}

/**
 * The pixels of the window an ISO 128-2 width takes on screen, whatever the zoom: thin, medium and thick stay apart while the exports, written by the engine, carry the
 * physical widths. Dash patterns stay in sheet millimetres, so that they scale with the drawing.
 */
export function screenPixels(width: number): number {
  if (width < 0.3) return 1;
  if (width < 0.45) return 1.25;
  if (width < 0.6) return 2;
  return 2.5;
}

/** A stroke width in sheet millimetres that shows `screenPixels(width)` at `mmPerPixel`; 0 keeps the physical width. */
export const screenStroke = (width: number, mmPerPixel: number): number => (mmPerPixel > 0 ? Math.round(screenPixels(width) * mmPerPixel * 10000) / 10000 : width);

/**
 * The width a dash pattern is measured in on screen: the physical width, but never under a pixel, so that a
 * gap (3 widths) keeps at least 3 pixels and a hidden line on a large sheet fitted to the window does not look
 * solid. 0 for `mmPerPixel`, off screen, keeps the physical width.
 */
export const dashUnit = (width: number, mmPerPixel: number): number => (mmPerPixel > 0 ? Math.max(width, Math.round(mmPerPixel * 10000) / 10000) : width);

/** Sheet millimetres per pixel of the window in the sheet shown, for the stroke widths of what it draws; 0 off screen. */
export const SheetPixel = createContext(0);

/** ISO 128-2 type 02.1: dashes of 12 line widths, gaps of 3. */
export const dashArray = (thin: number): string => `${12 * thin} ${3 * thin}`;
/** ISO 128-2 type 04.1, as section lines: long dashes of 24 widths, gaps of 3, dots of 0.5. */
export const chainArray = (thin: number): string => `${24 * thin} ${3 * thin} ${0.5 * thin} ${3 * thin}`;

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** In sheet millimetres: the ISO 7200 title block, 180 x 60 in the lower right corner of the frame. */
export function titleBlockRect(width: number): Rect {
  return { x: width - 10 - 180, y: 10, width: 180, height: 60 };
}

/**
 * The outline of the frame and of the title block, for the thumbnail of a template only: a sheet
 * draws the frame the engine gives (`sheet.frame`).
 */
export function previewFrame(width: number, height: number): { border: Rect; titleBlock: Rect } {
  return { border: { x: 10, y: 10, width: width - 20, height: height - 20 }, titleBlock: titleBlockRect(width) };
}

export const inTitleBlock = (point: Vec2, width: number): boolean => {
  const block = titleBlockRect(width);
  return point[0] >= block.x && point[0] <= block.x + block.width && point[1] >= block.y && point[1] <= block.y + block.height;
};

export interface FrameElement {
  tag: "line" | "path" | "polygon" | "circle" | "ellipse" | "text";
  attrs: Record<string, string | number>;
  text?: string;
}

/** An item of the frame the engine gives, as an SVG element in SVG coordinates (y down from the top of a sheet of height `height`). */
export function frameElement(item: FrameItem, height: number, plain = false, mmPerPixel = 0): FrameElement {
  const element = strokedElement(item, height);
  if (typeof element.attrs.strokeWidth === "number") element.attrs.strokeWidth = screenStroke(element.attrs.strokeWidth, mmPerPixel);
  if (item.kind !== "text" && item.dash) element.attrs.strokeDasharray = item.dash === "chain" ? chainArray(dashUnit(item.width, mmPerPixel)) : dashArray(dashUnit(item.width, mmPerPixel));
  // `plain` draws in the colour of the group, as a selection shows.
  if (item.kind !== "text" && item.color && !plain) element.attrs[item.kind === "fill" || item.kind === "arrow" ? "fill" : "stroke"] = item.color;
  return element;
}

function strokedElement(item: FrameItem, height: number): FrameElement {
  const x = (point: Vec2) => round(point[0]);
  const y = (point: Vec2) => round(height - point[1]);
  switch (item.kind) {
    case "line": {
      const [from, to] = item.points as [Vec2, Vec2];
      return { tag: "line", attrs: { x1: x(from), y1: y(from), x2: x(to), y2: y(to), strokeWidth: item.width } };
    }
    case "polyline":
      return { tag: "path", attrs: { d: item.points.map((point, index) => `${index === 0 ? "M" : "L"}${x(point)} ${y(point)}`).join(" ") + (item.closed ? " Z" : ""), strokeWidth: item.width } };
    case "arrow":
    case "fill":
      if (item.rings?.length) {
        // A fill of several loops, by the even-odd rule: each loop after the first starts at its index in `rings`.
        const d = item.points.map((point, index) => `${index === 0 ? "M" : item.rings?.includes(index) ? "Z M" : "L"}${x(point)} ${y(point)}`).join(" ") + " Z";
        return { tag: "path", attrs: { d, fill: "currentColor", fillRule: "evenodd", stroke: "none" } };
      }
      return { tag: "polygon", attrs: { points: item.points.map((point) => `${x(point)},${y(point)}`).join(" "), fill: "currentColor", stroke: "none" } };
    case "arc":
    case "ellipse": {
      if (item.endAngle - item.startAngle >= FULL) {
        return item.kind === "arc"
          ? { tag: "circle", attrs: { cx: x(item.center), cy: y(item.center), r: round(item.radius), strokeWidth: item.width } }
          : { tag: "ellipse", attrs: { cx: x(item.center), cy: y(item.center), rx: round(item.radius), ry: round(item.minor), transform: `rotate(${round(-item.rotation)} ${x(item.center)} ${y(item.center)})`, strokeWidth: item.width } };
      }
      const r = (item.rotation * Math.PI) / 180;
      const pointAt = (degrees: number): Vec2 => {
        const t = (degrees * Math.PI) / 180;
        const u = item.radius * Math.cos(t);
        const v = item.minor * Math.sin(t);
        return [item.center[0] + u * Math.cos(r) - v * Math.sin(r), item.center[1] + u * Math.sin(r) + v * Math.cos(r)];
      };
      const start = pointAt(item.startAngle);
      const end = pointAt(item.endAngle);
      const large = item.endAngle - item.startAngle > 180 ? 1 : 0;
      return { tag: "path", attrs: { d: `M${x(start)} ${y(start)} A${round(item.radius)} ${round(item.minor)} ${round(-item.rotation)} ${large} 0 ${x(end)} ${y(end)}`, strokeWidth: item.width } };
    }
    case "text":
      return {
        tag: "text",
        attrs: { x: x(item.at), y: y(item.at), fontSize: round(item.fontSize), textAnchor: item.anchor, fill: "currentColor", stroke: "none", ...(item.angle !== 0 ? { transform: `rotate(${round(-item.angle)} ${x(item.at)} ${y(item.at)})` } : {}) },
        text: item.text,
      };
  }
}

export interface SvgElement {
  tag: "line" | "circle" | "ellipse" | "path";
  attrs: Record<string, string | number>;
}

const round = (value: number) => Number(value.toFixed(4));
const FULL = 359.999;

/**
 * A curve of the sheet as an exact SVG element, in SVG coordinates (y down from the top of a
 * sheet of height `height`). Arcs go counterclockwise on the sheet, which is sweep 0 once y is
 * turned down.
 */
export function curveElement(curve: DrawingCurve, height: number): SvgElement {
  const x = (point: Vec2) => round(point[0]);
  const y = (point: Vec2) => round(height - point[1]);
  const at = (point: Vec2) => `${x(point)} ${y(point)}`;
  switch (curve.type) {
    case "line":
      return { tag: "line", attrs: { x1: x(curve.start), y1: y(curve.start), x2: x(curve.end), y2: y(curve.end) } };
    case "polyline":
      return { tag: "path", attrs: { d: curve.points.map((point, index) => `${index === 0 ? "M" : "L"}${at(point)}`).join(" ") } };
    case "circle": {
      const span = curve.endAngle - curve.startAngle;
      if (span >= FULL) return { tag: "circle", attrs: { cx: x(curve.center), cy: y(curve.center), r: round(curve.radius) } };
      return { tag: "path", attrs: { d: `M${at(curve.start)} A${round(curve.radius)} ${round(curve.radius)} 0 ${span > 180 ? 1 : 0} 0 ${at(curve.end)}` } };
    }
    case "ellipse": {
      const span = curve.endAngle - curve.startAngle;
      const rotation = round(-curve.rotation);
      if (span >= FULL) return { tag: "ellipse", attrs: { cx: x(curve.center), cy: y(curve.center), rx: round(curve.majorRadius), ry: round(curve.minorRadius), transform: `rotate(${rotation} ${x(curve.center)} ${y(curve.center)})` } };
      return { tag: "path", attrs: { d: `M${at(curve.start)} A${round(curve.majorRadius)} ${round(curve.minorRadius)} ${rotation} ${span > 180 ? 1 : 0} 0 ${at(curve.end)}` } };
    }
  }
}

export const isHidden = (category: CurveCategory): boolean => category.startsWith("hidden");

/** The same curve moved by `offset` and scaled by `scale` about the origin of its view: a projection at full scale laid on the sheet. */
export function laidCurve(curve: DrawingCurve, scale: number, offset: Vec2): DrawingCurve {
  const point = (p: Vec2): Vec2 => [offset[0] + scale * p[0], offset[1] + scale * p[1]];
  const base = { ...curve, start: point(curve.start), end: point(curve.end), length: curve.length * scale };
  switch (curve.type) {
    case "line":
      return { ...base, type: "line" } as DrawingCurve;
    case "polyline":
      return { ...base, type: "polyline", points: curve.points.map(point) } as DrawingCurve;
    case "circle":
      return { ...base, type: "circle", center: point(curve.center), radius: curve.radius * scale } as DrawingCurve;
    case "ellipse":
      return { ...base, type: "ellipse", center: point(curve.center), majorRadius: curve.majorRadius * scale, minorRadius: curve.minorRadius * scale } as DrawingCurve;
  }
}

/** The side of its parent a projected view goes, from where the cursor is, as the engine infers it from an origin: the axis the point is furthest along. */
export function inferSide(parentOrigin: Vec2, point: Vec2): { side: ViewSide; distance: number } {
  const dx = point[0] - parentOrigin[0];
  const dy = point[1] - parentOrigin[1];
  if (Math.abs(dx) >= Math.abs(dy)) return { side: dx >= 0 ? "right" : "left", distance: Math.abs(dx) };
  return { side: dy >= 0 ? "above" : "below", distance: Math.abs(dy) };
}

export const along = (side: ViewSide): "x" | "y" => (side === "right" || side === "left" ? "x" : "y");

/** The origin a view takes at `distance` on `side` of its parent's origin. */
export function sideOrigin(parentOrigin: Vec2, side: ViewSide, distance: number): Vec2 {
  const [x, y] = parentOrigin;
  if (side === "right") return [x + distance, y];
  if (side === "left") return [x - distance, y];
  return side === "above" ? [x, y + distance] : [x, y - distance];
}

const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const neg = (a: Vec3): Vec3 => [-a[0], -a[1], -a[2]];

/**
 * The orientation of a projected view, from the frame of its parent and the angle of the sheet
 * (ISO 5456-2): in first angle the view seen from the left goes on the right and the view from
 * above below; in third angle each view goes on the side it is seen from. The eye of the parent
 * looks along `up x right`.
 */
export function projectedOrientation(frame: Pick<DrawingViewFrame, "right" | "up">, side: ViewSide, angle: ProjectionAngle): { direction: Vec3; up: Vec3 } {
  const { right, up } = frame;
  const eye = cross(up, right);
  const towards = angle === "first" ? 1 : -1;
  if (side === "right") return { direction: towards > 0 ? right : neg(right), up };
  if (side === "left") return { direction: towards > 0 ? neg(right) : right, up };
  if (side === "below") return towards > 0 ? { direction: neg(up), up: eye } : { direction: up, up: neg(eye) };
  return towards > 0 ? { direction: up, up: neg(eye) } : { direction: neg(up), up: eye };
}

/**
 * The orientation of an auxiliary view placed along the unit `direction` from its parent: the parent
 * turned about the hinge line across `direction`, which keeps its slope on the sheet, as the engine's frame.
 */
export function auxiliaryOrientation(frame: Pick<DrawingViewFrame, "right" | "up">, direction: Vec2, angle: ProjectionAngle, reversed = false): { direction: Vec3; up: Vec3 } {
  const { right, up } = frame;
  const eye = cross(up, right);
  const [fx, fy] = angle === "first" ? [-direction[0], -direction[1]] : direction;
  const mix = (a: Vec3, ka: number, b: Vec3, kb: number): Vec3 => [ka * a[0] + kb * b[0], ka * a[1] + kb * b[1], ka * a[2] + kb * b[2]];
  const hinge = mix(right, -fy, up, fx);
  // Reversed (a section's Reverse Cut Direction): the eye turned round, the hinge kept.
  const e = reversed ? -1 : 1;
  const across = mix(eye, e * fx, hinge, -fy);
  const above = mix(eye, e * fy, hinge, fx);
  return { direction: cross(above, across), up: above };
}

/** The side a direction from the parent mostly points to. */
export function sideOfDirection(direction: Vec2): ViewSide {
  if (Math.abs(direction[0]) >= Math.abs(direction[1])) return direction[0] > 0 ? "right" : "left";
  return direction[1] > 0 ? "above" : "below";
}

/** Inferred hinge: the unit direction from the parent towards the cursor, snapped to steps of 45 degrees. */
export function snappedDirection(from: Vec2, to: Vec2): Vec2 | null {
  const dx = to[0] - from[0];
  const dy = to[1] - from[1];
  if (Math.hypot(dx, dy) < 1e-9) return null;
  const step = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * (Math.PI / 4);
  const snap = (v: number): number => (Math.abs(v) < 1e-12 ? 0 : v);
  return [snap(Math.cos(step)), snap(Math.sin(step))];
}

/** The unit vector across a hinge line, on the side of `to`; null on the line itself. */
export function acrossHinge(hinge: Vec2, from: Vec2, to: Vec2): Vec2 | null {
  const length = Math.hypot(hinge[0], hinge[1]);
  if (length < 1e-12) return null;
  const n: Vec2 = [-hinge[1] / length, hinge[0] / length];
  const towards = (to[0] - from[0]) * n[0] + (to[1] - from[1]) * n[1];
  if (Math.abs(towards) < 1e-9) return null;
  return towards > 0 ? n : [-n[0], -n[1]];
}

/** Where the origin of a view goes so that the middle of its bounds (at full scale) falls on `centre`. */
export function originForCentre(centre: Vec2, bounds: { min: Vec2; max: Vec2 }, scale: number): Vec2 {
  return [centre[0] - (scale * (bounds.min[0] + bounds.max[0])) / 2, centre[1] - (scale * (bounds.min[1] + bounds.max[1])) / 2];
}

/** A drag of a view kept to what the engine accepts: a projected view slides only along the axis of its side. */
export function constrainedDrag(view: Pick<DrawingView, "type" | "side"> & { direction?: Vec2; origin?: Vec2 }, delta: Vec2): Vec2 {
  if (isApart(view)) return delta;
  if ((view.type === "projected" || view.type === "section") && view.direction) {
    const along = delta[0] * view.direction[0] + delta[1] * view.direction[1];
    return [along * view.direction[0], along * view.direction[1]];
  }
  if ((view.type !== "projected" && view.type !== "section") || !view.side) return delta;
  return along(view.side) === "x" ? [delta[0], 0] : [0, delta[1]];
}

/** The views that move with `id` when it is dragged: itself and every view projected or cut from it, however deep; a detail view stays where it was put. */
export function movingViews(views: readonly (Pick<DrawingView, "id" | "parent"> & { type?: DrawingView["type"]; origin?: Vec2 })[], id: number): Set<number> {
  const moving = new Set([id]);
  let grown = true;
  while (grown) {
    grown = false;
    for (const view of views) {
      if (view.parent !== undefined && view.type !== "detail" && !isApart(view) && moving.has(view.parent) && !moving.has(view.id)) {
        moving.add(view.id);
        grown = true;
      }
    }
  }
  return moving;
}

/** The viewBox after a zoom by `factor` (below 1 zooms in) about `at`, which stays under the cursor. */
export function zoomedBox(box: Rect, at: Vec2, factor: number): Rect {
  return { x: at[0] - (at[0] - box.x) * factor, y: at[1] - (at[1] - box.y) * factor, width: box.width * factor, height: box.height * factor };
}

/** The whole sheet with a margin of 4 % of its larger side. */
export function fitBox(width: number, height: number): Rect {
  const margin = 0.04 * Math.max(width, height);
  return { x: -margin, y: -margin, width: width + 2 * margin, height: height + 2 * margin };
}

/** The name of a view in the navigator: base views are "Imported". */
export const viewNodeLabel = (view: Pick<DrawingView, "type" | "name" | "line"> & { direction?: Vec2 }): string =>
  `${SECTION_KINDS[view.line?.method ?? ""] ?? (view.type === "projected" && view.direction ? "Auxiliary" : VIEW_KINDS[view.type])} "${view.name}"`;

const SECTION_KINDS: Record<string, string> = { half: "Half Section", revolved: "Revolved Section", pointToPoint: "Point to Point Section" };

const VIEW_KINDS: Record<DrawingView["type"], string> = { base: "Imported", projected: "Projected", section: "Section", detail: "Detail" };

/** The fields whose value the dialog changed, a field emptied of what the model gave it going back to that default. */
export function titleBlockChanges(fields: readonly TitleBlockField[], values: Record<string, string>): Record<string, string | null> {
  const changes: Record<string, string | null> = {};
  for (const field of fields) {
    if (!field.editable || !(field.key in values) || values[field.key] === field.value) continue;
    const value = values[field.key] ?? "";
    changes[field.key] = value === "" && field.default !== "typed" ? null : value;
  }
  return changes;
}


/** A projected or section view on another sheet than its parent: placed by its own origin, not aligned with it. */
export const isApart = (view: { type?: DrawingView["type"]; origin?: Vec2 }): boolean => (view.type === "projected" || view.type === "section") && view.origin !== undefined;

/** The place a sheet goes to when moved up (-1) or down (+1) in the order of the sheets; null at either end. */
export function sheetStep(sheets: readonly { id: number }[], id: number, step: -1 | 1): number | null {
  const at = sheets.findIndex((sheet) => sheet.id === id);
  if (at < 0) return null;
  const to = at + step;
  return to < 0 || to >= sheets.length ? null : to;
}

/** The place a sheet dragged onto another takes: that of the sheet it is dropped on; null for itself or an unknown sheet. */
export function sheetDropPlace(sheets: readonly { id: number }[], dragged: number, target: number): number | null {
  if (dragged === target || !sheets.some((sheet) => sheet.id === dragged)) return null;
  const to = sheets.findIndex((sheet) => sheet.id === target);
  return to < 0 ? null : to;
}

/** The sheets a view can be moved to: every one but its own. */
export const otherSheets = <T extends { id: number }>(sheets: readonly T[], view: { sheet: number }): T[] => sheets.filter((sheet) => sheet.id !== view.sheet);

/** The sheets Move/Copy View offers: another sheet for a move, any sheet for a copy. */
export const moveCopyTargets = <T extends { id: number }>(sheets: readonly T[], view: { sheet: number }, copy: boolean): T[] => (copy ? [...sheets] : otherSheets(sheets, view));

/** A section or detail view has no meaning copied without its parent; the engine refuses it. */
export const canCopyView = (view: { type: DrawingView["type"] }): boolean => view.type === "base" || view.type === "projected";

/**
 * Where the copy of a view goes: on another sheet, at the place of the view (undefined, the engine's
 * default); on its own sheet, beside it on the right, 20 mm past its bounds when they are laid out,
 * else 80 mm to the right of its origin, kept within the frame of the sheet, to be dragged from there.
 */
export function copyOrigin(laid: { origin: Vec2; bounds: { min: Vec2; max: Vec2 } } | undefined, origin: Vec2, sameSheet: boolean, sheet: { width: number; height: number }): Vec2 | undefined {
  if (!sameSheet) return undefined;
  const placed: Vec2 = laid ? [laid.origin[0] + laid.bounds.max[0] - laid.bounds.min[0] + 20, laid.origin[1]] : [origin[0] + 80, origin[1]];
  const clamp = (value: number, high: number) => Math.min(Math.max(value, 10), high - 10);
  return [clamp(placed[0], sheet.width), clamp(placed[1], sheet.height)];
}

export interface Bounds {
  min: Vec2;
  max: Vec2;
}

/** A help line drawn while a view is dragged: the edge or centre line of another view the dragged one snapped to. */
export interface AlignLine {
  from: Vec2;
  to: Vec2;
}

/** The axes along which a dragged view is free, so that a snap does not pull it off what the engine accepts. */
export function dragAxes(view: Pick<DrawingView, "type" | "side"> & { direction?: Vec2; origin?: Vec2 }): (0 | 1)[] {
  if (isApart(view) || (view.type !== "projected" && view.type !== "section")) return [0, 1];
  if (view.direction) return [];
  if (!view.side) return [0, 1];
  return along(view.side) === "x" ? [0] : [1];
}

/** The centre first, so that it wins a tie with an edge. */
const alignKeys = (bounds: Bounds, axis: 0 | 1): number[] => [(bounds.min[axis] + bounds.max[axis]) / 2, bounds.min[axis], bounds.max[axis]];

/**
 * A view drag snapped so that the left, right or centre line, and the bottom, top or centre line, of
 * the dragged view meets one of a view in `others` within `tolerance`, on each free axis; the help
 * lines show every match once snapped, spanning both views.
 */
export function snapViewDrag(moved: Bounds, others: readonly Bounds[], delta: Vec2, tolerance: number, axes: readonly (0 | 1)[] = [0, 1]): { delta: Vec2; lines: AlignLine[] } {
  const snapped: Vec2 = [delta[0], delta[1]];
  const matched: (0 | 1)[] = [];
  for (const axis of axes) {
    let best: number | null = null;
    for (const key of alignKeys(moved, axis)) {
      for (const other of others) {
        for (const target of alignKeys(other, axis)) {
          const gap = target - (key + delta[axis]);
          if (Math.abs(gap) <= tolerance && (best === null || Math.abs(gap) < Math.abs(best) - 1e-9)) best = gap;
        }
      }
    }
    if (best !== null) {
      snapped[axis] = delta[axis] + best;
      matched.push(axis);
    }
  }
  const at: Bounds = { min: [moved.min[0] + snapped[0], moved.min[1] + snapped[1]], max: [moved.max[0] + snapped[0], moved.max[1] + snapped[1]] };
  const lines: AlignLine[] = [];
  for (const axis of matched) {
    const across = axis === 0 ? 1 : 0;
    for (const other of others) {
      for (const target of alignKeys(other, axis)) {
        if (!alignKeys(at, axis).some((key) => Math.abs(key - target) < 1e-6)) continue;
        const low = Math.min(at.min[across], other.min[across]);
        const high = Math.max(at.max[across], other.max[across]);
        lines.push(axis === 0 ? { from: [target, low], to: [target, high] } : { from: [low, target], to: [high, target] });
      }
    }
  }
  return { delta: snapped, lines };
}

/** The methods of View Alignment offered. */
export type AlignMethod = "horizontal" | "vertical" | "overlay" | "perpendicular";

/**
 * The shift that aligns point `moving` of a view with point `fixed` of the stationary one: same height,
 * same abscissa, the same place, or on the line through `fixed` square to `line`; null for a line of no length.
 */
export function alignShift(method: AlignMethod, moving: Vec2, fixed: Vec2, line?: readonly [Vec2, Vec2] | null): Vec2 | null {
  if (method === "horizontal") return [0, fixed[1] - moving[1]];
  if (method === "vertical") return [fixed[0] - moving[0], 0];
  if (method === "overlay") return [fixed[0] - moving[0], fixed[1] - moving[1]];
  if (!line) return null;
  const dx = line[1][0] - line[0][0];
  const dy = line[1][1] - line[0][1];
  const length = Math.hypot(dx, dy);
  if (length < 1e-9) return null;
  const n: Vec2 = [-dy / length, dx / length];
  const reach = (moving[0] - fixed[0]) * n[0] + (moving[1] - fixed[1]) * n[1];
  return [fixed[0] + n[0] * reach - moving[0], fixed[1] + n[1] * reach - moving[1]];
}

/** Whether a view can take `shift` within what the engine accepts: a projected view only along the axis of its side. */
export function takesShift(view: Pick<DrawingView, "type" | "side"> & { direction?: Vec2; origin?: Vec2 }, shift: Vec2): boolean {
  const kept = constrainedDrag(view, shift);
  return Math.hypot(shift[0] - kept[0], shift[1] - kept[1]) < 1e-6;
}

export const boundsCentre = (bounds: Bounds): Vec2 => [(bounds.min[0] + bounds.max[0]) / 2, (bounds.min[1] + bounds.max[1]) / 2];

/**
 * What View Alignment moves of `ids`: a view whose parent is also to be moved goes with it, as the engine
 * carries projected and section views, so it is left out. `carried` holds every view that follows one moved.
 */
export function alignedViews<T extends Pick<DrawingView, "id" | "parent"> & { type?: DrawingView["type"]; origin?: Vec2 }>(views: readonly T[], ids: readonly number[]): { moved: number[]; carried: Set<number> } {
  const carried = new Set<number>();
  const underOther = new Set<number>();
  for (const id of ids) {
    for (const follower of movingViews(views, id)) {
      carried.add(follower);
      if (follower !== id) underOther.add(follower);
    }
  }
  return { moved: ids.filter((id) => !underOther.has(id)), carried };
}

/** The views from `anchor` to `id` in the order of `list`, as a Shift click selects a range in a list; `id` alone when the anchor is not in it. */
export function viewRange(list: readonly number[], anchor: number | null, id: number): number[] {
  const from = anchor === null ? -1 : list.indexOf(anchor);
  const to = list.indexOf(id);
  if (from < 0 || to < 0) return [id];
  return list.slice(Math.min(from, to), Math.max(from, to) + 1);
}

/** Views pasted parents first, so that a view cut with its parent meets it on the sheet it goes to. */
export function pasteOrder<T extends { id: number; parent?: number }>(views: readonly T[], ids: readonly number[]): number[] {
  const depth = (id: number): number => {
    let count = 0;
    for (let view = views.find((each) => each.id === id); view?.parent !== undefined && count < views.length; count += 1) {
      const parent: number = view.parent;
      view = views.find((each) => each.id === parent);
    }
    return count;
  };
  return ids.filter((id) => views.some((view) => view.id === id)).sort((a, b) => depth(a) - depth(b));
}

/** The views selected after a click that toggles `id`. */
export const toggledViews = (selected: readonly number[], id: number): number[] => (selected.includes(id) ? selected.filter((each) => each !== id) : [...selected, id]);
