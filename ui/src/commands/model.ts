// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import type { SimulationEdit } from "./simulation";
import type { AxisName, AxisRef, BodyRange, CurveRef, DatumName, EmbeddedRef, EntityNames, ExtendedFeatureParams, ExtendedFeatureType, Feature, Frame, PlaneRef, PointParams, PointRef, RuleResolution, Value, Vec2, Vec3, Vector, WcsPlacement, Wireframe } from "../engine/types";
import type { IconName } from "../panels/icons";
import type { CsysDisplay } from "../viewport/ViewportScene";
import { lengthText, type Units } from "../app/units";
import { entryText, readEntry, type Values } from "./formula";

// A modelling command is described once, as data: its blocks in order, each row a selection
// step, a field or a choice; how the state of the dialog becomes the parameters of a feature; and
// how the parameters of an existing feature become that state again. The dialog, the cue line,
// the picking filter, the preview and the editing all read this one description, and none of it
// needs React or the graphics window to be tested.

/** What a selection step can take. */
export type Accept =
  | "face"
  | "componentBody"
  | "edge"
  | "vertex"
  | "body"
  | "datumPlane"
  | "datumAxis"
  | "planeFeature"
  | "axisFeature"
  | "csysFeature"
  | "sketch"
  | "curve"
  | "sketchLine"
  | "sketchPoint"
  | "region"
  | "feature"
  | "wireEdge"
  | "wireCurve"
  | "wireVertex"
  | "pointFeature"
  | "wcsAxis"
  | "location"
  | "edgePoint"
  // Where the cursor falls on the raster image being edited, as a pixel of its picture.
  | "imagePoint"
  // A face clicked gives the point of it under the pointer.
  | "faceHit";

/** Where on an edge a point is taken. */
export type Place = "start" | "end" | "middle" | "centre";

/**
 * An object held by a selection step. Faces, edges and vertices are held by their id in the state
 * of the part the dialog picks on (the part as it is, or as it was before the feature edited); a
 * reference of an edited feature that this state no longer has keeps its name with id 0.
 */
export type Picked =
  /** `near`: where on the edge it was picked, for the pole or defining point of a spline nearest to it. */
  | { kind: "face" | "edge" | "vertex"; id: number; name?: string; body?: string; at?: Place; near?: Vec3 }
  /** An edge or a vertex of a curve in space, or the whole curve, by the feature that made it. */
  | { kind: "wireEdge"; curve: number; name: string; at?: Place; near?: Vec3 }
  | { kind: "wireVertex"; curve: number; name: string }
  | { kind: "wireCurve"; id: number }
  | { kind: "pointFeature"; id: number }
  | { kind: "wcsAxis"; axis: AxisName }
  /** Where the cursor was clicked, on the XC-YC plane of the WCS: Cursor Location. */
  /** `face`: the face it was clicked on, which a step that keeps its points on their faces records. */
  | { kind: "location"; at: Vec3; face?: { kind: "face"; id: number; name?: string; body?: string } }
  /** What an edited feature holds as plain numbers, which no object of the part stands for any more. */
  | { kind: "fixedVector"; direction: Vec3; point?: PointRef }
  | { kind: "fixedPlane"; frame: Frame }
  | { kind: "body"; name: string }
  | { kind: "datumPlane"; name: DatumName }
  | { kind: "datumAxis"; name: AxisName }
  | { kind: "datumFeature"; id: number; plane?: DatumName; axis?: AxisName }
  /** A datum of another component than the work part, as `{occurrence, ref}`, which the engine links into the work part. */
  | { kind: "componentDatum"; as: "plane" | "axis" | "point"; ref: { occurrence: number[]; ref: Record<string, unknown> }; label: string }
  /** Bodies of another component than the work part: the one named, or all of them without `body`. */
  | { kind: "componentBody"; occurrence: number[]; body?: string; label: string }
  | { kind: "feature"; id: number }
  | { kind: "sketch"; id: number }
  | { kind: "curve"; sketch: number; entity: number }
  | { kind: "sketchPoint"; sketch: number; entity: number }
  | { kind: "region"; sketch: number; curves?: number[]; point: Vec2 }
  /** A place on an edge of a body, a percent of its length from its start: a point of a variable blend. */
  | { kind: "edgePoint"; id: number; name?: string; percent: number }
  /** A point built in the Point dialog of a step: sent as an embedded point, kept in the feature and not in the history. */
  | { kind: "embeddedPoint"; params: PointParams }
  | RulePick;

/** The rules of Selection Intent the engine stores, by the list they go in. */
export type FaceRuleName = "tangentFaces" | "adjacentFaces" | "regionFaces" | "featureFaces" | "bodyFaces";
export type EdgeRuleName = "tangentEdges" | "faceEdges" | "vertexEdges" | "featureEdges" | "bodyEdges";
export type CurveRuleName = "featureCurves" | "connectedCurves" | "tangentCurves" | "faceEdges" | "bodyEdges";
export type PointRuleName = "sketchPoints" | "featurePoints";
export type RuleName = FaceRuleName | EdgeRuleName | CurveRuleName | PointRuleName;

/**
 * A rule of Selection Intent held by a step: sent to the engine as the rule, which resolves it again
 * at every replay. `seed` is the face, edge, vertex or curve it starts from; `feature` the feature or
 * the sketch it takes everything of. `resolved` is what the engine said it came to when the feature
 * edited was last replayed, until the rule is changed.
 */
export interface RulePick {
  kind: "rule";
  /** The sort of list the rule is in: the same name means different things in a list of edges and of curves. */
  of: RuleKind;
  rule: RuleName;
  seed?: Picked;
  boundary?: Picked[];
  feature?: number;
  body?: string;
  resolved?: { count: number; names: string[]; points: Vec3[] };
}

const withoutResolution = (picked: Picked): Picked => (picked.kind === "rule" && picked.resolved ? { ...picked, resolved: undefined } : picked);
export const samePicked = (a: Picked, b: Picked): boolean => JSON.stringify(withoutResolution(a)) === JSON.stringify(withoutResolution(b));

/** What the pure side of a command needs to know of the part. */
export interface Context {
  features: Feature[];
  /** Names and bodies of the state picked on. */
  names: EntityNames | null;
  bodies: BodyRange[];
  /** The value of each number expression of the part, with its power of length. */
  expressions: Values;
  /** The names of the point and the vector expressions of the part. */
  pointExpressions?: readonly string[];
  vectorExpressions?: readonly string[];
  /** How the part shows and reads lengths; millimetres when absent. */
  units?: Units;
  hasSolid: boolean;
  /** The points, curves and datums of the state picked on. */
  wire?: Wireframe | null;
  /** The work coordinate system, when it is not the absolute one. */
  wcs?: Frame | null;
  /**
   * With a component of the displayed assembly as the work part: where a face, an edge or a vertex
   * picked by its id in the assembly lies, with the names of its part and the matrix that places it.
   */
  inAssembly?: { work: readonly number[]; locate(kind: "face" | "edge" | "vertex", id: number): Located | null };
  /** How many objects picks stand for: a rule counts what it selects now. */
  held?(picks: readonly Picked[]): number;
  /** With a component as the work part: what of the other components is reached by a list rather than a pick. */
  elsewhere?: { sketches: ElsewhereFeature[]; points: ElsewhereFeature[]; label(path: readonly number[]): string };
}

/** A feature of the part another component shows, by the occurrence that shows it. */
export interface ElsewhereFeature {
  occurrence: number[];
  id: number;
  label: string;
}

export interface Located {
  path: readonly number[];
  local: number;
  names: EntityNames;
  matrix: readonly number[];
}

export interface CommandState {
  kind: CommandKind;
  /** The feature being edited, or null for a new one. */
  editing: number | null;
  /** Why the engine refused the feature as described; empty when it did not. */
  error: string;
  /** Every field as its text: numbers and formulas as typed, choices by their key, checks as "true" or "". */
  values: Record<string, string>;
  picks: Record<string, Picked[]>;
  /** The selection step that takes the next pick. */
  step: string | null;
}


export type Rule = "positive" | "nonNegative" | "nonZero" | "any" | "count";

/** Why the model refuses a number under a rule, or "" when it takes it; the dialogs show the same text under the field. */
export function ruleRefusal(rule: Rule, label: string, value: number): string {
  if (rule === "positive" && !(value > 0)) return `${label} must be greater than 0`;
  if (rule === "nonNegative" && value < 0) return `${label} cannot be negative`;
  if (rule === "nonZero" && value === 0) return `${label} cannot be 0`;
  if (rule === "count" && (!Number.isInteger(value) || value < 1)) return `${label} must be a whole number, 1 or more`;
  return "";
}
export type RuleKind = "curve" | "edge" | "face" | "point";

interface StepBase {
  id: string;
  label: string;
  cue: string;
  accepts: Accept[];
  multiple?: boolean;
  optional?: boolean;
  /** The step is complete with this many objects exactly. */
  exactly?: number;
}

/** A step with `intent` collects by the rule of the Top Border Bar, which `rule` sets when the command starts. */
export type StepRow = { row: "step"; intent?: RuleKind; rule?: string } & StepBase;

export type Row =
  | StepRow
  /** Specify Vector: inferred from an object, two points, or one of the axes of the WCS. */
  | ({ row: "vector"; types: [string, string][]; reverse?: boolean } & StepBase)
  /** Specify Point, with the types of its Point dialog. `free` takes a click in empty space as a Cursor Location; `full` shows the whole Point dialog in place. */
  | ({ row: "point"; free?: boolean; full?: boolean } & StepBase)
  /** Specify Plane: an existing planar object when Inferred, otherwise a plane built in place by the Datum Plane dialog of the type chosen. */
  /** `existing`: only an existing plane or a planar face is taken, without the types that build one. */
  | ({ row: "plane"; existing?: boolean } & StepBase)
  /** `typed`: the units the value may be typed in, as the factor to the field's own, "1 kN" in a field in N. */
  | { row: "number"; id: string; label: string; unit: "mm" | "deg" | ""; rule: Rule; aria?: string; name?: string; typed?: Readonly<Record<string, number>> }
  | { row: "choice"; id: string; label: string; options: [string, string][] }
  | { row: "check"; id: string; label: string }
  /** A Reverse Direction button, which stays pressed. */
  | { row: "toggle"; id: string; label: string; aria?: string }
  | { row: "static"; label: string; text: string }
  /** A line of text kept as typed: a name, or a formula of names no expression holds. */
  | { row: "text"; id: string; label: string }
  | { row: "note"; text: string }
  /** A note in the colour of a refusal: what the feature leaves out although it can be made. */
  | { row: "warning"; text: string }
  /** A Browse button for a file the page reads: its content as a data URL in `id`, its name in `id.name`, an image's size in `id.px`. */
  | { row: "file"; id: string; label: string; accept: string }
  | { row: "action"; id: string; label: string }
  | { row: "list"; label: string; items: { text: string; active: boolean; select: string; remove?: string }[] }
  /** Face Finder: the faces related to those `faces` holds, with the relations that add them. */
  | { row: "faceFinder"; id: string; faces: string; variant: "related" | "results" | "clone" };

export interface Block {
  title: string;
  collapsed?: boolean;
  rows: Row[];
}

export type Described =
  /** With `each`, those features are made one after the other instead of `params`, which the preview shows. */
  | { type: ExtendedFeatureType; params: ExtendedFeatureParams[ExtendedFeatureType]; each?: ExtendedFeatureParams[ExtendedFeatureType][] }
  /** A command that places the work coordinate system instead of making a feature. */
  | { wcs: WcsPlacement }
  /** A command that changes how a datum coordinate system is drawn, kept by the interface. */
  | { csysDisplay: { feature: number; display: CsysDisplay } }
  /** A command of the Simulation application, which changes the active study. */
  | { simulation: SimulationEdit }
  | { missing: string }
  | { error: string };

