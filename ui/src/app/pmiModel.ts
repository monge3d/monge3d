// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import type { AnyMeasureRef, EntityNames, FrameItem, LaidPmi, LaidPmiAnnotation, ListedPmi, NamedViewSettings, PmiAnnotationType, PmiMethod, PmiPlane, PmiToleranceType, PmiType, StoredPmi, StoredPmiAnnotation, StoredPmiDimension, SurfaceFinishType, Vec2, Vec3 } from "../engine/types";
import { arrowPolygon } from "../drawing/dimension";
import { CHARACTERISTICS } from "../drawing/annotations/annotation";
import { STANDARD_VIEWS } from "../viewport/views";
import type { Target } from "./store";

/** What the graphics window draws of PMI: line segments and arrowhead triangles as flat xyz lists, and texts on their planes. */
export interface PmiDrawing {
  lines: number[];
  triangles: number[];
  texts: PmiText[];
}

/** A line of text lying on an annotation plane: `at` is its foot, in the middle or at its start, `x` its direction, `y` its up. */
export interface PmiText {
  text: string;
  at: Vec3;
  x: Vec3;
  y: Vec3;
  height: number;
  anchor: "middle" | "start" | "end";
}

export const emptyPmiDrawing = (): PmiDrawing => ({ lines: [], triangles: [], texts: [] });

/** The dimension command of the PMI tab: Rapid infers Linear, Radial or Angular from what is selected. */
export type PmiCommand = "rapid" | PmiType;

export const PMI_COMMAND_TITLES: Record<PmiCommand, string> = {
  rapid: "Rapid Dimension",
  linear: "Linear Dimension",
  radial: "Radial Dimension",
  angular: "Angular Dimension",
  chamfer: "Chamfer Dimension",
  thickness: "Thickness Dimension",
  arcLength: "Arc Length Dimension",
  ordinate: "Ordinate Dimension",
};

export const PMI_ANNOTATION_TITLES: Record<PmiAnnotationType, string> = {
  datumFeature: "Datum Feature Symbol",
  datumTarget: "Datum Target",
  featureControlFrame: "Feature Control Frame",
  note: "Note",
  surfaceFinish: "Surface Finish Symbol",
  holeCallout: "Hole and Thread Callout",
};

export const isPmiAnnotation = (pmi: Pick<StoredPmi, "type">): pmi is StoredPmiAnnotation =>
  pmi.type === "datumFeature" || pmi.type === "datumTarget" || pmi.type === "featureControlFrame" || pmi.type === "note" || pmi.type === "surfaceFinish" || pmi.type === "holeCallout";

/** The method a new dimension of a command starts with; null for Rapid, which infers it. */
export function defaultMethod(command: PmiCommand): PmiMethod | null {
  if (command === "rapid") return null;
  if (command === "linear") return "inferred";
  if (command === "radial") return "diameter";
  if (command === "ordinate") return "horizontal";
  return command;
}

/** How many objects a dimension of a command takes at most: an arc length is on one arc. */
export const mostRefsOf = (command: PmiCommand): number => (command === "arcLength" ? 1 : 2);

/** Whether a dimension has the objects it needs, so that a click on the model places it rather than taking another. */
export const pmiRefsComplete = (type: PmiCommand | undefined, refs: number): boolean => refs >= 2 || type === "radial" || type === "arcLength";

/** The fields each annotation type keeps, beside its references, plane and origin. */
const ANNOTATION_FIELDS: Record<PmiAnnotationType, readonly (keyof StoredPmiAnnotation)[]> = {
  datumFeature: ["letter", "filled"],
  datumTarget: ["letter", "number", "target", "area", "width", "height", "hatched", "at"],
  featureControlFrame: ["characteristic", "zone", "tolerance", "unequal", "cz", "material", "freeState", "projected", "datums", "composite", "segments", "between", "around"],
  note: ["text", "screen"],
  surfaceFinish: ["symbol", "ra", "allAround", "lay", "process", "standing"],
  holeCallout: [],
};

