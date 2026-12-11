// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import type { AnnotationFields, AnnotationKind, DualPlacement, AnnotationLeader, AnnotationRequest, DimensionTolerance, DimensionType, FrameRow, GeometricCharacteristic, HatchBoundary, LaidAnnotation, SurfaceLay, ToleranceType, Vec2, WeldSymbolType } from "../../engine/types";
import { referenceOf, type CurvePick } from "../dimension";
import { centrePrompt, isCentreKind } from "./centerlines";
import { holeLabel, holePrompt, isHoleKind } from "../holes/holes";
import { balloonPrompt, isTableKind, tableLabel } from "../tables/tables";
import { t } from "../../i18n/i18n";

/** An annotation command of the Annotation group, or the dialog of one being edited. */
export interface AnnotationCommand {
  kind: "annotation";
  annotation: AnnotationKind;
  /** The annotation edited; null while new ones are placed. */
  id: number | null;
  fields: AnnotationFields;
  arrow: "arrow" | "dot" | "none";
  stub: boolean;
  /** The terminating objects picked for the leaders of the next one, each with the pick that made it when on a curve. */
  leaders: { pick: CurvePick | null; leader: AnnotationLeader }[];
  /** The curves a centre mark or a centreline is made on. */
  references: CurvePick[];
  at: Vec2 | null;
  preview: LaidAnnotation | null;
  error: string;
  /** Editing: whether the annotation has leaders as placed, which all around needs. */
  placedLeaders?: boolean;
  /** A crosshatch or an area fill: Point in Region or Boundary Curves, and the boundary picked again while editing. */
  hatchMode?: "point" | "curves";
  boundary?: HatchBoundary;
  /** A balloon: the next click on a balloon stacks the component picked on it rather than placing one. */
  stacking?: boolean;
}

/** The fields of a tolerance as typed in a dialog. */
export interface ToleranceForm {
  type: ToleranceType | "none";
  upper: string;
  lower: string;
  fit: string;
  fitDisplay: "class" | "classDeviations" | "deviations";
  precision: string;
}

/** Edit of a dimension: its text, precision, appended text and tolerance. */
export interface DimensionEditDialog {
  kind: "dimensionEdit";
  id: number;
  text: string;
  measuredText: string;
  /** The type of the dimension, which tells whether it takes Limits and Fits. */
  dimensionType?: DimensionType;
  precision: string;
  before: string;
  after: string;
  /** "": as the sheet says. */
  dual: DualPlacement | "none" | "";
  tolerance: ToleranceForm;
  error: string;
}

/** Where a dual dimension writes the other unit, as the Sheet and Edit Dimension dialogs offer it. */
export const DUAL_PLACEMENTS: [DualPlacement | "none", string][] = [
  ["none", "None"],
  ["after", "After"],
  ["below", "Below"],
  ["above", "Above"],
];

export const KIND_TITLES: Record<AnnotationKind, string> = {
  note: "Note",
  featureControlFrame: "Feature Control Frame",
  datumFeature: "Datum Feature Symbol",
  datumTarget: "Datum Target",
  surfaceFinish: "Surface Finish Symbol",
  weld: "Weld Symbol",
  centerMark: "Center Mark",
  centerline: "2D Centerline",
  centerline3d: "3D Centerline",
  boltCircle: "Bolt Circle Centerline",
  circularCenterline: "Circular Centerline",
  symmetricalCenterline: "Symmetrical Centerline",
  holeCallout: "Hole and Thread Callout",
  holeTable: "Hole Table",
  balloon: "Balloon",
  partsList: "Parts List",
  tabularNote: "Tabular Note",
  revisionTable: "Revision Table",
  crosshatch: "Crosshatch",
  areaFill: "Area Fill",
};

export const isHatchKind = (kind: AnnotationKind): kind is "crosshatch" | "areaFill" => kind === "crosshatch" || kind === "areaFill";

/** Patterns of a crosshatch (its default xhatch.chx materials) and of an area fill. */
export const CROSSHATCH_PATTERNS: [string, string][] = [
  ["general", "Iron / General Use (ISO 128-50)"],
  ["steel", "Steel"],
  ["bronze", "Bronze, Brass, Copper"],
  ["lead", "Zinc, Lead"],
];
export const FILL_PATTERNS: [string, string][] = [
  ["solid", "Solid"],
  ["dots", "Dots (Sand)"],
];