export interface Handle {
  /** The numeric field the handle drags. */
  field: string;
  origin: Vec3;
  direction: Vec3;
  /** Where the tip is along the direction, signed. */
  at: number;
}

export interface CommandDef {
  kind: string;
  /** The title of the dialog: Name of the command. */
  title: string;
  icon: IconName;
  /** The feature types whose dialog this is; none for a command that makes no feature. */
  type: string | string[];
  /** The feature shows as points, curves or datums, which are previewed as such. */
  wireframe?: boolean;
  defaults(context: Context): Record<string, string>;
  blocks(state: CommandState, context: Context): Block[];
  params(get: Getter): Described;
  /** Fills the dialog from an existing feature. */
  load(feature: Feature, load: Loader): void;
  /** Adjusts the state after a field changed: choices that go together. */
  changed?(state: CommandState, id: string, context: Context): CommandState;
  /** The only body of the part is taken by the Body step when the dialog opens. */
  soleBody?: boolean;
  /** Adjusts the state after objects were added to a step in the graphics window or from the selection. */
  picked?(before: CommandState, after: CommandState): CommandState;
  /** An action row was pressed. */
  action?(state: CommandState, id: string, context: Context): CommandState;
  /** What the cue line says once nothing is missing. */
  ready?: string | ((state: CommandState) => string);
  /** Fields that say one movement and do not carry over to the next use of the dialog. */
  transient?: string[];
  /** A feature of the displayed assembly made on bodies of its components while the assembly is the work part. */
  assemblyLevel?: boolean;
}

export type CommandKind = string;

// --- rows shared by several dialogs -------------------------------------------------

const AXES: [string, string][] = [["xc", "XC"], ["yc", "YC"], ["zc", "ZC"], ["-xc", "-XC"], ["-yc", "-YC"], ["-zc", "-ZC"]];
export const VECTOR_ACCEPTS: Accept[] = ["edge", "face", "datumAxis", "axisFeature", "datumPlane", "planeFeature", "sketchLine", "wireEdge", "wcsAxis"];
export const POINT_ACCEPTS: Accept[] = ["vertex", "edge", "sketchPoint", "csysFeature", "axisFeature", "wireVertex", "wireEdge", "pointFeature"];
export const PLANE_ACCEPTS: Accept[] = ["face", "datumPlane", "planeFeature", "sketch"];
/** Whatever is a curve in space: an edge of a body, or an edge of a curve feature. */
export const CURVE_ACCEPTS: Accept[] = ["edge", "wireEdge"];
const EXISTING_POINTS: Accept[] = ["vertex", "sketchPoint", "csysFeature", "wireVertex", "pointFeature"];

export function vector(id: string, options: { label?: string; optional?: boolean; cue?: string; inferredLabel?: string } = {}): Row {
  return {
    row: "vector",
    id,
    label: options.label ?? "Specify Vector",
    cue: options.cue ?? "Select objects to infer vector",
    accepts: VECTOR_ACCEPTS,
    optional: options.optional,
    types: [["inferred", options.inferredLabel ?? "Inferred Vector"], ["twoPoints", "Two Points"], ...BUILT_VECTOR_TYPES, ...AXES, ["expression", "By Expression"]],
  };
}

export function point(id: string, options: { label?: string; optional?: boolean; cue?: string; free?: boolean; onFaces?: boolean } = {}): Row {
  const accepts: Accept[] = options.onFaces ? [...POINT_ACCEPTS, "faceHit"] : POINT_ACCEPTS;
  return { row: "point", id, label: options.label ?? "Specify Point", cue: options.cue ?? "Select object to infer point", accepts, optional: options.optional, free: options.free };
}

const vectorType = (state: CommandState, id: string): string => state.values[`${id}.type`] ?? "inferred";

const POINT_STEP_ACCEPTS: ReadonlySet<Accept> = new Set([...POINT_ACCEPTS, "location", "faceHit"]);

/**
 * Whether a plain selection step takes points and nothing else: the Snap Point options choose what a
 * click gives it, and its Point dialog builds one in place. A step that only takes vertices of
 * another component, or the origin of a coordinate system, has no point to snap to.
 */
export function takesPoints(row: Row): boolean {
  if (row.row !== "step" || (row.intent !== undefined && row.intent !== "point")) return false;
  return row.accepts.every((accept) => POINT_STEP_ACCEPTS.has(accept)) && (row.accepts.includes("sketchPoint") || row.accepts.includes("pointFeature"));
}

/**
 * While the Point dialog of a step that takes points is open, a Specify Point row `<step>.embed`
 * stands after the step, and `<step>.embedding` says whether the point it builds is added
 * (`new`) or replaces the one held at that index.
 */
const EMBED = ".embed";
export const embedRowOf = (stepId: string): string => stepId + EMBED;
export const embeddingOf = (rowId: string): string | null => (rowId.endsWith(EMBED) ? rowId.slice(0, -EMBED.length) : null);
/** The key under which the place of the embedded point held at `index` by a step is kept, as for a Specify Point row. */
export const heldPointId = (stepId: string, index: number): string => `${stepId}#${index}`;
const embeds = (row: Row, state: CommandState): row is Extract<Row, { row: "step" | "vector" }> => {
  if (row.row === "vector") return vectorType(state, row.id) === "twoPoints" && Boolean(state.values[`${row.id}.embedding`]);
  return row.row === "step" && takesPoints(row) && Boolean(state.values[`${row.id}.embedding`]);
};
const embedded = (rows: Row[], state: CommandState): Row[] => rows.flatMap((row) => (embeds(row, state) ? [row, point(embedRowOf(row.id), { optional: true })] : [row]));

export function plane(id: string, label: string, cue: string, optional = false): Row {
  return { row: "plane", id, label, cue, accepts: PLANE_ACCEPTS, optional };
}

// --- objects built in place ----------------------------------------------------------

// A Specify Plane or Specify Vector row whose type builds an object holds the state of the Datum
// Plane or Datum Axis dialog of that type, its fields and picks keyed `<row>>field`, and sends the
// object as an embedded reference: it is evaluated with the feature and never enters the history.
// Rows of that dialog can build objects in turn, so the keys nest.

export type ConstructorKind = "datumPlane" | "datumAxis";
const CONSTRUCTORS: Partial<Record<ConstructorKind, { def: CommandDef; types: [string, string][] }>> = {};

/** The Datum Plane and Datum Axis dialogs are defined with the features, which import this module. */
export function registerConstructor(kind: ConstructorKind, def: CommandDef, types: [string, string][]): void {
  CONSTRUCTORS[kind] = { def, types };
}

export const NESTED = ">";

/** The types of a Specify Plane row: Inferred takes an existing plane, every other one builds a plane. */
export const planeTypes = (): [string, string][] => CONSTRUCTORS.datumPlane?.types ?? [["inferred", "Inferred"]];

/** The types of a Specify Vector row that build an axis, by the type of Datum Axis they are. */
export const BUILT_VECTOR_TYPES: [string, string][] = [["curveFaceAxis", "Curve/Axis Vector"], ["onCurve", "On Curve Vector"], ["intersection", "Two Planes"]];
const BUILT_VECTOR = new Set(BUILT_VECTOR_TYPES.map(([key]) => key));

function constructorKind(row: { row: string }, type: string): ConstructorKind | null {
  if (row.row === "plane") return type !== "inferred" && CONSTRUCTORS.datumPlane ? "datumPlane" : null;
  if (row.row === "vector") return BUILT_VECTOR.has(type) && CONSTRUCTORS.datumAxis ? "datumAxis" : null;
  return null;
}

/** What a Specify Plane or Specify Vector row builds as the dialog stands, or null when it takes an existing object. */
export function builtBy(row: Row, state: CommandState): ConstructorKind | null {
  return "id" in row ? constructorKind(row, state.values[`${row.id}.type`] || "inferred") : null;
}

/** The state of the dialog a row builds its object with, read out of the state of the dialog it is in. */
function subState(state: CommandState, id: string, kind: ConstructorKind, context: Context): CommandState {
  const def = CONSTRUCTORS[kind]!.def;
  const prefix = id + NESTED;
  const inner = <T,>(record: Record<string, T>): Record<string, T> => Object.fromEntries(Object.entries(record).flatMap(([key, value]) => (key.startsWith(prefix) ? [[key.slice(prefix.length), value]] : [])));
  return { kind: def.kind, editing: null, error: "", values: { ...def.defaults(context), ...inner(state.values), type: state.values[`${id}.type`] ?? "" }, picks: inner(state.picks), step: null };
}

/** The blocks of the dialog a row builds its object with, their ids prefixed, without its Type and Preview blocks. */
export function builtBlocks(row: Row, state: CommandState, context: Context): Block[] {
  const kind = builtBy(row, state);
  if (!kind || !("id" in row)) return [];
  const prefix = row.id + NESTED;
  return CONSTRUCTORS[kind]!.def
    .blocks(subState(state, row.id, kind, context), context)
    .filter((block) => block.title !== "Type" && block.title !== "Preview" && block.title !== "Axis Orientation")
    .map((block) => ({ ...block, rows: block.rows.flatMap((inner): Row[] => (inner.row === "action" || inner.row === "list" ? [] : ["id" in inner ? { ...inner, id: prefix + inner.id } : inner])) }));
}

function expanded(rows: Row[], state: CommandState, context: Context): Row[] {
  return embedded(rows, state).flatMap((row) => [row, ...expanded(builtBlocks(row, state, context).flatMap((block) => block.rows), state, context)]);
}

/** Every row of a dialog, those of the objects its rows build included. */
export function allRows(def: CommandDef, state: CommandState, context: Context): Row[] {
  return expanded(def.blocks(state, context).flatMap((block) => block.rows), state, context);
}

/** Gives the fields of the objects built in place their defaults where nothing was typed. */
export function seedConstructors(def: CommandDef, state: CommandState, context: Context): CommandState {
  const values = { ...state.values };
  for (const row of allRows(def, state, context)) {
    const kind = builtBy(row, state);
    if (!kind || !("id" in row)) continue;
    for (const [key, value] of Object.entries(CONSTRUCTORS[kind]!.def.defaults(context))) if (key !== "type" && key !== "preview") values[row.id + NESTED + key] ??= value;
  }
  return { ...state, values };
}

export const number = (id: string, label: string, unit: "mm" | "deg" | "", rule: Rule = "positive", more: { aria?: string; name?: string; typed?: Readonly<Record<string, number>> } = {}): Row => ({ row: "number", id, label, unit, rule, ...more });
export const choice = (id: string, label: string, options: [string, string][]): Row => ({ row: "choice", id, label, options });

export const fixed = (label: string, text: string): Row => ({ row: "static", label, text });
export const step = (id: string, label: string, cue: string, accepts: Accept[], more: Partial<StepRow> = {}): Row => ({ row: "step", id, label, cue, accepts, ...more });
export const check = (id: string, label: string): Row => ({ row: "check", id, label });
export const toggle = (id: string, label = "Reverse Direction", aria?: string): Row => ({ row: "toggle", id, label, ...(aria ? { aria } : {}) });
const PREVIEW: Block = { title: "Preview", rows: [{ row: "check", id: "preview", label: "Preview" }, { row: "action", id: "showResult", label: "Show Result" }] };
/** Preview block; a feature that shows as wireframe has no result to show apart from its preview. */
export const withPreview = (blocks: Block[], result = true): Block[] => [...blocks, result ? PREVIEW : { title: "Preview", rows: [PREVIEW.rows[0]!] }];
export const BASE = { preview: "true" };