export const PMI_METHODS: Record<PmiType, [PmiMethod, string][]> = {
  linear: [
    ["inferred", "Inferred"],
    ["horizontal", "Horizontal"],
    ["vertical", "Vertical"],
    ["pointToPoint", "Point-to-Point"],
  ],
  radial: [
    ["diameter", "Diametral"],
    ["radius", "Radial"],
  ],
  angular: [["angular", "Angular"]],
  chamfer: [["chamfer", "Chamfer"]],
  thickness: [["thickness", "Thickness"]],
  arcLength: [["arcLength", "Arc Length"]],
  ordinate: [
    ["horizontal", "Horizontal"],
    ["vertical", "Vertical"],
  ],
};

export const PMI_TOLERANCES: ["none" | PmiToleranceType, string][] = [
  ["none", "No Tolerance"],
  ["equalBilateral", "Equal Bilateral"],
  ["bilateral", "Bilateral"],
  ["unilateralPlus", "Unilateral +"],
  ["unilateralMinus", "Unilateral -"],
  ["limitsTwoLines", "Limits"],
  ["basic", "Basic"],
];

/** Which deviations a tolerance type is written with. */
export function toleranceValues(type: "none" | PmiToleranceType): { upper: boolean; lower: boolean } {
  return { upper: type === "equalBilateral" || type === "bilateral" || type === "unilateralPlus" || type === "limitsTwoLines", lower: type === "bilateral" || type === "unilateralMinus" || type === "limitsTwoLines" };
}

/** The tolerance a dialog sends, its deviations limited to those its type has. */
export function toleranceOf(type: "none" | PmiToleranceType, upper: number, lower: number): StoredPmiDimension["tolerance"] {
  if (type === "none") return undefined;
  const values = toleranceValues(type);
  return { type, ...(values.upper ? { upper } : {}), ...(values.lower ? { lower } : {}) };
}

/** The model views of the part: the standard views, those the part keeps, then its flat patterns, FLAT-PATTERN#n. */
export function modelViews(named: readonly Pick<NamedViewSettings, "name">[], flatPatterns: readonly string[] = []): string[] {
  const kept = named.map((view) => view.name).filter((name) => !STANDARD_VIEWS.some((view) => view.label === name) && !flatPatterns.includes(name));
  return [...STANDARD_VIEWS.map((view) => view.label), ...kept, ...flatPatterns];
}

/**
 * The view a PMI made or displayed in `workView` records: a flat pattern view, FLAT-PATTERN#n, follows its feature and
 * is not kept with the part, so the PMI takes the default work view instead.
 */
export const recordedView = (workView: string): string => (workView.startsWith("FLAT-PATTERN#") ? STANDARD_VIEWS[0]!.label : workView);

/** Whether a PMI is drawn while `workView` is the work view. */
export const shownIn = (pmi: Pick<StoredPmi, "views" | "allViews">, workView: string): boolean => pmi.allViews || pmi.views.includes(workView);

const TYPE_NAMES: Record<PmiType | PmiAnnotationType, string> = {
  linear: "Linear",
  radial: "Radial",
  angular: "Angular",
  chamfer: "Chamfer",
  thickness: "Thickness",
  arcLength: "Arc Length",
  ordinate: "Ordinate",
  ...PMI_ANNOTATION_TITLES,
  holeCallout: "Hole Callout",
};

/** The next free name of a type, as "Linear (3)", whatever the case of those taken. */
export function nextPmiName(type: PmiType | PmiAnnotationType, taken: readonly string[]): string {
  const lower = new Set(taken.map((name) => name.toLowerCase()));
  for (let n = 1; ; n++) {
    const name = `${TYPE_NAMES[type]} (${n})`;
    if (!lower.has(name.toLowerCase())) return name;
  }
}

/** What the part keeps of a laid out PMI. */
export function storedOf(laid: LaidPmi, name: string, views: string[], allViews: boolean): StoredPmiDimension {
  const { origin, normal, xAxis } = laid.plane;
  return {
    name,
    type: laid.type,
    method: laid.method,
    refs: laid.refs,
    plane: { origin, normal, xAxis },
    origin: laid.origin,
    ...(laid.tolerance ? { tolerance: laid.tolerance } : {}),
    ...(laid.precision !== undefined ? { precision: laid.precision } : {}),
    views,
    allViews,
  };
}