/** ISO 1101, grouped as Characteristic list is: form, orientation, location, profile, runout. */
export const CHARACTERISTICS: [GeometricCharacteristic, string][] = [
  ["straightness", "Straightness"],
  ["flatness", "Flatness"],
  ["circularity", "Circularity"],
  ["cylindricity", "Cylindricity"],
  ["parallelism", "Parallelism"],
  ["perpendicularity", "Perpendicularity"],
  ["angularity", "Angularity"],
  ["position", "Position"],
  ["concentricity", "Concentricity / Coaxiality"],
  ["symmetry", "Symmetry"],
  ["lineProfile", "Profile of a Line"],
  ["surfaceProfile", "Profile of a Surface"],
  ["circularRunout", "Circular Runout"],
  ["totalRunout", "Total Runout"],
];

/** ISO 1101: form tolerances refer to no datum. */
export const FORM_CHARACTERISTICS: readonly GeometricCharacteristic[] = ["straightness", "flatness", "circularity", "cylindricity"];

/** ISO 1101: Ø where the zone is a circle or a cylinder (an axis or a point), SØ a sphere (a point located); the engine refuses the others. */
export function zoneShapes(characteristic: GeometricCharacteristic): ("diameter" | "sphericalDiameter")[] {
  if (characteristic === "position") return ["diameter", "sphericalDiameter"];
  return ["straightness", "parallelism", "perpendicularity", "angularity", "concentricity"].includes(characteristic) ? ["diameter"] : [];
}

/** The zone a characteristic just chosen opens on: Ø for a position, none for the others, where Ø is for an axis only. */
export const defaultZone = (characteristic: GeometricCharacteristic): "diameter" | "" => (characteristic === "position" ? "diameter" : "");

export const WELD_SYMBOLS: [WeldSymbolType, string][] = [
  ["fillet", "Fillet"],
  ["squareButt", "Square Butt"],
  ["singleV", "Single V Butt"],
  ["singleBevel", "Single Bevel Butt"],
  ["singleU", "Single U Butt"],
  ["spot", "Spot@@weld"],
  ["plug", "Plug or Slot"],
  ["seam", "Seam"],
];

export const LAYS: [SurfaceLay | "", string][] = [
  ["", "None"],
  ["parallel", "= Parallel"],
  ["perpendicular", "Perpendicular"],
  ["crossed", "X Crossed"],
  ["multidirectional", "M Multidirectional"],
  ["circular", "C Circular"],
  ["radial", "R Radial"],
  ["particulate", "P Particulate"],
];

/** Tolerance types, in its order; "+ Limit Two Lines" only, the upper limit above. */
export const TOLERANCE_TYPES: [ToleranceType | "none", string][] = [
  ["none", "No Tolerance"],
  ["equalBilateral", "Equal Bilateral"],
  ["bilateral", "Bilateral"],
  ["unilateralPlus", "Unilateral Above"],
  ["unilateralMinus", "Unilateral Below"],
  ["limitsTwoLines", "Limits Two Lines"],
  ["fit", "Limits and Fits"],
  ["basic", "Basic"],
  ["reference", "Reference"],
];

/** Common ISO 286 classes offered as the user types a fit; any class of the tables is accepted. */
export const FIT_CLASSES = ["H6", "H7", "H8", "H9", "H11", "G7", "F7", "F8", "E9", "D10", "JS7", "K7", "M7", "N7", "P7", "R7", "S7", "h6", "h7", "h9", "h11", "g6", "f7", "e8", "d9", "js6", "k6", "m6", "n6", "p6", "r6", "s6"];

const DEFAULT_FIELDS: Record<AnnotationKind, AnnotationFields> = {
  note: { text: "", height: 3.5, underline: false, align: "left" },
  featureControlFrame: { characteristic: "position", zone: "diameter", tolerance: "0.1", material: "", datums: [] },
  datumFeature: { letter: "A", filled: true },
  datumTarget: { letter: "A", number: 1, target: "point" },
  surfaceFinish: { symbol: "removal", ra: "3.2", allAround: false },
  weld: { symbol: "fillet", side: "arrow", size: "a5", field: false, allAround: false },
  centerMark: {},
  centerline: {},
  centerline3d: {},
  boltCircle: { full: true },
  circularCenterline: { full: true },
  symmetricalCenterline: {},
  holeCallout: {},
  holeTable: {},
  balloon: {},
  partsList: {},
  revisionTable: {},
  tabularNote: {},
  crosshatch: { pattern: "general", distance: 3, angle: 45, islands: true },
  areaFill: { pattern: "solid", distance: 3, angle: 45, islands: true },
};