/** Boolean block. Without a solid body the choice falls back to None and the others are not offered. */
export function booleanBlock(state: CommandState, context: Context, inferred: boolean, choices: [string, string][] = [["none", "None"], ["unite", "Unite"], ["subtract", "Subtract"], ["intersect", "Intersect"]]): Block {
  const offered: [string, string][] = [...(inferred ? ([["inferred", "Inferred"]] as [string, string][]) : []), ...(context.hasSolid ? choices : choices.filter(([key]) => key === "none"))];
  const combined = context.hasSolid && state.values.boolean !== "none";
  return {
    title: "Boolean",
    rows: [choice("boolean", "Boolean", offered), ...(combined ? [{ row: "step", id: "target", label: "Select Body", cue: "Select target body", accepts: ["body"], optional: true } as Row] : [])],
  };
}

// --- Point dialog ---------------------------------------------------------------

/** The types of the Point dialog, in order; Coordinates is its Output Coordinates block typed in. */
export const POINT_TYPES: [string, string][] = [
  ["inferred", "Inferred Point"],
  ["cursor", "Cursor Location"],
  ["existing", "Existing Point"],
  ["endPoint", "End Point"],
  ["controlPoint", "Control Point"],
  ["intersection", "Intersection Point"],
  ["centre", "Arc/Ellipse/Sphere Center"],
  ["angleOnArc", "Angle on Arc/Ellipse"],
  ["quadrant", "Quadrant Point"],
  ["onCurve", "Point on Curve/Edge"],
  ["onFace", "Point on Face"],
  ["between", "Between Two Points"],
  ["splinePole", "Spline Pole"],
  ["splineDefiningPoint", "Spline Defining Point"],
  ["expression", "By Expression"],
  ["coordinates", "Coordinates"],
];

/** The types a rectangular offset can be added to: those that are a point of the part, or coordinates. */
export const OFFSET_POINT_TYPES: ReadonlySet<string> = new Set(["inferred", "cursor", "existing", "endPoint", "controlPoint", "coordinates"]);

export const pointType = (state: CommandState, id: string): string => state.values[`${id}.type`] || "inferred";

/** The selection steps of a Specify Point row as its type stands. */
export function pointSteps(row: Extract<Row, { row: "point" }>, state: CommandState): StepRow[] {
  const one = (accepts: Accept[], cue: string, label = row.label): StepRow[] => [{ row: "step", id: row.id, label, cue, accepts, optional: row.optional }];
  switch (pointType(state, row.id)) {
    case "coordinates":
    case "expression":
      return [];
    case "cursor":
      return one(["location"], "Click where the point goes, on the XC-YC plane of the WCS");
    case "existing":
      return one(EXISTING_POINTS, "Select an existing point");
    case "endPoint":
      return one([...CURVE_ACCEPTS, "vertex", "wireVertex"], "Select a curve or an edge near the end wanted");
    case "controlPoint":
      return one([...CURVE_ACCEPTS, "vertex", "wireVertex"], "Select a curve or an edge near its end or its middle");
    case "centre":
      return one([...CURVE_ACCEPTS, "face"], "Select an arc, a circle, a circular edge or a spherical face", "Select Object");
    case "angleOnArc":
    case "quadrant":
      return one(CURVE_ACCEPTS, "Select an arc, a circle or a circular edge", "Select Arc or Ellipse");
    case "onCurve":
      return one(CURVE_ACCEPTS, "Select the curve or the edge the point lies on", "Select Curve");
    case "onFace":
      return one(["face"], "Select the face the point lies on", "Select Face");
    case "splinePole":
      return one(CURVE_ACCEPTS, "Select a spline near the pole wanted", "Select Spline");
    case "splineDefiningPoint":
      return one(CURVE_ACCEPTS, "Select a spline near the defining point wanted", "Select Spline");
    case "between":
      return [
        { row: "step", id: row.id, label: "Specify Point 1", cue: "Select the first point", accepts: POINT_ACCEPTS, optional: row.optional },
        { row: "step", id: `${row.id}.2`, label: "Specify Point 2", cue: "Select the second point", accepts: POINT_ACCEPTS, optional: row.optional },
      ];
    case "intersection":
      return [
        { row: "step", id: row.id, label: "Select Curve, Face or Plane", cue: "Select a curve, a face or a plane", accepts: [...CURVE_ACCEPTS, "face", "datumPlane", "planeFeature"], optional: row.optional },
        { row: "step", id: `${row.id}.2`, label: "Select Curve to Intersect With", cue: "Select the curve to intersect with", accepts: CURVE_ACCEPTS, optional: row.optional },
      ];
    default:
      return one(row.free ? [...row.accepts, "location"] : row.accepts, row.cue);
  }
}

const OFFSET_OPTIONS: [string, string][] = [["none", "None"], ["rectangular", "Rectangular"], ["cylindrical", "Cylindrical"], ["spherical", "Spherical"], ["alongVector", "Along Vector"], ["alongCurve", "Along Curve"]];
const OFFSET_MEASURES: [string, string][] = [["arcLength", "Arc Length"], ["percent", "% Arc Length"]];

/** The selection step of an offset along a vector or a curve, set in the Point dialog. */
export function offsetSteps(row: Extract<Row, { row: "point" }>, state: CommandState): StepRow[] {
  if (!OFFSET_POINT_TYPES.has(pointType(state, row.id))) return [];
  const option = state.values[`${row.id}.offset`];
  if (option === "alongVector") return [{ row: "step", id: `${row.id}.offsetVector`, label: "Specify Vector", cue: "Select the vector of the offset", accepts: VECTOR_ACCEPTS }];
  if (option === "alongCurve") return [{ row: "step", id: `${row.id}.offsetCurve`, label: "Select Curve", cue: "Select the curve of the offset", accepts: CURVE_ACCEPTS }];
  return [];
}
const ON_CURVE: [string, string][] = [["percent", "% Arc Length"], ["arcLength", "Arc Length"], ["parameter", "Parameter Percent"]];
const QUADRANTS: [string, string][] = [["0", "0 degrees"], ["1", "90 degrees"], ["2", "180 degrees"], ["3", "270 degrees"]];

/** The Expression choice of a row By Expression, when the part has expressions of the type, and its Create Expression. */
export function expressionRows(id: string, names: readonly string[], type: "Point" | "Vector"): Row[] {
  const chosen: Row[] = names.length > 0 ? [choice(`${id}.expression`, "Expression", names.map((name): [string, string] => [name, name]))] : [];
  return [...chosen, { row: "action", id: `${id}.create${type}Expression`, label: "Create Expression" }];
}

/** The fields of a Specify Point row besides its steps, as its type stands; with `all`, those the Point dialog adds. */
export function pointFields(row: Extract<Row, { row: "point" }>, state: CommandState, all: boolean, expressions: readonly string[] = []): Block[] {
  const id = row.id;
  const type = pointType(state, id);
  const value = (key: string) => state.values[`${id}.${key}`] ?? "";
  const wcs = (value("reference") || "wcs") === "wcs";
  const letters = wcs ? ["XC", "YC", "ZC"] : ["X", "Y", "Z"];
  const named = (key: string, label: string, unit: "mm" | "deg" | "", rule: Rule = "any") => number(`${id}.${key}`, label, unit, rule, { aria: `${row.label} ${label}` });
  const reference = choice(`${id}.reference`, "Reference", [["wcs", "WCS"], ["absolute", "Absolute - Work Part"]]);
  const location = ON_CURVE.find(([key]) => key === (value("location") || "percent"))![1];
  const typed: Record<string, Row[]> = {
    angleOnArc: [named("angle", "Angle", "deg")],
    quadrant: [choice(`${id}.quadrant`, "Quadrant", QUADRANTS)],
    onCurve: [choice(`${id}.location`, "Location", ON_CURVE), named("locationValue", location, value("location") === "arcLength" ? "mm" : ""), { row: "check", id: `${id}.fromEnd`, label: "Measure from the End of the Curve" }],
    onFace: [named("u", "U Parameter", ""), named("v", "V Parameter", "")],
    between: [named("percent", "% Location", "")],
    expression: expressionRows(id, expressions, "Point"),
  };
  const blocks: Block[] = typed[type] ? [{ title: POINT_TYPES.find(([key]) => key === type)![1], rows: typed[type] }] : [];
  if (type === "coordinates") blocks.push({ title: "Output Coordinates", rows: [...(all ? [reference] : []), ...(["x", "y", "z"] as const).map((axis, k) => named(axis, letters[k]!, "mm"))] });
  if (all && OFFSET_POINT_TYPES.has(type)) {
    const option = value("offset") || "none";
    const fields: Record<string, Row[]> = {
      rectangular: [named("dx", `Delta ${letters[0]}`, "mm"), named("dy", `Delta ${letters[1]}`, "mm"), named("dz", `Delta ${letters[2]}`, "mm")],
      cylindrical: [named("offsetRadius", "Radius", "mm"), named("offsetAngle", "Angle", "deg"), named("dz", `Delta ${letters[2]}`, "mm")],
      spherical: [named("offsetRadius", "Radius", "mm"), named("offsetAngle", "Angle 1", "deg"), named("offsetAngle2", "Angle 2", "deg")],
    };
    const measure = OFFSET_MEASURES.find(([key]) => key === (value("offsetMeasure") || "arcLength"))![1];
    const along: Record<string, Row[]> = {
      alongVector: [...offsetSteps(row, state), toggle(`${id}.offsetVector.reverse`), named("offsetDistance", "Distance", "mm")],
      alongCurve: [...offsetSteps(row, state), choice(`${id}.offsetMeasure`, "Option", OFFSET_MEASURES), named("offsetDistance", measure, value("offsetMeasure") === "percent" ? "" : "mm")],
    };
    blocks.push({
      title: "Offset",
      rows: [choice(`${id}.offset`, "Offset Option", OFFSET_OPTIONS), ...(fields[option] ? [...fields[option]!, ...(type !== "coordinates" ? [reference] : [])] : (along[option] ?? []))],
    });
  }
  return blocks;
}

// --- reading a dialog ---------------------------------------------------------------

export const isStep = (row: Row): row is Extract<Row, { row: "step" | "vector" | "point" | "plane" }> => row.row === "step" || row.row === "vector" || row.row === "point" || row.row === "plane";


/** The rows that take picks as the dialog stands: a vector or a point given otherwise takes none. */
export function steps(def: CommandDef, state: CommandState, context: Context): StepRow[] {
  return allRows(def, state, context).flatMap((row): StepRow[] => {
      if (row.row === "step") return [row];
      if (row.row === "point") return [...pointSteps(row, state), ...offsetSteps(row, state)];
      if (row.row === "plane") return builtBy(row, state) ? [] : [{ row: "step", id: row.id, label: row.label, cue: row.cue, accepts: row.accepts, optional: row.optional }];
      if (row.row !== "vector" || builtBy(row, state)) return [];
      const type = vectorType(state, row.id);
      const base = { row: "step" as const, id: row.id, label: row.label, optional: row.optional };
      if (type === "inferred") return [{ ...base, cue: row.cue, accepts: row.accepts }];
      return type === "twoPoints" ? [{ ...base, cue: "Select the two points the vector runs between", accepts: POINT_ACCEPTS, multiple: true, exactly: 2 }] : [];
    });
}