/** What the part keeps of a laid out symbol or frame. */
export function storedOfAnnotation(laid: LaidPmiAnnotation, name: string, views: string[], allViews: boolean): StoredPmiAnnotation {
  const { origin, normal, xAxis } = laid.plane;
  const defined = Object.fromEntries(ANNOTATION_FIELDS[laid.type].flatMap((key) => (laid[key] === undefined ? [] : [[key, laid[key]]]))) as Partial<StoredPmiAnnotation>;
  return { name, type: laid.type, refs: laid.refs, ...(laid.dimension !== undefined ? { dimension: laid.dimension } : {}), plane: { origin, normal, xAxis }, origin: laid.origin, ...defined, views, allViews };
}

/** The letter a new datum feature symbol takes: from `start`, A, B... skipping I, O and Q as ISO does, then AA, AB... */
export function nextDatumLetter(taken: readonly string[], start = "A"): string {
  const letters = "ABCDEFGHJKLMNPRSTUVWXYZ";
  const used = new Set(taken);
  for (let n = Math.max(0, letters.indexOf(start)); ; n++) {
    const letter = n < letters.length ? letters[n]! : letters[Math.floor(n / letters.length) - 1]! + letters[n % letters.length]!;
    if (!used.has(letter)) return letter;
  }
}

function refsOf(selection: readonly Target[], names: EntityNames | null, kinds: readonly ("face" | "edge")[]): AnyMeasureRef[] {
  const refs: AnyMeasureRef[] = [];
  for (const target of selection) {
    if ((target.kind !== "face" && target.kind !== "edge") || !kinds.includes(target.kind)) continue;
    const name = (target.kind === "face" ? names?.faces : names?.edges)?.[target.id - 1];
    const body = names?.bodies.find((range) => (target.kind === "face" ? target.id >= range.firstFace && target.id < range.firstFace + range.faceCount : target.id >= range.firstEdge && target.id < range.firstEdge + range.edgeCount));
    if (name && body) refs.push({ type: target.kind, name, body: body.name } as AnyMeasureRef);
  }
  return refs;
}

/** The entities of the selection a dimension takes, faces and edges of bodies in the order picked, by their persistent names. */
export const pmiRefsOf = (selection: readonly Target[], names: EntityNames | null, most = 2): AnyMeasureRef[] => refsOf(selection, names, ["face", "edge"]).slice(-most);

/** The faces of the selection a symbol or a frame is associated with, the first one its leader ends on. */
export const pmiFaceRefsOf = (selection: readonly Target[], names: EntityNames | null): AnyMeasureRef[] => refsOf(selection, names, ["face"]).slice(0, 32);

/** What an annotation of this type is associated with: faces and edges for a note, faces for the others. */
export const pmiAnnotationRefsOf = (type: PmiAnnotationType, selection: readonly Target[], names: EntityNames | null): AnyMeasureRef[] =>
  type === "note" ? refsOf(selection, names, ["face", "edge"]).slice(0, 32) : type === "datumTarget" || type === "holeCallout" ? refsOf(selection, names, ["face"]).slice(-1) : pmiFaceRefsOf(selection, names);

/** How a camera of this orientation (a quaternion x, y, z, w) looks: along its -Z, with its +Y up. */
export function lookingOf(q: readonly [number, number, number, number]): { direction: Vec3; up: Vec3 } {
  const rotate = (v: Vec3): Vec3 => {
    const [x, y, z, w] = q;
    const tx = 2 * (y * v[2] - z * v[1]);
    const ty = 2 * (z * v[0] - x * v[2]);
    const tz = 2 * (x * v[1] - y * v[0]);
    return [v[0] + w * tx + (y * tz - z * ty), v[1] + w * ty + (z * tx - x * tz), v[2] + w * tz + (x * ty - y * tx)];
  };
  return { direction: rotate([0, 0, -1]), up: rotate([0, 1, 0]) };
}