export const defaultFields = (kind: AnnotationKind): AnnotationFields => structuredClone(DEFAULT_FIELDS[kind]);

/** What a command asks for at each step, as cue line. */
export function annotationPrompt(command: Pick<AnnotationCommand, "annotation" | "leaders" | "references" | "id" | "hatchMode" | "stacking">): string {
  const title = KIND_TITLES[command.annotation];
  if (isHoleKind(command.annotation)) return holePrompt(command.annotation, command.leaders.length, command.id !== null);
  if (command.annotation === "balloon") return balloonPrompt(command.leaders.length, command.id !== null, command.stacking === true);
  if (isTableKind(command.annotation)) return `${title}: drag it on the sheet to move it; OK applies the changes`;
  if (isHatchKind(command.annotation)) {
    const editing = command.id !== null ? "; OK applies the changes" : "";
    return command.hatchMode === "curves"
      ? `${title}: select the curves around the region (${command.references.length} selected), then ${command.id !== null ? "OK" : "Create"}`
      : `${title}: click inside a region bounded by the curves of a view; notes inside stay unhatched${editing}`;
  }
  if (isCentreKind(command.annotation)) return `${title}: ${centrePrompt(command.annotation, command.references.length)}`;
  switch (command.annotation) {
    case "datumFeature":
      return `${title}: ${command.leaders.length === 0 ? "select the feature the triangle stands on, or its extension" : "click to place the letter"}`;
    case "weld":
      return `${title}: ${command.leaders.length === 0 ? "click the joint the arrow points to" : "click to place the reference line"}`;
    case "datumTarget":
      return `${title}: ${command.leaders.length === 0 ? "select the edge the target lies on, or click the target inside a face" : "click to place the symbol"}`;
    case "featureControlFrame":
      return `${title}: select the feature for a leader, or a dimension to attach to; click to place; Close ends the command`;
    default:
      return `${title}: select objects for leaders, or click to place${command.id !== null ? "; OK applies the changes" : "; Close ends the command"}`;
  }
}

export const leaderOf = (pick: CurvePick): AnnotationLeader => ({ reference: referenceOf(pick), at: [round(pick.at[0]), round(pick.at[1])] });

const round = (value: number): number => Math.round(value * 1000) / 1000;

/** Whether a click on an object adds a leader in this command, rather than placing the annotation. */
export function takesLeader(command: Pick<AnnotationCommand, "annotation" | "leaders">): boolean {
  if (isCentreKind(command.annotation) || command.annotation === "holeTable" || isTableKind(command.annotation) || isHatchKind(command.annotation)) return false;
  if (command.annotation === "holeCallout" || command.annotation === "balloon") return command.leaders.length === 0;
  if (command.annotation === "datumFeature" || command.annotation === "datumTarget" || command.annotation === "weld" || command.annotation === "surfaceFinish") return command.leaders.length === 0;
  return command.leaders.length < 8;
}

/** The datums typed, blanks dropped; none for a form tolerance (ISO 1101). */
function datumsToSend(datums: FrameRow["datums"], characteristic: GeometricCharacteristic | undefined): { letter: string; modifier?: "M" | "L" }[] {
  if (FORM_CHARACTERISTICS.includes(characteristic ?? "position")) return [];
  return (datums ?? []).filter((datum) => datum.letter.trim() !== "").map((datum) => ({ letter: datum.letter.trim().toUpperCase(), ...(datum.modifier ? { modifier: datum.modifier } : {}) }));
}

/** A row of a frame as the engine takes it: empty choices and false flags left out, no characteristic in a composite frame. */
export function rowToSend(row: FrameRow, composite: boolean): FrameRow {
  const out: FrameRow = { tolerance: row.tolerance.trim() };
  if (!composite && row.characteristic) out.characteristic = row.characteristic;
  if (row.zone) out.zone = row.zone;
  if (row.unequal?.trim()) out.unequal = row.unequal.trim();
  if (row.cz) out.cz = true;
  if (row.material) out.material = row.material;
  if (row.freeState) out.freeState = true;
  if (row.projected !== undefined) out.projected = row.projected.trim();
  const datums = datumsToSend(row.datums, composite ? undefined : row.characteristic);
  if (datums.length > 0) out.datums = datums;
  return out;
}

/** What stops the rows of a frame from being sent: a row whose tolerance is still empty. */
export function rowsProblem(fields: AnnotationFields): string | null {
  const empty = (fields.segments ?? []).findIndex((row) => row.tolerance.trim() === "");
  return empty < 0 ? null : `Type the tolerance of row ${empty + 2}, or remove the row`;
}