export function stepDone(row: { id: string; exactly?: number }, state: CommandState): boolean {
  const count = state.picks[row.id]?.length ?? 0;
  return row.exactly !== undefined ? count === row.exactly : count > 0;
}

/**
 * Whether a Specify row is given by more than one pick: its object is then made in its Point, Plane
 * or Vector dialog, and the dialog it is in only shows that it holds one.
 */
export function summarized(row: Row, state: CommandState): boolean {
  if (row.row === "plane" || row.row === "vector") return builtBy(row, state) !== null;
  if (row.row !== "point" || row.full) return false;
  return pointSteps(row, state).length !== 1 || offsetSteps(row, state).length > 0 || pointFields(row, state, false).length > 0;
}

/** Whether a step or a row belongs to the dialog of the row `scope`, "" being the feature dialog. */
export const within = (id: string, scope: string): boolean => scope === "" || id === scope || id === `${scope}.2` || id.startsWith(`${scope}.offset`) || id.startsWith(scope + NESTED);

/** The steps the dialog of the row `scope` takes picks for: none of a row made in a dialog of its own. */
export function stepsAt(def: CommandDef, state: CommandState, context: Context, scope: string): StepRow[] {
  const own = (id: string) => id !== scope && within(id, scope);
  const apart = allRows(def, state, context).flatMap((row) => ("id" in row && own(row.id) && summarized(row, state) ? [row.id] : []));
  return steps(def, state, context).filter((step) => within(step.id, scope) && !apart.some((id) => within(step.id, id)));
}

/** Whether every required step of a row and of the objects it builds holds its objects. */
export function rowDone(def: CommandDef, state: CommandState, context: Context, id: string): boolean {
  return steps(def, state, context).every((step) => step.optional || !within(step.id, id) || stepDone(step, state));
}

/** The first required step of the dialog of the row `scope` that still waits for its objects. */
export function nextStep(def: CommandDef, state: CommandState, context: Context, scope = ""): string | null {
  return stepsAt(def, state, context, scope).find((row) => !row.optional && !stepDone(row, state))?.id ?? null;
}

/**
 * The steps of a dialog in the order they are offered what one of its actions makes, a sketch made
 * by Sketch Section: first those of the block the action is in, then the others.
 */
export function stepsForAction(def: CommandDef, state: CommandState, context: Context, action: string): StepRow[] {
  const block = def.blocks(state, context).find((candidate) => candidate.rows.some((row) => row.row === "action" && row.id === action));
  const near = (step: StepRow) => (block?.rows.some((row) => row.row !== "action" && "id" in row && (step.id === row.id || step.id.startsWith(`${row.id}.`))) ? 0 : 1);
  return steps(def, state, context)
    .map((step, index) => ({ step, index }))
    .sort((a, b) => near(a.step) - near(b.step) || a.index - b.index)
    .map(({ step }) => step);
}

/**
 * Where a sketch made by Sketch Section goes in the history: just before the feature the dialog
 * edits, so that the feature can use it once replayed; at the end otherwise, the first feature
 * included, as a feature can only be inserted after another.
 */
export function nestedPlace(features: readonly { id: number }[], editing: number | undefined): { after?: number } {
  if (editing === undefined) return {};
  const at = features.findIndex((candidate) => candidate.id === editing);
  return at > 0 ? { after: features[at - 1]!.id } : {};
}

class Refusal extends Error {
  constructor(readonly described: Described) {
    super("refused");
  }
}

function bodyOf(context: Context, kind: "face" | "edge" | "vertex", id: number): string | undefined {
  return context.bodies.find((body) => {
    const [first, count] = kind === "face" ? [body.firstFace, body.faceCount] : kind === "edge" ? [body.firstEdge, body.edgeCount] : [body.firstVertex, body.vertexCount];
    return id >= first && id < first + count;
  })?.name;
}

export const bodyOfEntity = bodyOf;

type Entity = Extract<Picked, { kind: "face" | "edge" | "vertex" }>;

const samePath = (a: readonly number[], b: readonly number[]) => a.length === b.length && a.every((id, k) => b[k] === id);

/** A face, an edge or a vertex picked in a displayed assembly whose work part is a component, as its part sees it. */
function locatedIn(context: Context, picked: Entity): { context: Context; picked: Entity; path: readonly number[]; inWork: boolean } | null {
  const at = picked.id > 0 ? context.inAssembly?.locate(picked.kind, picked.id) : null;
  if (!at || !context.inAssembly) return null;
  const local: Context = { ...context, names: at.names, bodies: at.names.bodies, inAssembly: undefined };
  return { context: local, picked: { ...picked, id: at.local }, path: at.path, inWork: samePath(at.path, context.inAssembly.work) };
}

/** The body of another component that a face picked in the assembly lies on, or null for a face of the work part. */
export function componentBodyOf(context: Context, face: number, label: (path: readonly number[]) => string): Extract<Picked, { kind: "componentBody" }> | null {
  const found = locatedIn(context, { kind: "face", id: face });
  if (!found || found.inWork) return null;
  const body = bodyOf(found.context, "face", found.picked.id);
  const several = found.context.bodies.length > 1;
  return { kind: "componentBody", occurrence: [...found.path], ...(body !== undefined ? { body } : {}), label: `${several && body !== undefined ? `Body ${body} of ` : "Body of "}${label(found.path)}` };
}

/** Where a face, an edge or a vertex picked in the assembly lies when it is not of the work part: its occurrence and its reference inside its part. */
export function elsewhereRef(context: Context, picked: Entity): { occurrence: number[]; ref: Record<string, unknown> } | null {
  const found = locatedIn(context, picked);
  if (!found || found.inWork) return null;
  return { occurrence: [...found.path], ref: { type: picked.kind, ...named(found.context, found.picked) } };
}

/**
 * A reference to a picked face, edge or vertex with `extra` fields. With a component as the work
 * part, geometry of the work part is named inside it, and geometry of another component is
 * `{occurrence, ref}`, which the engine links into the work part when the feature is made.
 */
/** Whether the parameters of a feature refer to geometry of another component, which the engine links only when the feature is made. */
export function linksAnotherComponent(value: unknown): boolean {
  if (Array.isArray(value)) return value.some(linksAnotherComponent);
  if (value === null || typeof value !== "object") return false;
  if (Array.isArray((value as { occurrence?: unknown }).occurrence)) return true;
  return Object.values(value).some(linksAnotherComponent);
}

export function entityRef(context: Context, picked: Entity, extra: Record<string, unknown> = {}): Record<string, unknown> {
  const found = locatedIn(context, picked);
  if (!found) return { type: picked.kind, ...named(context, picked), ...extra };
  const inner = { type: picked.kind, ...named(found.context, found.picked), ...extra };
  return found.inWork ? inner : { occurrence: [...found.path], ref: inner };
}

/** The persistent name of a picked face, edge or vertex, with its body when the part has several. */
function named(context: Context, picked: Extract<Picked, { kind: "face" | "edge" | "vertex" }>): { name: string; body?: string } {
  if (picked.id === 0) return { name: picked.name ?? "", ...(picked.body ? { body: picked.body } : {}) };
  const list = picked.kind === "face" ? context.names?.faces : picked.kind === "edge" ? context.names?.edges : context.names?.vertices;
  const name = list?.[picked.id - 1];
  if (name === undefined) throw new Refusal({ error: `The ${picked.kind} selected no longer exists: select it again` });
  const body = context.bodies.length > 1 ? bodyOf(context, picked.kind, picked.id) : undefined;
  return { name, ...(body ? { body } : {}) };
}

const PLANE_NORMALS: Record<DatumName, Vec3> = { XY: [0, 0, 1], XZ: [0, -1, 0], YZ: [1, 0, 0] };

// The references built below are those of `AnyPlaneRef`, `AnyAxisRef` and `AnyPointRef`: the engine
// takes them wherever the narrower types of the first features are declared, which is why they are
// returned under those names.

/** A datum of another component, turned inside its own reference: the link is made of the datum, the reverse is of its use. */
const linkedDatum = (picked: Extract<Picked, { kind: "componentDatum" }>, turned: Record<string, unknown> = {}) => ({ occurrence: [...picked.ref.occurrence], ref: { ...picked.ref.ref, ...turned } });

/**
 * A datum of another component as a step takes it: the plane or the axis itself, then, for an axis
 * or a plane of a coordinate system, the system's origin as a point.
 */
export function componentDatumPicks(kind: "datum" | "axis", ref: { occurrence: number[]; ref: Record<string, unknown> }, label: string): Picked[] {
  const own: Picked = { kind: "componentDatum", as: kind === "datum" ? "plane" : "axis", ref, label };
  const inner = ref.ref;
  const ofSystem = inner.type === "datum" || (inner.type === "feature" && (inner.plane !== undefined || inner.axis !== undefined));
  if (!ofSystem) return [own];
  const origin = { occurrence: ref.occurrence, ref: { type: "feature", id: inner.type === "datum" ? 0 : inner.id } };
  return [own, { kind: "componentDatum", as: "point", ref: origin, label: `Origin of ${label.replace(/^(X|Y|Z|XY|XZ|YZ) (Axis|Plane) of /, "")}` }];
}

export function planeRef(context: Context, picked: Picked, reverse = false): PlaneRef {
  const turned = reverse ? { reverse: true } : {};
  if (picked.kind === "datumPlane") return { type: "datum", name: picked.name, ...turned };
  if (picked.kind === "face") return entityRef(context, picked, turned) as unknown as PlaneRef;
  if (picked.kind === "datumFeature") return { type: "feature", id: picked.id, ...(picked.plane ? { plane: picked.plane } : {}), ...turned };
  if (picked.kind === "wireCurve") return { type: "curve", id: picked.id, ...turned } as unknown as PlaneRef;
  if (picked.kind === "fixedPlane") return { type: "frame", frame: picked.frame, ...turned } as unknown as PlaneRef;
  if (picked.kind === "componentDatum" && picked.as === "plane") return linkedDatum(picked, turned) as unknown as PlaneRef;
  if (picked.kind === "sketch") {
    // A sketch stands for its plane.
    const own = (context.features.find((feature) => feature.id === picked.id)?.params as { plane?: PlaneRef } | undefined)?.plane;
    if (own) {
      const { reverse: was, ...rest } = own;
      return { ...rest, ...(Boolean(was) !== reverse ? { reverse: true } : {}) } as PlaneRef;
    }
  }
  throw new Refusal({ error: "This object is not a plane" });
}

export function axisRef(context: Context, picked: Picked, reverse = false): AxisRef {
  const turned = reverse ? { reverse: true } : {};
  if (picked.kind === "datumAxis") return { type: "datum", name: picked.name, ...turned };
  if (picked.kind === "edge" || picked.kind === "face") return entityRef(context, picked, turned) as unknown as AxisRef;
  if (picked.kind === "datumFeature") return { type: "feature", id: picked.id, ...(picked.axis ? { axis: picked.axis } : {}), ...(picked.plane ? { plane: picked.plane } : {}), ...turned };
  if (picked.kind === "curve") return { type: "sketch", sketch: picked.sketch, entity: picked.entity, ...turned };
  if (picked.kind === "wireEdge") return { type: "edge", curve: picked.curve, name: picked.name, ...turned } as unknown as AxisRef;
  if (picked.kind === "wireCurve") return { type: "curve", id: picked.id, ...turned } as unknown as AxisRef;
  if (picked.kind === "wcsAxis") return { type: "wcs", axis: picked.axis, ...turned } as unknown as AxisRef;
  if (picked.kind === "componentDatum" && picked.as !== "point") return linkedDatum(picked, turned) as unknown as AxisRef;
  if (picked.kind === "fixedVector") return { type: "vector", direction: picked.direction, ...(picked.point ? { point: picked.point } : {}), ...turned };
  if (picked.kind === "datumPlane") {
    const normal = PLANE_NORMALS[picked.name];
    return (reverse ? normal.map((value) => -value || 0) : [...normal]) as Vec3;
  }
  throw new Refusal({ error: "This object gives no direction" });
}