/** Adds the display items of a symbol or a frame to a drawing; `at` and `along` take a point and a direction of its plane into the model. */
function drawItems(items: readonly FrameItem[], at: (p: Vec2) => Vec3, along: (d: Vec2) => Vec3, drawing: PmiDrawing): void {
  const segment = (a: Vec2, b: Vec2) => drawing.lines.push(...at(a), ...at(b));
  for (const item of items) {
    if (item.kind === "text") {
      const angle = (item.angle * Math.PI) / 180;
      const x = along([Math.cos(angle), Math.sin(angle)]);
      const y = along([-Math.sin(angle), Math.cos(angle)]);
      drawing.texts.push({ text: item.text, at: at(item.at), x, y, height: item.height, anchor: item.anchor });
    } else if (item.kind === "arc" || item.kind === "ellipse") {
      const steps = Math.max(8, Math.ceil(Math.abs(item.endAngle - item.startAngle) / 10));
      const turn = (item.rotation * Math.PI) / 180;
      const point = (k: number): Vec2 => {
        const angle = ((item.startAngle + ((item.endAngle - item.startAngle) * k) / steps) * Math.PI) / 180;
        const [u, v] = [item.radius * Math.cos(angle), item.minor * Math.sin(angle)];
        return [item.center[0] + u * Math.cos(turn) - v * Math.sin(turn), item.center[1] + u * Math.sin(turn) + v * Math.cos(turn)];
      };
      for (let k = 0; k < steps; k++) segment(point(k), point(k + 1));
    } else if (item.kind === "arrow" || item.kind === "fill") {
      // A fan from the first corner of the first ring: the triangles and arrowheads of symbols are convex.
      const corners = item.points.slice(0, item.rings?.[1] ?? item.points.length);
      for (let k = 1; k + 1 < corners.length; k++) drawing.triangles.push(...at(corners[0]!), ...at(corners[k]!), ...at(corners[k + 1]!));
    } else if (item.kind === "line" || item.kind === "polyline") {
      item.points.forEach((point, k, all) => {
        const next = all[k + 1] ?? (item.closed && all.length > 2 ? all[0] : undefined);
        if (next) segment(point, next);
      });
    }
  }
}

/** Adds a laid out PMI to a drawing: each point of its plane taken into the model. */
export function drawPmi(pmi: Pick<LaidPmi, "plane" | "laid"> | Pick<LaidPmiAnnotation, "plane" | "laid">, drawing: PmiDrawing): void {
  const { origin, xAxis, yAxis } = pmi.plane;
  const at = (p: Vec2): Vec3 => [origin[0] + p[0] * xAxis[0] + p[1] * yAxis[0], origin[1] + p[0] * xAxis[1] + p[1] * yAxis[1], origin[2] + p[0] * xAxis[2] + p[1] * yAxis[2]];
  const along = (d: Vec2): Vec3 => [d[0] * xAxis[0] + d[1] * yAxis[0], d[0] * xAxis[1] + d[1] * yAxis[1], d[0] * xAxis[2] + d[1] * yAxis[2]];
  if ("items" in pmi.laid) return drawItems(pmi.laid.items, at, along, drawing);
  const segment = (a: Vec2, b: Vec2) => drawing.lines.push(...at(a), ...at(b));
  const laid = pmi.laid;
  for (const line of laid.extensionLines) segment(line.start, line.end);
  if (laid.dimensionLine) segment(laid.dimensionLine.start, laid.dimensionLine.end);
  for (const arc of [laid.dimensionArc, laid.symbolArc]) {
    if (!arc) continue;
    const steps = Math.max(4, Math.ceil(Math.abs(arc.endAngle - arc.startAngle) / 6));
    const point = (k: number): Vec2 => {
      const angle = ((arc.startAngle + ((arc.endAngle - arc.startAngle) * k) / steps) * Math.PI) / 180;
      return [arc.center[0] + arc.radius * Math.cos(angle), arc.center[1] + arc.radius * Math.sin(angle)];
    };
    for (let k = 0; k < steps; k++) segment(point(k), point(k + 1));
  }
  for (const arrow of laid.arrows) for (const corner of arrowPolygon(arrow.tip, arrow.direction, laid.style)) drawing.triangles.push(...at(corner));
  if (laid.textFrame) laid.textFrame.forEach((corner, k, all) => segment(corner, all[(k + 1) % all.length]!));
  const angle = (laid.textAngle * Math.PI) / 180;
  const x = along([Math.cos(angle), Math.sin(angle)]);
  const y = along([-Math.sin(angle), Math.cos(angle)]);
  if (laid.text) drawing.texts.push({ text: laid.text, at: at(laid.textPosition), x, y, height: laid.textHeight, anchor: "middle" });
  for (const part of laid.textParts ?? []) drawing.texts.push({ text: part.text, at: at(part.position), x, y, height: part.height, anchor: "start" });
}