/** A row's characteristic once the frame is no longer composite: that of the first row when it had none. */
export const singleRows = (fields: AnnotationFields): FrameRow[] => (fields.segments ?? []).map((row) => ({ ...row, characteristic: row.characteristic ?? fields.characteristic ?? "position" }));

/** The fields a kind sends, only those it has: a field emptied in a dialog is left out, or null in an update. */
export function fieldsFor(kind: AnnotationKind, fields: AnnotationFields, update: boolean): Record<string, unknown> {
  const keys: Record<AnnotationKind, (keyof AnnotationFields)[]> = {
    note: ["text", "height", "underline", "align"],
    featureControlFrame: ["characteristic", "zone", "tolerance", "unequal", "cz", "material", "freeState", "projected", "datums", "composite", "segments", "between", "around"],
    datumFeature: ["letter", "filled"],
    datumTarget: ["letter", "number", "target", "area", "width", "height", "hatched"],
    surfaceFinish: ["symbol", "ra", "allAround", "lay", "process"],
    weld: ["symbol", "side", "size", "length", "field", "allAround", "process", ...(fields.side === "both" ? (["otherSymbol", "otherSize", "otherLength"] as const) : [])],
    centerMark: ["extension"],
    centerline: ["extension"],
    centerline3d: ["extension"],
    boltCircle: ["extension", "full"],
    circularCenterline: ["extension", "full"],
    symmetricalCenterline: ["extension"],
    holeCallout: [],
    holeTable: [],
    balloon: ["shape", "stackDirection", "stackSpacing"],
    partsList: ["scope"],
    revisionTable: [],
    tabularNote: [],
    crosshatch: ["pattern", "distance", "angle", "color", "lineWidth", "islands"],
    areaFill: ["pattern", "distance", "angle", "color", "lineWidth", "islands"],
  };
  const out: Record<string, unknown> = {};
  for (const key of keys[kind]) {
    const value = fields[key];
    const empty = value === undefined || value === "" || (typeof value === "number" && !Number.isFinite(value));
    if (key === "datums") {
      const typed = (fields.datums ?? []).some((datum) => datum.letter.trim() !== "");
      if (typed || update) out.datums = datumsToSend(fields.datums, fields.characteristic);
    } else if (key === "segments") {
      const rows = (fields.segments ?? []).map((row) => rowToSend(row, fields.composite === true));
      if (rows.length > 0) out.segments = rows;
      else if (update) out.segments = null;
    } else if (key === "projected" || (key === "between" && value !== undefined)) {
      // An empty projected length still asks for the P: the length is then a dimension of the view.
      if (value !== undefined) out[key] = typeof value === "string" ? value.trim() : value;
      else if (update) out[key] = null;
    } else if ((key === "cz" || key === "freeState" || key === "composite" || key === "hatched") && value === false && kind === "featureControlFrame") {
      if (update) out[key] = null;
    } else if (!empty) out[key] = typeof value === "string" && key !== "text" ? value.trim() : value;
    else if (update && key !== "text" && key !== "characteristic" && key !== "symbol" && key !== "tolerance" && key !== "letter" && key !== "number" && key !== "target") out[key] = null;
  }
  return out;
}

/** The request that places the annotation of a command at `at`: in the view of its leaders, else in the view under the cursor so that it follows the view, else on the sheet. */
export function annotationRequest(command: AnnotationCommand, at: Vec2, sheet: number, viewUnder: number | null): AnnotationRequest | string {
  const rows = rowsProblem(command.fields);
  if (rows) return rows;
  const leaderViews = new Set(command.leaders.flatMap((each) => (each.pick ? [each.pick.view] : [])));
  if (leaderViews.size > 1) return "The leaders of one annotation end in one view";
  const view = leaderViews.size === 1 ? [...leaderViews][0] : viewUnder;
  const request: AnnotationRequest = { kind: command.annotation, ...(fieldsFor(command.annotation, command.fields, false) as AnnotationFields), origin: [round(at[0]), round(at[1])] };
  if (view !== null && view !== undefined) request.view = view;
  else request.sheet = sheet;
  if (command.leaders.length > 0) request.leaders = command.leaders.map((each) => each.leader);
  if (command.arrow !== "arrow") request.arrow = command.arrow;
  if (!command.stub) request.stub = false;
  return request;
}