export function pointRef(context: Context, picked: Picked): PointRef {
  if (picked.kind === "vertex") return entityRef(context, picked) as unknown as PointRef;
  if (picked.kind === "edge") return entityRef(context, picked, picked.at ? { at: picked.at } : {}) as unknown as PointRef;
  if (picked.kind === "sketchPoint") return { type: "sketch", sketch: picked.sketch, entity: picked.entity };
  if (picked.kind === "datumFeature" || picked.kind === "pointFeature") return { type: "feature", id: picked.id };
  if (picked.kind === "componentDatum" && picked.as === "point") return linkedDatum(picked) as unknown as PointRef;
  if (picked.kind === "wireVertex") return { type: "vertex", curve: picked.curve, name: picked.name } as unknown as PointRef;
  if (picked.kind === "wireEdge") return { type: "edge", curve: picked.curve, name: picked.name, ...(picked.at ? { at: picked.at } : {}) } as unknown as PointRef;
  // A point clicked in a displayed assembly is in its axes, which the engine reads into the work part.
  if (picked.kind === "embeddedPoint") return { type: "embedded", kind: "point", params: picked.params };
  if (picked.kind === "location") return context.inAssembly ? ({ type: "point", at: [...picked.at], relativeTo: "displayed" } as unknown as PointRef) : [...picked.at];
  throw new Refusal({ error: "This object gives no point" });
}

/** A curve of the part: an edge of a body or of a curve in space, a whole curve, a curve of a sketch or a whole sketch. */
export function curveRef(context: Context, picked: Picked): CurveRef {
  if (picked.kind === "edge") return entityRef(context, picked) as unknown as CurveRef;
  if (picked.kind === "wireEdge") return { type: "edge", curve: picked.curve, name: picked.name };
  if (picked.kind === "wireCurve") return { type: "curve", id: picked.id };
  if (picked.kind === "curve") return { type: "sketch", sketch: picked.sketch, entity: picked.entity };
  if (picked.kind === "sketch") return { type: "sketch", sketch: picked.id };
  if (picked.kind === "rule") return ruleItem(context, picked) as unknown as CurveRef;
  throw new Refusal({ error: "This object is not a curve" });
}

/** A rule as the engine takes it: the types of `engine/types.ts` know rules only in some lists, so it is returned loosely. */
export type RuleItem = { type: "rule"; rule: RuleName } & Record<string, unknown>;

export function ruleItem(context: Context, picked: RulePick): RuleItem {
  const ref = (seed: Picked): unknown => (seed.kind === "face" || seed.kind === "edge" || seed.kind === "vertex" ? entityRef(context, seed) : curveRef(context, seed));
  const base: RuleItem = { type: "rule", rule: picked.rule, ...(picked.body !== undefined ? { body: picked.body } : {}) };
  switch (picked.rule) {
    case "regionFaces":
      return { ...base, seed: ref(picked.seed!), boundary: (picked.boundary ?? []).map(ref) };
    case "faceEdges":
      return { ...base, face: ref(picked.seed!) };
    case "vertexEdges":
      return { ...base, vertex: ref(picked.seed!) };
    case "featureFaces":
    case "featureEdges":
    case "featureCurves":
    case "featurePoints":
      return { ...base, feature: picked.feature! };
    case "sketchPoints":
      return { ...base, sketch: picked.feature! };
    case "bodyFaces":
    case "bodyEdges":
      return base;
    default:
      return { ...base, seed: ref(picked.seed!) };
  }
}

/** A face or an edge in a list of names: by its name in the work part, as a reference when it is in another component. */
function entityName(context: Context, picked: Entity): string | Record<string, unknown> {
  const found = locatedIn(context, picked);
  if (!found) return named(context, picked).name;
  return found.inWork ? named(found.context, found.picked).name : entityRef(context, picked);
}

/** The body a held face, edge or rule is on, when the part has several. */
function bodyOfPicked(context: Context, picked: Picked): string | undefined {
  if ((picked.kind === "face" || picked.kind === "edge" || picked.kind === "vertex") && picked.id > 0) {
    const found = locatedIn(context, picked);
    if (found) return found.inWork ? bodyOfPicked(found.context, found.picked) : undefined;
  }
  if (context.bodies.length <= 1) return undefined;
  if (picked.kind === "face" || picked.kind === "edge" || picked.kind === "vertex") return picked.id === 0 ? picked.body : bodyOf(context, picked.kind, picked.id);
  if (picked.kind !== "rule") return undefined;
  return picked.body ?? (picked.seed ? bodyOfPicked(context, picked.seed) : undefined);
}

const AXIS_OF: Record<string, AxisName> = { xc: "X", yc: "Y", zc: "Z" };

/** A point reference that says the same as the parameters of a point feature, when there is one. */
function directPoint(params: PointParams): PointRef | null {
  if (params.type === undefined || params.type === "coordinates") {
    if (!params.relativeTo && !params.frame) return params.at as PointRef;
    return { type: "point", at: params.at, ...(params.frame ? { frame: params.frame } : { relativeTo: params.relativeTo }) } as unknown as PointRef;
  }
  return params.type === "existing" && !params.offset ? (params.point as PointRef) : null;
}

const setPattern = (id: string): string => id.replace(/\.\d+/g, ".#");

/**
 * Whether a field holds a length: a number row in `mm`, a coordinate of a point, or a field of a set
 * of the dialog whose row is not shown, read from the row of the set shown, as `radius.2` from
 * `radius.0`. A V Radius has no row when the set shown has no point.
 */
export function isLengthField(id: string, rows: readonly Row[]): boolean {
  const row = rows.find((candidate) => candidate.row === "number" && candidate.id === id) ?? rows.find((candidate) => candidate.row === "number" && setPattern(candidate.id) === setPattern(id));
  if (row?.row === "number") return row.unit === "mm";
  return /\.(x|y|z|dx|dy|dz|offsetRadius)$/.test(id) || /^vradius\.\d+\.\d+$/.test(id);
}

/** Reads the state of a dialog for the function that builds the parameters of its feature. */
export class Getter {
  constructor(
    readonly state: CommandState,
    readonly context: Context,
    private readonly rows: Row[],
  ) {}

  text(id: string): string {
    return this.state.values[id] ?? "";
  }

  on(id: string): boolean {
    return this.state.values[id] === "true";
  }

  picks(id: string): Picked[] {
    return this.state.picks[id] ?? [];
  }

  one(id: string): Picked | undefined {
    return this.picks(id)[0];
  }

  /** The number or the formula of a field, checked against the rule of its row. */
  num(id: string): Value {
    const row = this.rows.find((candidate) => candidate.row === "number" && candidate.id === id);
    const label = row?.row === "number" ? (row.name ?? row.label) : id;
    return this.entry(id, label, row?.row === "number" ? row.rule : "any");
  }

  /** The same for a field that is not a row of the dialog: one of a Specify Point. */
  entry(id: string, label: string, rule: Rule = "any", fallback = ""): Value {
    const entry = readEntry(this.text(id) || fallback, this.context.expressions, this.lengthOf(id), this.typedOf(id));
    if ("error" in entry) throw new Refusal({ error: `${label}: ${entry.error}` });
    const refusal = ruleRefusal(rule, label, entry.value);
    if (refusal) throw new Refusal({ error: refusal });
    return entry.stored;
  }

  lengthOf(id: string): Units | undefined {
    return isLengthField(id, this.rows) ? (this.context.units ?? "mm") : undefined;
  }

  /** What a field comes to, for the checks that compare fields. */
  value(id: string): number {
    const entry = readEntry(this.text(id), this.context.expressions, this.lengthOf(id), this.typedOf(id));
    return "error" in entry ? NaN : entry.value;
  }

  private typedOf(id: string): Readonly<Record<string, number>> | undefined {
    const row = this.rows.find((candidate) => candidate.row === "number" && candidate.id === id);
    return row?.row === "number" ? row.typed : undefined;
  }

  plane(id: string, reverseId?: string): PlaneRef {
    const reverse = reverseId ? this.on(reverseId) : false;
    if (constructorKind({ row: "plane" }, this.text(`${id}.type`) || "inferred")) return { ...this.built(id, "datumPlane"), ...(reverse ? { reverse: true } : {}) } as PlaneRef;
    return planeRef(this.context, this.one(id)!, reverse);
  }

  /** Whether a selection step or a Specify Plane row is given: by an object picked or by a plane it builds. */
  given(id: string): boolean {
    return this.one(id) !== undefined || constructorKind({ row: "plane" }, this.text(`${id}.type`) || "inferred") !== null;
  }

  /** The object a row builds in place, from the dialog of its type. */
  private built(id: string, kind: ConstructorKind): EmbeddedRef {
    const def = CONSTRUCTORS[kind]!.def;
    const state = subState(this.state, id, kind, this.context);
    const described = def.params(new Getter(state, this.context, def.blocks(state, this.context).flatMap((block) => block.rows)));
    if (!("type" in described)) throw new Refusal(described);
    return { type: "embedded", kind, params: described.params } as EmbeddedRef;
  }

  /** The expression a row By Expression names: the one chosen while the part has it, else the first of the type. */
  chosenExpression(id: string, names: readonly string[] = []): string | undefined {
    const chosen = this.text(`${id}.expression`);
    return names.includes(chosen) ? chosen : names[0];
  }

  /** A Specify Vector row: undefined when it is left to its default. */
  axis(id: string): AxisRef | undefined {
    const type = this.text(`${id}.type`) || "inferred";
    const reverse = this.on(`${id}.reverse`);
    if (type === "expression") {
      const expression = this.chosenExpression(id, this.context.vectorExpressions);
      return expression ? { type, expression, ...(reverse ? { reverse: true } : {}) } : undefined;
    }
    if (type === "twoPoints") {
      const points = this.picks(id).map((picked) => pointRef(this.context, picked));
      return points.length === 2 ? ({ type: "twoPoints", points, ...(reverse ? { reverse: true } : {}) } as unknown as AxisRef) : undefined;
    }
    if (BUILT_VECTOR.has(type)) return { ...this.built(id, "datumAxis"), ...(reverse ? { reverse: true } : {}) } as AxisRef;
    if (type !== "inferred") {
      const negative = type.startsWith("-");
      const turned = negative !== reverse ? { reverse: true } : {};
      const name = AXIS_OF[type.replace("-", "")]!;
      // XC, YC and ZC are the axes of the WCS, which are the absolute ones until it is moved.
      return this.context.wcs ? ({ type: "wcs", axis: name, ...turned } as unknown as AxisRef) : { type: "datum", name, ...turned };
    }
    const picked = this.one(id);
    return picked ? axisRef(this.context, picked, reverse) : undefined;
  }

