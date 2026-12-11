// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Frame, PlaneRef, SketchEntity, SketchStatus, SolveResult, Vec2 } from "../engine/types";
import { CONSTRAINT_LABELS, describeConstraint, glyphsOf, planConstraints, SINGLE_STEP, stepAccepts, type ConstraintKind } from "./constraints";
import { createArc, type Placed } from "./create";
import { curveChain, type SketchCurveRule } from "./chains";
import { stepFilterChoice } from "../app/assemblySelection";
import { chamfer, chamferAngleOf, chamferDistanceAt, chamferShape, type ChamferSize, extend, extension, fillet, filletRadiusAt, filletShape, filletThree, filletThreeShape, copySet, copySetOf, editCopies, makeCorner, mirror, offset, pattern, trim, trimPortion, type CurvePick } from "./curves";
import { formatDimension, inferDimension, liveNumber, isAngular, isDimension, labelOf, measure, METHODS, proposalAt, proposeDimension, proposedValue, sectorAt, sectorField, type DimensionLabelMode, type DimensionMethod, type PlannedDimension } from "./dimensions";
import { DRAW_TOOLS, polygonValue, splineMinimum, type DrawInput, type DrawOptions, type DrawToolId } from "./draw";
import { createSpline } from "./create";
import { ellipseOf } from "./ellipse";
import { constraintKeyAction } from "./keys";
import { add, angleOf, arcPolyline, circleThrough, closestOn, cross, curveOf, distance, distanceToEntity, dot, intersections, perp, pointAt, polar, polylineOf, scale, sub, tangentAt, TAU, unit } from "./geometry";
import { renumbered } from "./dxfImport";
import { axisOf, coincidentWith, Draft, drawnEntities, entityOf, isCsysEntity, isHidden, openSketch, originOf, ownerOf, pointsOf, storeSketch, type Constraint, type SketchData, type StoredSketch } from "./model";
import { namedEntry, readEntry, type Quantity, type Values } from "../commands/formula";
import { lostProjections, onProjectedOnly } from "./projection";
import { addDerived, derivedShape } from "./derived";
import { alternateSolution, ALTERNATES } from "./alternate";
import { fromUnits, storedFormula, toUnits, withTypedUnit, type Units } from "../app/units";
import { BASIC_RACK, gearOf, meshPlacement, placeGear, type GearParams, type GearType } from "./gear";

/** The on-screen boxes of the sketch that hold an angle; the others hold a length. */
const ANGLE_FIELDS = new Set(["Angle", "Rotation", "Sweep Angle"]);
import { ALL_FOUND, asConstraints, autoConstraints, findRelations, ignoredKey, involvedIn, isFoundId, pertinentRelations, RELAXABLE, stillHolds, type FoundRelation, type RelationFinder } from "./relations";
import { dropInferred, droppedMessage, inferEqual, type EqualSize } from "./equal";
import { freedomOf } from "./states";
import { anchorConstraints, arcGrip, blamed, dragAnchors, GRIP_ID, scaledForFirstDimension, stayedPut, valueAnchors } from "./settle";
import { quickPickList, rankPicks, type PickCandidate, type PickItem, type PickTier } from "./picking";
import { crossingDrag, inRect, polylineInBox, rectOf, regionBoundary } from "./boxSelect";
import { closedRegions } from "./regions";
import { infer, snapPoint, SNAP_OFF_BY_DEFAULT, SNAP_TYPES, type Inference, type LineRelation, type SnapHit, type SnapType } from "./snap";

export type ToolId = "select" | "profile" | DrawToolId | "fillet" | "chamfer" | "trim" | "extend" | "corner" | "offset" | "mirror" | "pattern" | "move" | "paste" | "project" | "intersectPoint" | "intersectCurve" | "derived" | "autoConstrain" | "gear" | "dimension" | "constraint";
export type SketchItem = { kind: "entity" | "constraint"; id: number };

export interface ToolOptions extends DrawOptions {
  profileMode: "line" | "arc";
  filletTrim: boolean;
  /** A third pick: the fillet is tangent to it too, and it is deleted. */
  filletDeleteThird: boolean;
  /** The complementary arc of the fillet circle. */
  filletAlternate: boolean;
  chamferTrim: boolean;
  chamferMethod: ChamferSize["method"];
  offsetDistance: string;
  offsetReverse: boolean;
  offsetDimension: boolean;
  offsetAssociative: boolean;
  /** Copies on both sides of the curves. */
  offsetSymmetric: boolean;
  /** Each copy one more distance away from the curves than the one before. */
  offsetCopies: string;
  mirrorToReference: boolean;
  curveRule: SketchCurveRule;
  patternLayout: "linear" | "circular";
  patternCount: string;
  patternPitch: string;
  patternAssociative: boolean;
  /** Pattern Curve: the pitch typed, or the span the instances share. */
  patternSpacing: "pitch" | "span";
  patternSpan: string;
  /** Linear: a second direction, along a second line. */
  patternSecond: boolean;
  patternCount2: string;
  patternPitch2: string;
  patternSpan2: string;
  /** Derived Lines: the offset and the length typed; empty, the cursor and the lines give them. */
  derivedOffset: string;
  derivedLength: string;
  /** Auto Constrain: the kinds of relation to look for, and how far off the geometry may be. */
  autoKinds: RelationFinder;
  autoDistance: string;
  autoAngle: string;
  /** Project Curve: the projected curves follow the model; off, they stay where they were projected. */
  projectAssociative: boolean;
  /** Gear: the values of its dialog, as typed; the module in millimetres, the diametral pitch per inch. */
  gearType: GearType;
  gearModule: string;
  gearDiametralPitch: string;
  gearTeeth: string;
  gearPressureAngle: string;
  gearShift: string;
  gearAddendum: string;
  gearDedendum: string;
  gearFillet: string;
  gearBacklash: string;
  gearRotation: string;
  gearBore: string;
  /** Mesh With: the direction of the line of centres from the gear meshed with, degrees. */
  gearMeshAngle: string;
  dimensionCommand: keyof typeof METHODS;
  dimensionMethod: DimensionMethod;
  dimensionReference: boolean;
  constraintKind: ConstraintKind;
  /** After the first object, the Geometric Constraints dialog moves on to "Select Object to Constrain to". */
  autoProgress: boolean;
}

export interface SketchSettings {
  snapEnabled: boolean;
  snaps: Record<SnapType, boolean>;
  /** Off: only coincident, point on curve, midpoint, tangent and concentric symbols are shown. */
  showConstraints: boolean;
  /**
   * Create Persistent Relations, off by default: a relation inferred while drawing places the
   * geometry and is not stored; the solver finds it again at each edit. Connections (coincident,
   * point on curve, midpoint) are always stored, as the profile's topology rests on them. A Make
   * command always stores its relation, whatever this setting.
   */
  createPersistent: boolean;
  /** Relax Relations: a drag lets go of the relations of what it moves, found or persistent, connections included; see `RELAXABLE`. */
  relaxRelations: boolean;
  /** Relax Dimensions: a drag lets go of the dimensions of what it moves, which then take the measured value. */
  relaxDimensions: boolean;
  labelMode: DimensionLabelMode;
  /** Degrees. */
  snapAngle: number;
  /** Relation Finder Settings: the kinds of relation found in the geometry. */
  finder: RelationFinder;
  /** A line drawn about as long as another takes its length, and an Equal Length is stored. */
  inferEqualLength: boolean;
  /** An arc or circle drawn about as large as another takes its radius, which is then found. */
  inferEqualRadius: boolean;
}

export interface InputField {
  label: string;
  text: string;
  /** A value was typed: the curve being drawn is held to it. */
  locked: boolean;
}

/** A selection step of the dialog of the command in progress. */
export interface ToolStep {
  label: string;
  count: number;
  required: boolean;
  active: boolean;
  /** Which step of the command it is, as `activateStep` takes it. */
  index: number;
}

/** The Type Filter of a sketch: what the cursor may select. */
export type SketchFilter = "none" | "curve" | "point" | "constraint";

/** Everything the interface shows of a sketch being edited. Replaced, never mutated. */
export interface SketchSession {
  /** The feature being edited, or null for a sketch not yet in the history. */
  featureId: number | null;
  plane: PlaneRef;
  frame: Frame;
  data: SketchData;
  solved: boolean;
  dof: number;
  /** Constraints that cannot hold together. */
  failed: number[];
  /** Constraints the others already imply. */
  redundant: number[];
  /** Projected curves whose object the last update of the part did not find: they stay where they were. */
  lost?: number[];
  /** Keys of the found relations the user relaxed, which the next edits do not honour. */
  relaxed: string[];
  /** Ignore Relation is in progress: a click on a found relation ignores it. */
  ignoring?: boolean;
  /** Stored relations and dimensions the next drag lets go of: those clicked, and during a drag those the Relax settings let go of. */
  relaxedConstraints: number[];
  /** Which curves are fully constrained, and how each point can still move; null until the engine has said. */
  status: SketchStatus | null;
  tool: ToolId;
  options: ToolOptions;
  settings: SketchSettings;
  selection: SketchItem[];
  hover: SketchItem | null;
  /** The curve being drawn, as polylines. */
  rubber: Vec2[][];
  /** Dashed lines to the points the cursor is aligned with. */
  helpers: Vec2[][];
  /** What the next click would act on, for the commands that edit curves. */
  highlight: Vec2[][];
  snap: { type: SnapType; at: Vec2 } | null;
  /** The constraint inferred for the line being drawn. */
  relation: { type: LineRelation; at: Vec2 } | null;
  /** The size of the curve being drawn taken from another, shown by its symbol at `at`. */
  equal?: { type: EqualSize["type"]; at: Vec2; other: number } | null;
  /** Freedoms left once the found relations not relaxed are honoured too: what a drag can still move. */
  withFound?: { dof: number; status: SketchStatus | null } | null;
  /** The quadrant symbol of Profile's arc mode: its centre and the direction of the previous curve. */
  /** `leaving`: the direction the arc leaves in, once the cursor has left the symbol. */
  symbol: { at: Vec2; along: Vec2; leaving?: Vec2 | null } | null;
  /** On-screen input boxes, at the cursor. */
  input: { at: Vec2; fields: InputField[]; active: number } | null;
  /** The dimension being placed. */
  placing: Constraint | null;
  /** The dimension offered for the selection, until it is accepted or the selection changes. */
  proposed: Constraint | null;
  /** The dimension whose value is being typed. */
  editing: number | null;
  /** The selection rectangle being dragged. */
  box: [Vec2, Vec2] | null;
  /** What the rectangle being dragged would take, preselected. */
  boxed: SketchItem[];
  steps: ToolStep[];
  /** The Type Filter in force. */
  typeFilter: SketchFilter;
  /** The filters the active step takes, in the order offered; null when it declares none and all are offered. */
  stepFilters: SketchFilter[] | null;
  /** Whether the active step collects curves, so that its Curve Rule is offered. */
  takesCurves: boolean;
  /** Whether the dialog of the command in progress has all it needs. */
  complete: boolean;
  /** What the command in progress expects next. */
  cue: string;
  /** What the last action could not do; empty when it could. */
  message: string;
  canUndo: boolean;
  canRedo: boolean;
  /** A frame of Animate Dimension is shown in place of the sketch, which nothing edits meanwhile. */
  animating?: boolean;
}

/**
 * What the Relax settings let a drag of these objects go of: the relations `RELAXABLE` names, found
 * or stored, and the dimensions with a number. A dimension whose name another dimension's formula
 * uses stays: its dependents would hold during the drag and jump when it takes the measured value.
 */
function looseIn(data: SketchData, settings: SketchSettings, ids: number[], all?: FoundRelation[]): { found: string[]; constraints: number[] } {
  if (ids.length === 0 || (!settings.relaxRelations && !settings.relaxDimensions)) return { found: [], constraints: [] };
  const found = settings.relaxRelations ? pertinentRelations(data, all ?? findRelations(data, settings.finder), ids).filter((relation) => RELAXABLE.has(relation.type)).map((relation) => relation.key) : [];
  const involved = involvedIn(data, ids);
  const used = (name: string | undefined) => !!name && data.constraints.some((other) => usesName(other.value, name));
  const constraints = data.constraints
    .filter((constraint) => constraint.refs.some((ref) => involved.has(ref)))
    .filter((constraint) => (isDimension(constraint) ? settings.relaxDimensions && typeof constraint.value === "number" && !used(constraint.name) : settings.relaxRelations && RELAXABLE.has(constraint.type)))
    .map((constraint) => constraint.id);
  return { found, constraints };
}

const selectedEntities = (session: SketchSession): number[] => session.selection.flatMap((item) => (item.kind === "entity" ? [item.id] : []));

// Every glyph, dimension text and navigator row asks for each render: computed once per session object.
const relaxedMemo = new WeakMap<SketchSession, { found: Set<string>; constraints: Set<number> }>();

/** The relations and dimensions drawn relaxed: those clicked, and those a drag of the selection would let go of. */
export function relaxedIn(session: SketchSession): { found: Set<string>; constraints: Set<number> } {
  const known = relaxedMemo.get(session);
  if (known) return known;
  const loose = looseIn(session.data, session.settings, session.tool === "select" ? selectedEntities(session) : []);
  const shown = { found: new Set([...session.relaxed, ...loose.found]), constraints: new Set([...session.relaxedConstraints, ...loose.constraints]) };
  relaxedMemo.set(session, shown);
  return shown;
}

export interface EditorHost {
  solve(sketch: Pick<SketchData, "entities" | "constraints">, drag?: { point: number; at: Vec2 }): Promise<SolveResult>;
  /** Solves without blocking the edits, for the freedoms left with the found relations; skipped when absent. */
  solveFound?(sketch: Pick<SketchData, "entities" | "constraints">): Promise<SolveResult>;
  /** Sketch units covered by one pixel, to turn pixel tolerances into distances. */
  unitsPerPixel(): number;
  /** Where a point of the sketch is on screen, which decides the rule of a selection rectangle; sketch X when absent. */
  screenOf?(at: Vec2): Vec2 | null;
  /** Fits the view to what is shown, once the sketch has been drawn as it is now. */
  fit?(): void;
  /** The units of the part, in which a length dimension is typed; millimetres when absent. */
  lengthUnits?(): Units;
  changed(session: SketchSession): void;
  /** The ends and the middles of the edges of the model, in the coordinates of the sketch: Snap Point reaches them too. */
  modelPoints?(): readonly { type: "end" | "mid"; at: Vec2 }[];
  /**
   * Reads what was typed for a dimension: a number, or a formula with what it comes to. `local` holds
   * the values of the named dimensions of the sketch as edited, which take the place of the part's.
   */
  evaluate?(text: string, local?: Values): { stored: number | string; value: number } | { error: string };
  /** The names of the expressions of the part other than those of this sketch. */
  expressionNames?(): readonly string[];
  /** The formulas of the expressions of the part other than those of this sketch, by name. */
  expressionFormulas?(): Readonly<Record<string, string>>;
  /** What, outside this sketch, uses an expression: empty when nothing does. */
  expressionUsers?(name: string): readonly string[];
}