export function toleranceForm(tolerance: DimensionTolerance | undefined): ToleranceForm {
  const text = (value: number | undefined) => (value === undefined ? "" : String(value));
  return {
    type: tolerance?.type ?? "none",
    upper: text(tolerance?.upper),
    lower: text(tolerance?.lower),
    fit: tolerance?.fit ?? "H7",
    fitDisplay: tolerance?.fitDisplay ?? "class",
    precision: text(tolerance?.precision),
  };
}

/** Which values a tolerance type is given. */
export function toleranceInputs(type: ToleranceForm["type"]): { upper: boolean; lower: boolean; fit: boolean; precision: boolean } {
  return {
    upper: type === "equalBilateral" || type === "bilateral" || type === "unilateralPlus" || type === "limitsTwoLines",
    lower: type === "bilateral" || type === "unilateralMinus" || type === "limitsTwoLines",
    fit: type === "fit",
    precision: type !== "none" && type !== "basic" && type !== "reference",
  };
}

/** A form given the deviations its type takes and lacks, 0.1 each way (not a sourced default), so that a type just chosen applies as it reads. */
export function withDeviations(form: ToleranceForm): ToleranceForm {
  const inputs = toleranceInputs(form.type);
  const upper = inputs.upper && form.upper.trim() === "" ? "0.1" : form.upper;
  const lower = inputs.lower && form.lower.trim() === "" ? "-0.1" : form.lower;
  return upper === form.upper && lower === form.lower ? form : { ...form, upper, lower };
}

/** The tolerance a form stands for, null for No Tolerance, or what is wrong with it. */
export function toleranceFrom(form: ToleranceForm): DimensionTolerance | null | { error: string } {
  if (form.type === "none") return null;
  const inputs = toleranceInputs(form.type);
  const tolerance: DimensionTolerance = { type: form.type };
  const parse = (text: string, what: string): number | { error: string } => {
    const value = Number(text.trim().replace(",", "."));
    return text.trim() === "" || !Number.isFinite(value) ? { error: `The ${what} deviation is a number of millimetres` } : value;
  };
  for (const side of ["upper", "lower"] as const) {
    if (!inputs[side]) continue;
    const value = parse(form[side], side);
    if (typeof value !== "number") return value;
    tolerance[side] = value;
  }
  if (form.type === "unilateralMinus" && tolerance.lower !== undefined && tolerance.lower > 0) tolerance.lower = -tolerance.lower;
  if (inputs.fit) {
    if (form.fit.trim() === "") return { error: "Type the ISO 286 class, such as H7 or g6" };
    tolerance.fit = form.fit.trim();
    if (form.fitDisplay !== "class") tolerance.fitDisplay = form.fitDisplay;
  }
  if (inputs.precision && form.precision.trim() !== "") {
    const precision = Number(form.precision);
    if (!Number.isInteger(precision) || precision < 0 || precision > 6) return { error: "The precision of a tolerance is 0 to 6 decimals" };
    tolerance.precision = precision;
  }
  return tolerance;
}

/** How the Part Navigator names an annotation. */
export function annotationLabel(
  annotation: Pick<LaidAnnotation, "kind" | "text" | "resolved" | "characteristic" | "tolerance" | "letter" | "symbol" | "ra" | "datums" | "lines" | "rows" | "revisions" | "parts" | "segments" | "composite" | "number" | "target" | "area"> &
    Pick<AnnotationFields, "pattern" | "distance" | "angle"> & { item?: string },
): string {
  const title = KIND_TITLES[annotation.kind];
  if (isHoleKind(annotation.kind)) return holeLabel(annotation);
  if (isHatchKind(annotation.kind)) return hatchLabel(annotation);
  if (annotation.kind === "balloon" || isTableKind(annotation.kind)) return tableLabel(annotation);
  switch (annotation.kind) {
    case "note": {
      const first = (annotation.resolved ?? annotation.text ?? "").split("\n")[0] ?? "";
      return `${title} "${first.length > 24 ? `${first.slice(0, 24)}...` : first}"`;
    }
    case "featureControlFrame": {
      const name = CHARACTERISTICS.find(([value]) => value === annotation.characteristic)?.[1] ?? "";
      const datums = (annotation.datums ?? []).map((datum) => datum.letter).join(" ");
      const rows = annotation.segments?.length ? `, ${annotation.segments.length + 1} rows${annotation.composite ? " composite" : ""}` : "";
      return `${title} (${[name, annotation.tolerance, datums].filter(Boolean).join(" ")}${rows})`;
    }
    case "datumFeature":
      return `${title} ${annotation.letter ?? ""}`;
    case "datumTarget":
      return `${title} ${annotation.letter ?? ""}${annotation.number ?? ""} (${annotation.target === "area" ? (annotation.area === "rectangle" ? "Rectangular Area" : "Circular Area") : annotation.target === "line" ? "Line" : "Point"})`;
    case "surfaceFinish":
      return annotation.ra ? `${title} Ra ${annotation.ra}` : title;
    case "weld":
      return `${title} (${t(WELD_SYMBOLS.find(([value]) => value === annotation.symbol)?.[1] ?? "")})`;
    default:
      return title;
  }
}