  /** The same as a free direction, where the engine takes a point separately. */
  direction(id: string): Vec3 | undefined {
    const type = this.text(`${id}.type`) || "inferred";
    if (type === "inferred" || type === "twoPoints" || type === "expression" || BUILT_VECTOR.has(type)) return undefined;
    const sign = (type.startsWith("-") ? -1 : 1) * (this.on(`${id}.reverse`) ? -1 : 1);
    const index = "xyz".indexOf(type.replace("-", "")[0]!);
    const wcs = this.context.wcs;
    const along: Vec3 = wcs ? [wcs.x, wcs.y, wcs.normal][index]! : ([0, 1, 2].map((k) => (k === index ? 1 : 0)) as Vec3);
    return along.map((value) => value * sign || 0) as Vec3;
  }

  /** The parameters of the point feature a Specify Point row describes; undefined when it is left to its default. */
  pointParams(id: string, label = "Point"): PointParams | undefined {
    const type = this.text(`${id}.type`) || "inferred";
    const key = (name: string) => `${id}.${name}`;
    const wcs = (this.text(key("reference")) || "wcs") === "wcs";
    const frame = this.text(key("frame"));
    // Coordinates read in the WCS keep the frame they were entered in when the feature is edited;
    // while the WCS is the absolute system they are absolute coordinates.
    const placed = !wcs ? {} : frame ? { frame: JSON.parse(frame) as Frame } : this.context.wcs ? { relativeTo: "wcs" as const } : {};
    const coordinate = (axis: string): Value => this.entry(key(axis), `${label} ${axis.toUpperCase()}C`, "any", "0");
    const option = OFFSET_POINT_TYPES.has(type) ? this.text(key("offset")) : "";
    const offsetFields: Record<string, [string, string][]> = {
      rectangular: [["dx", "Delta X"], ["dy", "Delta Y"], ["dz", "Delta Z"]],
      cylindrical: [["offsetRadius", "Radius"], ["offsetAngle", "Angle"], ["dz", "Delta Z"]],
      spherical: [["offsetRadius", "Radius"], ["offsetAngle", "Angle 1"], ["offsetAngle2", "Angle 2"]],
    };
    const offset = offsetFields[option] ? (offsetFields[option]!.map(([name, title]) => this.entry(key(name), title, "any", "0")) as [Value, Value, Value]) : undefined;
    const offsetType: "cylindrical" | "spherical" | undefined = option === "cylindrical" || option === "spherical" ? option : undefined;
    const alongPick = option === "alongVector" || option === "alongCurve" ? this.one(key(option === "alongVector" ? "offsetVector" : "offsetCurve")) : null;
    if ((option === "alongVector" || option === "alongCurve") && !alongPick) return undefined;
    const percent = option === "alongCurve" && this.text(key("offsetMeasure")) === "percent";
    const along = !alongPick
      ? undefined
      : {
          offsetType: option as "alongVector" | "alongCurve",
          ...(option === "alongVector" ? { offsetVector: axisRef(this.context, alongPick, this.on(key("offsetVector.reverse"))) } : { offsetCurve: curveRef(this.context, alongPick) }),
          ...(percent ? { percent: this.entry(key("offsetDistance"), "% Arc Length", "any", "0") } : { distance: this.entry(key("offsetDistance"), "Distance", "any", "0") }),
        };
    const shaped = along ?? { ...(offset ? { offset } : {}), ...(offsetType ? { offsetType } : {}) };
    const offsetting = offset !== undefined || along !== undefined;
    const first = this.one(id);
    const curve = (): CurveRef => curveRef(this.context, first!);
    if (type === "coordinates") {
      const at: [Value, Value, Value] = [coordinate("x"), coordinate("y"), coordinate("z")];
      const base = { type: "coordinates" as const, at, ...placed };
      return offsetting ? { type: "existing", point: directPoint(base)!, ...shaped, ...(along ? {} : placed) } : base;
    }
    if (type === "expression") {
      const expression = this.chosenExpression(id, this.context.pointExpressions);
      return expression ? { type, expression } : undefined;
    }
    if (!first) return undefined;
    switch (type) {
      case "angleOnArc":
        return { type, curve: curve(), angle: this.entry(key("angle"), "Angle", "any", "0") };
      case "quadrant":
        return { type, curve: curve(), quadrant: (Number(this.text(key("quadrant")) || "0") as 0 | 1 | 2 | 3) };
      case "onCurve": {
        const location = (this.text(key("location")) || "percent") as "percent" | "arcLength" | "parameter";
        return { type, curve: curve(), location: { type: location, value: this.entry(key("locationValue"), "Location", "any", "50") }, ...(this.on(key("fromEnd")) ? { fromEnd: true } : {}) };
      }
      case "onFace":
        if (first.kind !== "face") return this.refuse("Select a face");
        return { type, face: entityRef(this.context, first) as never, u: this.entry(key("u"), "U Parameter", "any", "50"), v: this.entry(key("v"), "V Parameter", "any", "50") };
      case "splinePole":
      case "splineDefiningPoint": {
        const near = first.kind === "edge" || first.kind === "wireEdge" ? first.near : undefined;
        return { type, curve: curve(), ...(near ? { near: [near[0], near[1], near[2]] as Vector } : {}) };
      }
      case "between": {
        const second = this.one(key("2"));
        if (!second) return undefined;
        return { type, point: pointRef(this.context, first), point2: pointRef(this.context, second), percent: this.entry(key("percent"), "% Location", "any", "50") };
      }
      case "intersection": {
        const second = this.one(key("2"));
        if (!second) return undefined;
        const object = first.kind === "edge" || first.kind === "wireEdge" ? curve() : planeRef(this.context, first);
        return { type, object, object2: curveRef(this.context, second) };
      }
      case "centre":
        if (first.kind === "face") return { type, object: entityRef(this.context, first) as never };
        return { type: "existing", point: pointRef(this.context, { ...first, at: "centre" } as Picked) };
      default:
        if (first.kind === "location" && !offsetting) return { type: "coordinates", at: [...first.at] };
        return { type: "existing", point: pointRef(this.context, first), ...(along ?? (offset ? { ...shaped, ...placed } : {})) };
    }
  }

  /**
   * A Specify Point row as a point reference: undefined when it is left to its default. What no
   * plain reference can say (a point at an angle on an arc, an offset) is an embedded point, built
   * again from its parents at every replay.
   */
  point(id: string): PointRef | undefined {
    const built = this.pointParams(id);
    if (!built) return undefined;
    return directPoint(built) ?? { type: "embedded", kind: "point", params: built };
  }

  /** The curves a step holds, as curve references. */
  curves(id: string): CurveRef[] {
    return this.picks(id).map((picked) => curveRef(this.context, picked));
  }

  /**
   * The picked faces or edges by name, and the rules that collect them, with the one body they must
   * all belong to unless `severalBodies`. The rules are returned among the names: the engine takes both in one list.
   */
  entities(id: string, severalBodies = false): { names: string[]; body?: string } {
    const picks = this.picks(id).filter((picked) => picked.kind === "face" || picked.kind === "edge" || picked.kind === "rule");
    const bodies = new Set(picks.map((picked) => bodyOfPicked(this.context, picked)).filter((body) => body !== undefined));
    if (bodies.size > 1 && !severalBodies) throw new Refusal({ error: "The objects selected belong to several bodies: select them on one body" });
    const names = picks.map((picked) => (picked.kind === "rule" ? ruleItem(this.context, picked) : entityName(this.context, picked as Entity)));
    const unique = names.filter((name, k) => typeof name !== "string" || names.indexOf(name) === k);
    return { names: unique as string[], ...(bodies.size === 1 ? { body: [...bodies][0] } : {}) };
  }

  /** The points a step holds: point references and rules of points; `onFaces`, a point clicked on a face with that face. */
  points(id: string, onFaces = false): PointRef[] {
    return this.picks(id).map((picked) =>
      picked.kind === "rule" ? (ruleItem(this.context, picked) as unknown as PointRef)
      : onFaces && picked.kind === "location" && picked.face && !this.context.inAssembly ? ({ type: "point", at: [...picked.at], face: entityRef(this.context, picked.face) } as unknown as PointRef)
      : pointRef(this.context, picked),
    );
  }

  body(id: string): string | undefined {
    const picked = this.one(id);
    return picked?.kind === "body" ? picked.name : undefined;
  }

  bodies(id: string): string[] {
    return this.picks(id).flatMap((picked) => (picked.kind === "body" ? [picked.name] : []));
  }

  features(id: string): number[] {
    return this.picks(id).flatMap((picked) => (picked.kind === "feature" || picked.kind === "sketch" ? [picked.id] : []));
  }

  /** Boolean block as the engine's `boolean` and `target`. */
  combination(): { boolean?: "none" | "unite" | "subtract" | "intersect" | "inferred"; target?: string } {
    const boolean = (this.context.hasSolid ? this.text("boolean") : this.text("boolean") === "inferred" ? "inferred" : "none") as "none" | "unite" | "subtract" | "intersect" | "inferred";
    const target = boolean === "none" ? undefined : this.body("target");
    return { boolean, ...(target ? { target } : {}) };
  }

  refuse(error: string): never {
    throw new Refusal({ error });
  }
}

/** The feature a dialog describes, what is still to be selected, or the field that is wrong. */
export function describe(def: CommandDef, state: CommandState, context: Context): Described {
  const rows = def.blocks(state, context).flatMap((block) => block.rows);
  const waiting = steps(def, state, context).find((row) => !row.optional && !stepDone(row, state));
  if (waiting) return { missing: waiting.cue };
  try {
    return def.params(new Getter(state, context, rows));
  } catch (error) {
    if (error instanceof Refusal) return error.described;
    throw error;
  }
}

/**
 * The points of a dialog that no reference can say and that are not computed yet: each with the
 * parameters of the point feature to ask the engine for.
 */
export function unresolvedPoints(def: CommandDef, state: CommandState, context: Context): { id: string; params: PointParams }[] {
  const rows = def.blocks(state, context).flatMap((block) => block.rows);
  const get = new Getter(state, context, rows);
  const held = steps(def, state, context).flatMap((step) =>
    (state.picks[step.id] ?? []).flatMap((picked, index) => {
      const id = heldPointId(step.id, index);
      return picked.kind === "embeddedPoint" && state.values[`${id}.resolvedFor`] !== JSON.stringify(picked.params) ? [{ id, params: picked.params }] : [];
    }),
  );
  return held.concat(rows.flatMap((row) => {
    if (row.row !== "point") return [];
    try {
      const params = get.pointParams(row.id);
      return params && !directPoint(params) && state.values[`${row.id}.resolvedFor`] !== JSON.stringify(params) ? [{ id: row.id, params }] : [];
    } catch (error) {
      if (error instanceof Refusal) return [];
      throw error;
    }
  }));
}

// --- filling a dialog from a feature ------------------------------------------------

const CURVE_TYPES: ReadonlySet<string> = new Set(["line", "arc", "circle", "rectangle", "polygon", "helix", "spline", "projectCurve", "intersectionCurve", "offsetCurve", "extractCurve", "compositeCurve", "bridgeCurve"]);
/** Whether a feature type makes a curve in space. */
export const isCurveType = (type: string): boolean => CURVE_TYPES.has(type);

type EntityPick = { kind: "face" | "edge" | "vertex"; id: number; name?: string; body?: string; at?: Place };
type LooseRef = { type?: string; name?: string; body?: string; id?: number; plane?: DatumName; axis?: AxisName; sketch?: number; entity?: number; curve?: number; at?: Place | Value[]; edge?: string; vertex?: string; frame?: Frame; relativeTo?: string; direction?: Value[]; point?: PointRef; points?: PointRef[]; reverse?: boolean; face?: object };

/** Writes the state of a dialog from the parameters of the feature it edits. */
export class Loader {
  readonly values: Record<string, string> = {};
  readonly picks: Record<string, Picked[]> = {};