const NAME = /^[A-Za-z][A-Za-z0-9_]*$/;
/** The names a formula uses, functions left out. */
/** A formula without its units in brackets, whose `in` and `mm` are no names. */
const withoutUnits = (formula: string): string => formula.replace(/\[[A-Za-z]+\]/g, " ");
const namesIn = (formula: string): string[] => [...withoutUnits(formula).matchAll(/\b[A-Za-z][A-Za-z0-9_]*\b(?!\s*\()/g)].map((match) => match[0]).filter((word, index, all) => all.indexOf(word) === index);
const usesName = (formula: unknown, name: string): boolean => typeof formula === "string" && new RegExp(`(^|[^A-Za-z0-9_])${name}($|[^A-Za-z0-9_(])`).test(withoutUnits(formula));

export interface Modifiers {
  shift: boolean;
  ctrl: boolean;
  alt: boolean;
}

const SNAP_PX = 9;
/** The id of the proposed dimension, apart from any constraint and from the dimension being placed. */
export const PROPOSED_ID = -2;
const CURVE_PX = 6;
/** Length of the arrows of the sketch axes on screen. */
export const AXIS_PX = 70;
/** The axes are infinite lines, picked anywhere along the view, after every point and curve, and with a wider reach than a curve. */
const AXIS_PICK_PX = 8;
const SYMBOL_PX = 16;
const DRAG_PX = 4;

const DEFAULT_OPTIONS: ToolOptions = {
  inputMode: "parameter",
  arcMethod: "threePoint",
  circleMethod: "centre",
  rectangleMethod: "twoPoint",
  polygonSides: 6,
  polygonSize: "inscribed",
  splineMethod: "through",
  splineDegree: 3,
  splineClosed: false,
  ellipseClosed: true,
  ellipseStart: "0",
  ellipseEnd: "180",
  profileMode: "line",
  filletTrim: true,
  filletDeleteThird: false,
  filletAlternate: false,
  chamferTrim: true,
  chamferMethod: "symmetric",
  offsetDistance: "5",
  offsetReverse: false,
  offsetDimension: true,
  offsetAssociative: true,
  offsetSymmetric: false,
  offsetCopies: "1",
  projectAssociative: true,
  mirrorToReference: true,
  patternLayout: "linear",
  patternCount: "3",
  patternPitch: "20",
  patternAssociative: true,
  patternSpacing: "pitch",
  patternSpan: "40",
  patternSecond: false,
  patternCount2: "2",
  patternPitch2: "20",
  patternSpan2: "20",
  derivedOffset: "",
  derivedLength: "",
  autoKinds: { ...ALL_FOUND, symmetric: false },
  gearType: "external",
  gearModule: "2",
  gearDiametralPitch: "12",
  gearTeeth: "20",
  gearPressureAngle: "20",
  gearShift: "0",
  gearAddendum: String(BASIC_RACK.addendum),
  gearDedendum: String(BASIC_RACK.dedendum),
  gearFillet: String(BASIC_RACK.fillet),
  gearBacklash: "0",
  gearRotation: "0",
  gearBore: "0",
  gearMeshAngle: "0",
  autoDistance: "0.1",
  autoAngle: "1",
  dimensionCommand: "rapid",
  dimensionMethod: "inferred",
  dimensionReference: false,
  constraintKind: "coincident",
  autoProgress: true,
  curveRule: "infer",
};

const DEFAULT_SETTINGS: SketchSettings = {
  snapEnabled: true,
  snaps: Object.fromEntries(SNAP_TYPES.map((type) => [type, !SNAP_OFF_BY_DEFAULT.has(type)])) as Record<SnapType, boolean>,
  showConstraints: true,
  createPersistent: false,
  relaxRelations: false,
  relaxDimensions: false,
  labelMode: "expression",
  snapAngle: 3,
  finder: ALL_FOUND,
  inferEqualLength: true,
  inferEqualRadius: true,
};

/** Curves copied, apart from the sketch they came from: a paste works after the originals change or go, and in another sketch. */
interface CurveClipboard {
  entities: SketchEntity[];
  /** The relations and dimensions between the copied objects only. */
  constraints: Constraint[];
  references: Constraint[];
  /** The middle of the copied points: what follows the cursor while the copy is placed. */
  anchor: Vec2;
}
let clipboard: CurveClipboard | null = null;

// Options and settings are those last used, for the whole session.
let remembered = { options: DEFAULT_OPTIONS, settings: DEFAULT_SETTINGS };

const DRAW_IDS: ReadonlySet<string> = new Set(Object.keys(DRAW_TOOLS));
const isDrawTool = (tool: ToolId): tool is DrawToolId => DRAW_IDS.has(tool);

/** Reads a number as typed, accepting the comma as decimal separator and nothing but a plain decimal number. */
export function parseNumber(text: string): number {
  const trimmed = text.trim();
  return /^[+-]?(\d+([.,]\d*)?|[.,]\d+)$/.test(trimmed) ? Number(trimmed.replace(",", ".")) : NaN;
}

export function describeEntity(data: SketchData, entity: SketchEntity): string {
  if (entity.id === data.csys.origin) return "Sketch Origin";
  const axis = axisOf(data, entity.id);
  if (axis) return axis === "x" ? "X Axis" : "Y Axis";
  if (entity.type === "point") {
    const owner = ownerOf(data, entity.id);
    if (!owner) return `Point ${entity.id}`;
    if (owner.type === "spline") return `${owner.poles ? "Pole" : "Point"} ${(owner.points ?? []).indexOf(entity.id) + 1} of ${describeEntity(data, owner)}`;
    return `${owner.center === entity.id ? "Center" : owner.p1 === entity.id ? "Start Point" : "End Point"} of ${describeEntity(data, owner)}`;
  }
  const name = entity.type === "line" ? "Line" : entity.type === "arc" ? "Arc" : entity.type === "spline" ? "Studio Spline" : entity.type === "ellipse" ? "Ellipse" : "Circle";
  return `${entity.construction ? "Reference " : ""}${entity.projected ? (entity.projected.intersect !== undefined ? "Intersection " : "Projected ") : ""}${name} ${entity.id}`;
}

/** Whether Delete removes something of the selection: the sketch axes and the points of a curve stay. */
export function deletable(data: SketchData, selection: readonly SketchItem[]): boolean {
  return selection.some((item) => (item.kind === "constraint" ? true : !isCsysEntity(data, item.id) && !ownerOf(data, item.id) && entityOf(data, item.id) !== undefined));
}

/** An object of the sketch, a constraint or a dimension named for a list: the QuickPick list. */
export function describeSketchItem(data: SketchData, item: SketchItem): string {
  if (item.kind === "entity") {
    const entity = entityOf(data, item.id);
    return entity ? describeEntity(data, entity) : `Object ${item.id}`;
  }
  const constraint = data.constraints.find((other) => other.id === item.id) ?? data.references.find((other) => other.id === item.id);
  if (!constraint) return `Constraint ${item.id}`;
  if (isDimension(constraint)) {
    const value = typeof constraint.value === "number" ? constraint.value : measure(data.entities, constraint.type, constraint.refs, constraint.sector);
    return `${data.references.includes(constraint) ? "Reference " : ""}Dimension ${formatDimension(constraint, value, "expression")}`;
  }
  return describeConstraint(data, constraint, (entity) => describeEntity(data, entity));
}

/**
 * The status line after an edit of curves: the dimensions and relations it had to remove, which the user did not
 * ask to lose. Coincidences are left out: an edit that moves an end makes the ones its new place calls for.
 */
export function droppedBy(before: SketchData, after: SketchData, command: string): string {
  const kept = new Set([...after.constraints, ...after.references].map((constraint) => constraint.id));
  const gone = [...before.constraints, ...before.references].filter((constraint) => !kept.has(constraint.id) && constraint.type !== "coincident");
  if (gone.length === 0) return "";
  return `${command} removed what no longer applies: ${gone.map((constraint) => describeSketchItem(before, { kind: "constraint", id: constraint.id })).join("; ")}`;
}

const PROJECTED_REFERENCE = "Projected curves are held where the model puts them: the dimension is a reference dimension";
const HELD_REFERENCE = "The sketch already holds this measure: the dimension is a reference dimension";

/** How constrained a sketch is, in words. */
export function constraintStatus(session: Pick<SketchSession, "solved" | "dof" | "redundant" | "data" | "withFound" | "lost">): string {
  const lost = lostProjections(session.data.entities, session.lost).length;
  const status = definitionStatus(session);
  return lost > 0 ? `${status}; ${lost} projected curve${lost === 1 ? " has" : "s have"} lost ${lost === 1 ? "its" : "their"} object` : status;
}

function definitionStatus(session: Pick<SketchSession, "solved" | "dof" | "redundant" | "data" | "withFound">): string {
  if (!session.solved) return "Sketch contains conflicting constraints";
  if (session.redundant.length > 0) return "Sketch contains over constrained geometry";
  if (drawnEntities(session.data).length === 0) return "Sketch is empty";
  if (session.dof === 0) return "Sketch is fully constrained";
  const needs = `Sketch needs ${session.dof} constraint${session.dof === 1 ? "" : "s"}`;
  const left = session.withFound?.dof;
  return left !== undefined && left < session.dof ? `${needs}, ${left === 0 ? "none" : left} if the found relations are kept` : needs;
}

/**
 * Interaction logic of the sketch environment. It owns the working copy of the sketch, turns
 * pointer and keyboard activity into geometry and constraints, and asks the engine to solve after
 * each change. It knows nothing of the 3D view nor of how the sketch is drawn.
 */
export class SketchEditor {
  private session: SketchSession;
  private undoStack: SketchData[] = [];
  private redoStack: SketchData[] = [];
  private draggingDimension = false;

  private cursor: Vec2 = [0, 0];
  private alt = false;
  /** Positions already given to the curve being created. */
  private placed: Placed[] = [];
  private typed: (number | null)[][] = [];
  private texts: string[] = [];
  private activeField = 0;
  private boxTaken = false;
  private candidate: Inference | null = null;
  /** The curve a Profile chain continues from, its travel direction at its end, and where the chain began. */
  private chain: { previous: number; direction: Vec2; start: number } | null = null;
  /** The chain of Profile as it was before the curve each sketch state was left for: Undo goes back into it. */
  private chainBefore = new WeakMap<SketchData, { chain: SketchEditor["chain"]; placed: Placed[] }>();
  /** Start direction of the arc of Profile, chosen by the quadrant the cursor left the symbol through. */
  private arcDirection: Vec2 | null = null;
  /** Whether the cursor has been in the symbol since the arc of Profile was chosen. */
  private arcArmed = false;
  private sweep = 0;
  private lastAngle: number | null = null;
  /** A diameter typed for a circle is used for the following ones. */
  private stickyDiameter: number | null = null;

  private picks: CurvePick[] = [];
  /** The object a QuickPick choice designates, which the click it stands for takes whatever lies nearer. */
  private forced: SketchItem | null = null;
  private step = 0;
  /** The Type Filter chosen outside a step that declares its own. */
  private filterChosen: SketchFilter = "none";
  /** The Type Filter chosen during the step `step` names, which declares its own. */
  private filterInStep: { step: string; filter: SketchFilter } | null = null;
  private toolTarget: number | null = null;
  /** Pattern Curve: the line of the second direction. */
  private toolTarget2: number | null = null;
  private toolPoint: Vec2 | null = null;
  /** The existing point Specify Point snapped to, which the copies then turn about. */
  private toolPointId: number | null = null;
  /** The associative offset or pattern the dialog edits, instead of making a new one. */
  private editingSet: number | null = null;
  /** Gear: its centre picked, the gear it meshes with, and the gear the dialog edits. */
  private gearCenter: Vec2 | null = null;
  private gearMesh: number | null = null;
  private gearEdited: number | null = null;
  private stroking = false;
  /** Move Curve: the point the motion starts from, once given. */
  private moveFrom: Vec2 | null = null;
  /** The path of a Quick Trim or Quick Extend stroke, from its press. */
  private stroke: Vec2[] | null = null;

  private press: { at: Vec2; item: SketchItem | null; shift: boolean; moved: boolean; offsets?: Vec2[] } | null = null;
  /** What a drag in progress honours and lets go of, decided once when it starts. */
  private held: Held | null = null;
  private solving = false;
  /** The sketch Animate Dimension gives back when it stops. */
  private animationBase: SketchData | null = null;
  private queued: SolveRequest | null | undefined;
  private generation = 0;
  /** The edit whose solve decides whether it stays; see `judge`. */
  private guard: Guard | null = null;
  /** A drag that ended, to say so if it moved nothing. */
  private stillCheck: { before: SketchData; ids: number[] } | null = null;

  constructor(
    private readonly host: EditorHost,
    start: { featureId: number | null; plane: PlaneRef; frame: Frame; stored?: StoredSketch; origin?: Vec2; lost?: number[] },
  ) {
    this.session = {
      featureId: start.featureId,
      plane: start.plane,
      frame: start.frame,
      data: openSketch(start.stored, start.origin),
      solved: true,
      dof: 0,
      failed: [],
      redundant: [],
      lost: start.lost ?? [],
      relaxed: [],
      relaxedConstraints: [],
      status: null,
      tool: "select",
      options: remembered.options,
      settings: remembered.settings,
      selection: [],
      hover: null,
      rubber: [],
      helpers: [],
      highlight: [],
      snap: null,
      relation: null,
      symbol: null,
      input: null,
      placing: null,
      proposed: null,
      editing: null,
      box: null,
      boxed: [],
      steps: [],
      typeFilter: "none",
      stepFilters: null,
      takesCurves: false,
      complete: false,
      cue: "",
      message: "",
      canUndo: false,
      canRedo: false,
    };
    this.session.cue = this.cue();
    void this.solve();
  }

  /** Profile has a chain going on, which Break Chain ends and an arc may continue. */
  get chained(): boolean {
    return this.session.tool === "profile" && this.chain !== null;
  }

  get current(): SketchSession {
    return this.session;
  }

  private get data(): SketchData {
    return this.session.data;
  }

  /** The sketch as it would be stored in the history. */
  stored(): Omit<StoredSketch, "plane"> {
    return storeSketch(this.animationBase ?? this.data);
  }

  /** Whether the user drew anything. */
  get empty(): boolean {
    return drawnEntities(this.data).length === 0;
  }

  // --- commands ------------------------------------------------------------------

  setTool(tool: ToolId, options: Partial<ToolOptions> = {}): void {
    if (this.session.ignoring) this.session = { ...this.session, ignoring: false };
    // The selection of Mirror, Offset and Pattern Curve is their List: leaving it, as OK does, selects nothing.
    const kept = tool === "select" && !["mirror", "offset", "pattern", "autoConstrain", "move"].includes(this.session.tool);
    const chosen = this.selectedEntities();
    const preselected = chosen.filter((entity) => entity.type !== "point" || !ownerOf(this.data, entity.id));
    const edited = tool === "offset" || tool === "pattern" ? this.selectedCopySet(tool) : null;
    const gear = tool === "gear" ? chosen.map((entity) => gearOf(this.data, entity.id)).find((found) => found !== undefined) : undefined;
    this.resetTool();
    this.stickyDiameter = null;
    const next = { ...this.session.options, ...options };
    if (tool === "profile") next.profileMode = "line";
    if (tool === "dimension" && !METHODS[next.dimensionCommand].includes(next.dimensionMethod)) next.dimensionMethod = METHODS[next.dimensionCommand][0]!;
    remembered = { ...remembered, options: next };
    this.session = { ...this.session, tool, options: next, selection: kept ? this.session.selection : [] };
    if (gear) {
      Object.assign(next, this.gearOptions(gear.params));
      this.session.options = next;
      this.gearEdited = gear.id;
      this.gearCenter = gear.params.center;
    }
    if (edited) {
      const units = this.host.lengthUnits?.();
      const shown = (value: number) => String(Math.round(value * 1e6) / 1e6);
      if (edited.kind === "offset") next.offsetDistance = shown(toUnits(edited.value, units));
      else {
        const pitch = edited.kind === "linear" ? toUnits(edited.value, units) : edited.value;
        Object.assign(next, { patternLayout: edited.kind, patternCount: String(edited.count), patternPitch: shown(pitch), patternSpan: shown(pitch * (edited.count - 1)) });
      }
      this.session.options = next;
      this.editingSet = edited.id;
    } else if (tool === "mirror" || tool === "offset" || tool === "pattern" || tool === "autoConstrain" || tool === "move") {
      this.picks = preselected.filter((entity) => !isCsysEntity(this.data, entity.id)).map((entity) => ({ id: entity.id, at: [0, 0] }));
      this.session.selection = this.picks.map((pick) => ({ kind: "entity", id: pick.id }));
      // Curves selected beforehand fill the first step: the next click names the centerline.
      if ((tool === "mirror" || tool === "move") && this.picks.length > 0) this.step = 1;
    }
    // Up to two objects selected beforehand are the objects to dimension, end points and axes included.
    if (tool === "dimension" && chosen.length > 0 && chosen.length <= 2) {
      const on = (entity: SketchEntity): Vec2 => {
        const points = entity.type === "point" ? [pointAt(this.data.entities, entity.id)] : polylineOf(this.data.entities, entity, this.data.constraints);
        return points[Math.floor(points.length / 2)] ?? [0, 0];
      };
      this.picks = chosen.map((entity) => ({ id: entity.id, at: on(entity) }));
      this.session.selection = this.picks.map((pick) => ({ kind: "entity", id: pick.id }));
    }
    this.refresh({ message: edited ? `Editing an associative ${edited.kind === "offset" ? "offset" : "pattern"}: OK applies the new values` : "" });
  }

  setOptions(patch: Partial<ToolOptions>): void {
    const options = { ...this.session.options, ...patch };
    remembered = { ...remembered, options };
    const restart = "arcMethod" in patch || "circleMethod" in patch || "rectangleMethod" in patch || "constraintKind" in patch || "dimensionMethod" in patch || "patternLayout" in patch || "patternSecond" in patch || "profileMode" in patch;
    if (restart) {
      const keepChain = "profileMode" in patch;
      const [placed, chain] = [this.placed, this.chain];
      this.resetTool();
      if (keepChain) [this.placed, this.chain] = [placed.slice(0, 1), chain];
    }
    // The boxes then ask for other values: what was typed for the method before would be read as these.
    if (("chamferMethod" in patch && patch.chamferMethod !== this.session.options.chamferMethod) || ("polygonSize" in patch && patch.polygonSize !== this.session.options.polygonSize)) this.clearTyping();
    this.session = { ...this.session, options };
    this.refresh({ message: "" });
  }

  setSettings(patch: Partial<SketchSettings>): void {
    const settings = { ...this.session.settings, ...patch };
    remembered = { ...remembered, settings };
    this.update({ settings, ...(patch.finder ? { relaxed: [] } : {}) });
    if (patch.finder) void this.solve();
  }

  /** Escape: abandons the entry in progress, then the step, then the command, then the selection. */
  escape(): void {
    if (this.session.editing !== null) return this.update({ editing: null });
    if (this.session.ignoring) return this.toggleIgnoring();
    if (this.texts.some((text) => text !== "")) {
      this.clearTyping();
      return this.refresh();
    }
    if (this.placed.length > 0 || this.picks.length > 0 || this.chain || this.step > 0) {
      this.resetTool();
      return this.refresh({ selection: [], message: "" });
    }
    if (this.keepsDiameter()) {
      this.stickyDiameter = null;
      return this.refresh({ message: "" });
    }
    if (this.session.tool !== "select") return this.setTool("select");
    this.update({ selection: [], message: "" });
  }

  /** The middle button, clicked: "OK" or "next step"; `applies` once Apply has become the default action. */
  middleClick(applies = false): void {
    const { tool } = this.session;
    if (this.session.editing !== null) return this.update({ editing: null });
    if (tool === "select") return;
    if (tool === "profile" && (this.chain || this.placed.length > 0)) {
      this.resetTool();
      return this.refresh();
    }
    if (tool === "spline" && this.placed.length > 0) {
      this.finishSpline();
      return;
    }
    if (tool === "constraint" && this.step === 0 && this.picks.length > 0 && this.stepCount() > 1) {
      this.step = 1;
      return this.refresh();
    }
    if ((tool === "mirror" || tool === "pattern" || tool === "move") && this.step === 0 && this.picks.length > 0) {
      this.step = 1;
      return this.refresh();
    }
    if ((tool === "mirror" || tool === "pattern" || tool === "offset" || tool === "autoConstrain" || tool === "gear") && this.toolComplete()) {
      this.applyTool(!applies);
      return;
    }
    // A required entry still missing on the last step: MB2 waits for it rather than cancelling the command.
    if (tool === "mirror" && this.picks.length > 0) return this.refresh();
    this.setTool("select");
  }

  undo(): void {
    const previous = this.undoStack.pop();
    if (!previous) return this.update({ message: "Nothing to undo in this sketch" });
    this.redoStack.push(this.data);
    const chain = this.session.tool === "profile" && (this.chain || this.placed.length > 0) ? this.chainBefore.get(previous) : undefined;
    this.restore(previous);
    if (!chain) return;
    [this.chain, this.placed] = [chain.chain, chain.placed];
    this.refresh();
  }

  /** Break Chain: Profile ends the chain and waits for the first point of another. */
  breakChain(): void {
    if (this.session.tool !== "profile") return;
    this.resetTool();
    this.session = { ...this.session, options: { ...this.session.options, profileMode: "line" } };
    this.refresh({ message: "" });
  }

  /** Line or Arc for the next curve of Profile, the chain kept. */
  toggleProfileMode(): void {
    if (this.session.tool !== "profile") return;
    this.setOptions({ profileMode: this.session.options.profileMode === "arc" ? "line" : "arc" });
  }

  redo(): void {
    const next = this.redoStack.pop();
    if (!next) return this.update({ message: "Nothing to redo in this sketch" });
    this.undoStack.push(this.data);
    this.restore(next);
  }

  private restore(data: SketchData): void {
    this.resetTool();
    // Ids given since are not given again, even after an undo.
    this.session = { ...this.session, data: { ...data, nextId: Math.max(data.nextId, this.data.nextId) }, selection: [], editing: null };
    this.refresh({ message: "" });
    void this.solve();
  }

  // --- selection -----------------------------------------------------------------

  /** Selects one more object; with `remove`, takes it out of the selection instead. */
  select(item: SketchItem, remove: boolean): void {
    const same = (other: SketchItem) => other.kind === item.kind && other.id === item.id;
    const without = this.session.selection.filter((other) => !same(other));
    this.update({ selection: remove ? without : [...without, item], message: "" });
  }

  selectAll(): void {
    this.update({ selection: drawnEntities(this.data).filter((entity) => (entity.type !== "point" || !ownerOf(this.data, entity.id)) && this.passesFilter(entity)).map((entity) => ({ kind: "entity", id: entity.id })) });
  }

  /** The relations the geometry shows and the stored constraints do not say. */
  foundRelations(): FoundRelation[] {
    return findRelations(this.data, this.session.settings.finder);
  }

  /** Clicking a found relation's symbol: the next edits may break it, or honour it again. */
  relax(key: string): void {
    const { relaxed } = this.session;
    this.update({ relaxed: relaxed.includes(key) ? relaxed.filter((other) => other !== key) : [...relaxed, key], message: "" });
  }

  /** Clicking a persistent relation's symbol: the next drags may break it, or honour it again. */
  relaxConstraint(id: number): void {
    const { relaxedConstraints } = this.session;
    if (!this.data.constraints.some((constraint) => constraint.id === id && RELAXABLE.has(constraint.type))) return;
    this.update({ relaxedConstraints: relaxedConstraints.includes(id) ? relaxedConstraints.filter((other) => other !== id) : [...relaxedConstraints, id], message: "" });
  }

  /** Ignore Relation, started or ended. */
  toggleIgnoring(): void {
    this.session = { ...this.session, ignoring: !this.session.ignoring };
    this.refresh({ message: "" });
  }

  /** Ignore Relation: the found relation is stored as ignored, and no longer found or honoured. */
  ignore(key: string): void {
    const relation = findRelations(this.data, this.session.settings.finder).find((candidate) => candidate.key === key);
    if (!relation) return;
    const draft = new Draft(this.data);
    draft.data.ignored = [...(draft.data.ignored ?? []), { type: relation.type, refs: [...relation.refs] }];
    this.commit(draft, { relaxed: this.session.relaxed.filter((other) => other !== key) });
  }

  /** Deletes an ignored relation, which the finder may then find again. */
  unignore(key: string): void {
    const draft = new Draft(this.data);
    const kept = (draft.data.ignored ?? []).filter((relation) => ignoredKey(relation) !== key);
    if (kept.length === (draft.data.ignored ?? []).length) return;
    if (kept.length > 0) draft.data.ignored = kept;
    else delete draft.data.ignored;
    this.commit(draft, {});
  }

  /** Stores a found relation, which then holds whatever the edits, as Convert to Persistent Relation. */
  makePersistent(key: string): void {
    const relation = findRelations(this.data, this.session.settings.finder).find((candidate) => candidate.key === key);
    if (!relation) return;
    const draft = new Draft(this.data);
    draft.constrain(relation.type, relation.refs);
    this.commit(draft, { relaxed: this.session.relaxed.filter((other) => other !== key) });
  }

  /** Adds curves read from a file, ids from the sketch's counter, as one step of undo. */
  importCurves(entities: readonly SketchEntity[]): void {
    if (entities.length === 0) return;
    const draft = new Draft(this.data);
    const made = renumbered(entities, draft.data.nextId);
    draft.data.entities.push(...made.entities);
    draft.data.nextId = made.nextId;
    this.commit(draft, {});
  }

  /** Mechanism Mode: on, nothing is found and what is inferred is stored; `infer` first stores the relations found now. */
  setMechanism(on: boolean, infer = false): void {
    if (this.animationBase || on === (this.data.mechanism === true)) return;
    const draft = new Draft(this.data);
    if (on && infer) for (const relation of findRelations(this.data, this.session.settings.finder)) draft.constrain(relation.type, relation.refs);
    if (on) draft.data.mechanism = true;
    else delete draft.data.mechanism;
    if (on && !this.session.settings.createPersistent) this.setSettings({ createPersistent: true });
    this.commit(draft, { relaxed: [] });
  }

  /** The dimensions Animate Dimension can drive. */
  animatable(): Constraint[] {
    return (this.animationBase ?? this.data).constraints.filter((constraint) => isDimension(constraint) && typeof constraint.value === "number");
  }

  /**
   * Animate Dimension: the sketch solved with the dimension at each value, each frame from the one
   * before so that a mechanism stays on its branch; null where the sketch cannot take the value.
   * Found relations a value contradicts give way, as for a typed value.
   */
  async animationFrames(id: number, values: number[]): Promise<(SketchEntity[] | null)[]> {
    const base = this.animationBase ?? this.data;
    const found = this.animationBase ? [] : this.honoured();
    const frames: (SketchEntity[] | null)[] = [];
    let entities = base.entities;
    for (const value of values) {
      const held = base.constraints.map((constraint) => (constraint.id === id ? { ...constraint, value } : constraint));
      let result = await this.host.solve({ entities, constraints: [...held, ...found] });
      if (!result.solved && found.length > 0) {
        const kept = found.filter((constraint) => !result.failed.includes(constraint.id));
        result = await this.host.solve({ entities, constraints: [...held, ...kept] });
        if (!result.solved && kept.length > 0) result = await this.host.solve({ entities, constraints: held });
      }
      if (!result.solved) {
        frames.push(null);
        continue;
      }
      entities = mergeSolved(entities, result.sketch.entities);
      frames.push(entities);
    }
    return frames;
  }

  /** Shows a frame of Animate Dimension in place of the sketch, the dimensions drawn or not. */
  showAnimation(entities: SketchEntity[], id: number, value: number, dimensions: boolean): void {
    const base = (this.animationBase ??= this.data);
    const constraints = base.constraints.flatMap((constraint) => (!isDimension(constraint) ? [constraint] : dimensions ? [constraint.id === id ? { ...constraint, value } : constraint] : []));
    this.session = { ...this.session, data: { ...base, entities, constraints, references: dimensions ? base.references : [] } };
    this.update({ animating: true, selection: [], hover: null, proposed: null });
  }

  /** Ends Animate Dimension: the sketch is as it was before. */
  stopAnimation(): void {
    if (!this.animationBase) return;
    this.session = { ...this.session, data: this.animationBase };
    this.animationBase = null;
    this.update({ animating: false });
  }

  hover(item: SketchItem | null): void {
    if (item?.kind !== this.session.hover?.kind || item?.id !== this.session.hover?.id) this.update({ hover: item });
  }

  /** The associative copy whose original, copy or relation is selected, if it is of the kind the tool makes. */
  private selectedCopySet(tool: "offset" | "pattern"): ReturnType<typeof copySet> {
    for (const item of this.session.selection) {
      const set = copySetOf(this.data, item.id);
      if (set && (set.kind === "offset") === (tool === "offset")) return set;
    }
    return null;
  }

  private selectedEntities(): SketchEntity[] {
    return this.session.selection.flatMap((item) => (item.kind === "entity" ? (entityOf(this.data, item.id) ?? []) : []));
  }

  deleteSelection(): void {
    const { selection } = this.session;
    if (selection.length === 0) return this.update({ message: "Select the objects to delete first" });
    const draft = new Draft(this.data);
    draft.remove(selection.filter((item) => item.kind === "entity").map((item) => item.id));
    const chosen = new Set(selection.filter((item) => item.kind === "constraint").map((item) => item.id));
    const sets = new Set(this.data.constraints.filter((constraint) => chosen.has(constraint.id) && constraint.copy !== undefined).map((constraint) => constraint.copy));
    draft.removeConstraints([...chosen, ...this.data.constraints.filter((constraint) => sets.has(constraint.copy)).map((constraint) => constraint.id)]);
    // A dimension that goes takes its expression with it: refused while a formula that stays uses it.
    const kept = new Set(draft.data.constraints.map((constraint) => constraint.id));
    const going = this.data.constraints.filter((constraint) => constraint.name && !kept.has(constraint.id));
    for (const constraint of going) {
      const users = this.usersOf(constraint.name!, going.map((other) => other.id));
      if (users.length > 0) return this.update({ message: `${constraint.name} is used by ${users.join(", ")}: delete or change what uses it first` });
    }
    if (draft.data.entities.length === this.data.entities.length && draft.data.constraints.length === this.data.constraints.length && draft.data.references.length === this.data.references.length) {
      const joined = selection.some((item) => item.kind === "entity" && this.data.constraints.some((constraint) => constraint.type === "coincident" && constraint.refs.includes(item.id)));
      return this.update({ message: joined ? "The points of a curve cannot be deleted: to delete the Coincident relation at this point, right-click the point, choose Select From List and pick the Coincident relation, then press Delete" :"The sketch axes and the points of a curve cannot be deleted" });
    }
    this.commit(draft, { selection: [] });
  }

  /** Shows a message in the status line, as the commands of the sketch do. */
  tell(message: string): void {
    this.update({ message });
  }

  /**
   * Adds curves made outside the sketch, with the points they name, given new ids in their order:
   * the edges of a drawing view the sketch refers to. Returns the id of the last.
   */
  adopt(entities: SketchEntity[]): number | null {
    const last = entities.at(-1);
    if (!last) return null;
    const draft = new Draft(this.data);
    const ids = new Map(entities.map((entity) => [entity.id, draft.data.nextId++]));
    for (const entity of entities) {
      const copy: SketchEntity = { ...structuredClone(entity), id: ids.get(entity.id) ?? entity.id };
      if (entity.p1 !== undefined) copy.p1 = ids.get(entity.p1) ?? entity.p1;
      if (entity.p2 !== undefined) copy.p2 = ids.get(entity.p2) ?? entity.p2;
      if (entity.center !== undefined) copy.center = ids.get(entity.center) ?? entity.center;
      draft.data.entities.push(copy);
    }
    this.commit(draft);
    return ids.get(last.id) ?? null;
  }

  /** Hide: the selected curves, points and dimensions are no longer drawn nor picked; the sketch axes stay. */
  hideSelection(): void {
    const ids = this.session.selection.filter((item) => item.kind === "constraint" || !isCsysEntity(this.data, item.id)).map((item) => item.id);
    if (ids.length === 0) return this.update({ message: "Select the objects to hide first" });
    const draft = new Draft(this.data);
    draft.data.hidden = [...new Set([...(this.data.hidden ?? []), ...ids])];
    this.commit(draft, { selection: [], hover: null });
  }

  showAll(): void {
    if (!this.data.hidden?.length) return;
    const draft = new Draft(this.data);
    delete draft.data.hidden;
    this.commit(draft);
  }

  /** Convert To/From Reference: curves become reference curves and back, dimensions reference dimensions and back. */
  toggleReference(): void {
    const draft = new Draft(this.data);
    let changed = false;
    for (const item of this.session.selection) {
      if (item.kind === "entity") {
        const entity = draft.entity(item.id);
        if (!entity || entity.type === "point" || isCsysEntity(draft.data, entity.id)) continue;
        if (entity.construction) delete entity.construction;
        else entity.construction = true;
        changed = true;
        continue;
      }
      const driving = draft.data.constraints.find((constraint) => constraint.id === item.id && isDimension(constraint));
      const reference = draft.data.references.find((constraint) => constraint.id === item.id);
      if (driving) {
        // A reference dimension follows the geometry: it drives no expression.
        const users = driving.name ? this.usersOf(driving.name, [driving.id]) : [];
        if (users.length > 0) {
          return this.update({ message: `${driving.name} is used by ${users.join(", ")}: it stays a driving dimension` });
        }
        draft.data.constraints = draft.data.constraints.filter((constraint) => constraint !== driving);
        const reference = { ...driving };
        delete reference.name;
        draft.data.references.push(reference);
        changed = true;
      } else if (reference) {
        draft.data.references = draft.data.references.filter((constraint) => constraint !== reference);
        const driving = { ...reference, value: Number(measure(draft.data.entities, reference.type, reference.refs, reference.sector).toFixed(6)) };
        delete driving.name;
        draft.data.constraints.push(driving);
        changed = true;
      }
    }
    if (!changed) return this.update({ message: "Select curves or dimensions to convert to or from reference first" });
    this.commit(draft);
  }

  /** Applies a geometric constraint to the selection, taken in the order it was made. */
  constrain(kind: ConstraintKind): void {
    this.applyConstraint(kind, this.session.selection.filter((item) => item.kind === "entity").map((item) => item.id), true);
  }

  /**
   * A constraint key: applied to the selection it suits, otherwise the command waits for picks.
   * Inside Geometric Constraints the picks made stay: the key changes the kind, and applies it when they suit.
   */
  constrainByKey(kinds: readonly ConstraintKind[]): void {
    if (this.session.tool === "constraint") {
      const ids = this.picks.map((pick) => pick.id);
      const { kind, apply } = constraintKeyAction(this.data, ids, kinds);
      if (apply) {
        this.applyConstraint(kind, ids, false);
        this.picks = [];
        this.step = 0;
        return this.refresh({ selection: [] });
      }
      const options = { ...this.session.options, constraintKind: kind };
      remembered = { ...remembered, options };
      this.session = { ...this.session, options };
      this.step = Math.min(this.step, this.stepCount() - 1);
      return this.refresh({ message: "" });
    }
    const ids = this.session.tool === "select" ? this.session.selection.filter((item) => item.kind === "entity").map((item) => item.id) : [];
    const { kind, apply } = constraintKeyAction(this.data, ids, kinds);
    if (apply) this.constrain(kind);
    else this.setTool("constraint", { constraintKind: kind });
  }

  /** A point, a line or a dimension being dragged: no command starts until it is dropped. */
  get dragging(): boolean {
    return (this.press?.moved ?? false) || this.draggingDimension;
  }

  private applyConstraint(kind: ConstraintKind, ids: number[], keepSelection: boolean): boolean {
    const plan = planConstraints(this.data, kind, ids);
    if (typeof plan === "string") {
      this.update({ message: `${CONSTRAINT_LABELS[kind]}: ${plan.charAt(0).toLowerCase()}${plan.slice(1)}` });
      return false;
    }
    const draft = new Draft(this.data);
    const added = plan.map((planned) => ({ ...planned, id: draft.constrain(planned.type, planned.refs, { ...(planned.ends ? { ends: planned.ends } : {}), ...(planned.sector ? { sector: planned.sector } : {}) }) })).filter((planned) => planned.id !== 0);
    if (added.length === 0) {
      this.update({ message: `${CONSTRAINT_LABELS[kind]}: these objects are already constrained this way` });
      return false;
    }
    this.commit(draft, keepSelection ? {} : { selection: [] }, { found: this.honoured() }, { added: added.map((planned) => planned.id), subject: CONSTRAINT_LABELS[kind], editing: null, ...(kind === "fixed" ? { prune: true } : {}) });
    return true;
  }

  // --- dimensions ----------------------------------------------------------------

  editDimension(id: number | null): void {
    this.update({ editing: id, message: "" });
  }

  /**
   * Gives a dimension the value typed. A refused entry stays open with the reason. A value that
   * starts with "=" makes the dimension an expression of the part, and `name=formula` makes it that
   * expression; any other entry leaves its expression, or its lack of one, as it is.
   */
  setDimensionValue(id: number, text: string): void {
    const constraint = this.data.constraints.find((candidate) => candidate.id === id);
    if (!constraint) return this.update({ editing: null });
    const named = /^\s*=/.test(text) ? { name: constraint.name || this.freshName(id), formula: text.replace(/^\s*=/, "") } : namedEntry(text);
    const formula = named ? named.formula : text;
    if (named) {
      const refusal = this.nameRefusal(id, named.name);
      if (refusal) return this.update({ message: refusal });
    }
    const local = this.namedValues();
    if (named) delete local[named.name];
    const length = isAngular(constraint.type) ? undefined : this.host.lengthUnits?.();
    const plain = parseNumber(formula);
    const typed = length ? withTypedUnit(formula) : null;
    const entry = Number.isFinite(plain)
      ? { stored: fromUnits(plain, length), value: fromUnits(plain, length) }
      : typed !== null
        ? { stored: typed, value: typed }
        : (this.host.evaluate?.(storedFormula(formula, length), local) ?? { error: `"${formula.trim()}" is not a number` });
    if ("error" in entry) return this.update({ message: entry.error });
    const { value, stored } = entry;
    if (constraint.type === "ellipseAngle" ? !Number.isFinite(value) : constraint.type === "angle" ? !(value > 0 && value < 180) : !(value > 0)) {
      return this.update({ message: constraint.type === "angle" ? "An angle must be between 0 and 180 degrees" : "A dimension must be greater than 0" });
    }
    const name = named ? named.name : constraint.name;
    if (name && typeof stored === "string") {
      const circle = this.circle(name, stored, id);
      if (circle.length > 0) return this.update({ message: circle.length === 2 ? `${name} cannot use itself` : `These expressions would use one another in a circle: ${circle.join(" > ")}` });
    }
    if (stored === constraint.value && name === constraint.name) return this.update({ editing: null, message: "" });
    const gear = this.data.gears?.find((one) => one.pitch === id);
    if (gear) {
      if (typeof stored !== "number") return this.update({ message: "The pitch diameter of a gear takes a number" });
      const remade = new Draft(this.data);
      const placed = placeGear(remade, { ...gear.params, module: stored / gear.params.teeth }, gear);
      if (typeof placed === "string") return this.update({ message: placed });
      return this.commit(remade, { editing: null }, { found: this.honoured() });
    }
    const scaled = typeof stored === "number" ? scaledForFirstDimension(this.data, constraint, stored) : null;
    const draft = new Draft(scaled ?? this.data);
    const target = draft.data.constraints.find((candidate) => candidate.id === id)!;
    target.value = stored;
    if (name) target.name = name;
    const anchors = anchorConstraints(valueAnchors(this.data, this.session.status, constraint));
    this.commit(draft, { editing: null }, { found: this.honoured(), anchors }, { added: [id], subject: `The value ${text.trim()}`, editing: id });
    if (scaled) this.host.fit?.();
  }

  /** The selected driving dimensions become expressions of the part, each named p<id>, or the first free p<n> when that is taken. */
  convertToExpression(): void {
    const ids = this.selectedDimensions().filter((constraint) => !constraint.name).map((constraint) => constraint.id);
    if (ids.length === 0) return this.update({ message: "Select a driving dimension that is not an expression yet" });
    const draft = new Draft(this.data);
    for (const id of ids) {
      const target = draft.data.constraints.find((candidate) => candidate.id === id)!;
      target.name = this.freshName(id, draft.data.constraints);
    }
    this.commit(draft, {}, { found: this.honoured() });
  }

  /**
   * The selected dimensions are no longer expressions and keep the value they came to. Refused for a name that a formula still uses.
   */
  removeExpression(): void {
    const chosen = this.selectedDimensions().filter((constraint) => constraint.name);
    if (chosen.length === 0) return this.update({ message: "Select a dimension that is an expression" });
    const values = this.namedValues();
    for (const constraint of chosen) {
      const users = this.usersOf(constraint.name!, chosen.map((other) => other.id));
      if (users.length > 0) return this.update({ message: `${constraint.name} is used by ${users.join(", ")}: it stays an expression` });
      if (values[constraint.name!] === undefined) return this.update({ message: `${constraint.name} has no value` });
    }
    const draft = new Draft(this.data);
    for (const constraint of chosen) {
      const target = draft.data.constraints.find((candidate) => candidate.id === constraint.id)!;
      target.value = Number(values[constraint.name!]!.value.toFixed(9));
      delete target.name;
    }
    this.commit(draft, {}, { found: this.honoured() });
  }

  /** What uses an expression: the dimensions of the sketch other than `except`, then what outside the sketch does. */
  usersOf(name: string, except: readonly number[] = []): string[] {
    return [...this.sketchUsersOf(name, except), ...(this.host.expressionUsers?.(name) ?? [])];
  }

  /** The dimensions of the sketch as edited, other than `except`, whose formula uses an expression. */
  sketchUsersOf(name: string, except: readonly number[] = []): string[] {
    return this.data.constraints.filter((other) => !except.includes(other.id) && usesName(other.value, name)).map((other) => other.name ?? `dimension ${other.id}`);
  }

  /** The circle `name` would close with `formula`, through the dimensions of the sketch and the formulas of the part; empty when none. */
  private circle(name: string, formula: string, id: number): string[] {
    const part = this.host.expressionFormulas?.() ?? {};
    const formulaOf = (other: string): string | undefined => {
      const sibling = this.data.constraints.find((constraint) => constraint.id !== id && constraint.name?.toLowerCase() === other.toLowerCase());
      if (sibling) return typeof sibling.value === "string" ? sibling.value : undefined;
      return part[other];
    };
    const seen = new Set<string>();
    const walk = (text: string, path: string[]): string[] => {
      for (const used of namesIn(text)) {
        if (used.toLowerCase() === name.toLowerCase()) return [...path, name];
        if (seen.has(used)) continue;
        seen.add(used);
        const next = formulaOf(used);
        const found = next === undefined ? [] : walk(next, [...path, used]);
        if (found.length > 0) return found;
      }
      return [];
    };
    return walk(formula, [name]);
  }

  private selectedDimensions(): Constraint[] {
    const ids = new Set(this.session.selection.filter((item) => item.kind === "constraint").map((item) => item.id));
    return this.data.constraints.filter((constraint) => ids.has(constraint.id) && isDimension(constraint));
  }

  /** The values of the named dimensions of the sketch, those whose formula has a value; all but an angle are lengths. */
  namedValues(): Record<string, Quantity> {
    const values: Record<string, Quantity> = {};
    let pending = this.data.constraints.filter((constraint) => constraint.name);
    for (let pass = 0; pending.length > 0 && pass <= this.data.constraints.length; pass += 1) {
      const left: Constraint[] = [];
      for (const constraint of pending) {
        const length = isAngular(constraint.type) ? 0 : 1;
        if (typeof constraint.value === "number") values[constraint.name!] = { value: constraint.value, length };
        else {
          const entry = this.host.evaluate?.(String(constraint.value ?? ""), values);
          if (entry && !("error" in entry)) values[constraint.name!] = { value: entry.value, length };
          else left.push(constraint);
        }
      }
      if (left.length === pending.length) break;
      pending = left;
    }
    return values;
  }

  private taken(except: number, constraints: readonly Constraint[] = this.data.constraints): Set<string> {
    const names = new Set((this.host.expressionNames?.() ?? []).map((name) => name.toLowerCase()));
    for (const constraint of constraints) if (constraint.name && constraint.id !== except) names.add(constraint.name.toLowerCase());
    return names;
  }

  /** p<id>, or the first free p<n> when it is taken. */
  private freshName(id: number, constraints: readonly Constraint[] = this.data.constraints): string {
    const taken = this.taken(id, constraints);
    if (!taken.has(`p${id}`)) return `p${id}`;
    let n = 0;
    while (taken.has(`p${n}`)) n += 1;
    return `p${n}`;
  }

  private nameRefusal(id: number, name: string): string {
    if (!NAME.test(name)) return `"${name}" is not a name: it starts with a letter, then letters, digits or _`;
    if (this.taken(id).has(name.toLowerCase())) return `An expression named ${name} already exists`;
    const previous = this.data.constraints.find((candidate) => candidate.id === id)?.name;
    if (previous && previous !== name) {
      const users = this.usersOf(previous, [id]);
      if (users.length > 0) return `${previous} is used by ${users.join(", ")}: rename it in the Expressions dialog`;
    }
    return "";
  }

  moveLabel(id: number, label: Vec2): void {
    const proposed = this.session.proposed;
    if (proposed?.id === id) {
      const { type, refs } = proposalAt(this.data, proposed, label);
      return this.update({ proposed: { ...proposed, type, refs, label, value: measure(this.data.entities, type, refs) } });
    }
    const move = (list: Constraint[]) => list.map((constraint) => (constraint.id === id ? { ...constraint, label } : constraint));
    this.update({ data: { ...this.data, constraints: move(this.data.constraints), references: move(this.data.references) } });
  }

  /** Dragging an arrowhead of a dimension: the value follows, the solver redraws, and the whole drag is one undo step. */
  dragDimension(id: number, value: number): void {
    const constraint = this.data.constraints.find((candidate) => candidate.id === id);
    if (!constraint || typeof constraint.value !== "number" || constraint.value === value) return;
    if (!this.draggingDimension) {
      this.undoStack.push(this.data);
      if (this.undoStack.length > 200) this.undoStack.shift();
      this.redoStack = [];
      this.draggingDimension = true;
      this.held = this.hold([]);
      this.held.omit = this.held.omit.filter((other) => other !== id);
    }
    const constraints = this.data.constraints.map((candidate) => (candidate.id === id ? { ...candidate, value } : candidate));
    this.update({ data: { ...this.data, constraints }, message: "" });
    const anchors = anchorConstraints(valueAnchors(this.data, this.session.status, constraint));
    void this.solve(this.held ? { found: this.held.found, omit: this.held.omit, anchors } : { anchors });
  }

  endDimensionDrag(): void {
    this.draggingDimension = false;
    const held = this.held;
    this.held = null;
    this.update({});
    // The last value dragged may still be waiting for its solve, which this one replaces.
    void this.solve(held ? { release: held, found: held.found } : {});
  }

  /** Makes the proposed dimension a real one, with the value `heldValue` gives. */
  async acceptProposal(): Promise<void> {
    const proposed = this.session.proposed;
    if (!proposed) return;
    const base = this.data;
    const { type, refs, label, sector } = proposed;
    if (this.projectedReference(type, refs, label, sector)) return;
    const held = await this.heldValue(base, type, refs, label, sector);
    if ("error" in held) return this.update({ message: held.error });
    // A solve may have moved the points meanwhile; only another edit makes the trial stale.
    if (this.data.constraints !== base.constraints) return;
    const draft = new Draft(this.data);
    if (held.value === null) draft.data.references.push({ id: draft.data.nextId++, type, refs, ...(label ? { label } : {}), ...(sector ? { sector } : {}) });
    else draft.dimension(type, refs, held.value, label, sector);
    this.commit(draft, { selection: [] }, held.rounded ? { found: held.found } : {});
  }

  /**
   * The value a new dimension takes, the one policy of every dimension made from a measure: the
   * measure rounded by `proposedValue` when the sketch can take it with its found relations kept,
   * else the measure itself, else null when the sketch already holds that value.
   */
  private async heldValue(base: SketchData, type: string, refs: number[], label: Vec2 | undefined, sector: Constraint["sector"]): Promise<{ value: number | null; rounded: boolean; found: Constraint[] } | { error: string }> {
    const exact = Number(measure(base.entities, type, refs, sector).toFixed(6));
    const rounded = proposedValue(type, exact, this.host.lengthUnits?.());
    // The rounded value moves the curves, which must keep the relations they show as a typed value does.
    const found = this.honoured();
    const holds = async (value: number, overInferred: boolean): Promise<boolean> => {
      const draft = new Draft(base);
      const id = draft.dimension(type, refs, value, label, sector);
      const { entities, constraints } = draft.data;
      const solved = await this.host.solve({ entities, constraints: overInferred ? constraints : [...constraints, ...found] });
      // The measured value wins over an inferred relation it repeats, which the solve after its creation deletes; a rounded one does not.
      const { result } = overInferred ? await dropInferred(constraints, solved, (kept) => this.host.solve({ entities, constraints: kept })) : { result: solved };
      return result.solved && !result.failed.includes(id) && !(result.redundant ?? []).includes(id);
    };
    let value: number | null = null;
    try {
      if (rounded > 0 && rounded !== exact && (type !== "angle" || rounded < 180) && (await holds(rounded, false))) value = rounded;
      else if (await holds(exact, true)) value = exact;
    } catch (error) {
      return { error: error instanceof Error ? error.message : String(error) };
    }
    return { value, rounded: value === rounded, found };
  }

  /** A dimension of projected curves alone measures what the model holds: it is made a reference one. */
  private projectedReference(type: string, refs: number[], label: Vec2 | undefined, sector: Constraint["sector"]): boolean {
    if (!onProjectedOnly(this.data.entities, refs)) return false;
    const draft = new Draft(this.data);
    draft.data.references.push({ id: draft.data.nextId++, type, refs, ...(label ? { label } : {}), ...(sector ? { sector } : {}) });
    this.picks = [];
    this.commit(draft, { selection: [], message: PROJECTED_REFERENCE });
    return true;
  }

  private dimensionDown(at: Vec2): void {
    const hit = this.hit(at);
    const found = hit?.kind === "entity" ? entityOf(this.data, hit.id) : undefined;
    // The axes run under every placement: once an object is picked, a click on one places the dimension shown.
    const entity = found && this.picks.length === 1 && axisOf(this.data, found.id) ? undefined : found;
    if (entity && this.picks.length < 2 && !this.picks.some((pick) => pick.id === entity.id)) {
      this.picks.push({ id: entity.id, at });
      return this.refresh({ selection: this.picks.map((pick) => ({ kind: "entity", id: pick.id })), message: "" });
    }
    if (this.picks.length === 0) return;
    const { options } = this.session;
    const planned = inferDimension(this.data, this.picks, at, options.dimensionMethod);
    if (typeof planned === "string") return this.update({ message: planned });
    const value = Number(measure(this.data.entities, planned.type, planned.refs, planned.sector).toFixed(6));
    if (!(value > 1e-9)) return this.update({ message: "There is nothing to measure between these objects" });
    if (!options.dimensionReference && this.projectedReference(planned.type, planned.refs, at, planned.sector)) return;
    this.picks = [];
    if (options.dimensionReference) {
      const draft = new Draft(this.data);
      draft.data.references.push({ id: draft.data.nextId++, ...planned, label: at });
      return this.commit(draft, { selection: [] });
    }
    void this.placeDimension(planned, at);
  }

  /** A dimension placed by the dimension commands takes the value `heldValue` gives, and opens its value box. */
  private async placeDimension(planned: PlannedDimension, at: Vec2): Promise<void> {
    const base = this.data;
    const held = await this.heldValue(base, planned.type, planned.refs, at, planned.sector);
    if ("error" in held) return this.update({ message: held.error });
    if (this.data.constraints !== base.constraints) return;
    const draft = new Draft(this.data);
    if (held.value === null && this.session.solved) {
      draft.data.references.push({ id: draft.data.nextId++, ...planned, label: at });
      return this.commit(draft, { selection: [], message: HELD_REFERENCE });
    }
    const value = held.value ?? Number(measure(base.entities, planned.type, planned.refs, planned.sector).toFixed(6));
    const id = draft.dimension(planned.type, planned.refs, value, at, planned.sector);
    this.commit(draft, { selection: [], editing: id }, held.rounded ? { found: held.found } : {}, { added: [id], subject: "The dimension", editing: null, reference: true });
  }

  // --- pointer -------------------------------------------------------------------

  /** Left-button activity in the sketch plane; `at` is in sketch coordinates. */
  pointer(type: "move" | "down" | "up" | "double", at: Vec2, modifiers: Modifiers): void {
    if (this.animationBase) return;
    this.cursor = at;
    this.alt = modifiers.alt;
    const { tool } = this.session;
    if (this.session.editing !== null) {
      if (type === "down") this.update({ editing: null });
      return;
    }
    if (tool === "select") return this.selectPointer(type, at, modifiers);
    // The objects to project are picked in the graphics window by the host, not in the sketch.
    if (tool === "project" || tool === "intersectPoint" || tool === "intersectCurve") return;
    if (type === "up") {
      const stroke = this.stroke;
      this.stroke = null;
      this.stroking = false;
      if (stroke) return this.strokeUp(stroke);
      const press = this.press;
      this.press = null;
      if (press && this.session.box) this.stepInBox(this.session.box, press.shift);
      return;
    }
    if (type === "double") return;
    if (type === "move") {
      const press = this.press;
      if (press && this.boxStep() && (press.moved || distance(at, press.at) >= DRAG_PX * this.host.unitsPerPixel())) {
        press.moved = true;
        const accept = this.stepFilter();
        const boxed = this.entitiesInBox([press.at, at]).filter((entity) => accept?.(entity) ?? true).map((entity): SketchItem => ({ kind: "entity", id: entity.id }));
        return this.update({ box: [press.at, at], boxed });
      }
      if (this.stroke) {
        if (distance(at, this.stroke.at(-1)!) >= DRAG_PX * this.host.unitsPerPixel()) this.stroke.push(at);
        return this.refresh();
      }
      this.trackSweep(at);
      return this.refresh();
    }
    if (tool === "move" || tool === "paste") return this.moveDown(at);
    if (tool === "dimension") return this.dimensionDown(at);
    if (tool === "constraint") return this.constraintDown(at);
    if (tool === "derived") return type === "down" ? this.derivedDown(at) : undefined;
    if (tool === "gear") return type === "down" ? this.gearDown(at) : this.refresh();
    if (tool === "mirror" || tool === "offset" || tool === "pattern" || tool === "autoConstrain") {
      // A press in empty space may start a rectangle; a click there takes nothing anyway.
      if (this.boxStep() && !this.hit(at)) return void (this.press = { at, item: null, shift: modifiers.shift, moved: false });
      return this.transformDown(at);
    }
    if (tool === "trim" || tool === "extend") {
      // A press starts a stroke: released where it was pressed it is a click on one curve, dragged it acts on every curve it crosses.
      this.stroking = true;
      this.stroke = [at];
      return this.refresh();
    }
    if (tool === "corner" || tool === "fillet" || tool === "chamfer") return this.cornerDown(at);
    this.drawDown(at);
  }

  private selectPointer(type: "move" | "down" | "up" | "double", at: Vec2, modifiers: Modifiers): void {
    if (type === "double") {
      const item = this.hit(at);
      if (item?.kind === "entity" && gearOf(this.data, item.id)) {
        this.session = { ...this.session, selection: [item] };
        this.setTool("gear");
      } else if (item?.kind === "entity") void this.editCurve(item.id);
      else if (!item) this.selectRegion(at);
      return;
    }
    if (type === "down") {
      const item = this.hit(at, undefined, modifiers.shift);
      this.press = { at, item, shift: modifiers.shift, moved: false };
      if (item) this.select(item, modifiers.shift);
      return;
    }
    if (type === "move") {
      const press = this.press;
      if (!press) return this.hover(this.hit(at));
      if (!press.moved) {
        if (distance(at, press.at) < DRAG_PX * this.host.unitsPerPixel()) return;
        press.moved = true;
        const entity = press.item?.kind === "entity" ? entityOf(this.data, press.item.id) : undefined;
        if (entity && !isCsysEntity(this.data, entity.id) && !press.shift) {
          const { relaxDimensions, relaxRelations } = this.session.settings;
          // The Relax settings exist to drag what is held.
          if (!relaxDimensions && !relaxRelations && freedomOf(this.session, entity.id) === 0 && !selectedEntities(this.session).some((other) => other !== entity.id)) {
            press.item = null;
            return this.update({ message: `${describeEntity(this.data, entity)} is fully constrained: it cannot be dragged` });
          }
          this.undoStack.push(this.data);
          this.redoStack = [];
          const grips = entity.type === "circle" ? [entity.center] : [entity.p1, entity.p2];
          press.offsets = grips.map((point) => sub(pointAt(this.data.entities, point), press.at));
        } else {
          press.item = null;
        }
      }
      if (press.item) return this.dragTo(press.item.id, at, press.offsets ?? []);
      return this.update({ box: [press.at, at], boxed: this.itemsInBox([press.at, at]) });
    }
    if (type === "up") {
      const press = this.press;
      this.press = null;
      if (!press) return;
      const dragged = press.moved && press.item?.kind === "entity" ? press.item.id : null;
      if (dragged !== null && this.undoStack.length > 0) {
        const selected = selectedEntities(this.session);
        this.stillCheck = { before: this.undoStack[this.undoStack.length - 1]!, ids: selected.includes(dragged) ? selected : [dragged] };
      }
      if (this.held) {
        const held = this.held;
        this.held = null;
        void this.solve({ release: held });
      } else if (this.stillCheck) this.queued ??= {};
      if (this.session.box) return this.selectInBox(this.session.box, press.shift);
      if (!press.moved && !press.item && !press.shift) this.update({ selection: [], message: "" });
      else this.update({ canUndo: this.undoStack.length > 0 });
    }
  }

  /** A double-click in a shaded region takes the curves around it, as a profile reads them; a single click there still clears the selection. */
  private selectRegion(at: Vec2): void {
    const profile = drawnEntities(this.data).filter((entity) => entity.type !== "point" && !entity.construction && this.passesFilter(entity));
    const curves = profile.map((entity) => ({ id: entity.id, polyline: polylineOf(this.data.entities, entity, this.data.constraints, true) }));
    const ids = regionBoundary(closedRegions(profile, this.data.entities, this.data.constraints), curves, at, this.host.unitsPerPixel());
    if (ids.length > 0) this.update({ selection: ids.map((id): SketchItem => ({ kind: "entity", id })), message: "" });
  }

  /** A curve double-clicked: the value box of its own dimension, made from the proposed one when it has none. */
  async editCurve(id: number): Promise<void> {
    const entity = entityOf(this.data, id);
    if (!entity || entity.type === "point" || isCsysEntity(this.data, id)) return;
    const own = this.data.constraints.find((constraint) => isDimension(constraint) && constraint.refs.length === 1 && constraint.refs[0] === id);
    if (own) return this.update({ selection: [{ kind: "entity", id }], editing: own.id, message: "" });
    this.update({ selection: [{ kind: "entity", id }] });
    if (!this.session.proposed) return;
    const before = new Set(this.data.constraints.map((constraint) => constraint.id));
    await this.acceptProposal();
    const made = this.data.constraints.find((constraint) => !before.has(constraint.id) && isDimension(constraint));
    if (made) this.update({ editing: made.id, message: "" });
  }

  /** What a rectangle takes: the curves wholly inside it, or crossing it, and the free points inside it, that the Type Filter lets through. */
  private entitiesInBox(box: [Vec2, Vec2]): SketchEntity[] {
    const [from, to] = [this.host.screenOf?.(box[0]), this.host.screenOf?.(box[1])];
    const crossing = from && to ? crossingDrag(from, to) : crossingDrag(box[0], box[1]);
    const rect = rectOf(box);
    return drawnEntities(this.data)
      .filter((entity) => this.passesFilter(entity))
      .filter((entity) => {
        if (entity.type === "point") return !ownerOf(this.data, entity.id) && inRect(rect, pointAt(this.data.entities, entity.id));
        return polylineInBox(polylineOf(this.data.entities, entity, this.data.constraints), rect, crossing);
      });
  }

  /** Outside commands a rectangle also takes the symbols drawn and the dimension texts inside it. */
  private itemsInBox(box: [Vec2, Vec2]): SketchItem[] {
    const rect = rectOf(box);
    const entities = this.entitiesInBox(box).map((entity): SketchItem => ({ kind: "entity", id: entity.id }));
    if (!this.passesItem({ kind: "constraint", id: 0 })) return entities;
    const symbols = glyphsOf(this.data, this.session.settings.showConstraints).filter((glyph) => inRect(rect, glyph.at)).map((glyph) => glyph.constraint);
    const texts = [...this.data.constraints, ...this.data.references].filter((constraint) => isDimension(constraint) && inRect(rect, labelOf(this.data.entities, constraint))).map((constraint) => constraint.id);
    return [...entities, ...[...new Set([...symbols, ...texts])].filter((id) => !isHidden(this.data, id)).map((id): SketchItem => ({ kind: "constraint", id }))];
  }

  private selectInBox(box: [Vec2, Vec2], remove: boolean): void {
    const caught = this.itemsInBox(box);
    const kept = this.session.selection.filter((item) => !caught.some((other) => other.kind === item.kind && other.id === item.id));
    this.update({ box: null, boxed: [], selection: remove ? kept : [...kept, ...caught] });
  }

  /** Whether the active step collects curves, which a rectangle can take and the Curve Rule chains. */
  private boxStep(): boolean {
    const { tool } = this.session;
    return (tool === "mirror" || tool === "offset" || tool === "pattern" || tool === "autoConstrain") && this.step === 0 && this.editingSet === null;
  }

  /** A rectangle in a step that collects curves: adds what it takes and the step accepts, or with Shift removes it. */
  private stepInBox(box: [Vec2, Vec2], remove: boolean): void {
    const accept = this.stepFilter();
    const caught = this.entitiesInBox(box).filter((entity) => accept?.(entity) ?? true);
    const ids = new Set(caught.map((entity) => entity.id));
    const kept = this.picks.filter((pick) => !ids.has(pick.id));
    this.picks = remove ? kept : [...kept, ...caught.map((entity): CurvePick => ({ id: entity.id, at: box[0] }))];
    this.refresh({ box: null, boxed: [], message: "" });
  }

  /** Whether the Type Filter in force lets an object of the sketch be selected. */
  private passesFilter(entity: SketchEntity): boolean {
    if (isHidden(this.data, entity.id)) return false;
    const filter = this.session.typeFilter;
    if (filter === "none") return true;
    if (filter === "constraint") return false;
    // A corner picked at its point stands for the curves that meet there (`cornerDown`), so Curve lets it through.
    const { tool } = this.session;
    if (filter === "curve" && entity.type === "point" && (tool === "corner" || tool === "fillet" || tool === "chamfer")) return true;
    return (entity.type === "point") === (filter === "point");
  }

  /** Whether the Type Filter lets what a click designates be selected; symbols and dimensions go with Constraint. */
  private passesItem(item: PickItem): boolean {
    if (item.kind === "entity") {
      const entity = entityOf(this.data, item.id);
      return entity !== undefined && this.passesFilter(entity);
    }
    return this.session.typeFilter === "none" || this.session.typeFilter === "constraint";
  }

  /** The Type Filters the active step takes, in the order offered; null when every one is offered. */
  private stepFilterList(): SketchFilter[] | null {
    const { tool, options } = this.session;
    if (tool === "mirror" || tool === "offset" || tool === "pattern" || tool === "autoConstrain") {
      if (this.editingSet !== null) return null;
      if (this.step === 0) return tool === "offset" || tool === "autoConstrain" ? ["curve"] : ["none", "curve", "point"];
      if (this.step === 2) return ["curve"];
      return tool === "pattern" && options.patternLayout === "circular" ? ["point"] : ["curve"];
    }
    if (tool === "trim" || tool === "extend" || tool === "corner" || tool === "fillet" || tool === "chamfer" || tool === "derived") return ["curve"];
    if (tool === "constraint" || tool === "dimension") return ["none", "curve", "point"];
    return null;
  }

  private filterKey(filters: SketchFilter[]): string {
    return `${this.session.tool}:${this.step}:${filters.join()}`;
  }

  /** The Type Filter and its choices: those of the active step when it declares them, chosen as `stepFilterChoice` does outside the sketch. */
  private filterState(): Pick<SketchSession, "typeFilter" | "stepFilters" | "takesCurves"> {
    const stepFilters = this.stepFilterList();
    const takesCurves = this.boxStep();
    if (!stepFilters) return { typeFilter: this.filterChosen, stepFilters, takesCurves };
    if (this.filterInStep?.step !== this.filterKey(stepFilters)) this.filterInStep = null;
    return { typeFilter: this.filterInStep?.filter ?? stepFilterChoice(this.filterChosen, stepFilters), stepFilters, takesCurves };
  }

  /** The Type Filter chosen on the Top Border Bar; within a step that declares its own, for that step only. */
  setTypeFilter(filter: SketchFilter): void {
    const stepFilters = this.stepFilterList();
    if (stepFilters) {
      if (!stepFilters.includes(filter)) return;
      this.filterInStep = { step: this.filterKey(stepFilters), filter };
    } else {
      this.filterChosen = filter;
    }
    this.session = { ...this.session, typeFilter: filter };
    const selection = this.session.tool === "select" ? this.session.selection.filter((item) => this.passesItem(item)) : this.session.selection;
    this.refresh({ hover: null, selection, message: "" });
  }

  /** Makes a step of the command's dialog the active one, as a click on its row does. */
  activateStep(index: number): void {
    const { tool } = this.session;
    if (tool === "gear") {
      this.step = index === 1 && this.gearEdited === null && this.session.options.gearType !== "rack" ? 1 : 0;
    } else if ((tool === "mirror" || tool === "pattern") && this.editingSet === null) {
      this.step = index === 0 ? 0 : tool === "pattern" && index === 2 && this.session.options.patternSecond ? 2 : 1;
    } else if (tool === "constraint" && this.stepCount() === 2) {
      if (index === 1 && this.picks.length === 0) return;
      this.step = index;
    } else if ((tool === "constraint" || tool === "dimension") && index < this.picks.length) {
      // Steps are filled in order: taking an earlier one again lets go of what the later ones hold.
      this.picks = this.picks.slice(0, index);
      if (tool === "constraint") this.step = index;
    } else {
      return;
    }
    if (tool === "mirror" || tool === "pattern") return this.refresh({ message: "" });
    this.refresh({ selection: this.picks.map((pick) => ({ kind: "entity", id: pick.id })), message: "" });
  }

  /** The rule a pick on a curve goes by; Inferred Curve chains in Offset Curve and takes one curve elsewhere. */
  private curveRule(): Exclude<SketchCurveRule, "infer"> {
    const { tool, options } = this.session;
    if (options.curveRule !== "infer") return options.curveRule;
    return tool === "offset" ? "connected" : "single";
  }

  /** Dragging: a point goes to the cursor, a line follows it, a circle or an arc takes the radius it gives. */
  private dragTo(id: number, at: Vec2, offsets: Vec2[]): void {
    const entity = entityOf(this.data, id);
    if (!entity) return;
    const moved = (point: number, to: Vec2): SketchEntity => ({ ...entityOf(this.data, point)!, x: to[0], y: to[1] });
    const selected = selectedEntities(this.session);
    const dragged = selected.includes(id) ? selected : [id];
    const { found, omit } = (this.held ??= this.hold(dragged));
    if (entity.type === "point") return void this.solve({ drag: { point: id, at }, found, omit });
    const anchors = anchorConstraints(dragAnchors(this.data, dragged, this.session.status));
    if (entity.type === "line") {
      const [p1, p2] = [add(at, offsets[0]!), add(at, offsets[1]!)];
      return void this.solve({ moved: [moved(entity.p1!, p1), moved(entity.p2!, p2)], drag: { point: entity.p1!, at: p1 }, found, omit, anchors });
    }
    // An ellipse keeps its shape and follows the cursor by its centre.
    if (entity.type === "ellipse") return void this.solve({ drag: { point: entity.center!, at }, found, omit });
    // A circle is carried by its centre; an arc is pulled through the cursor, its radius giving way.
    if (entity.type === "circle") {
      // A circle whose centre is held can only change its size.
      if (freedomOf(this.session, entity.center!) !== 0) return void this.solve({ drag: { point: entity.center!, at: add(at, offsets[0] ?? [0, 0]) }, found, omit, anchors });
      return void this.solve({ moved: [{ ...entity, radius: distance(pointAt(this.data.entities, entity.center), at) }], found, omit, anchors });
    }
    const grip = arcGrip(entity, at);
    void this.solve({ extra: { entities: [grip.entity], constraints: [grip.constraint] }, drag: { point: GRIP_ID, at }, found, omit, anchors });
  }

  /** What a click at a position would designate. */
  itemAt(at: Vec2): SketchItem | null {
    return this.hit(at);
  }

  /** The objects of the sketch within reach of a position, `accept` narrowing them to what the step takes. */
  candidatesAt(at: Vec2, accept: (entity: SketchEntity) => boolean = () => true): PickCandidate[] {
    const unitsPerPixel = this.host.unitsPerPixel();
    const { entities, csys } = this.data;
    const found: PickCandidate[] = [];
    const offer = (entity: SketchEntity, tier: PickTier, d: number, reach: number) => {
      const px = d / unitsPerPixel;
      if (px < reach && accept(entity) && this.passesFilter(entity)) found.push({ item: { kind: "entity", id: entity.id }, tier, d: px, minor: isCsysEntity(this.data, entity.id) || entity.construction === true });
    };
    for (const entity of entities) {
      if (entity.type === "point" && entity.id !== csys.xEnd && entity.id !== csys.yEnd) offer(entity, "point", distance(pointAt(entities, entity.id), at), SNAP_PX);
      if (isCsysEntity(this.data, entity.id)) continue;
      // An ellipse and a spline have no closed form: they are measured along their polyline.
      if (entity.type === "ellipse" || entity.type === "spline") offer(entity, "curve", distanceToEntity(entities, entity, at, this.data.constraints), CURVE_PX);
      else {
        const curve = curveOf(entities, entity);
        if (curve) offer(entity, "curve", distance(closestOn(curve, at), at), CURVE_PX);
      }
    }
    const origin = originOf(this.data);
    for (const axis of [csys.x, csys.y]) {
      const direction: Vec2 = axis === csys.x ? [1, 0] : [0, 1];
      offer(entityOf(this.data, axis)!, "axis", distance(closestOn({ kind: "line", a: origin, b: add(origin, direction) }, at, true), at), AXIS_PICK_PX);
    }
    return found;
  }

  /** The point, then the curve, then the axis within reach of a position, as the selection and the step rank them. */
  private hit(at: Vec2, accept?: (entity: SketchEntity) => boolean, remove = false): SketchItem | null {
    if (this.forced) return this.forced;
    const step = accept ?? this.stepFilter();
    const first = rankPicks(this.candidatesAt(at, step), this.session.selection, remove)[0];
    return first?.kind === "entity" ? first : null;
  }

  /** What the active step takes: in Geometric Constraints, only what the kind accepts at this step; a line for a centerline or a direction. */
  private stepFilter(): ((entity: SketchEntity) => boolean) | undefined {
    const { tool, options } = this.session;
    if ((tool === "mirror" || (tool === "pattern" && options.patternLayout === "linear")) && this.step > 0) return (entity) => entity.type === "line";
    if ((tool === "offset" || tool === "autoConstrain") && this.editingSet === null) return (entity) => entity.type !== "point";
    if (tool === "derived") return (entity) => entity.type === "line";
    if (tool !== "constraint") return undefined;
    const steps = this.stepCount();
    const step = steps === 3 ? this.picks.length : this.step;
    const first = this.picks[0] && entityOf(this.data, this.picks[0].id);
    return (entity) => stepAccepts(options.constraintKind, step, entity, first);
  }

  /**
   * What a click designates among the objects of the sketch near a position and the symbols and
   * dimensions drawn under the cursor there.
   */
  pickAmong(at: Vec2, overlay: readonly PickCandidate[], remove = false): PickItem | null {
    return rankPicks([...this.candidatesAt(at), ...overlay.filter((candidate) => this.passesItem(candidate.item))], this.session.selection, remove)[0] ?? null;
  }

  /** The QuickPick list at a position: inside a command, only what its step takes. */
  pickList(at: Vec2, overlay: readonly PickCandidate[]): SketchItem[] {
    const { tool } = this.session;
    if (tool === "select") return quickPickList([...this.candidatesAt(at), ...overlay.filter((candidate) => this.passesItem(candidate.item))], this.session.selection);
    if (isDrawTool(tool) || tool === "profile") return [];
    const accept = tool === "trim" || tool === "extend" ? (entity: SketchEntity) => entity.type !== "point" : this.stepFilter();
    return quickPickList(this.candidatesAt(at, accept), this.session.selection);
  }

  /** An object chosen from the QuickPick list: taken as a click at `at` that designated it. */
  choose(item: SketchItem, at: Vec2): void {
    if (item.kind === "constraint") {
      if (this.session.tool === "select") this.select(item, false);
      return;
    }
    this.forced = item;
    try {
      const modifiers = { shift: false, ctrl: false, alt: false };
      this.pointer("down", at, modifiers);
      this.pointer("up", at, modifiers);
    } finally {
      this.forced = null;
    }
  }

  // --- curve creation ------------------------------------------------------------

  private drawInput(): DrawInput {
    const typed = this.typed.slice();
    typed[this.placed.length] = this.locked();
    return { options: this.session.options, origin: originOf(this.data), placed: this.placed, typed, sweep: this.sweep, xAxis: this.data.csys.x };
  }

  private fieldLabels(): string[] {
    const { tool, options } = this.session;
    if (tool === "fillet") return options.filletDeleteThird ? [] : ["Radius"];
    if (tool === "chamfer") return options.chamferMethod === "asymmetric" ? ["Distance 1", "Distance 2"] : options.chamferMethod === "offsetAngle" ? ["Distance", "Angle"] : ["Distance"];
    if (tool === "profile") return options.profileMode === "arc" && this.placed.length === 1 ? ["Radius", "Sweep Angle"] : DRAW_TOOLS.line.fields(this.placed.length, options);
    if (this.keepsDiameter()) return [...DRAW_TOOLS.circle.fields(0, options), "Diameter"];
    if (isDrawTool(tool)) return DRAW_TOOLS[tool].fields(this.placed.length, options);
    return [];
  }

  /** What is typed in each on-screen box, a length in millimetres. */
  private locked(): (number | null)[] {
    const units = this.host.lengthUnits?.();
    return this.fieldLabels().map((label, k) => this.fieldValue(this.texts[k] ?? "", ANGLE_FIELDS.has(label) ? undefined : units, !ANGLE_FIELDS.has(label)));
  }

  /** A number, `10mm`, or a formula typed in an on-screen box, `50/2` as `p1*2`, in millimetres or degrees; null when unreadable. */
  private fieldValue(text: string, units: Units | undefined, length: boolean): number | null {
    const plain = parseNumber(text);
    if (Number.isFinite(plain)) return fromUnits(plain, units);
    if (text.trim() === "") return null;
    const typed = length ? withTypedUnit(text) : null;
    if (typed !== null) return typed;
    // The part's expressions are reachable through the host; without one, those of the sketch only.
    // In brackets: a sum of plain numbers, 10+5, is otherwise refused as a mistyped number.
    const formula = `(${text.trim()})`;
    const entry = this.host.evaluate?.(storedFormula(formula, units), this.namedValues()) ?? readEntry(formula, this.namedValues(), units);
    return "error" in entry || !Number.isFinite(entry.value) ? null : entry.value;
  }

  private clearTyping(): void {
    this.texts = [];
    this.activeField = 0;
    this.boxTaken = false;
  }

  /** A key typed while a command with on-screen boxes is active. Returns whether it was used. */
  key(key: string): boolean {
    if (key === "Enter" && this.session.tool === "spline" && this.session.editing === null && this.placed.length > 0 && !this.locked().some((value) => value !== null)) {
      this.finishSpline();
      return true;
    }
    if (key === "PageDown" && this.session.tool === "fillet" && this.session.editing === null) {
      this.setOptions({ filletAlternate: !this.session.options.filletAlternate });
      return true;
    }
    const labels = this.fieldLabels();
    if (labels.length === 0 || this.session.editing !== null) return false;
    const text = this.texts[this.activeField] ?? "";
    // Letters stay command keys until a box is taken, by typing in it or by Tab.
    if (/^[0-9.,+\-*/()^]$/.test(key) || (this.boxTaken && /^[A-Za-z_ "[\]]$/.test(key))) {
      this.texts[this.activeField] = text + key;
      this.boxTaken = true;
    } else if (key === "Backspace") this.texts[this.activeField] = text.slice(0, -1);
    else if (key === "Tab") {
      this.activeField = (this.activeField + 1) % labels.length;
      this.boxTaken = true;
    }
    else if (key === "Enter") {
      const values = this.locked();
      const unread = labels.findIndex((_, k) => (this.texts[k] ?? "").trim() !== "" && values[k] === null);
      if (unread >= 0) return this.update({ message: `"${this.texts[unread]!.trim()}" cannot be read as a value` }), true;
      if (!values.some((value) => value !== null)) return false;
      this.trackSweep(this.cursor);
      const { tool } = this.session;
      if (tool === "fillet" || tool === "chamfer") this.cornerApply();
      else this.drawDown(this.cursor);
      return true;
    } else return false;
    this.trackSweep(this.cursor);
    this.refresh();
    return true;
  }

  private snapOptions() {
    const { settings } = this.session;
    const unitsPerPixel = this.host.unitsPerPixel();
    return {
      tolerance: SNAP_PX * unitsPerPixel,
      enabled: new Set(settings.snapEnabled ? SNAP_TYPES.filter((type) => settings.snaps[type]) : []),
      snapAngle: (settings.snapAngle * Math.PI) / 180,
      suppressed: this.alt,
      model: this.host.modelPoints?.() ?? [],
    };
  }

  /** What a click at the cursor would give the curve being created. */
  private inferAt(cursor: Vec2): Inference & { equal?: EqualSize } {
    const { tool } = this.session;
    const drawTool = DRAW_TOOLS[tool === "profile" ? "line" : (tool as DrawToolId)];
    const input = this.drawInput();
    const n = this.placed.length;
    const arcMode = tool === "profile" && this.session.options.profileMode === "arc" && n === 1;
    const from = arcMode ? undefined : drawTool.from?.(input, n);
    const options = this.snapOptions();
    const inferred = infer(this.data, cursor, { ...options, from, tangentFrom: drawTool === DRAW_TOOLS.line ? from : undefined, previous: this.chain?.previous });
    if (arcMode) return inferred;
    const locked = drawTool.lock(input, n, this.withEqual(inferred, from, n, options.tolerance), cursor);
    return locked.snap ? locked : { ...locked, snap: this.typedOnPoint(locked.at) };
  }

  /** Coordinates typed onto an existing point land on it, as a click snapped there does. */
  private typedOnPoint(at: Vec2): SnapHit | null {
    const labels = this.fieldLabels();
    const typed = this.locked();
    if (labels[0] !== "XC" || typed[0] == null || typed[1] == null) return null;
    return snapPoint(this.data, at, { tolerance: 1e-6, enabled: new Set(["end", "centre", "existing"]) });
  }

  /** Equal Length or Equal Radius, when the position is free of any snap point. */
  private withEqual(inferred: Inference, from: Vec2 | undefined, n: number, tolerance: number): Inference & { equal?: EqualSize } {
    const { tool, options, settings } = this.session;
    if (this.alt || inferred.snap || n !== 1) return inferred;
    const line = (tool === "line" || tool === "profile") && from && settings.inferEqualLength;
    const round = settings.inferEqualRadius && ((tool === "circle" && options.circleMethod === "centre") || (tool === "arc" && options.arcMethod === "centre"));
    if (!line && !round) return inferred;
    const equal = inferEqual(this.data, line ? "line" : "round", line ? from! : this.placed[0]!.at, inferred.at, tolerance);
    return equal ? { ...inferred, at: equal.at, equal } : inferred;
  }

  /** Whether the next centre clicked makes a circle of the diameter typed last, shown in a third box. */
  private keepsDiameter(): boolean {
    return this.session.tool === "circle" && this.session.options.circleMethod === "centre" && this.stickyDiameter !== null && this.placed.length === 0;
  }

  private trackSweep(at: Vec2): void {
    const { tool, options } = this.session;
    if (tool !== "arc" || options.arcMethod !== "centre" || this.placed.length !== 2) return;
    const centre = this.placed[0]!.at;
    const typedSweep = this.locked()[0];
    if (typedSweep != null) {
      this.sweep = (Math.max(-360, Math.min(360, typedSweep)) * Math.PI) / 180;
      return;
    }
    const angle = angleOf(centre, this.inferAt(at).at);
    if (this.lastAngle === null) this.lastAngle = angleOf(centre, this.placed[1]!.at);
    let step = angle - this.lastAngle;
    if (step > Math.PI) step -= TAU;
    if (step < -Math.PI) step += TAU;
    this.lastAngle = angle;
    this.sweep = Math.max(-TAU + 1e-6, Math.min(TAU - 1e-6, this.sweep + step));
  }

  /** The arc of Profile from the last point to `end`, leaving in the chosen direction. */
  /** `typed`: whether a typed Radius or Sweep Angle put the end at `end` rather than at the cursor. */
  private profileArc(cursor: Vec2): { centre: Vec2; sweep: number; end: Vec2; typed: boolean } | null {
    const start = this.placed[0]!.at;
    const d = this.arcDirection;
    if (!d) return null;
    const chord = sub(cursor, start);
    const [radius, sweepTyped] = this.locked();
    const side = cross(d, chord) >= 0 ? 1 : -1;
    const offset = dot(chord, perp(d));
    if (radius == null && Math.abs(offset) < 1e-9) return null;
    const centre = add(start, scale(perp(d), radius != null ? side * radius : dot(chord, chord) / (2 * offset)));
    if (sweepTyped != null && sweepTyped !== 0) {
      const sweep = side * Math.min(Math.abs(sweepTyped), 359.999) * (Math.PI / 180);
      return { centre, sweep, end: polar(centre, distance(centre, start), angleOf(centre, start) + sweep), typed: true };
    }
    const target = radius != null ? closestOn({ kind: "circle", centre, radius }, cursor) : cursor;
    let sweep = angleOf(centre, target) - angleOf(centre, start);
    if (side > 0 && sweep <= 0) sweep += TAU;
    if (side < 0 && sweep >= 0) sweep -= TAU;
    return { centre, sweep, end: radius != null ? polar(centre, radius, angleOf(centre, start) + sweep) : cursor, typed: radius != null };
  }

  private chooseArcDirection(cursor: Vec2): void {
    const start = this.placed[0]!.at;
    const offset = sub(cursor, start);
    if (distance(cursor, start) < SYMBOL_PX * this.host.unitsPerPixel()) {
      this.arcDirection = null;
      this.arcArmed = true;
      return;
    }
    // Chosen on the way out of the symbol: a cursor that was elsewhere when Arc was chosen has not left it yet.
    if (this.arcDirection || !this.arcArmed) return;
    // Leaving the symbol along the previous curve gives a tangent arc, across it a perpendicular one.
    const t = this.chain?.direction ?? [1, 0];
    const [along, across] = [dot(offset, t), dot(offset, perp(t))];
    this.arcDirection = Math.abs(along) >= Math.abs(across) ? scale(t, Math.sign(along) || 1) : scale(perp(t), Math.sign(across) || 1);
  }

  private drawDown(at: Vec2): void {
    const { tool, options } = this.session;
    if (tool === "profile") return this.profileDown(at);
    // A spline is finished by its last point picked again, and closed by its first.
    if (tool === "spline" && this.placed.length > 0) {
      const reach = SNAP_PX * this.host.unitsPerPixel();
      if (this.placed.length >= 3 && distance(at, this.placed[0]!.at) < reach) {
        this.finishSpline(true);
        return;
      }
      if (distance(at, this.placed.at(-1)!.at) < reach) {
        this.finishSpline();
        return;
      }
    }
    const drawTool = DRAW_TOOLS[tool as DrawToolId];
    const inferred = this.inferAt(at);
    const keeping = this.keepsDiameter();
    const kept = keeping ? (this.locked()[2] ?? this.stickyDiameter) : null;
    this.typed[this.placed.length] = keeping ? this.locked().slice(0, 2) : this.locked();
    this.placed = [...this.placed, { at: inferred.at, snap: inferred.snap }];
    this.clearTyping();
    // A click on the centre of a circle asks for a new diameter: the kept one would only lay a circle over another.
    const onCentre = (inferred.snap?.controlOf ?? inferred.snap?.type) === "centre";
    if (kept !== null && kept > 0 && !onCentre) {
      this.typed[1] = [kept];
      this.placed.push({ at: add(inferred.at, [kept / 2, 0]), snap: null });
    }
    if (this.placed.length < drawTool.count(options)) {
      this.lastAngle = null;
      this.sweep = 0;
      return this.refresh({ message: "" });
    }
    const draft = new Draft(this.data);
    const input = { ...this.drawInput(), typed: this.typed };
    const known = new Set(draft.data.entities.map((entity) => entity.id));
    const refused = drawTool.create(draft, input, this.keptRelation(inferred));
    if (!refused) this.keepEqual(draft, known, inferred.equal);
    if (tool === "circle" && options.circleMethod === "centre") this.stickyDiameter = this.typed[1]?.[0] ?? null;
    this.resetTool();
    if (refused) return this.refresh({ message: refused });
    this.commit(draft);
  }

  /** Creates the spline from the points placed so far. False when it cannot exist, the reason shown. */
  finishSpline(close = false): boolean {
    const options = close ? { ...this.session.options, splineClosed: true } : this.session.options;
    if (this.placed.length < splineMinimum(options)) {
      this.update({ message: options.splineClosed ? "A closed spline needs three points at least" : "A spline needs two points at least" });
      return false;
    }
    const draft = new Draft(this.data);
    const refused = createSpline(draft, this.placed, options);
    this.resetTool();
    if (refused) {
      this.refresh({ message: refused });
      return false;
    }
    this.commit(draft);
    return true;
  }

  /**
   * Equal Length is stored whatever Create Persistent Relations says, as the finder never finds it;
   * Equal Radius is found, and stored only with that setting.
   */
  private keepEqual(draft: Draft, known: Set<number>, equal: EqualSize | undefined): void {
    if (!equal || (equal.type === "equalRadius" && !this.session.settings.createPersistent)) return;
    const created = draft.data.entities.find((entity) => !known.has(entity.id) && (equal.type === "equal" ? entity.type === "line" : entity.type === "circle" || entity.type === "arc"));
    if (created && draft.entity(equal.other)) draft.constrain(equal.type, [created.id, equal.other], { inferred: true });
  }

  private keptRelation(inferred: Inference): Inference["relation"] {
    return this.session.settings.createPersistent ? inferred.relation : null;
  }

  private profileDown(at: Vec2): void {
    const { options } = this.session;
    const unitsPerPixel = this.host.unitsPerPixel();
    if (this.placed.length === 0) {
      const inferred = this.inferAt(at);
      this.typed[0] = this.locked();
      this.placed = [{ at: inferred.at, snap: inferred.snap }];
      this.clearTyping();
      return this.refresh({ message: "" });
    }
    const start = this.placed[0]!;
    // Pressing on the end of the chain and dragging away switches to an arc.
    if (options.profileMode === "line" && this.chain && distance(at, start.at) < SNAP_PX * unitsPerPixel) {
      this.arcDirection = null;
      return this.setOptions({ profileMode: "arc" });
    }
    const inferred = this.inferAt(at);
    const draft = new Draft(this.data);
    const end: Placed = { at: inferred.at, snap: inferred.snap };
    let created: SketchEntity;
    let direction: Vec2;
    let backwards = false;
    if (options.profileMode === "arc") {
      const found = this.profileArc(inferred.at);
      if (!found) return this.update({ message: "Move the cursor out of the symbol to choose how the arc leaves, then select its end" });
      const radius = this.locked()[0];
      const target = found.typed ? found.end : end.at;
      created = createArc(draft, { at: found.centre, snap: null }, start, found.typed ? { at: target, snap: null } : end, found.sweep > 0);
      backwards = found.sweep < 0;
      if (radius != null) draft.dimension("radius", [created.id], radius);
      const previous = this.chain && draft.entity(this.chain.previous);
      if (previous && this.chain) {
        const tangent = Math.abs(cross(this.arcDirection!, this.chain.direction)) < 1e-9;
        if (tangent) {
          if (this.session.settings.createPersistent) draft.constrain("tangent", [previous.id, created.id]);
        } else if (previous.type === "line") draft.constrain("pointOnLine", [created.center!, previous.id]);
      }
      direction = scale(tangentAt(curveOf(draft.data.entities, created)!, target), found.sweep > 0 ? 1 : -1);
    } else {
      if (distance(start.at, end.at) < 1e-9) return;
      this.typed[1] = this.locked();
      const input = { ...this.drawInput(), placed: [start, end], typed: this.typed };
      const known = new Set(draft.data.entities.map((entity) => entity.id));
      const refused = DRAW_TOOLS.line.create(draft, input, this.keptRelation(inferred));
      if (refused) return this.update({ message: refused });
      this.keepEqual(draft, known, inferred.equal);
      created = draft.data.entities.findLast((entity) => entity.type === "line")!;
      direction = unit(sub(end.at, start.at));
    }
    // A clockwise arc is stored from its end to its start.
    const [startPoint, endPoint] = backwards ? [created.p2!, created.p1!] : [created.p1!, created.p2!];
    this.chainBefore.set(this.data, { chain: this.chain, placed: [start] });
    const chainStart = this.chain?.start ?? startPoint;
    const closed = end.snap?.point !== undefined && coincidentWith(draft.data, chainStart).has(end.snap.point);
    this.resetTool();
    if (!closed) {
      const endAt = draft.at(endPoint);
      this.chain = { previous: created.id, direction, start: chainStart };
      this.placed = [{ at: endAt, snap: { type: "end", at: endAt, point: endPoint } }];
    }
    this.session = { ...this.session, options: { ...options, profileMode: "line" } };
    this.commit(draft);
  }

  // --- curve editing -------------------------------------------------------------

  /** Quick Trim and Quick Extend: acts on the curve under the cursor. */
  private editDown(at: Vec2, quiet = false): void {
    const hit = this.hit(at, (entity) => entity.type !== "point");
    if (!hit) return;
    const draft = new Draft(this.data);
    if (entityOf(this.data, hit.id)?.type === "spline") {
      if (!quiet) this.update({ message: `Splines cannot be ${this.session.tool === "trim" ? "trimmed" : "extended"} yet` });
      return;
    }
    const picked = entityOf(this.data, hit.id);
    if (picked?.type === "ellipse" && !picked.p1 && this.session.tool === "extend") {
      if (!quiet) this.update({ message: "A whole ellipse has no end to extend" });
      return;
    }
    if (this.session.tool === "trim") {
      const portion = trimPortion(this.data, hit.id, at);
      if (!portion && picked?.type === "ellipse" && !quiet) this.update({ message: "The middle of a part of an ellipse cannot be trimmed yet: trim its ends" });
      if (!portion || !trim(draft, portion)) return;
    } else {
      const found = extension(this.data, hit.id, at);
      if (!found) {
        if (!quiet) this.update({ message: "This end meets no curve to extend to" });
        return;
      }
      extend(draft, found);
    }
    this.commit(draft, { message: droppedBy(this.data, draft.data, this.session.tool === "trim" ? "Quick Trim" : "Quick Extend") });
  }

  /** Ctrl+C: the selected curves, with the relations and dimensions among them, kept to be pasted. */
  copySelection(): void {
    const set = this.setOf(this.selectedEntities().map((entity) => entity.id));
    if (!set) return this.update({ message: "Select the curves to copy first" });
    clipboard = set;
    const curves = set.entities.filter((entity) => entity.type !== "point" || !set.entities.some((owner) => pointsOf(owner).includes(entity.id))).length;
    this.update({ message: curves === 1 ? "1 object copied: Ctrl+V places the copy" : `${curves} objects copied: Ctrl+V places the copy` });
  }

  /** Ctrl+V: the copy follows the cursor until a click places it. */
  paste(): void {
    if (!clipboard) return this.update({ message: "Copy curves of a sketch first" });
    this.setTool("paste");
  }

  /**
   * The objects among `ids` that can be copied or moved, with the points that define them, and what ties them only to
   * one another. A relation to anything else, to the sketch axes or to the plane (Fixed), a member of an associative
   * copy or of a gear, does not follow: it would hold the copy where the original is.
   */
  private setOf(ids: number[]): CurveClipboard | null {
    const chosen = ids.flatMap((id) => {
      const entity = entityOf(this.data, id);
      if (!entity || isCsysEntity(this.data, id) || (entity.type === "point" && ownerOf(this.data, id))) return [];
      return [entity];
    });
    if (chosen.length === 0) return null;
    const inSet = new Set(chosen.flatMap((entity) => [entity.id, ...pointsOf(entity)]));
    const entities = this.data.entities.filter((entity) => inSet.has(entity.id)).map((entity) => {
      const copy = structuredClone(entity);
      delete copy.projected;
      return copy;
    });
    const inside = (constraint: Constraint) => constraint.refs.every((ref) => inSet.has(ref)) && constraint.type !== "fixed" && constraint.copy === undefined && constraint.gear === undefined;
    const own = (list: Constraint[]) =>
      list.filter(inside).map((constraint) => {
        const copy = structuredClone(constraint);
        delete copy.name;
        return copy;
      });
    const points = entities.filter((entity) => entity.type === "point").map((entity) => [entity.x ?? 0, entity.y ?? 0] as Vec2);
    const [xs, ys] = [points.map((at) => at[0]), points.map((at) => at[1])];
    const anchor: Vec2 = points.length > 0 ? [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2] : [0, 0];
    return { entities, constraints: own(this.data.constraints), references: own(this.data.references), anchor };
  }

  /** The curves picked for Move Curve, as a set to draw. */
  private movedSet(): CurveClipboard | null {
    return this.setOf(this.picks.map((pick) => pick.id));
  }

  /** A click of Move Curve or of a paste: the curves to move, then where the motion starts and where it ends. */
  private moveDown(at: Vec2): void {
    const target = infer(this.data, at, this.snapOptions()).at;
    if (this.session.tool === "paste") return this.placeCopy(target);
    if (this.step === 0) return this.transformDown(at);
    if (this.step === 1) {
      this.moveFrom = target;
      this.step = 2;
      return this.refresh({ message: "" });
    }
    this.moveCurves(sub(target, this.moveFrom!));
  }

  /** Move Curve: the curves picked go by `delta`; what tied them to curves that stay is removed, and said. */
  private moveCurves(delta: Vec2): void {
    const set = this.movedSet();
    if (!set) return this.refresh();
    const draft = new Draft(this.data);
    const moved = new Set(set.entities.map((entity) => entity.id));
    for (const entity of set.entities) if (entity.type === "point") draft.movePoint(entity.id, add([entity.x ?? 0, entity.y ?? 0], delta));
    const kept = new Set([...set.constraints, ...set.references].map((constraint) => constraint.id));
    const ties = [...draft.data.constraints, ...draft.data.references].filter((constraint) => constraint.refs.some((ref) => moved.has(ref)));
    draft.removeConstraints(ties.filter((constraint) => !kept.has(constraint.id)).map((constraint) => constraint.id));
    for (const constraint of [...draft.data.constraints, ...draft.data.references]) if (kept.has(constraint.id) && constraint.label) constraint.label = add(constraint.label, delta);
    const curves = this.picks.map((pick) => ({ kind: "entity" as const, id: pick.id }));
    this.setTool("select");
    this.commit(draft, { selection: curves, message: droppedBy(this.data, draft.data, "Move Curve") });
  }

  /** Places the copied curves with their anchor at `at`, under new identifiers, the copy selected. */
  private placeCopy(at: Vec2): void {
    const set = clipboard;
    if (!set) return this.setTool("select");
    const delta = sub(at, set.anchor);
    const draft = new Draft(this.data);
    const ids = new Map(set.entities.map((entity) => [entity.id, draft.data.nextId++]));
    const id = (old: number) => ids.get(old) ?? old;
    for (const entity of set.entities) {
      const copy: SketchEntity = { ...structuredClone(entity), id: id(entity.id) };
      if (entity.type === "point") [copy.x, copy.y] = add([entity.x ?? 0, entity.y ?? 0], delta);
      if (entity.p1 !== undefined) copy.p1 = id(entity.p1);
      if (entity.p2 !== undefined) copy.p2 = id(entity.p2);
      if (entity.center !== undefined) copy.center = id(entity.center);
      if (entity.points) copy.points = entity.points.map(id);
      draft.data.entities.push(copy);
    }
    const place = (constraint: Constraint): Constraint => ({ ...structuredClone(constraint), id: draft.data.nextId++, refs: constraint.refs.map(id), ...(constraint.label ? { label: add(constraint.label, delta) } : {}) });
    draft.data.constraints.push(...set.constraints.map(place));
    draft.data.references.push(...set.references.map(place));
    const pasted = set.entities.filter((entity) => entity.type !== "point" || !ownerOf(draft.data, id(entity.id))).map((entity) => ({ kind: "entity" as const, id: id(entity.id) }));
    this.setTool("select");
    this.commit(draft, { selection: pasted });
  }

  /** The end of a stroke of Quick Trim or Quick Extend: every curve it crossed is trimmed or extended there, in one step of undo. */
  private strokeUp(stroke: Vec2[]): void {
    if (stroke.length < 2) return this.editDown(stroke[0]!);
    const trimming = this.session.tool === "trim";
    const crossings: { id: number; at: Vec2 }[] = [];
    for (const entity of drawnEntities(this.data)) {
      if (entity.type === "point" || entity.type === "spline" || (!trimming && entity.type === "ellipse" && !entity.p1)) continue;
      const polyline = polylineOf(this.data.entities, entity, this.data.constraints);
      for (let k = 0; k + 1 < stroke.length; k++) {
        for (let j = 0; j + 1 < polyline.length; j++) {
          const at = intersections({ kind: "line", a: stroke[k]!, b: stroke[k + 1]! }, { kind: "line", a: polyline[j]!, b: polyline[j + 1]! }, false, false)[0];
          if (at && !crossings.some((seen) => seen.id === entity.id && distance(seen.at, at) < 1e-9)) crossings.push({ id: entity.id, at });
        }
      }
    }
    const draft = new Draft(this.data);
    const first = this.data.nextId;
    const near = 2 * this.host.unitsPerPixel();
    // A curve split by an earlier crossing goes on as a new curve: the crossing is looked for on it as well.
    const onCurve = (crossing: { id: number; at: Vec2 }) =>
      [crossing.id, ...drawnEntities(draft.data).filter((entity) => entity.id >= first).map((entity) => entity.id)].find((id) => {
        const entity = entityOf(draft.data, id);
        return entity !== undefined && entity.type !== "point" && distanceToEntity(draft.data.entities, entity, crossing.at, draft.data.constraints) < near;
      });
    let changed = false;
    for (const crossing of crossings) {
      const id = onCurve(crossing);
      if (id === undefined) continue;
      if (trimming) {
        const portion = trimPortion(draft.data, id, crossing.at);
        if (portion && trim(draft, portion)) changed = true;
      } else {
        const found = extension(draft.data, id, crossing.at);
        if (found && extend(draft, found)) changed = true;
      }
    }
    if (!changed) return this.refresh();
    this.commit(draft, { message: droppedBy(this.data, draft.data, trimming ? "Quick Trim" : "Quick Extend") });
  }

  private cornerDown(at: Vec2): void {
    const { tool } = this.session;
    const third = tool === "fillet" && this.session.options.filletDeleteThird;
    if (this.picks.length === 2 && !third) return this.cornerApply();
    const hit = this.hit(at);
    const entity = hit ? entityOf(this.data, hit.id) : undefined;
    if (!entity) return;
    if (entity.type === "point") {
      if (this.picks.length === 2) return;
      // A corner picked at its point stands for the two curves that meet there.
      const group = coincidentWith(this.data, entity.id);
      const meeting = this.data.entities.filter((candidate) => (candidate.type === "line" || candidate.type === "arc") && (group.has(candidate.p1!) || group.has(candidate.p2!)));
      if (meeting.length !== 2) return this.update({ message: "Select a corner where two curves meet, or the two curves one after the other" });
      this.picks = meeting.map((curve) => ({ id: curve.id, at: pointAt(this.data.entities, entity.id) }));
    } else if (!this.picks.some((pick) => pick.id === entity.id)) {
      this.picks.push({ id: entity.id, at });
    }
    if (this.picks.length < 2) return this.refresh({ selection: this.picks.map((pick) => ({ kind: "entity", id: pick.id })), message: "" });
    if (tool === "corner" || this.picks.length === 3 || (!third && this.locked()[0] != null)) return this.cornerApply();
    this.refresh({ selection: this.picks.map((pick) => ({ kind: "entity", id: pick.id })), message: "" });
  }

  private cornerSize(): number | null {
    const [first, second] = this.picks as [CurvePick, CurvePick];
    const typed = this.locked()[0];
    if (typed != null) return typed;
    return this.session.tool === "fillet" ? filletRadiusAt(this.data, first, second, this.cursor) : chamferDistanceAt(this.data, first, second, this.cursor);
  }

  /** The chamfer of the two picks: the typed values, and the distance of the cursor from the corner for the others. */
  private chamferSize(): ChamferSize | null {
    const [first, second] = this.picks as [CurvePick, CurvePick];
    const [typed, other] = this.locked();
    const reach = chamferDistanceAt(this.data, first, second, this.cursor);
    const method = this.session.options.chamferMethod;
    const distance = typed ?? reach;
    if (distance == null) return null;
    if (method === "symmetric") return { method, distance };
    if (method === "asymmetric") return { method, first: distance, second: other ?? reach ?? distance };
    const angle = other ?? chamferAngleOf(this.data, first, second);
    return angle == null ? null : { method, distance, angle };
  }

  private cornerApply(): void {
    if (this.picks.length < 2) return this.refresh();
    const { tool, options } = this.session;
    const [first, second, third] = this.picks as [CurvePick, CurvePick, CurvePick?];
    const draft = new Draft(this.data);
    const typed = this.locked()[0];
    let refused: string | null = null;
    if (tool === "corner") refused = makeCorner(draft, first, second);
    else {
      // Without a size the curves have no corner, and `chamfer` says why.
      const made =
        tool === "chamfer"
          ? chamfer(draft, first, second, this.chamferSize() ?? { method: "symmetric", distance: 0 }, options.chamferTrim)
          : third
            ? filletThree(draft, [first, second, third], options.filletTrim)
            : fillet(draft, first, second, typed ?? null, options.filletTrim, { cursor: this.cursor, alternate: options.filletAlternate });
      if (typeof made === "string") refused = made;
      else if (typed != null && tool === "fillet") draft.dimension("radius", [made.id], typed);
    }
    this.picks = [];
    // The size typed stays for the next corner, but letters are command keys again.
    this.boxTaken = false;
    if (refused) return this.refresh({ selection: [], message: refused });
    this.commit(draft, { selection: [], message: droppedBy(this.data, draft.data, tool === "corner" ? "Make Corner" : tool === "chamfer" ? "Chamfer" : "Fillet") });
  }

  // --- geometric constraints dialog ----------------------------------------------

  private stepCount(): number {
    const kind = this.session.options.constraintKind;
    return SINGLE_STEP.has(kind) ? 1 : kind === "symmetric" ? 3 : 2;
  }

  private constraintDown(at: Vec2): void {
    const hit = this.hit(at);
    if (!hit) return;
    const { constraintKind: kind, autoProgress } = this.session.options;
    const steps = this.stepCount();
    const picked = (): number[] => this.picks.map((pick) => pick.id);
    const finish = () => {
      const applied = this.applyConstraint(kind, picked(), false);
      this.picks = [];
      this.step = 0;
      if (!applied) this.refresh({ selection: [] });
      else this.refresh();
    };
    if (this.picks.some((pick) => pick.id === hit.id)) return;
    this.picks.push({ id: hit.id, at });
    if (steps === 1) return finish();
    if (steps === 3) {
      this.step = this.picks.length;
      if (this.picks.length === 3) return finish();
    } else if (this.step === 1) {
      return finish();
    } else if (autoProgress) {
      this.step = 1;
    }
    this.refresh({ selection: this.picks.map((pick) => ({ kind: "entity", id: pick.id })), message: "" });
  }

  // --- mirror, offset, pattern ---------------------------------------------------

  private transformDown(at: Vec2): void {
    const { tool, options } = this.session;
    const hit = this.hit(at);
    const entity = hit ? entityOf(this.data, hit.id) : undefined;
    if (this.step === 0) {
      if (!entity || isCsysEntity(this.data, entity.id) || (entity.type === "point" && ownerOf(this.data, entity.id))) return;
      const chain = new Set(entity.type === "point" ? [entity.id] : curveChain(this.data, entity.id, this.curveRule()));
      const others = this.picks.filter((pick) => !chain.has(pick.id));
      const already = this.picks.some((pick) => pick.id === entity.id);
      this.picks = already ? others : [...others, ...[...chain].map((id) => ({ id, at }))];
    } else if (tool === "pattern" && options.patternLayout === "circular") {
      const inferred = infer(this.data, at, this.snapOptions());
      this.toolPoint = inferred.at;
      this.toolPointId = inferred.snap?.point ?? null;
    } else if (entity?.type === "line" && this.step === 2) {
      this.toolTarget2 = entity.id;
    } else if (entity?.type === "line") {
      this.toolTarget = entity.id;
      if (tool === "pattern" && options.patternSecond && this.toolTarget2 === null) this.step = 2;
    } else {
      return this.update({ message: tool === "mirror" ? "Select a line as centerline" : "Select a line to give the direction" });
    }
    this.refresh({ message: "" });
  }

  private toolComplete(): boolean {
    const { tool, options } = this.session;
    if (this.editingSet !== null) return true;
    if (tool === "gear") return this.gearCenter !== null || this.gearMesh !== null;
    if (tool === "spline") return this.placed.length >= splineMinimum(options);
    if (this.picks.length === 0) return false;
    if (tool === "mirror") return this.toolTarget !== null;
    if (tool === "pattern") return options.patternLayout === "linear" ? !options.patternSecond || this.toolTarget2 !== null : this.toolPoint !== null;
    return tool === "offset" || tool === "autoConstrain";
  }

  /** A click of Gear: its centre, on an existing point when over one, or the gear it meshes with. */
  private gearDown(at: Vec2): void {
    if (this.step === 1) {
      const hit = this.hit(at, (entity) => entity.type !== "point");
      const gear = hit?.kind === "entity" ? gearOf(this.data, hit.id) : undefined;
      if (!gear || gear.params.type === "rack") return this.update({ message: "Select a gear" });
      this.gearMesh = gear.id;
      const own = gear.params.type === "internal" ? "external" : this.session.options.gearType;
      const { gearModule, gearDiametralPitch, gearPressureAngle } = this.gearOptions(gear.params);
      this.session = { ...this.session, options: { ...this.session.options, gearType: own, gearModule: gearModule!, gearDiametralPitch: gearDiametralPitch!, gearPressureAngle: gearPressureAngle! } };
      return this.refresh({ message: "" });
    }
    const hit = this.hit(at, (entity) => entity.type === "point");
    this.gearCenter = hit?.kind === "entity" ? pointAt(this.data.entities, hit.id) : at;
    this.gearMesh = null;
    this.refresh({ message: "" });
  }

  /** The gear the dialog describes, placed to mesh when a gear to mesh with is picked; or what is wrong with it. */
  private gearParams(): GearParams | string {
    const options = this.session.options;
    const units = this.host.lengthUnits?.();
    const inch = units === "in";
    const fields: [keyof ToolOptions, string][] = [
      [inch ? "gearDiametralPitch" : "gearModule", inch ? "Diametral Pitch" : "Module"],
      ["gearTeeth", "Number of Teeth"],
      ["gearPressureAngle", "Pressure Angle"],
      ["gearShift", "Profile Shift"],
      ["gearAddendum", "Addendum"],
      ["gearDedendum", "Dedendum"],
      ["gearFillet", "Root Fillet"],
      ["gearBacklash", "Backlash"],
      ["gearRotation", "Rotation"],
      ["gearBore", options.gearType === "internal" ? "Rim Diameter" : "Bore Diameter"],
      ["gearMeshAngle", "Angle"],
    ];
    const value: Partial<Record<keyof ToolOptions, number>> = {};
    for (const [key, label] of fields) {
      const read = parseNumber(String(options[key]));
      if (!Number.isFinite(read)) return `${label}: enter a number`;
      value[key] = read;
    }
    const pitch = value.gearDiametralPitch ?? 0;
    if (inch && !(pitch > 0)) return "Diametral Pitch must be greater than 0";
    const partner = this.gearMesh === null ? undefined : this.data.gears?.find((gear) => gear.id === this.gearMesh);
    const rack = options.gearType === "rack";
    const params: GearParams = {
      type: options.gearType,
      // A diametral pitch is teeth per inch of reference diameter.
      module: partner ? partner.params.module : inch ? fromUnits(1, "in") / pitch : value.gearModule!,
      teeth: value.gearTeeth!,
      pressureAngle: partner ? partner.params.pressureAngle : value.gearPressureAngle!,
      shift: rack ? 0 : value.gearShift!,
      addendum: value.gearAddendum!,
      dedendum: value.gearDedendum!,
      fillet: value.gearFillet!,
      backlash: fromUnits(value.gearBacklash!, units),
      center: this.gearCenter ?? [0, 0],
      rotation: value.gearRotation!,
      bore: rack ? 0 : fromUnits(value.gearBore!, units),
    };
    if (!partner) return params;
    const placed = meshPlacement(partner.params, params, value.gearMeshAngle!);
    return typeof placed === "string" ? placed : { ...params, ...placed };
  }

  /** The dialog's values for a gear. */
  private gearOptions(params: GearParams): Partial<ToolOptions> {
    const units = this.host.lengthUnits?.();
    const shown = (value: number) => String(Math.round(value * 1e6) / 1e6);
    return {
      gearType: params.type,
      gearModule: shown(params.module),
      gearDiametralPitch: shown(fromUnits(1, "in") / params.module),
      gearTeeth: String(params.teeth),
      gearPressureAngle: shown(params.pressureAngle),
      gearShift: shown(params.shift),
      gearAddendum: shown(params.addendum),
      gearDedendum: shown(params.dedendum),
      gearFillet: shown(params.fillet),
      gearBacklash: shown(toUnits(params.backlash, units)),
      gearRotation: shown(params.rotation),
      gearBore: shown(toUnits(params.bore, units)),
    };
  }

  /** Runs the transformation described by the dialog on a draft; returns why it cannot be done. */
  private transform(draft: Draft): string | null {
    if (this.session.tool === "gear") {
      const params = this.gearParams();
      if (typeof params === "string") return params;
      const edited = this.data.gears?.find((gear) => gear.id === this.gearEdited);
      const placed = placeGear(draft, params, edited);
      return typeof placed === "string" ? placed : null;
    }
    const { tool, options } = this.session;
    const ids = this.picks.map((pick) => pick.id);
    const editing = this.editingSet === null ? null : copySet(this.data, this.editingSet);
    if (editing) {
      const count = parseNumber(options.patternCount);
      const value = editing.kind === "offset" ? parseNumber(options.offsetDistance) : this.pitchOf(options.patternSpacing, options.patternPitch, options.patternSpan, count, editing.kind === "circular");
      if (!Number.isFinite(value)) return `${editing.kind === "offset" ? "Distance" : "Pitch"}: enter a number`;
      return editCopies(draft, editing, editing.kind === "circular" ? value : fromUnits(value, this.host.lengthUnits?.()), editing.kind === "offset" ? 2 : count);
    }
    if (tool === "mirror") return this.toolTarget === null ? "Select the centerline" : mirror(draft, ids, this.toolTarget, options.mirrorToReference);
    if (tool === "autoConstrain") return this.autoConstrain(draft, ids);
    if (tool === "offset") {
      const gap = fromUnits(parseNumber(options.offsetDistance), this.host.lengthUnits?.());
      if (!Number.isFinite(gap)) return "Distance: enter a number";
      const first = entityOf(this.data, ids[0]);
      const curve = first && curveOf(this.data.entities, first);
      const oval = first?.type === "ellipse" ? ellipseOf(this.data.entities, first) : null;
      // Without Reverse Direction the copy goes to the left of a line and to the outside of an arc, a circle or an ellipse.
      const out = options.offsetReverse ? -1 : 1;
      let towards: Vec2;
      if (oval) towards = out > 0 ? add(oval.centre, scale(oval.u, oval.a * 2)) : oval.centre;
      else if (curve) towards = curve.kind === "line" ? add(curve.a, scale(perp(sub(curve.b, curve.a)), out)) : polar(curve.centre, curve.radius * (out > 0 ? 2 : 0), 0);
      else return "Select the curves to offset";
      const copies = parseNumber(options.offsetCopies);
      if (!Number.isFinite(copies)) return "Number of Copies: enter a whole number";
      return offset(draft, ids, gap, towards, options.offsetDimension, options.offsetAssociative, { copies, symmetric: options.offsetSymmetric });
    }
    const count = parseNumber(options.patternCount);
    const circular = options.patternLayout === "circular";
    const pitch = this.pitchOf(options.patternSpacing, options.patternPitch, options.patternSpan, count, circular);
    if (!Number.isFinite(count)) return "Count: enter a whole number";
    const spacing = options.patternSpacing === "span" ? (circular ? "Span Angle" : "Span Distance") : circular ? "Pitch Angle" : "Pitch Distance";
    if (!Number.isFinite(pitch) || pitch === 0) return `${spacing}: enter a number other than 0`;
    if (options.patternLayout === "linear") {
      const line = this.toolTarget ?? this.data.csys.x;
      const units = this.host.lengthUnits?.();
      const before = new Set(draft.data.entities.map((entity) => entity.id));
      const refused = pattern(draft, ids, count, { kind: "linear", line, pitch: fromUnits(pitch, units) }, options.patternAssociative);
      if (refused || !options.patternSecond) return refused;
      if (this.toolTarget2 === null) return "Select the linear object of Direction 2";
      const count2 = parseNumber(options.patternCount2);
      const pitch2 = this.pitchOf(options.patternSpacing, options.patternPitch2, options.patternSpan2, count2, false);
      if (!Number.isFinite(count2)) return "Direction 2 Count: enter a whole number";
      if (!Number.isFinite(pitch2) || pitch2 === 0) return `Direction 2 ${spacing}: enter a number other than 0`;
      // The second direction patterns the first row whole, originals and copies: two sets, each edited on its own.
      const row = [...ids, ...draft.data.entities.filter((entity) => !before.has(entity.id) && (entity.type !== "point" || !ownerOf(draft.data, entity.id))).map((entity) => entity.id)];
      return pattern(draft, row, count2, { kind: "linear", line: this.toolTarget2, pitch: fromUnits(pitch2, units) }, options.patternAssociative);
    }
    if (!this.toolPoint) return "Specify the point to rotate about";
    let centre = this.toolPointId;
    if (centre === null) {
      centre = draft.point(this.toolPoint);
      draft.constrain("fixed", [centre]);
    }
    return pattern(draft, ids, count, { kind: "circular", centre, pitch }, options.patternAssociative);
  }

  /** The pitch of a pattern: typed, or the span shared between the instances, a whole turn by all of them. */
  private pitchOf(spacing: "pitch" | "span", pitch: string, span: string, count: number, circular: boolean): number {
    if (spacing === "pitch") return parseNumber(pitch);
    const total = parseNumber(span);
    if (circular && Math.abs(Math.abs(total) - 360) < 1e-9) return total / count;
    return count > 1 ? total / (count - 1) : NaN;
  }

  /** Auto Constrain: stores the relations the geometry of the curves shows within the tolerances. */
  private autoConstrain(draft: Draft, ids: number[]): string | null {
    const { options } = this.session;
    const linear = fromUnits(parseNumber(options.autoDistance), this.host.lengthUnits?.());
    const degrees = parseNumber(options.autoAngle);
    if (!(linear >= 0)) return "Distance Tolerance: enter a number, 0 or more";
    if (!(degrees >= 0 && degrees < 45)) return "Angle Tolerance: enter a number of degrees from 0 to 45";
    const found = autoConstraints(this.data, ids, options.autoKinds, { linear: Math.max(linear, 1e-6), angular: Math.max(Math.sin((degrees * Math.PI) / 180), 1e-6) });
    if (found.length === 0) return "No relation was found within the tolerances";
    for (const relation of found) draft.constrain(relation.type, relation.refs);
    this.autoFound = found.length;
    return null;
  }

  /** How many relations the last Auto Constrain stored, for its message. */
  private autoFound = 0;

  /** Alternate Solution: the other solution of the selected dimension or relation, or of the last one made that has one. */
  alternateSolution(): void {
    const chosen = this.session.selection.find((item) => item.kind === "constraint");
    const constraint = chosen ? this.data.constraints.find((candidate) => candidate.id === chosen.id) : [...this.data.constraints].reverse().find((candidate) => ALTERNATES.has(candidate.type));
    if (!constraint) return this.update({ message: "Select an angle, a tangent relation or a distance from a line" });
    const draft = new Draft(this.data);
    const refused = alternateSolution(draft, constraint);
    if (refused) return this.update({ message: refused });
    this.commit(draft, { message: "Alternate solution" });
  }

  // --- derived lines ---------------------------------------------------------------

  private derivedValue(text: string): number | null {
    if (text.trim() === "") return null;
    const value = fromUnits(parseNumber(text), this.host.lengthUnits?.());
    return Number.isFinite(value) && value > 0 ? value : NaN;
  }

  /** One line picked: a click in space places its offset copy, a click on another line the mid line or the bisector. */
  private derivedDown(at: Vec2): void {
    const hit = this.hit(at, (entity) => entity.type === "line");
    const first = this.picks[0]?.id;
    if (first === undefined) {
      if (!hit) return this.update({ message: "Select a line" });
      this.picks = [{ id: hit.id, at }];
      return this.refresh({ message: "" });
    }
    if (hit?.id === first) {
      this.picks = [];
      return this.refresh({ message: "" });
    }
    const { options } = this.session;
    const offset = this.derivedValue(options.derivedOffset);
    const length = this.derivedValue(options.derivedLength);
    if (Number.isNaN(offset)) return this.update({ message: "Offset: enter a number greater than 0" });
    if (Number.isNaN(length)) return this.update({ message: "Length: enter a number greater than 0" });
    const draft = new Draft(this.data);
    const shape = derivedShape(draft, first, hit?.id ?? null, at, offset, length);
    if (typeof shape === "string") return this.update({ message: shape });
    const made = addDerived(draft, first, shape, offset);
    // Offset lines repeat from the new one, as the next is offset from it.
    this.picks = shape.kind === "offset" ? [{ id: made, at }] : [];
    this.commit(draft, { selection: [] });
  }

  /** OK or Apply of the dialog of Mirror Curve, Offset Curve or Pattern Curve. */
  /** False when the transformation was refused, its reason shown. */
  applyTool(close: boolean): boolean {
    if (this.session.tool === "spline") {
      const done = this.finishSpline();
      if (done && close) this.setTool("select");
      return done;
    }
    const draft = new Draft(this.data);
    this.autoFound = 0;
    const refused = this.transform(draft);
    if (refused) {
      this.update({ message: refused });
      return false;
    }
    const { tool } = this.session;
    this.resetTool();
    if (close) this.session = { ...this.session, tool: "select" };
    this.commit(draft, { selection: [], ...(tool === "autoConstrain" ? { message: `${this.autoFound} relation${this.autoFound === 1 ? "" : "s"} created` } : {}) });
    if (!close) this.setTool(tool);
    return true;
  }

  // --- what is shown --------------------------------------------------------------

  private steps(): ToolStep[] {
    const { tool, options } = this.session;
    const step = (label: string, count: number, index: number, required = true): ToolStep => ({ label, count, required, active: this.step === index, index });
    if (tool === "constraint") {
      const kind = options.constraintKind;
      const ids = this.picks.length;
      if (kind === "symmetric") return [step("Select Primary Object", Math.min(ids, 1), 0), step("Select Secondary Object", Math.max(0, Math.min(ids - 1, 1)), 1), step("Select Centerline", Math.max(0, ids - 2), 2)];
      if (SINGLE_STEP.has(kind)) return [step("Select Object to Constrain", 0, 0)];
      return [step("Select Object to Constrain", ids, 0), step("Select Object to Constrain to", 0, 1)];
    }
    if (tool === "mirror") return [step("Select Curve", this.picks.length, 0), step("Select Centerline", this.toolTarget === null ? 0 : 1, 1)];
    if (tool === "move") return [step("Select Curve", this.picks.length, 0), step("Specify From Point", this.moveFrom ? 1 : 0, 1), step("Specify To Point", 0, 2)];
    if (tool === "paste") return [step("Specify Location", 0, 0)];
    if (tool === "gear") {
      const centre = step("Specify Center Point", this.gearCenter ? 1 : 0, 0, this.gearMesh === null);
      return this.gearEdited !== null || options.gearType === "rack" ? [centre] : [centre, step("Select Gear to Mesh With", this.gearMesh === null ? 0 : 1, 1, false)];
    }
    if ((tool === "offset" || tool === "pattern") && this.editingSet !== null) return [];
    if (tool === "offset") return [step("Select Curve", this.picks.length, 0)];
    if (tool === "autoConstrain") return [step("Select Curves to Constrain", this.picks.length, 0)];
    if (tool === "derived") return [step("Select Line", this.picks.length, 0)];
    if (tool === "pattern") {
      if (options.patternLayout === "circular") return [step("Select Curve", this.picks.length, 0), step("Specify Point", this.toolPoint ? 1 : 0, 1)];
      const second = options.patternSecond ? [step("Select Linear Object of Direction 2", this.toolTarget2 === null ? 0 : 1, 2)] : [];
      return [step("Select Curve", this.picks.length, 0), step("Select Linear Object", this.toolTarget === null ? 0 : 1, 1, false), ...second];
    }
    if (tool === "dimension") {
      const picked = this.picks.length;
      return [
        { label: "Select First Object", count: Math.min(picked, 1), required: true, active: picked === 0, index: 0 },
        { label: "Select Second Object", count: Math.max(0, picked - 1), required: false, active: picked === 1, index: 1 },
      ];
    }
    return [];
  }

  private cue(): string {
    const { tool, options } = this.session;
    const n = this.placed.length;
    switch (tool) {
      case "select":
        if (this.session.ignoring) return "Select a curve, then the found relation to ignore";
        return "Select objects and use MB3 (right-click), or double-click a curve or a dimension to edit it";
      case "profile":
        if (n === 0) return "Select the first point of the profile";
        return options.profileMode === "arc" ? "Move out of the symbol to choose how the arc leaves, then select its end" : "Select the end of the line; press on the last point and drag for an arc; MB2 (middle button) breaks the chain";
      case "line":
        return n === 0 ? "Select the first point of the line" : "Select the second point of the line";
      case "arc":
        if (options.arcMethod === "threePoint") return ["Select the start point of the arc", "Select the end point of the arc", "Select a point on the arc"][n]!;
        return ["Select the center point of the arc", "Select the start point of the arc", "Select the end point of the arc"][n]!;
      case "circle":
        if (options.circleMethod === "centre") return n === 0 ? "Select the center point of the circle" : "Select a point on the circle";
        return ["Select the first point of the circle", "Select the second point of the circle", "Select the third point of the circle"][n]!;
      case "rectangle":
        if (options.rectangleMethod === "twoPoint") return n === 0 ? "Select the first point of the rectangle" : "Select the opposite corner of the rectangle";
        if (options.rectangleMethod === "threePoint") return ["Select the first point of the rectangle", "Select the second point to give the width and the angle", "Select the third point to give the height"][n]!;
        return ["Select the center point of the rectangle", "Select the middle of a side to give the width and the angle", "Select a corner to give the height"][n]!;
      case "point":
        return "Select the location of the point";
      case "gear":
        return this.step === 1 ? "Select a gear to mesh with" : "Select the center point of the gear";
      case "polygon":
        return n === 0 ? "Select the center point of the polygon" : options.polygonSize === "inscribed" ? "Select the middle of a side of the polygon" : "Select a corner of the polygon";
      case "ellipse":
        return ["Select the center point of the ellipse", "Select the end of the major radius, which gives the rotation", "Select a point at the minor radius"][n]!;
      case "spline": {
        const what = options.splineMethod === "poles" ? "pole" : "point";
        return n === 0 ? `Select the first ${what} of the spline` : `Select the next ${what}; select the last again, or press Enter, to finish`;
      }
      case "fillet":
        if (this.picks.length < 2) return "Select two curves, or the corner where they meet, to fillet";
        return this.session.options.filletDeleteThird ? "Select the third curve: the fillet is tangent to it, and it is deleted" : "Move the cursor to set the radius, then click; or type the radius";
      case "chamfer":
        return this.picks.length < 2 ? "Select two lines, or the corner where they meet, to chamfer" : "Move the cursor to set the distance, then click; or type the distance";
      case "trim":
        return "Select the portion of a curve to trim, or drag across several";
      case "extend":
        return "Select the end of a curve to extend";
      case "corner":
        return this.picks.length === 0 ? "Select the first curve, on the side to keep" : "Select the second curve, on the side to keep";
      case "dimension":
        if (this.picks.length === 0) return "Select object to dimension or select dimension to edit";
        return this.picks.length === 1 ? "Select a second object, or place the dimension" : "Place the dimension";
      case "project":
        return "Select edges or faces of the model, curves of other sketches or datum axes to project";
      case "intersectPoint":
        return "Select an edge of the model or a curve of another sketch that crosses the sketch plane";
      case "intersectCurve":
        return "Select a face of the model that the sketch plane cuts";
      case "derived":
        return this.picks.length === 0 ? "Select a line" : "Click to place an offset line, or select a second line for the mid line or the bisector";
      case "constraint":
      case "mirror":
      case "offset":
      case "autoConstrain":
      case "move":
      case "paste":
      case "pattern": {
        const active = this.steps().find((step) => step.active);
        if (tool !== "constraint" && this.toolComplete() && this.step === 0) return `${active?.label ?? "Select Curve"}, or click OK`;
        return active?.label.replace(/^Select/, "Select the").replace("Object to Constrain to", "object to constrain to").replace("Object to Constrain", "object to constrain") ?? "";
      }
    }
  }

  /** Recomputes everything that follows the cursor and the step of the command, then publishes the session. */
  private refresh(patch: Partial<SketchSession> = {}): void {
    const { tool, options } = this.session;
    const shown: Partial<SketchSession> = { rubber: [], helpers: [], highlight: [], snap: null, relation: null, equal: null, symbol: null, input: null, placing: null, hover: null };
    const cursor = this.cursor;
    const drawing = tool === "profile" || isDrawTool(tool);
    this.candidate = null;

    if (drawing) {
      if (tool === "profile" && options.profileMode === "arc" && this.placed.length === 1) this.chooseArcDirection(cursor);
      const inferred = this.inferAt(cursor);
      this.candidate = inferred;
      shown.helpers = inferred.helpers;
      shown.snap = inferred.snap && { type: inferred.snap.type, at: inferred.snap.at };
      if (tool === "profile" && options.profileMode === "arc" && this.placed.length === 1) {
        const found = this.profileArc(inferred.at);
        shown.symbol = { at: this.placed[0]!.at, along: this.chain?.direction ?? [1, 0], leaving: this.arcDirection };
        shown.rubber = found ? [arcPolyline(found.centre, this.placed[0]!.at, found.sweep)] : [];
      } else {
        const drawTool = DRAW_TOOLS[tool === "profile" ? "line" : (tool as DrawToolId)];
        const kept = this.keepsDiameter() ? (this.locked()[2] ?? this.stickyDiameter!) : 0;
        shown.rubber = kept > 0 ? [arcPolyline(inferred.at, add(inferred.at, [kept / 2, 0]), TAU)] : drawTool.preview(this.drawInput(), inferred.at);
        const from = drawTool.from?.(this.drawInput(), this.placed.length);
        if (from && inferred.relation && distance(from, inferred.at) > 1e-9) shown.relation = { type: inferred.relation.type, at: scale(add(from, inferred.at), 0.5) };
        const { equal } = inferred as { equal?: EqualSize };
        const other = equal && entityOf(this.data, equal.other);
        if (equal && other) {
          shown.equal = { type: equal.type, at: equal.type === "equal" ? scale(add(from!, equal.at), 0.5) : equal.at, other: equal.other };
          shown.highlight = [polylineOf(this.data.entities, other, this.data.constraints)];
        }
      }
    } else if (tool === "trim" || tool === "extend") {
      const hit = this.hit(cursor, (entity) => entity.type !== "point");
      const found = hit && (tool === "trim" ? trimPortion(this.data, hit.id, cursor) : extension(this.data, hit.id, cursor));
      shown.highlight = found ? [found.polyline] : [];
    } else if (tool === "fillet" && this.picks.length === 2) {
      const [first, second] = this.picks as [CurvePick, CurvePick];
      let shape: ReturnType<typeof filletShape> | null;
      if (options.filletDeleteThird) {
        const hit = this.hit(cursor, (entity) => entity.type !== "point" && entity.id !== first.id && entity.id !== second.id);
        shape = hit ? filletThreeShape(this.data, [first, second, { id: hit.id, at: cursor }]) : null;
      } else shape = filletShape(this.data, first, second, this.locked()[0] ?? null, { cursor, alternate: options.filletAlternate });
      shown.rubber = shape && typeof shape !== "string" ? [shape.polyline] : [];
    } else if (tool === "chamfer" && this.picks.length === 2) {
      const size = this.chamferSize();
      const [first, second] = this.picks as [CurvePick, CurvePick];
      if (size !== null) {
        const ends = chamferShape(this.data, first, second, size);
        shown.rubber = typeof ends === "string" ? [] : [ends];
      }
    } else if (tool === "dimension" && this.picks.length > 0) {
      const planned = inferDimension(this.data, this.picks, cursor, options.dimensionMethod);
      if (typeof planned !== "string") shown.placing = { id: -1, ...planned, value: measure(this.data.entities, planned.type, planned.refs, planned.sector), label: cursor };
    } else if (tool === "derived" && this.picks.length > 0) {
      const draft = new Draft(this.data);
      const [offset, length] = [this.derivedValue(options.derivedOffset), this.derivedValue(options.derivedLength)];
      const second = this.hit(cursor, (entity) => entity.type === "line" && entity.id !== this.picks[0]!.id);
      const shape = Number.isNaN(offset) || Number.isNaN(length) ? null : derivedShape(draft, this.picks[0]!.id, second?.id ?? null, cursor, offset, length);
      if (shape && typeof shape !== "string") shown.rubber = [[shape.a, shape.b]];
    } else if ((tool === "mirror" || tool === "offset" || tool === "pattern" || tool === "gear") && this.toolComplete()) {
      const draft = new Draft(this.data);
      if (this.transform(draft) === null) {
        const before = new Set(this.data.entities.map((entity) => entity.id));
        // An edited gear may keep its ids: what it draws is what its group holds.
        const fresh = tool === "gear" ? new Set(draft.data.gears?.at(-1)?.entities ?? []) : null;
        shown.rubber = draft.data.entities.filter((entity) => (fresh ? fresh.has(entity.id) : !before.has(entity.id)) && entity.type !== "point").map((entity) => polylineOf(draft.data.entities, entity, draft.data.constraints));
      }
    }
    // Quick Trim shows only the portion that goes: the whole curve lit over it would hide which part that is.
    const portionShown = tool === "trim" && (shown.highlight?.length ?? 0) > 0;
    const moving = tool === "paste" ? clipboard : tool === "move" && this.step === 2 && this.moveFrom ? this.movedSet() : null;
    if (moving) {
      const target = infer(this.data, cursor, this.snapOptions());
      shown.snap = target.snap && { type: target.snap.type, at: target.snap.at };
      const delta = sub(target.at, tool === "paste" ? moving.anchor : this.moveFrom!);
      shown.rubber = moving.entities.filter((entity) => entity.type !== "point").map((entity) => polylineOf(moving.entities, entity, moving.constraints).map((at) => add(at, delta)));
    }
    if (this.stroke && this.stroke.length > 1) shown.rubber = [...(shown.rubber ?? []), this.stroke];
    if (!drawing && tool !== "select" && !this.stroking && !portionShown) shown.hover = this.hit(cursor, tool === "trim" || tool === "extend" ? (entity) => entity.type !== "point" : undefined);
    if (tool === "pattern" && this.toolPoint) shown.snap = { type: "existing", at: this.toolPoint };

    const labels = this.fieldLabels();
    if (labels.length > 0) {
      const values = this.liveValues(labels);
      shown.input = {
        // At the pointer, not at the position typed values give, which may be anywhere.
        at: cursor,
        active: this.activeField,
        fields: labels.map((label, k) => ({ label, text: this.texts[k] ? this.texts[k]! : values[k]!, locked: Boolean(this.texts[k]) })),
      };
    }
    if (tool === "mirror" || tool === "pattern") {
      const picked = [...this.picks.map((pick) => pick.id), ...(this.toolTarget !== null ? [this.toolTarget] : []), ...(this.toolTarget2 !== null ? [this.toolTarget2] : [])];
      shown.selection = picked.map((id) => ({ kind: "entity", id }));
    }
    if (tool === "offset" || tool === "autoConstrain" || tool === "derived") shown.selection = this.picks.map((pick) => ({ kind: "entity", id: pick.id }));
    this.update({ ...shown, steps: this.steps(), ...this.filterState(), complete: this.toolComplete(), cue: this.cue(), ...patch });
  }

  /** What each on-screen box reads while nothing is typed in it. */
  private liveValues(labels: string[]): string[] {
    const at = this.candidate?.at ?? this.cursor;
    const origin = originOf(this.data);
    const from = this.placed.at(-1)?.at ?? origin;
    const first = this.placed[0]?.at ?? origin;
    const units = this.host.lengthUnits?.();
    const length = (mm: number) => liveNumber(toUnits(mm, units));
    return labels.map((label) => {
      switch (label) {
        case "XC":
          return length(at[0] - origin[0]);
        case "YC":
          return length(at[1] - origin[1]);
        case "Length":
          return length(distance(from, at));
        case "Major Radius":
          return length(distance(first, at));
        case "Minor Radius": {
          const major = this.placed[1]?.at;
          return major ? length(Math.abs(dot(sub(at, first), perp(unit(sub(major, first)))))) : "";
        }
        case "Side Length":
          return length(polygonValue("side", this.session.options.polygonSides, distance(first, at)));
        case "Distance 1":
        case "Distance 2": {
          const size = this.picks.length === 2 ? this.chamferSize() : null;
          return size?.method === "asymmetric" ? length(label === "Distance 1" ? size.first : size.second) : "";
        }
        case "Angle":
        case "Rotation":
          if (this.session.tool === "chamfer") {
            const size = this.picks.length === 2 ? this.chamferSize() : null;
            return size?.method === "offsetAngle" ? liveNumber(size.angle) : "";
          }
          return liveNumber((((angleOf(from, at) * 180) / Math.PI) + 360) % 360);
        case "Diameter":
          return length(this.keepsDiameter() ? this.stickyDiameter! : 2 * distance(from, at));
        case "Width":
          return length(this.session.options.rectangleMethod === "twoPoint" ? Math.abs(at[0] - first[0]) : distance(first, at) * (this.session.options.rectangleMethod === "centre" ? 2 : 1));
        case "Height": {
          if (this.session.options.rectangleMethod === "twoPoint" || this.placed.length < 2) return length(Math.abs(at[1] - first[1]));
          const side = this.placed[1]!.at;
          const rise = Math.abs(dot(sub(at, side), perp(unit(sub(side, first)))));
          return length(this.session.options.rectangleMethod === "centre" ? rise * 2 : rise);
        }
        case "Sweep Angle": {
          if (this.session.tool !== "profile") return liveNumber((this.sweep * 180) / Math.PI);
          const found = this.profileArc(at);
          return found ? liveNumber(Math.abs(found.sweep * 180) / Math.PI) : "";
        }
        case "Radius":
        case "Distance": {
          if (this.session.tool === "fillet" || this.session.tool === "chamfer") return this.picks.length === 2 ? length(this.cornerSize() ?? 0) : "";
          if (this.session.tool === "profile") {
            const found = this.profileArc(at);
            return found ? length(distance(found.centre, from)) : "";
          }
          if (this.session.tool === "arc" && this.session.options.arcMethod === "threePoint" && this.placed.length === 2) {
            const found = circleThrough(this.placed[0]!.at, this.placed[1]!.at, at);
            return found ? length(found.radius) : "";
          }
          return length(distance(first, at));
        }
        default:
          return "";
      }
    });
  }

  // --- internals -----------------------------------------------------------------

  private resetTool(): void {
    this.placed = [];
    this.typed = [];
    this.clearTyping();
    this.chain = null;
    this.arcDirection = null;
    this.arcArmed = false;
    this.sweep = 0;
    this.lastAngle = null;
    this.picks = [];
    this.step = 0;
    this.toolTarget = null;
    this.toolTarget2 = null;
    this.toolPoint = null;
    this.toolPointId = null;
    this.editingSet = null;
    this.gearCenter = null;
    this.gearMesh = null;
    this.gearEdited = null;
    this.stroking = false;
    this.stroke = null;
    this.moveFrom = null;
    this.press = null;
  }

  private commit(draft: Draft, patch: Partial<SketchSession> = {}, request: SolveRequest = {}, guard?: Omit<Guard, "base">): void {
    this.guard = guard && this.session.solved ? { ...guard, base: this.data } : null;
    this.undoStack.push(this.data);
    if (this.undoStack.length > 200) this.undoStack.shift();
    this.redoStack = [];
    this.session = { ...this.session, data: draft.data };
    this.refresh({ message: "", ...patch });
    void this.solve(request);
  }

  /**
   * Decides whether the edit `guard` watches stays, once a solve has answered for it: a conflict
   * takes it back and names the constraints it fights; a Fixed lets go of the points already held,
   * one at a time; a new dimension the sketch already holds becomes a reference dimension.
   */
  private judge(result: SolveResult, counted: boolean): void {
    const guard = this.guard!;
    const repeated = guard.added.filter((id) => (result.redundant ?? []).includes(id));
    const name = (id: number) => describeSketchItem(guard.base, { kind: "constraint", id });
    if (guard.reference && (!result.solved || (counted && repeated.length > 0))) {
      this.guard = null;
      const [id] = guard.added;
      const made = this.data.constraints.find((constraint) => constraint.id === id);
      if (!made) return;
      const reference: Constraint = { id: made.id, type: made.type, refs: made.refs, ...(made.label ? { label: made.label } : {}), ...(made.sector ? { sector: made.sector } : {}) };
      this.session = {
        ...this.session,
        data: { ...guard.base, references: [...guard.base.references, reference], nextId: this.data.nextId },
        editing: null,
        message: HELD_REFERENCE,
      };
      this.queued ??= {};
      return;
    }
    if (!result.solved) {
      this.guard = null;
      const fought = blamed(result, guard.added).filter((id) => guard.base.constraints.some((constraint) => constraint.id === id));
      this.undoStack.pop();
      this.session = {
        ...this.session,
        data: guard.base,
        editing: guard.editing,
        message: `${guard.subject} conflicts with ${fought.length > 0 ? fought.map(name).join("; ") : "the constraints of the sketch"}: not applied`,
      };
      this.queued ??= {};
      return;
    }
    if (!counted) return;
    if (guard.prune && repeated.length > 0) {
      const drop = repeated[repeated.length - 1]!;
      guard.added = guard.added.filter((id) => id !== drop);
      if (guard.added.length === 0) {
        this.guard = null;
        this.undoStack.pop();
        this.session = { ...this.session, data: guard.base, message: `${guard.subject}: already held where it is` };
      } else {
        this.session = { ...this.session, data: { ...this.data, constraints: this.data.constraints.filter((constraint) => constraint.id !== drop) } };
      }
      this.queued ??= {};
      return;
    }
    this.guard = null;
  }

  /**
   * Counts the freedoms left with the found relations honoured, beside the solve that counts those
   * of the stored constraints alone, which stays the status of the sketch.
   */
  private countWithFound(held: Constraint[] | null): void {
    const found = held && this.host.solveFound ? this.honoured() : [];
    if (!held || found.length === 0 || !this.host.solveFound) {
      this.session = { ...this.session, withFound: null };
      return;
    }
    const data = this.data;
    void this.host
      .solveFound({ entities: data.entities, constraints: [...held, ...found] })
      .then((result) => {
        if (this.data !== data) return;
        this.update({ withFound: result.solved ? { dof: result.dof, status: result.status ?? null } : null });
      })
      .catch(() => {});
  }

  /** The found relations an edit honours: all those of the geometry as it is, but the relaxed ones. */
  private honoured(): Constraint[] {
    const { relaxed } = this.session;
    return asConstraints(findRelations(this.data, this.session.settings.finder).filter((relation) => !relaxed.includes(relation.key)));
  }

  /**
   * What a drag of these objects honours and lets go of: the relations clicked relaxed, and those
   * the Relax settings let go of, which are shown relaxed while the drag lasts.
   */
  private hold(ids: number[]): Held {
    const { relaxed, relaxedConstraints, settings } = this.session;
    const all = findRelations(this.data, settings.finder);
    const loose = looseIn(this.data, settings, ids, all);
    const keys = [...new Set([...relaxed, ...loose.found])];
    const omit = [...new Set([...relaxedConstraints, ...loose.constraints])].filter((id) => this.data.constraints.some((constraint) => constraint.id === id));
    if (keys.length !== relaxed.length || omit.length !== relaxedConstraints.length) this.update({ relaxed: keys, relaxedConstraints: omit });
    return { found: asConstraints(all.filter((relation) => !keys.includes(relation.key))), omit, before: { relaxed, relaxedConstraints } };
  }

  /**
   * At the end of a drag, a relaxed dimension keeps the value it was dragged to, and a relaxed
   * stored relation the geometry no longer satisfies is deleted; one still satisfied stays stored.
   */
  private release(held: Held): void {
    const loose = new Set(held.omit);
    const constraints = this.data.constraints.flatMap((constraint): Constraint[] => {
      if (!loose.has(constraint.id)) return [constraint];
      if (isDimension(constraint)) return typeof constraint.value === "number" ? [{ ...constraint, value: Number(measure(this.data.entities, constraint.type, constraint.refs, constraint.sector).toFixed(6)) }] : [constraint];
      return stillHolds(this.data, constraint) ? [constraint] : [];
    });
    const kept = new Set(constraints.map((constraint) => constraint.id));
    const broken = this.data.constraints.filter((constraint) => !kept.has(constraint.id));
    const names = broken.map((constraint) => describeConstraint(this.data, constraint, (entity) => describeEntity(this.data, entity)));
    const them = broken.length > 1 ? "them" : "it";
    this.session = {
      ...this.session,
      data: { ...this.data, constraints },
      ...(broken.length > 0 ? { message: `${names.join("; ")} deleted, the drag broke ${them}; Undo restores ${them}` } : {}),
      relaxed: held.before.relaxed,
      relaxedConstraints: held.before.relaxedConstraints.filter((id) => kept.has(id)),
    };
  }

  private update(patch: Partial<SketchSession>): void {
    // A relaxed relation stays relaxed for the edits of the objects selected, and no longer.
    if (patch.selection?.length === 0 && (this.session.relaxed.length > 0 || this.session.relaxedConstraints.length > 0)) patch = { relaxed: [], relaxedConstraints: [], ...patch };
    const next = { ...this.session, ...patch, canUndo: this.undoStack.length > 0, canRedo: this.redoStack.length > 0 };
    this.session = { ...next, proposed: this.proposal(next) };
    this.host.changed(this.session);
  }

  /** Follows the selection; a label the user moved stays where it was put while the proposal is the same. */
  private proposal(session: SketchSession): Constraint | null {
    if (session.tool !== "select" || session.editing !== null || this.press?.moved) return null;
    const planned = proposeDimension(session.data, session.selection.flatMap((item) => (item.kind === "entity" ? [item.id] : [])));
    if (!planned) return null;
    const previous = session.proposed;
    // The text of a line's proposal dragged above or beside it has made it an extent: it stays one.
    const dragged = previous?.label ? proposalAt(session.data, planned, previous.label) : planned;
    const kept = previous !== null && previous.type === dragged.type && previous.refs.join() === dragged.refs.join();
    const chosen = kept ? dragged : planned;
    const label = kept ? previous.label : undefined;
    // Dragging the text of a proposed angle carries it into the sector under the cursor.
    const { sector: inferred, ...rest } = chosen;
    const sector = sectorField(label && chosen.type === "angle" ? sectorAt(session.data.entities, chosen.refs, label) : inferred);
    return { id: PROPOSED_ID, ...rest, ...sector, value: measure(session.data.entities, chosen.type, chosen.refs, sector.sector), ...(label ? { label } : {}) };
  }

  /**
   * Asks the engine to solve the sketch. Only one request is in flight at a time; while it is, the
   * latest request replaces any other that is waiting, which is what keeps a drag responsive.
   */
  private async solve(request: SolveRequest = {}): Promise<void> {
    if (this.animationBase) return;
    if (this.solving) {
      // The end of a drag must still settle its relaxed constraints when a later request replaces it,
      // and an edit that moves curves must still keep their found relations.
      const pending = this.queued;
      this.queued = {
        ...request,
        ...(pending?.release && !request.release ? { release: pending.release } : {}),
        ...(pending?.found && !request.found && !request.drag ? { found: pending.found, omit: pending.omit } : {}),
      };
      return;
    }
    this.solving = true;
    const generation = ++this.generation;
    if (request.release) this.release(request.release);
    const sent = this.data;
    let settled = false;
    try {
      const movedById = new Map((request.moved ?? []).map((entity) => [entity.id, entity]));
      const entities = [...sent.entities.map((entity) => movedById.get(entity.id) ?? entity), ...(request.extra?.entities ?? [])];
      const extra = request.extra?.constraints ?? [];
      const found = [...(request.found ?? []), ...extra];
      const omit = request.omit ?? [];
      let held = sent.constraints.filter((constraint) => !omit.includes(constraint.id));
      const anchors = request.anchors ?? [];
      let result = await this.host.solve({ entities, constraints: [...held, ...found, ...anchors] }, request.drag);
      // Anchors are a wish: the change goes through without them when they stand in its way.
      if (!result.solved && anchors.length > 0) result = await this.host.solve({ entities, constraints: [...held, ...found] }, request.drag);
      const counted = found.length === 0 && omit.length === 0 && anchors.length === 0;
      // Only against the stored constraints alone: a found relation may repeat an inferred one, and that is accepted.
      let dropped: Constraint[] = [];
      if (counted && !request.drag) {
        ({ constraints: held, result, dropped } = await dropInferred(held, result, (constraints) => this.host.solve({ entities, constraints })));
      }
      // A dimension or a Make command overrides the found relations it contradicts: those first, then all.
      if (!result.solved && found.length > 0) {
        const kept = found.filter((constraint) => !result.failed.includes(constraint.id));
        result = await this.host.solve({ entities, constraints: [...held, ...kept] }, request.drag);
        if (!result.solved && kept.length > 0) result = await this.host.solve({ entities, constraints: held }, request.drag);
      }
      if (generation === this.generation && this.data === sent) {
        const merged = result.solved ? mergeSolved(sent.entities, result.sketch.entities) : sent.entities;
        const stored = (ids: number[]) => ids.filter((id) => !isFoundId(id));
        // Found relations lower the degrees of freedom only while they are honoured: the status shown stays that of the stored constraints.
        this.session = {
          ...this.session,
          data: { ...sent, entities: merged, ...(dropped.length > 0 ? { constraints: sent.constraints.filter((constraint) => !dropped.includes(constraint)) } : {}) },
          ...(dropped.length > 0 ? { message: droppedMessage(dropped) } : {}),
          solved: result.solved,
          dof: counted ? result.dof : this.session.dof,
          failed: stored(result.failed),
          redundant: stored(result.redundant ?? []),
          status: counted ? (result.status ?? this.session.status) : this.session.status,
        };
        // Anchors may repeat what holds a point already; that says nothing of the sketch.
        if (anchors.length > 0 && result.solved) this.session = { ...this.session, failed: [], redundant: this.session.redundant.filter((id) => this.data.constraints.some((constraint) => constraint.id === id)) };
        if (!counted && !this.press?.moved && !this.draggingDimension) this.queued ??= {};
        if (this.guard) this.judge(result, counted);
        if (counted) this.countWithFound(result.solved ? held : null);
        // A chain in progress continues from where the solver put its last point.
        if (this.chain && this.placed[0]?.snap?.point !== undefined) {
          const at = pointAt(merged, this.placed[0].snap.point);
          this.placed = [{ at, snap: { ...this.placed[0].snap, at } }];
        }
        if (this.press?.moved) this.update({});
        else this.refresh();
        settled = true;
      }
    } catch (error) {
      settled = true;
      this.update({ message: error instanceof Error ? error.message : String(error) });
    } finally {
      this.solving = false;
      if (this.queued !== undefined) {
        const next = this.queued;
        this.queued = undefined;
        void this.solve(next ?? {});
      } else if (settled && this.stillCheck && !this.press) {
        const { before, ids } = this.stillCheck;
        this.stillCheck = null;
        const entity = entityOf(this.data, ids[0]);
        if (entity && stayedPut(before, this.data, ids)) this.update({ message: `${describeEntity(this.data, entity)} is held where it is by its relations and dimensions` });
      } else if (!settled) {
        // The sketch changed while it was being solved: what came back describes another one.
        void this.solve(request.found ? { found: request.found, omit: request.omit } : {});
      }
    }
  }
}

/** The entities with the positions and sizes the solver gave them. */
function mergeSolved(entities: SketchEntity[], solvedEntities: SketchEntity[]): SketchEntity[] {
  const solvedById = new Map(solvedEntities.map((entity) => [entity.id, entity]));
  return entities.map((entity) => {
    const solved = solvedById.get(entity.id);
    if (!solved) return entity;
    if (entity.type === "point") return { ...entity, x: solved.x, y: solved.y };
    if (entity.type === "ellipse") return { ...entity, radius: solved.radius, minorRadius: solved.minorRadius, rotation: solved.rotation };
    return entity.type === "circle" ? { ...entity, radius: solved.radius } : entity;
  });
}

interface SolveRequest {
  drag?: { point: number; at: Vec2 };
  moved?: SketchEntity[];
  /** Found relations honoured by this solve only. */
  found?: Constraint[];
  /** Points this solve keeps where they are if it can; see `anchorConstraints`. */
  anchors?: Constraint[];
  /** Points and relations that exist for this solve only, like the grip of a dragged arc. */
  extra?: { entities: SketchEntity[]; constraints: Constraint[] };
  /** Stored constraints this solve lets go of. */
  omit?: number[];
  /** The drag that just ended, whose relaxed constraints are settled before solving. */
  release?: Held;
}

interface Guard {
  /** The sketch before the edit, which a refusal gives back. */
  base: SketchData;
  /** The constraints the edit made or changed. */
  added: number[];
  /** The edit, as the message of a refusal names it. */
  subject: string;
  /** The dimension whose value box a refusal opens again. */
  editing: number | null;
  /** A Fixed keeps only the points it holds without repeating the others. */
  prune?: boolean;
  /** A new dimension: a sketch that holds its measure already makes it a reference one. */
  reference?: boolean;
}

interface Held {
  found: Constraint[];
  omit: number[];
  /** The relaxed relations as the user left them, which the drag's own give back to. */
  before: Pick<SketchSession, "relaxed" | "relaxedConstraints">;
}