/** A command opened on an annotation to edit it, its fields as the list gives them. */
export function editCommand(laid: LaidAnnotation & { id: number }): AnnotationCommand {
  const fields: AnnotationFields = {};
  const keys: (keyof AnnotationFields)[] = ["pattern", "distance", "angle", "color", "lineWidth", "islands", "text", "height", "underline", "align", "characteristic", "zone", "tolerance", "unequal", "cz", "material", "freeState", "projected", "datums", "composite", "segments", "between", "around", "number", "target", "area", "width", "hatched", "letter", "filled", "symbol", "ra", "allAround", "lay", "process", "side", "size", "length", "field", "extension", "scope", "revisions", "shape", "stackDirection", "stackSpacing", "sort", "table"];
  for (const key of keys) {
    if (laid[key] !== undefined) (fields as Record<string, unknown>)[key] = structuredClone(laid[key]);
  }
  if (isHatchKind(laid.kind)) fields.islands = laid.islands !== false;
  if (laid.kind === "partsList" && laid.columnFields) fields.columns = structuredClone(laid.columnFields);
  const command: AnnotationCommand = { kind: "annotation", annotation: laid.kind, id: laid.id, fields, arrow: laid.arrow ?? "arrow", stub: laid.stub !== false, leaders: [], references: [], at: null, preview: null, error: "", placedLeaders: (laid.leaders?.length ?? 0) > 0 };
  if (isHatchKind(laid.kind)) command.hatchMode = laid.boundary?.type === "curves" ? "curves" : "point";
  return command;
}

/** Whether an annotation is moved by dragging it: centre lines and frames attached to a dimension follow what they mark. */
export const movable = (laid: Pick<LaidAnnotation, "kind" | "attachedTo">): boolean => !isCentreKind(laid.kind) && !isHatchKind(laid.kind) && laid.attachedTo === undefined;

const round3 = (value: number): number => Math.round(value * 1000) / 1000;

/** How the Part Navigator names a crosshatch or an area fill: its pattern, and the distance and angle of a hatch. */
export function hatchLabel(annotation: Pick<LaidAnnotation, "kind"> & Pick<AnnotationFields, "pattern" | "distance" | "angle">): string {
  const title = KIND_TITLES[annotation.kind];
  const patterns = annotation.kind === "crosshatch" ? CROSSHATCH_PATTERNS : FILL_PATTERNS;
  const name = (patterns.find(([value]) => value === annotation.pattern)?.[1] ?? annotation.pattern ?? "").split(" (")[0];
  if (annotation.kind === "areaFill" && annotation.pattern !== "dots") return `${title} (${name})`;
  return `${title} (${name}, ${round3(annotation.distance ?? 3)} mm, ${round3(annotation.angle ?? 45)}°)`;
}

/**
 * The request that makes a crosshatch or an area fill: about the point clicked in the view under the cursor, or
 * inside the curves picked, all in one view. A string says what is missing.
 */
export function hatchRequest(command: Pick<AnnotationCommand, "annotation" | "fields" | "hatchMode" | "references">, at: Vec2 | null, viewUnder: number | null): AnnotationRequest | string {
  const fields = fieldsFor(command.annotation, command.fields, false) as AnnotationFields;
  if (command.hatchMode === "curves") {
    const first = command.references[0];
    if (!first) return "Select the curves around the region";
    const views = new Set(command.references.map((pick) => pick.view));
    if (views.size > 1) return "The boundary curves are in one view";
    return { kind: command.annotation, view: first.view, boundary: { curves: command.references.map((pick) => referenceOf(pick).source) }, ...fields };
  }
  if (at === null || viewUnder === null) return "Click inside a region of a view";
  return { kind: command.annotation, view: viewUnder, boundary: { point: [round3(at[0]), round3(at[1])] }, ...fields };
}