const SURFACE_SYMBOLS: Record<SurfaceFinishType, string> = { basic: "Basic", removal: "Removal Required", noRemoval: "Removal Prohibited" };

/** What an annotation reads: a symbol's letter, a frame's characteristic, tolerance and datums, a note's first line, a surface finish's roughness. */
export function annotationText(pmi: Pick<StoredPmiAnnotation, "type" | "letter" | "number" | "characteristic" | "zone" | "tolerance" | "material" | "datums" | "text" | "symbol" | "ra">): string {
  if (pmi.type === "datumFeature") return pmi.letter ?? "";
  if (pmi.type === "datumTarget") return `${pmi.letter ?? ""}${pmi.number ?? ""}`;
  if (pmi.type === "note") {
    const lines = (pmi.text ?? "").split("\n");
    return lines.length > 1 ? `${lines[0]} ...` : lines[0]!;
  }
  if (pmi.type === "surfaceFinish") return pmi.ra ? `Ra ${pmi.ra}` : SURFACE_SYMBOLS[pmi.symbol ?? "basic"];
  if (pmi.type === "holeCallout") return "";
  const zone = pmi.zone === "diameter" ? "Ø" : pmi.zone === "sphericalDiameter" ? "SØ" : "";
  const characteristic = CHARACTERISTICS.find(([value]) => value === pmi.characteristic)?.[1] ?? "";
  const cells = [`${characteristic} ${zone}${pmi.tolerance ?? ""}${pmi.material ? ` ${pmi.material}` : ""}`, ...(pmi.datums ?? []).map((datum) => `${datum.letter}${datum.modifier ? ` ${datum.modifier}` : ""}`)];
  return cells.join(" | ");
}

/** The label of a PMI in the PMI Navigator: its name and what it reads. */
export function pmiLabel(pmi: ListedPmi): string {
  if (pmi.type === "holeCallout") return "laid" in pmi && pmi.error === undefined && pmi.laid.lines?.[0] ? `${pmi.name} (${pmi.laid.lines[0]})` : pmi.name;
  if (isPmiAnnotation(pmi)) return `${pmi.name} (${annotationText(pmi)})`;
  return "laid" in pmi && pmi.error === undefined ? `${pmi.name} (${pmi.laid.text})` : pmi.name;
}

/** A PMI as the graphics window draws it; `name` null for one being made, which is not picked. */
export interface ShownPmi {
  name: string | null;
  normal: Vec3;
  drawing: PmiDrawing;
  /** `retained`: drawn in the retained colour, as it was last laid out. */
  look: "normal" | "retained" | "preselected" | "selected";
  /** Parallel to Screen: the point of the model it turns about, and the axes of its plane, which the view turns to its own. */
  screen?: { pivot: Vec3; x: Vec3; y: Vec3 };
}

/** How a kept PMI is drawn: selected (or dragged) over preselected over retained. */
export const pmiLook = (selected: boolean, preselected: boolean, retained: boolean): ShownPmi["look"] => (selected ? "selected" : preselected ? "preselected" : retained ? "retained" : "normal");

const inModel = (plane: Required<PmiPlane>, p: Vec2): Vec3 => [0, 1, 2].map((k) => plane.origin[k]! + p[0] * plane.xAxis[k]! + p[1] * plane.yAxis[k]!) as Vec3;