  constructor(readonly context: Context) {}

  set(id: string, value: string | boolean | undefined): void {
    if (value !== undefined) this.values[id] = typeof value === "boolean" ? (value ? "true" : "") : value;
  }

  num(id: string, value: Value | undefined): void {
    if (value !== undefined) this.values[id] = entryText(value);
  }

  add(id: string, ...picked: Picked[]): void {
    this.picks[id] = [...(this.picks[id] ?? []), ...picked];
  }

  /** A face, edge or vertex by its name: its id in the state picked on, or the name kept when it is gone. */
  entity(kind: "face" | "edge" | "vertex", name: string, body?: string): EntityPick {
    const list = (kind === "face" ? this.context.names?.faces : kind === "edge" ? this.context.names?.edges : this.context.names?.vertices) ?? [];
    const range = body === undefined ? undefined : this.context.bodies.find((candidate) => candidate.name === body);
    const [first, count] = !range ? [1, list.length] : kind === "face" ? [range.firstFace, range.faceCount] : kind === "edge" ? [range.firstEdge, range.edgeCount] : [range.firstVertex, range.vertexCount];
    for (let id = first; id < first + count; id++) if (list[id - 1] === name) return { kind, id };
    return { kind, id: 0, name, ...(body ? { body } : {}) };
  }

  /** Faces or edges given by name or by rule. */
  entities(id: string, kind: "face" | "edge", names: unknown[] | undefined, body?: string): void {
    for (const item of names ?? []) {
      if (typeof item === "string") this.add(id, this.entity(kind, item, body));
      else {
        const rule = this.rule(kind, item);
        if (rule) this.add(id, rule);
      }
    }
  }

  /** A rule of Selection Intent as the engine stores it. */
  rule(of: RuleKind, item: unknown): RulePick | null {
    const r = item as { type?: string; rule?: RuleName; seed?: unknown; face?: unknown; vertex?: unknown; boundary?: unknown[]; feature?: number; sketch?: number; body?: string };
    if (r?.type !== "rule" || !r.rule) return null;
    const seed = (ref: unknown, kind: "face" | "edge" | "vertex"): Picked | undefined => {
      if (typeof ref === "string") return this.entity(kind, ref, r.body);
      const loose = ref as LooseRef;
      if (loose?.type === "sketch" && loose.sketch !== undefined && loose.entity !== undefined) return { kind: "curve", sketch: loose.sketch, entity: loose.entity };
      if ((loose?.type === "face" || loose?.type === "edge" || loose?.type === "vertex") && loose.curve === undefined && loose.name !== undefined) return this.entity(loose.type, loose.name, loose.body ?? r.body);
      return loose ? (this.reference(loose) ?? undefined) : undefined;
    };
    const base = { kind: "rule" as const, of, rule: r.rule, ...(r.body !== undefined ? { body: String(r.body) } : {}) };
    if (r.seed !== undefined) return { ...base, seed: seed(r.seed, of === "face" ? "face" : "edge"), ...(r.boundary ? { boundary: r.boundary.flatMap((each) => seed(each, "face") ?? []) } : {}) };
    if (r.face !== undefined) return { ...base, seed: seed(r.face, "face") };
    if (r.vertex !== undefined) return { ...base, seed: seed(r.vertex, "vertex") };
    if (r.sketch !== undefined || r.feature !== undefined) return { ...base, feature: r.sketch ?? r.feature };
    return base;
  }

  /** Points given by reference or by rule. */
  points(id: string, refs: unknown[] | undefined): void {
    for (const ref of refs ?? []) {
      const rule = this.rule("point", ref);
      if (rule) this.add(id, rule);
      else this.pointPick(id, ref as PointRef);
    }
  }

  private reference(ref: object): Picked | null {
    const r = ref as LooseRef;
    if ((r.type === "edge" || r.type === "vertex") && r.curve !== undefined && r.name !== undefined) return r.type === "edge" ? { kind: "wireEdge", curve: r.curve, name: r.name, ...(typeof r.at === "string" ? { at: r.at } : {}) } : { kind: "wireVertex", curve: r.curve, name: r.name };
    if ((r.type === "face" || r.type === "edge" || r.type === "vertex") && r.name !== undefined) {
      const found = this.entity(r.type, r.name, r.body);
      return r.type === "edge" && typeof r.at === "string" ? { ...found, at: r.at } : found;
    }
    if (r.type === "curve" && r.id !== undefined) return r.edge !== undefined ? { kind: "wireEdge", curve: r.id, name: r.edge } : r.vertex !== undefined ? { kind: "wireVertex", curve: r.id, name: r.vertex } : { kind: "wireCurve", id: r.id };
    if (r.type === "feature" && r.id !== undefined) {
      const type = this.context.features.find((feature) => feature.id === r.id)?.type as string | undefined;
      if (type === "point") return { kind: "pointFeature", id: r.id };
      if (type !== undefined && isCurveType(type)) return r.edge !== undefined ? { kind: "wireEdge", curve: r.id, name: r.edge } : { kind: "wireCurve", id: r.id };
      return { kind: "datumFeature", id: r.id, ...(r.plane ? { plane: r.plane } : {}), ...(r.axis ? { axis: r.axis } : {}) };
    }
    if (r.type === "frame" && r.frame) return { kind: "fixedPlane", frame: r.frame };
    return null;
  }

  plane(id: string, ref: PlaneRef | undefined, reverseId?: string): void {
    if (!ref) return;
    if (ref.type === "embedded" && ref.kind === "datumPlane") this.built(id, "datumPlane", ref.params);
    else if (ref.type === "datum") this.add(id, { kind: "datumPlane", name: ref.name });
    else {
      const picked = this.reference(ref);
      if (picked) this.add(id, picked);
    }
    if (reverseId) this.set(reverseId, Boolean(ref.reverse));
  }

  /** A linear object held by a plain selection step, where a datum axis is an object like another. */
  line(id: string, ref: AxisRef | undefined): void {
    if (ref && !Array.isArray(ref) && ref.type === "datum") this.add(id, { kind: "datumAxis", name: ref.name });
    else this.axis(id, ref);
  }

  /**
   * A Specify Vector row. A direction held as numbers shows as XC, YC or ZC when it is one of the
   * absolute axes through the origin, or with its point when `placed` says the dialog shows that
   * point in a row of its own; any other is kept as it is, so that editing the feature does not
   * change it.
   */
  axis(id: string, ref: AxisRef | undefined, placed = false): void {
    if (!ref) return;
    const aligned = (direction: Value[]): string | null => {
      const plain = direction.map((value) => (typeof value === "number" ? value : NaN));
      const index = plain.findIndex((value) => Math.abs(value) === 1);
      return index >= 0 && plain.every((value, k) => k === index || value === 0) ? `${plain[index]! < 0 ? "-" : ""}${"xyz"[index]}c` : null;
    };
    if (Array.isArray(ref)) {
      const type = aligned(ref);
      if (type) this.set(`${id}.type`, type);
      else this.picked(id, { kind: "fixedVector", direction: ref as Vec3 });
      return;
    }
    const r = ref as LooseRef;
    if (ref.type === "datum") return this.set(`${id}.type`, `${ref.reverse ? "-" : ""}${ref.name.toLowerCase()}c`);
    if (ref.type === "embedded" && ref.kind === "datumAxis" && BUILT_VECTOR.has(ref.params.type ?? "")) {
      this.set(`${id}.reverse`, Boolean(ref.reverse));
      return this.built(id, "datumAxis", ref.params);
    }
    this.set(`${id}.reverse`, Boolean(ref.reverse));
    if (ref.type === "expression") {
      this.set(`${id}.type`, "expression");
      this.set(`${id}.expression`, ref.expression);
    } else if (ref.type === "sketch") this.picked(id, { kind: "curve", sketch: ref.sketch, entity: ref.entity });
    else if (r.type === "twoPoints" && r.points) {
      this.set(`${id}.type`, "twoPoints");
      for (const each of r.points) this.pointPick(id, each);
    } else if (ref.type === "vector") {
      const type = aligned(ref.direction);
      if (type && (placed || !ref.point)) this.set(`${id}.type`, type);
      else this.picked(id, { kind: "fixedVector", direction: ref.direction as Vec3, ...(ref.point ? { point: ref.point } : {}) });
    } else {
      const picked = this.reference(ref);
      if (picked) this.picked(id, picked);
    }
  }

  /** A vector held by a pick: the type is Inferred, whatever axis the dialog's defaults name. */
  private picked(id: string, picked: Picked): void {
    this.set(`${id}.type`, "inferred");
    this.add(id, picked);
  }

  /** A point held by a plain selection step: coordinates become a location. */
  pointPick(id: string, ref: PointRef | undefined): void {
    if (!ref) return;
    const r = ref as LooseRef;
    if (Array.isArray(ref)) {
      if (ref.every((value) => typeof value === "number")) this.add(id, { kind: "location", at: ref as Vec3 });
    } else if (r.type === "point" && Array.isArray(r.at) && r.at.every((value) => typeof value === "number") && !r.frame) {
      const face = r.face ? this.reference(r.face) : null;
      const onFace = face?.kind === "face" ? { face: { kind: "face" as const, id: face.id, ...(face.name !== undefined ? { name: face.name } : {}), ...(face.body !== undefined ? { body: face.body } : {}) } } : {};
      this.add(id, { kind: "location", at: r.at as Vec3, ...onFace });
    }
    else if (ref.type === "sketch") this.add(id, { kind: "sketchPoint", sketch: ref.sketch, entity: ref.entity });
    else if (ref.type === "embedded" && ref.kind === "point") this.add(id, { kind: "embeddedPoint", params: ref.params });
    else {
      const picked = this.reference(ref as object);
      if (picked) this.add(id, picked);
    }
  }

  point(id: string, ref: PointRef | undefined): void {
    if (!ref) return;
    if (!Array.isArray(ref) && ref.type === "embedded" && ref.kind === "point") return this.pointParams(id, ref.params);
    const r = ref as LooseRef;
    const at = Array.isArray(ref) ? ref : Array.isArray(r.at) ? r.at : null;
    if (at) {
      this.set(`${id}.type`, "coordinates");
      (["x", "y", "z"] as const).forEach((axis, k) => this.num(`${id}.${axis}`, at[k]));
      this.set(`${id}.reference`, r.frame || r.relativeTo === "wcs" ? "wcs" : "absolute");
      if (r.frame) this.set(`${id}.frame`, JSON.stringify(r.frame));
    } else this.pointPick(id, ref);
  }