export function shownOf(name: string | null, laid: Pick<LaidPmi, "plane" | "laid"> | Pick<LaidPmiAnnotation, "plane" | "laid">, look: ShownPmi["look"]): ShownPmi {
  const drawing = emptyPmiDrawing();
  drawPmi(laid, drawing);
  const pivot = "items" in laid.laid ? laid.laid.pivot : undefined;
  return { name, normal: laid.plane.normal, drawing, look, ...(pivot ? { screen: { pivot: inModel(laid.plane, pivot), x: laid.plane.xAxis, y: laid.plane.yAxis } } : {}) };
}

/**
 * The plane of a note Parallel to Screen turned about `pivot` (a point of it, in its millimetres) so that its
 * axes are the view's `right` and `up`: laid out on it, the note keeps its origin and where its leader ends.
 */
export function facingPlane(plane: Required<PmiPlane>, pivot: Vec2, right: Vec3, up: Vec3): Required<PmiPlane> {
  const at = inModel(plane, pivot);
  const toward: Vec3 = [right[1] * up[2] - right[2] * up[1], right[2] * up[0] - right[0] * up[2], right[0] * up[1] - right[1] * up[0]];
  const d: Vec3 = [plane.origin[0] - at[0], plane.origin[1] - at[1], plane.origin[2] - at[2]];
  const [u, v, w] = [dot(d, plane.xAxis), dot(d, plane.yAxis), dot(d, plane.normal)];
  const origin = [0, 1, 2].map((k) => at[k]! + u * right[k]! + v * up[k]! + w * toward[k]!) as Vec3;
  return { origin, normal: toward, xAxis: right, yAxis: up };
}

const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** A point of the model on an annotation plane, in millimetres of the plane from its origin. */
export function onPlaneOf(plane: Required<Pick<PmiPlane, "origin" | "xAxis" | "yAxis">>, point: Vec3): Vec2 {
  const d: Vec3 = [point[0] - plane.origin[0], point[1] - plane.origin[1], point[2] - plane.origin[2]];
  return [dot(d, plane.xAxis), dot(d, plane.yAxis)];
}

/** Which of the candidate planes `plane` is: the same normal through the same origin; -1 for a plane specified otherwise. */
export function activePlaneIndex(planes: readonly Required<PmiPlane>[], plane: PmiPlane): number {
  const close = (a: Vec3, b: Vec3, tolerance: number) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) <= tolerance;
  return planes.findIndex((each) => close(each.normal, plane.normal, 1e-9) && close(each.origin, plane.origin, 1e-6));
}

/** A plane drawn while a PMI is placed: its four corners in the model; `index` among the candidates, -1 for one specified otherwise. */
export interface PlaneOutline {
  corners: [Vec3, Vec3, Vec3, Vec3];
  active: boolean;
  index: number;
}

/**
 * The planes drawn while placing: the active one, and with Display "all" the other candidates, dashed and
 * offered to a click; a square about the origin of each, `reach` millimetres from it to each side, so that it
 * frames the PMI being placed.
 */
export function planeOutlines(laid: { plane: Required<PmiPlane>; planes?: Required<PmiPlane>[] }, display: "all" | "active" | "none", reach: number, locked: boolean): PlaneOutline[] {
  if (display === "none") return [];
  const square = (plane: Required<PmiPlane>): PlaneOutline["corners"] => {
    const at = (u: number, v: number) => inModel(plane, [u * reach, v * reach]);
    return [at(-1, -1), at(1, -1), at(1, 1), at(-1, 1)];
  };
  const planes = laid.planes ?? [];
  const active = activePlaneIndex(planes, laid.plane);
  const outlines: PlaneOutline[] = [{ corners: square(laid.plane), active: true, index: active }];
  if (display === "all" && !locked) planes.forEach((plane, index) => index !== active && outlines.push({ corners: square(plane), active: false, index }));
  return outlines;
}

/** How far from its plane's origin a PMI drawn there reaches, in millimetres, at least `least`, with a margin. */
export function reachOf(plane: Required<PmiPlane>, lines: readonly number[], least = 20): number {
  let far = 0;
  for (let k = 0; k + 2 < lines.length; k += 3) far = Math.max(far, Math.hypot(lines[k]! - plane.origin[0], lines[k + 1]! - plane.origin[1], lines[k + 2]! - plane.origin[2]));
  return Math.max(least, far * 1.25);
}