  /** A Specify Point row from the parameters of a point feature. */
  pointParams(id: string, p: PointParams): void {
    const key = (name: string) => `${id}.${name}`;
    const curve = (ref: CurveRef | undefined) => {
      const picked = ref ? this.reference(ref) : null;
      if (picked) this.add(id, picked);
    };
    const type = p.type ?? "coordinates";
    if (p.type === undefined || p.type === "coordinates") return this.point(id, { type: "point", at: p.at, ...(p.frame ? { frame: p.frame } : {}), ...(p.relativeTo ? { relativeTo: p.relativeTo } : {}) } as unknown as PointRef);
    if (p.type === "existing") {
      this.point(id, p.point as PointRef);
      if (p.offsetType === "alongVector" || p.offsetType === "alongCurve") {
        this.set(key("offset"), p.offsetType);
        if (p.offsetType === "alongVector" && p.offsetVector) {
          this.line(key("offsetVector"), p.offsetVector);
          this.set(key("offsetVector.reverse"), Boolean((p.offsetVector as { reverse?: boolean }).reverse));
        }
        if (p.offsetType === "alongCurve" && p.offsetCurve) {
          const picked = this.reference(p.offsetCurve);
          if (picked) this.add(key("offsetCurve"), picked);
        }
        if (p.percent !== undefined) this.set(key("offsetMeasure"), "percent");
        this.num(key("offsetDistance"), p.percent ?? p.distance);
      } else if (p.offset) {
        const option = p.offsetType ?? "rectangular";
        this.set(key("offset"), option);
        const names = option === "rectangular" ? ["dx", "dy", "dz"] : option === "cylindrical" ? ["offsetRadius", "offsetAngle", "dz"] : ["offsetRadius", "offsetAngle", "offsetAngle2"];
        names.forEach((name, k) => this.num(key(name), p.offset![k]));
        this.set(key("reference"), p.frame || p.relativeTo === "wcs" ? "wcs" : "absolute");
        if (p.frame) this.set(key("frame"), JSON.stringify(p.frame));
      }
      const held = this.picks[id]?.[0];
      if (held && "at" in held && held.at === "centre") this.set(key("type"), "centre");
      else if (held && (held.kind === "edge" || held.kind === "wireEdge")) this.set(key("type"), held.at === "start" || held.at === "end" ? "endPoint" : "controlPoint");
      return;
    }
    this.set(key("type"), type);
    if (p.type === "centre") {
      const picked = this.reference(p.object);
      if (picked) this.add(id, picked);
    } else if (p.type === "expression") {
      this.set(key("expression"), p.expression);
    } else if (p.type === "splinePole" || p.type === "splineDefiningPoint") {
      const picked = this.reference(p.curve);
      const near = Array.isArray(p.near) && p.near.every((value) => typeof value === "number") ? (p.near as Vec3) : undefined;
      if (picked) this.add(id, near && (picked.kind === "edge" || picked.kind === "wireEdge") ? { ...picked, near } : picked);
    } else if (p.type === "angleOnArc") {
      curve(p.curve);
      this.num(key("angle"), p.angle);
    } else if (p.type === "quadrant") {
      curve(p.curve);
      this.set(key("quadrant"), String(p.quadrant));
    } else if (p.type === "onCurve") {
      curve(p.curve);
      this.set(key("location"), p.location?.type ?? "percent");
      this.num(key("locationValue"), p.location?.value ?? 50);
      this.set(key("fromEnd"), Boolean(p.fromEnd));
    } else if (p.type === "onFace") {
      const picked = this.reference(p.face);
      if (picked) this.add(id, picked);
      this.num(key("u"), p.u ?? 50);
      this.num(key("v"), p.v ?? 50);
    } else if (p.type === "between") {
      this.pointPick(id, p.point as PointRef);
      this.pointPick(key("2"), p.point2 as PointRef);
      this.num(key("percent"), p.percent ?? 50);
    } else if (p.type === "intersection") {
      const first = p.object as LooseRef;
      if (first.type === "datum") this.add(id, { kind: "datumPlane", name: first.name as DatumName });
      else curve(p.object as CurveRef);
      curve(p.object2 as CurveRef);
      const held = this.picks[id] ?? [];
      // The second curve was added to the first step: it belongs to the second.
      if (held.length === 2) {
        this.picks[id] = [held[0]!];
        this.picks[key("2")] = [held[1]!];
      }
    }
  }

  /** A row that builds its object in place, filled from the parameters of that object. */
  built(id: string, kind: ConstructorKind, params: object): void {
    const def = CONSTRUCTORS[kind]?.def;
    if (!def) return;
    const inner = new Loader(this.context);
    def.load({ id: 0, type: kind, params, info: {} } as unknown as Feature, inner);
    for (const [key, value] of Object.entries(inner.values)) this.values[key === "type" ? `${id}.type` : id + NESTED + key] = value;
    for (const [key, picked] of Object.entries(inner.picks)) this.picks[id + NESTED + key] = picked;
  }

  /** Curves held by a step. */
  curves(id: string, refs: CurveRef | CurveRef[] | undefined): void {
    for (const ref of refs === undefined ? [] : Array.isArray(refs) ? refs : [refs]) {
      const rule = this.rule("curve", ref);
      if (rule) this.add(id, rule);
      else if (ref.type === "sketch") this.add(id, ref.entity === undefined ? { kind: "sketch", id: ref.sketch } : { kind: "curve", sketch: ref.sketch, entity: ref.entity });
      else {
        const picked = this.reference(ref);
        if (picked) this.add(id, picked);
      }
    }
  }

  body(id: string, name: string | undefined): void {
    if (name !== undefined) this.add(id, { kind: "body", name: String(name) });
  }

  combination(params: { boolean?: string; target?: string }, fallback = "none"): void {
    this.set("boolean", params.boolean === "new" ? "none" : (params.boolean ?? fallback));
    this.body("target", params.target);
  }
}

/** The dialog that reopens a feature. */
export function loadState(def: CommandDef, feature: Feature, context: Context): CommandState {
  const loader = new Loader(context);
  def.load(feature, loader);
  attachResolutions(loader.picks, feature.info.rules ?? []);
  let state = seedConstructors(def, { kind: def.kind, editing: feature.id, error: "", values: { ...defaultValues(def, context), ...loader.values }, picks: loader.picks, step: null }, context);
  if (context.units === "in") state = { ...state, values: inUnits(def, state, context, loader.values) };
  // An optional step left empty, the target body of a part of one body above all, is not offered first as if it were missing.
  const shown = steps(def, state, context);
  return { ...state, step: nextStep(def, state, context) ?? shown.find((row) => !row.optional || stepDone(row, state))?.id ?? null };
}

/** The lengths a feature stores in millimetres, as the fields of a part in inches show them. */
function inUnits(def: CommandDef, state: CommandState, context: Context, loaded: Record<string, string>): Record<string, string> {
  const values = { ...state.values };
  const rows = allRows(def, state, context);
  for (const [id, text] of Object.entries(loaded)) {
    if (!isLengthField(id, rows)) continue;
    const plain = Number(text);
    values[id] = text.trim() !== "" && Number.isFinite(plain) ? lengthText(plain, context.units) : lengthText(text, context.units);
  }
  return values;
}

/**
 * A factory length in millimetres as a round number of inches: to the half inch from an inch, else to
 * one significant digit; a factory value has no exact size to keep, and 100 mm offered as 3.94 in
 * reads as a conversion. Zero stays zero.
 */
export function roundInches(mm: number): number {
  const inches = mm / 25.4;
  if (inches === 0) return 0;
  if (Math.abs(inches) >= 1) return Math.round(inches * 2) / 2;
  return Number(inches.toPrecision(1));
}

/** The factory values of a dialog. `defaults` gives lengths in millimetres; a part in inches shows them as round inches. */
export function defaultValues(def: CommandDef, context: Context): Record<string, string> {
  const values = def.defaults(context);
  if (context.units !== "in") return values;
  const rows = allRows(def, { kind: def.kind, editing: null, error: "", values, picks: {}, step: null }, context);
  const inches = (text: string): string => String(roundInches(Number(text)));
  return Object.fromEntries(Object.entries(values).map(([id, text]) => [id, text.trim() !== "" && Number.isFinite(Number(text)) && isLengthField(id, rows) ? inches(text) : text]));
}

export function newState(def: CommandDef, context: Context, remembered: Record<string, string> = {}): CommandState {
  const state: CommandState = { kind: def.kind, editing: null, error: "", values: { ...defaultValues(def, context), ...remembered }, picks: {}, step: null };
  return { ...state, step: nextStep(def, state, context) };
}

/**
 * What each rule of a feature came to at its last replay, from `info.rules`: entries are in the order
 * the engine read the rules, each with the parameter it was in, which is matched to the step by name.
 */
export function attachResolutions(picks: Record<string, Picked[]>, rules: RuleResolution[]): void {
  const used = new Set<number>();
  const param = (step: string, entry: string) => entry === step || entry === step.replace(/^edges\.(\d+)$/, "sets.$1.edges") || (step === "edges.0" && entry === "edges");
  for (const pass of [true, false]) {
    for (const [step, held] of Object.entries(picks)) {
      held.forEach((picked, k) => {
        if (picked.kind !== "rule" || picked.resolved) return;
        const index = rules.findIndex((entry, n) => !used.has(n) && entry.rule === picked.rule && (!pass || param(step, entry.param)));
        if (index < 0) return;
        used.add(index);
        const entry = rules[index]!;
        const points = entry.resolved.filter((item): item is [number, number, number] => Array.isArray(item));
        held[k] = { ...picked, resolved: { count: entry.count, names: entry.resolved.filter((item): item is string => typeof item === "string"), points } };
      });
    }
  }
}

const ownedByEmbedding = (stepId: string) => {
  const id = embedRowOf(stepId);
  return (key: string) => key === id || key === `${stepId}.embedding` || key.startsWith(`${id}.`) || key.startsWith(id + NESTED);
};

/** The dialog without the fields and picks of the Point dialog of a step, back on that step. */
function cancelEmbedding(state: CommandState, stepId: string): CommandState {
  const mine = ownedByEmbedding(stepId);
  const keep = <T,>(record: Record<string, T>) => Object.fromEntries(Object.entries(record).filter(([key]) => !mine(key)));
  return { ...state, values: keep(state.values), picks: keep(state.picks), step: stepId, error: "" };
}

/**
 * The dialog with the Point dialog of a step that takes points open: empty for a new point, or
 * filled from the embedded point held at `index` to edit it.
 */
export function openEmbedding(state: CommandState, stepId: string, index: number | null, context: Context): CommandState {
  const clean = cancelEmbedding(state, stepId);
  const held = index === null ? undefined : state.picks[stepId]?.[index];
  const loader = new Loader(context);
  const editing = held?.kind === "embeddedPoint";
  if (editing) loader.pointParams(embedRowOf(stepId), held.params);
  return { ...clean, values: { ...clean.values, ...loader.values, [`${stepId}.embedding`]: editing ? String(index) : "new" }, picks: { ...clean.picks, ...loader.picks }, step: embedRowOf(stepId) };
}

/** The OK of that Point dialog: the point it builds held by the step, as a pick of the view would be, or why there is none. */
export function closeEmbedding(def: CommandDef, state: CommandState, stepId: string, context: Context): CommandState | { refused: string } {
  let params: PointParams | undefined;
  try {
    params = new Getter(state, context, allRows(def, state, context)).pointParams(embedRowOf(stepId));
  } catch (error) {
    if (error instanceof Refusal) return { refused: "error" in error.described ? error.described.error : "The point cannot be built" };
    throw error;
  }
  if (!params) return { refused: "Specify the point" };
  const held = [...(state.picks[stepId] ?? [])];
  const at = Number(state.values[`${stepId}.embedding`]);
  const built: Picked = { kind: "embeddedPoint", params };
  const replaces = Number.isInteger(at) && held[at]?.kind === "embeddedPoint";
  if (replaces) held[at] = built;
  else held.push(built);
  const exactly = steps(def, state, context).find((step) => step.id === stepId)?.exactly;
  const kept = exactly !== undefined ? held.slice(-exactly) : held;
  const clean = cancelEmbedding(state, stepId);
  let closed: CommandState = { ...clean, picks: { ...clean.picks, [stepId]: kept } };
  if (def.picked) closed = def.picked(state, closed);
  // As for a point picked in the view: a step that has all its points gives way to the next one.
  if (!replaces && exactly !== undefined && kept.length === exactly) closed = { ...closed, step: nextStep(def, closed, context) ?? closed.step };
  return closed;
}