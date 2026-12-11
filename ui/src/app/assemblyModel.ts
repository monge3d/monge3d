// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import type { AnyMeasureRef, AssemblyComponent, AssemblyConstraint, AssemblyConstraintInput, AssemblyConstraintInputNow, AssemblyConstraintType, CenterSubtype, CollisionAction, FamilyCriteria, AssemblyOccurrence, AssemblyRef, ClearanceException, ClearanceResult, ComponentMotion, Frame, InterferencePair, InterpartLink, Mesh, MirrorSetupRow, MirrorType, MotionPoint, TouchAlignOrientation, Vec3, Wireframe } from "../engine/types";
import type { ComponentPatternDialog } from "./componentPatternModel";
import { formatLength, type Units } from "./units";
import type { ComponentPropertiesDialog } from "./componentPropertiesModel";
import type { CsysDisplay, DatumObject, DatumSystem, DirectionArrow } from "../viewport/ViewportScene";

/** Where the part of Add Component comes from: a part of the session, a file opened and so loaded, or a new empty part. */
export type PartChoice = { kind: "loaded"; doc: number; name: string; named: boolean; criteria?: FamilyCriteria } | { kind: "new"; name: string };

/** A point or an object picked in the graphics window, as an id of the assembly. */
export interface AssemblyPickRef {
  kind: "face" | "edge" | "vertex" | "reference" | "location";
  /** The id in the assembly of a face, an edge or a vertex; 0 for a reference or a location. */
  id: number;
  label: string;
  /** A datum of a component or of the assembly, chosen from a list: what `refOf` gives as it is. */
  ref?: AssemblyRef;
  /** A location: the point a snap gave, in the coordinates of the assembly. */
  at?: Vec3;
}

export interface AddComponentDialog {
  kind: "addComponent";
  /** The parts selected together, in the order they are placed. */
  parts: PartChoice[];
  /** How many components of each part. */
  count: string;
  /** Snap: the anchor follows the cursor until a click fixes it; or the absolute origin of the displayed part. */
  location: "absolute" | "snap" | "workPart" | "wcs";
  /** Where a click of Snap fixed the anchor; until then it is the absolute origin. */
  point: SnappedPoint | null;
  /** Applied over the orientation the snap gives. */
  turn: PlacementTurn;
  /** Whether Snap follows the cursor; cleared by a click, set again by Select Point. */
  following: boolean;
  /** Used only when a single component is placed: several are each called after their part. */
  name: string;
  /** After OK: nothing more, Move Component on the new components, or Assembly Constraints with their geometry first. */
  placement: "location" | "move" | "constrain";
  /** Model, Entire Part, Empty, or a set of the part by name. */
  referenceSet: string;
  /** The sets the parts chosen define, by name: only those every one of them has. */
  partSets: string[];
  error: string;
}

/** A point of Snap: where the anchor goes, and the normal of the face it lies on, which gives its Z. */
export interface SnappedPoint {
  at: Vec3;
  normal: Vec3 | null;
  label: string;
}

/** Reverse Z turns the anchor half a turn about its X; quarter turns go from X to Y about Z; `wcs` takes the axes of the WCS. */
export interface PlacementTurn {
  reverse: boolean;
  quarters: number;
  wcs: boolean;
}

export const NO_TURN: PlacementTurn = { reverse: false, quarters: 0, wcs: false };

const crossOf = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unitOf = (a: Vec3): Vec3 => {
  const length = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / length, a[1] / length, a[2] / length];
};

/**
 * The axes of the anchor: those of the WCS when aligned to it; otherwise Z along the normal of the
 * face snapped to (the absolute Z elsewhere), X the absolute X laid in the plane normal to Z, or the
 * absolute Y where X is along Z. Reverse and the quarter turns then apply, in that order.
 */
export function placedAxes(normal: Vec3 | null, turn: PlacementTurn, wcs: Frame | null): { x: Vec3; y: Vec3; z: Vec3 } {
  let z: Vec3;
  let x: Vec3;
  if (turn.wcs && wcs) {
    z = unitOf(wcs.normal);
    x = unitOf(wcs.x);
  } else {
    z = unitOf(normal ?? [0, 0, 1]);
    const seed: Vec3 = Math.abs(z[0]) > 0.999 ? [0, 1, 0] : [1, 0, 0];
    const along = seed[0] * z[0] + seed[1] * z[1] + seed[2] * z[2];
    x = unitOf([seed[0] - along * z[0], seed[1] - along * z[1], seed[2] - along * z[2]]);
  }
  let y = crossOf(z, x);
  if (turn.reverse) {
    z = [-z[0], -z[1], -z[2]];
    y = [-y[0], -y[1], -y[2]];
  }
  for (let k = 0; k < ((turn.quarters % 4) + 4) % 4; k++) [x, y] = [y, [-x[0], -x[1], -x[2]]];
  return { x, y, z };
}

/** A matrix of the displayed assembly, column by column, in the coordinates of a work part placed by `work`: both rigid. */
export function inWorkFrame(matrix: readonly number[], work: readonly number[]): number[] {
  const at = (m: readonly number[], column: number): Vec3 => [m[column * 4]!, m[column * 4 + 1]!, m[column * 4 + 2]!];
  const axes = [at(work, 0), at(work, 1), at(work, 2)];
  const offset = at(work, 3);
  const local = (v: Vec3, point: boolean): Vec3 => {
    const d: Vec3 = point ? [v[0] - offset[0], v[1] - offset[1], v[2] - offset[2]] : v;
    return axes.map((axis) => axis[0] * d[0] + axis[1] * d[1] + axis[2] * d[2]) as Vec3;
  };
  return [...local(at(matrix, 0), false), 0, ...local(at(matrix, 1), false), 0, ...local(at(matrix, 2), false), 0, ...local(at(matrix, 3), true), 1];
}

/**
 * Where Absolute - Work Part and WCS put the anchor of the parts added, in the displayed assembly:
 * the origin and axes of the work part as it is placed (`work`, a rigid matrix column by column), or
 * of the WCS; null for Snap and Absolute - Displayed Part, and when there is no such frame.
 */
export function locationFrame(location: AddComponentDialog["location"], work: readonly number[] | null, wcs: Frame | null): { at: Vec3; axes: { x: Vec3; y: Vec3; z: Vec3 } } | null {
  if (location === "workPart" && work) return { at: [work[12]!, work[13]!, work[14]!], axes: { x: [work[0]!, work[1]!, work[2]!], y: [work[4]!, work[5]!, work[6]!], z: [work[8]!, work[9]!, work[10]!] } };
  if (location === "wcs" && wcs) return { at: [...wcs.origin], axes: { x: [...wcs.x], y: [...wcs.y], z: [...wcs.normal] } };
  return null;
}

/** The matrix, column by column, that puts a part's origin at `at` with the axes given; an `offset` in the part's axes is added. */
export function placedMatrix(at: Vec3, axes: { x: Vec3; y: Vec3; z: Vec3 }, offset: Vec3 = [0, 0, 0]): number[] {
  const origin = [0, 1, 2].map((k) => at[k]! + axes.x[k]! * offset[0] + axes.y[k]! * offset[1] + axes.z[k]! * offset[2]);
  return [...axes.x, 0, ...axes.y, 0, ...axes.z, 0, ...origin, 1];
}

export interface NewComponentDialog {
  kind: "newComponent";
  name: string;
  componentName: string;
  origin: "wcs" | "absolute";
  /** Names of bodies of the displayed assembly itself. */
  bodies: string[];
  deleteOriginal: boolean;
  error: string;
}

export interface NewParentDialog {
  kind: "newParent";
  name: string;
  error: string;
}

export type MotionType = "dynamic" | "distance" | "angle" | "pointToPoint" | "threePoints" | "alignAxis" | "csysToCsys" | "delta";

/** A coordinate system CSYS to CSYS goes from or to: a component's absolute one, or a datum coordinate system. */
export interface CsysChoice {
  label: string;
  ref: AssemblyRef;
}
export type AxisChoice = "+X" | "+Y" | "+Z" | "-X" | "-Y" | "-Z";

export interface MoveComponentDialog {
  kind: "moveComponent";
  /** Edit Explosion: the explosion whose drawing of the components moves, the assembly staying as it is. */
  explosion?: number;
  components: number[];
  motion: MotionType;
  vector: AxisChoice;
  distance: string;
  angle: string;
  axisPoint: AssemblyPickRef | null;
  /** Specify Vector by an object: a face, an edge or a datum whose direction the engine infers; null keeps the axis of `vector`. */
  vectorRef: AssemblyPickRef | null;
  from: AssemblyPickRef | null;
  to: AssemblyPickRef | null;
  /** The selection step that a click in the graphics window answers. Rotate by Three Points takes its pivot in `axisPoint`, its start and end in `from` and `to`. */
  step: "components" | "vector" | "axisPoint" | "from" | "to" | "toVector";
  /** Dynamic: where the handles have put the first component, not yet sent to the engine. */
  dragged: number[] | null;
  /** Dynamic: the handles where Move Handles Only put them, apart from the component; null while they stand at it. */
  handle?: number[] | null;
  handlesOnly?: boolean;
  /** Align Axis to Vector: the To Vector, by an axis or by an object. */
  toVector?: AxisChoice;
  toVectorRef?: AssemblyPickRef | null;
  /** CSYS to CSYS; a From CSYS left out is the absolute one of the first component. */
  fromCsys?: CsysChoice | null;
  toCsys?: CsysChoice | null;
  /** Delta XYZ: XC, YC, ZC along the absolute axes or those of the WCS. */
  delta?: [string, string, string];
  deltaReference?: "absolute" | "wcs";
  /** Copy block: Copy leaves the components and makes `copies` new ones, each a step further. */
  copyMode?: "none" | "copy";
  copies?: string;
  collision?: CollisionAction;
  /** The components the last Apply ran into. */
  collided?: number[];
  error: string;
}

/** Simple Interference, between two components: all the bodies under each. */
export interface InterferenceDialog {
  kind: "interference";
  first: number | null;
  second: number | null;
  step: "first" | "second";
  result: InterferencePair | null;
  error: string;
}

/** A clearance set: what Assembly Clearance looks at, its zone and its exceptions, kept for the session. */
export interface ClearanceSet {
  name: string;
  zone: string;
  /** All Objects, or the components listed. */
  objects: "all" | "selected";
  components: number[];
  exceptions: ClearanceException[];
}

/** Assembly Clearance over the pairs of a clearance set. */
export interface ClearanceDialog extends ClearanceSet {
  kind: "clearance";
  result: ClearanceResult | null;
  /** The row of the Clearance Browser chosen, by its index in the result. */
  row: number | null;
  error: string;
}

/** Show and Hide Constraints: the constraints of components, or between them, shown and every other one hidden. */
export interface ShowHideConstraintsDialog {
  kind: "showHideConstraints";
  components: number[];
  constraints: number[];
  scope: "between" | "connected";
  /** Hide every component that none of the constraints shown holds. */
  changeVisibility: boolean;
  error: string;
}

/** Interpart Link Browser: the references across parts open in the session. */
export interface LinkBrowserDialog {
  kind: "linkBrowser";
  links: InterpartLink[] | null;
  /** All in session, or only those the displayed part holds. */
  display: "session" | "displayed";
  row: number | null;
  error: string;
}

/** An object of a constraint: geometry of a component picked by its id in the assembly, a whole component, or what an edited constraint already refers to. */
export interface ConstraintObject {
  ref: AssemblyRef;
  label: string;
  /** The face or edge to highlight while the dialog is open. */
  pick?: { kind: "face" | "edge"; id: number };
}

export type ConstraintStep = "first" | "second" | "first2" | "second2" | "axis";

/** Assembly Constraints: a type, its options, two objects; the constraint is made at Apply or OK. */
export interface ConstraintsDialog {
  kind: "constraints";
  type: AssemblyConstraintType;
  orientation: TouchAlignOrientation;
  value: string;
  first: ConstraintObject | null;
  second: ConstraintObject | null;
  /** Center: the second object of a side of two. */
  first2?: ConstraintObject | null;
  second2?: ConstraintObject | null;
  /** Orient Angle: the axis the angle is measured about. */
  axis?: ConstraintObject | null;
  /** Bond: the components after the second, each bonded to the first. */
  more?: ConstraintObject[];
  subtype?: CenterSubtype;
  angleType?: "3d" | "orient";
  step: ConstraintStep;
  /** The constraint being redefined, from the Assembly Navigator. */
  editing: number | null;
  /** The constraint this dialog made last, which Reverse Last Constraint turns round. */
  last: number | null;
  /** Settings, Arrangements: `used` makes the new constraint arrangement specific (Apply to Used). */
  arrangements?: "component" | "used";
  /** Settings, Associative: false positions the components and keeps no constraint. */
  associative?: boolean;
  /** Components just placed by Add Component: the first object of a constraint is taken on them. */
  placing?: number[];
  error: string;
}

/** Replace Component: components of the displayed assembly made to show another part, keeping their ids and places. */
export interface ReplaceComponentDialog {
  kind: "replaceComponent";
  components: number[];
  /** An open part, or a file read and so loaded. */
  part: { doc: number; name: string; criteria?: FamilyCriteria } | null;
  step: "components" | "part";
  /** Constraints held again on the faces of the same name in the new part; off, they are removed. */
  maintainRelationships: boolean;
  /** Every component of the assembly that shows the part of one of those chosen. */
  all: boolean;
  nameRule: "maintain" | "specified";
  name: string;
  referenceSet: "maintain" | "model" | "entire" | "empty";
  error: string;
}

/** Make Unique: the components that get a copy of their part, one copy per part shown. */
export interface MakeUniqueDialog {
  kind: "makeUnique";
  components: number[];
  /** Names typed, by identity of the part copied; a part without one takes the proposal. */
  edited: Record<string, string>;
  /** Names of every document open when the dialog opened; null until they arrive. */
  taken: string[] | null;
  error: string;
}

/** Mirror Assembly: the components, the plane they are mirrored in, the type of each, and the prefix of new parts. */
export interface MirrorAssemblyDialog {
  kind: "mirrorAssembly";
  components: number[];
  step: "components" | "plane";
  plane: AssemblyPickRef | null;
  /** Types chosen in Mirror Setup; a component without one takes what the engine proposes in `setup`. */
  types: Record<number, MirrorType>;
  /** The engine's proposal for each component, as it arrives; `error` when the engine could not answer. */
  setup: Record<number, MirrorSetupRow & { error?: string }>;
  /** A pattern chosen to be mirrored whole with a component of it, or null for the component alone; absent, `defaultCarry`. */
  carry?: Record<number, number | null>;
  prefix: string;
  /** Names of every document open when the dialog opened; null until they arrive. */
  taken: string[] | null;
  error: string;
}

export type AssemblyDialog = AddComponentDialog | NewComponentDialog | NewParentDialog | MoveComponentDialog | InterferenceDialog | ClearanceDialog | ConstraintsDialog | ReplaceComponentDialog | MakeUniqueDialog | ComponentPatternDialog | MirrorAssemblyDialog | ComponentPropertiesDialog | ShowHideConstraintsDialog | LinkBrowserDialog;

export interface MirrorRow {
  component: number;
  /** Null while the engine has not said what the component takes by default. */
  type: MirrorType | null;
  proposed: MirrorType | null;
  refused?: string;
  /** The engine could not say what the component takes: any type may still be chosen. */
  error?: string;
  /** Reuse chosen for a part found symmetric about no plane. */
  unconfirmed: boolean;
  /** The opposite-hand part the component shows, null when it reuses its part or is left out. */
  newPart: string | null;
  /** The component of the row whose pattern brings this one: mirrored with it, of its type for the same part. */
  broughtBy?: number;
}

/**
 * The Mirror Setup table: one row for each component, a new part named once for each part and type, as the engine
 * shares it. A row `brought` by another takes the type of that row for the same part, and its part's default otherwise.
 */
export function mirrorRows(
  dialog: Pick<MirrorAssemblyDialog, "components" | "types" | "setup" | "prefix">,
  partName: (component: number) => string,
  brought: Readonly<Record<number, number>> = {},
  partOf: (component: number) => string = String,
): MirrorRow[] {
  const newPartOf = (component: number, type: MirrorType | null) => (type === "associative" || type === "nonAssociative" ? `${dialog.prefix}${dialog.setup[component]?.partName ?? partName(component)}` : null);
  const own = dialog.components.map((component): MirrorRow => {
    const setup = dialog.setup[component];
    const proposed = setup?.type ?? (setup?.error ? "associative" : null);
    const type = dialog.types[component] ?? (setup?.refused ? "exclude" : proposed);
    // The engine names a new part after the part it mirrors, as it knows it.
    return { component, type, proposed, ...(setup?.refused ? { refused: setup.refused } : {}), ...(setup?.error ? { error: setup.error } : {}), unconfirmed: type === "reuse" && setup?.symmetric !== true, newPart: newPartOf(component, type) };
  });
  return own.map((row) => {
    const by = brought[row.component];
    if (by === undefined) return row;
    const bringer = own.find((each) => each.component === by);
    const type = bringer && partOf(by) === partOf(row.component) ? bringer.type : row.proposed;
    return { ...row, type, broughtBy: by, unconfirmed: false, newPart: newPartOf(row.component, type) };
  });
}

/** Whether the triangles of a face of a mesh all face one way: the face is planar. */
export function planarFace(mesh: Pick<Mesh, "faceRanges" | "indices" | "normals">, face: number): boolean {
  let first: Vec3 | null = null;
  for (let k = 0; k < mesh.faceRanges.length; k += 3) {
    if (mesh.faceRanges[k] !== face) continue;
    const [start, count] = [mesh.faceRanges[k + 1]!, mesh.faceRanges[k + 2]!];
    for (let i = start; i < start + count; i++) {
      const v = mesh.indices[i]! * 3;
      const n: Vec3 = [mesh.normals[v]!, mesh.normals[v + 1]!, mesh.normals[v + 2]!];
      first ??= n;
      if (n[0] * first[0] + n[1] * first[1] + n[2] * first[2] < 0.99999) return false;
    }
  }
  return first !== null;
}

/** Why Mirror Assembly cannot run as it stands, or null. `partOf` gives the identity of the part a component shows. */
export function mirrorProblem(dialog: MirrorAssemblyDialog, rows: readonly MirrorRow[], partOf: (component: number) => string): string | null {
  if (dialog.components.length === 0) return "Select the components to mirror";
  if (dialog.plane === null) return "Select the mirror plane: a planar face or a datum plane";
  if (rows.some((row) => row.type === null)) return "Looking for the planes of symmetry of the parts…";
  if (dialog.taken === null) return "Reading the names of the open parts…";
  const refused = rows.find((row) => row.refused && row.type !== "exclude");
  if (refused) return refused.refused!;
  if (rows.every((row) => row.type === "exclude")) return "Every component is excluded: give one a mirror type";
  const opposite = rows.filter((row) => row.newPart !== null);
  if (opposite.length > 0 && dialog.prefix.trim() === "") return "Type the prefix of the new parts";
  const taken = new Set(dialog.taken ?? []);
  const named = new Map<string, string>();
  for (const row of opposite) {
    const key = `${partOf(row.component)}:${row.type}`;
    const other = named.get(row.newPart!);
    if (taken.has(row.newPart!)) return `A part named ${row.newPart} is open already: change the prefix`;
    if (other !== undefined && other !== key) return `Two new parts would be named ${row.newPart}: give the components of one part one type, or change the prefix`;
    named.set(row.newPart!, key);
  }
  return null;
}

export interface UniqueRow {
  /** Identity of the part copied. */
  part: string;
  from: string;
  name: string;
  components: number[];
}

/**
 * The copies Make Unique makes: components that show the same part share one, and the instances of a pattern
 * follow their seed. A name not typed is the part's name followed by the first number from 2 that is free.
 */
export function uniqueRows(
  components: readonly { id: number; part: string; partName: string }[],
  patterns: readonly { seed: number | readonly number[]; instances: readonly { component: number }[] }[],
  dialog: Pick<MakeUniqueDialog, "components" | "edited" | "taken">,
): UniqueRow[] {
  const ids = replacedComponents(components, patterns, dialog.components, false);
  const rows: UniqueRow[] = [];
  for (const id of ids) {
    const each = components.find((one) => one.id === id)!;
    const row = rows.find((one) => one.part === each.part);
    if (row) row.components.push(id);
    else rows.push({ part: each.part, from: each.partName, name: "", components: [id] });
  }
  const used = new Set(dialog.taken ?? []);
  for (const row of rows) {
    const typed = dialog.edited[row.part];
    if (typed !== undefined) used.add(typed.trim());
  }
  for (const row of rows) {
    const typed = dialog.edited[row.part];
    if (typed !== undefined) {
      row.name = typed;
      continue;
    }
    let n = 2;
    while (used.has(`${row.from} ${n}`)) n++;
    row.name = `${row.from} ${n}`;
    used.add(row.name);
  }
  return rows;
}

/** Why the names cannot be used, or null: each is given, different from the others and from every open part. */
export function uniqueNameProblem(rows: readonly UniqueRow[], taken: readonly string[]): string | null {
  const seen = new Set<string>();
  for (const row of rows) {
    const name = row.name.trim();
    if (name === "") return `Name the copy of ${row.from}`;
    if (taken.includes(name) || seen.has(name)) return `A part called ${name} is open already: choose another name`;
    seen.add(name);
  }
  return null;
}

/**
 * The components a replacement changes, as the engine counts them: those chosen, every one of the
 * same part with `all`, and the instances of a pattern whose seed is among them.
 */
export function replacedComponents(components: readonly { id: number; part: string }[], patterns: readonly { seed: number | readonly number[]; instances: readonly { component: number }[] }[], chosen: readonly number[], all: boolean): number[] {
  const parts = new Set(components.filter((each) => chosen.includes(each.id)).map((each) => each.part));
  const ids = new Set(components.filter((each) => chosen.includes(each.id) || (all && parts.has(each.part))).map((each) => each.id));
  for (const pattern of patterns) {
    if (typeof pattern.seed === "number" && ids.has(pattern.seed)) for (const instance of pattern.instances) ids.add(instance.component);
  }
  return components.filter((each) => ids.has(each.id)).map((each) => each.id);
}

/** Selection Scope: which geometry of the displayed assembly the cursor may designate. */
export type SelectionScope = "entire" | "workPart" | "workPartAndComponents";

export const SELECTION_SCOPES: [SelectionScope, string][] = [["entire", "Entire Assembly"], ["workPart", "Within Work Part Only"], ["workPartAndComponents", "Within Work Part and Components"]];

/** A face or an edge of an occurrence, keyed as the viewport highlights it. */
export const highlightKey = (kind: "face" | "edge", id: number): string => `${kind === "face" ? "f" : "e"}:${id}`;

/** Which of the picks fall in an occurrence, what is selected winning over what is preselected. */
export function highlightsOf(occurrence: AssemblyOccurrence, selected: readonly { kind: string; id: number }[], preselected: readonly { kind: string; id: number }[]): Map<string, "selected" | "preselected"> {
  const found = new Map<string, "selected" | "preselected">();
  const inside = (pick: { kind: string; id: number }) =>
    (pick.kind === "face" && pick.id > occurrence.faceBase && pick.id <= occurrence.faceBase + occurrence.faceCount) || (pick.kind === "edge" && pick.id > occurrence.edgeBase && pick.id <= occurrence.edgeBase + occurrence.edgeCount);
  for (const pick of preselected) if (inside(pick)) found.set(highlightKey(pick.kind as "face" | "edge", pick.id), "preselected");
  for (const pick of selected) if (inside(pick)) found.set(highlightKey(pick.kind as "face" | "edge", pick.id), "selected");
  return found;
}

const INTERFERENCE_TYPES: Record<InterferencePair["type"], string> = { hard: "Hard", contained: "Containment", touching: "Touching", soft: "Soft", clear: "No interference" };

/** One pair of an interference or clearance analysis, in words. */
export function interferenceText(pair: InterferencePair, name: (path: readonly number[]) => string, units?: Units): { pair: string; type: string; value: string } {
  const number = (value: number) => String(Math.round(value * 1000) / 1000 + 0);
  const said = (mm: number, power: 1 | 3): string => (units === "in" ? formatLength(mm, units, power) : `${number(mm)} mm${power === 3 ? "³" : ""}`);
  const value = pair.type === "hard" || pair.type === "contained" ? `${said(pair.volume, 3)} in common` : pair.type === "touching" ? "In contact" : `${said(pair.distance, 1)} apart`;
  return { pair: `${name(pair.a)} / ${name(pair.b)}`, type: INTERFERENCE_TYPES[pair.type], value };
}

export const AXIS_CHOICES: [AxisChoice, string][] = [["+X", "X Axis"], ["+Y", "Y Axis"], ["+Z", "Z Axis"], ["-X", "-X Axis"], ["-Y", "-Y Axis"], ["-Z", "-Z Axis"]];

export function axisVector(choice: AxisChoice): Vec3 {
  const sign = choice.startsWith("-") ? -1 : 1;
  const index = "XYZ".indexOf(choice[1]!);
  return [0, 1, 2].map((k) => (k === index ? sign : 0)) as Vec3;
}

export const MOVE_DISTANCE_HANDLE = 31;
export const MOVE_ANGLE_HANDLE = 32;

/** The axis choice the other way round: Reverse Direction of a vector given by an axis. */
export const reversedAxis = (choice: AxisChoice): AxisChoice => `${choice.startsWith("-") ? "+" : "-"}${choice[1]}` as AxisChoice;

/**
 * Move Component by Distance or Angle: an arrow along the vector from the origin of the first
 * component, its tip where the origin goes, or a sphere on an arc about the axis, `reach` from it.
 * A vector given by an object is known to the engine only, and an axis through a point picked on
 * an object has no place here: neither has a handle.
 */
export function motionHandles(dialog: MoveComponentDialog, origin: Vec3, reach: number): DirectionArrow[] {
  if (dialog.vectorRef) return [];
  const direction = axisVector(dialog.vector);
  const number = (text: string): number => (Number.isFinite(Number(text)) ? Number(text) : 0);
  if (dialog.motion === "distance") {
    const value = number(dialog.distance);
    const sense = value < 0 ? -1 : 1;
    return [{ id: MOVE_DISTANCE_HANDLE, origin, direction: direction.map((c) => c * sense + 0) as Vec3, length: Math.abs(value), occluded: true, label: `Distance ${Number(value.toFixed(3))}`, text: dialog.distance }];
  }
  if (dialog.motion !== "angle") return [];
  const centre = dialog.axisPoint ? dialog.axisPoint.at : origin;
  if (!centre) return [];
  const index = direction.findIndex((c) => c !== 0);
  const radial = [0, 1, 2].map((k) => (k === (index + 1) % 3 ? reach : 0)) as Vec3;
  const value = number(dialog.angle);
  return [{ id: MOVE_ANGLE_HANDLE, origin: centre, direction, length: value, radial, label: `Angle ${Number(value.toFixed(3))}`, text: dialog.angle }];
}

export const refOf = (pick: AssemblyPickRef): AssemblyRef => (pick.kind === "reference" ? pick.ref! : pick.kind === "location" ? { type: "point", at: pick.at! } : { type: pick.kind, assemblyId: pick.id });

/** A point of a motion: a location goes as its coordinates, which the move takes as they are. */
const motionPointOf = (pick: AssemblyPickRef): MotionPoint => (pick.kind === "location" ? pick.at! : refOf(pick));

/** The occurrence an id of the assembly falls in; null for the assembly's own geometry or nothing. */
export function occurrenceOf(occurrences: readonly AssemblyOccurrence[], kind: "face" | "edge" | "vertex", id: number): AssemblyOccurrence | null {
  const found = occurrences.find((each) => {
    const [base, count] = kind === "face" ? [each.faceBase, each.faceCount] : kind === "edge" ? [each.edgeBase, each.edgeCount] : [each.vertexBase, each.vertexCount];
    return id > base && id <= base + count;
  });
  return found && found.path.length > 0 ? found : null;
}

export interface NavigatorRow {
  component: AssemblyComponent;
  depth: number;
}

/** The tree without its suppressed components, and what they hold: Include Suppressed Components off. */
export function withoutSuppressed(components: readonly AssemblyComponent[]): AssemblyComponent[] {
  return components.filter((each) => !each.suppressed).map((each) => (each.children.length > 0 ? { ...each, children: withoutSuppressed(each.children) } : each));
}

/** The tree of components as the rows of the Assembly Navigator, depth first. */
export function navigatorRows(components: readonly AssemblyComponent[], depth = 0): NavigatorRow[] {
  return components.flatMap((component) => [{ component, depth }, ...navigatorRows(component.children, depth + 1)]);
}

/** The component a displayed assembly models in, or null while the assembly itself is the work part. */
export function activeWorkPart(assembly: { workPart?: { occurrence: readonly number[]; doc: number; matrix: readonly number[] } } | null): { occurrence: number[]; doc: number; matrix: number[] } | null {
  const work = assembly?.workPart;
  return work && work.occurrence.length > 0 ? { occurrence: [...work.occurrence], doc: work.doc, matrix: [...work.matrix] } : null;
}

/** The assembly commands background popup offers: Work on Displayed Assembly while a component is the work part. */
export function backgroundAssemblyCommands(assembly: Parameters<typeof activeWorkPart>[0]): "workOnDisplayedAssembly"[] {
  return activeWorkPart(assembly) ? ["workOnDisplayedAssembly"] : [];
}

/** A mesh of a part moved where `matrix` (column-major, as `AssemblyOccurrence`) places the part. */
export function placedMesh(mesh: Mesh, matrix: readonly number[]): Mesh {
  const m = matrix;
  const transform = (values: Float32Array, translate: boolean): Float32Array => {
    const out = new Float32Array(values.length);
    for (let i = 0; i + 2 < values.length; i += 3) {
      const [x, y, z] = [values[i]!, values[i + 1]!, values[i + 2]!];
      const w = translate ? 1 : 0;
      out[i] = m[0]! * x + m[4]! * y + m[8]! * z + m[12]! * w;
      out[i + 1] = m[1]! * x + m[5]! * y + m[9]! * z + m[13]! * w;
      out[i + 2] = m[2]! * x + m[6]! * y + m[10]! * z + m[14]! * w;
    }
    return out;
  };
  return { ...mesh, positions: transform(mesh.positions, true), normals: transform(mesh.normals, false), edgePositions: transform(mesh.edgePositions, true) };
}

/** A frame of a part placed by `matrix` in the assembly. */
export function placedFrame(frame: Frame, matrix: readonly number[]): Frame {
  return { origin: transformPoint(matrix, frame.origin), x: transformVector(matrix, frame.x), y: transformVector(matrix, frame.y), normal: transformVector(matrix, frame.normal) };
}

/** A point of the assembly in the coordinates of the part that `matrix` places, the matrix being a rigid motion. */
export function unplacedPoint(point: Vec3, matrix: readonly number[]): Vec3 {
  const m = matrix;
  const d: Vec3 = [point[0] - m[12]!, point[1] - m[13]!, point[2] - m[14]!];
  return [m[0]! * d[0] + m[1]! * d[1] + m[2]! * d[2], m[4]! * d[0] + m[5]! * d[1] + m[6]! * d[2], m[8]! * d[0] + m[9]! * d[1] + m[10]! * d[2]];
}

/** The points, curves and datums of a part, as the engine gives them in the part, placed by `matrix`. */
export function placedWireframe<T extends Wireframe & { positions?: Float32Array }>(wire: T, matrix: readonly number[]): T {
  const p = (v: Vec3) => transformPoint(matrix, v);
  const d = (v: Vec3) => transformVector(matrix, v);
  const positions = wire.positions ? new Float32Array(wire.positions.length) : undefined;
  if (positions && wire.positions) {
    for (let i = 0; i + 2 < positions.length; i += 3) {
      const at = p([wire.positions[i]!, wire.positions[i + 1]!, wire.positions[i + 2]!]);
      positions.set(at, i);
    }
  }
  return {
    ...wire,
    ...(positions ? { positions } : {}),
    points: wire.points.map((point) => ({ ...point, at: p(point.at) })),
    curves: wire.curves.map((curve) => ({
      ...curve,
      ...(curve.frame ? { frame: placedFrame(curve.frame, matrix) } : {}),
      edges: curve.edges.map((edge) => ({ ...edge, start: p(edge.start), end: p(edge.end), ...(edge.center ? { center: p(edge.center) } : {}), ...(edge.axis ? { axis: d(edge.axis) } : {}) })),
      vertices: curve.vertices.map((vertex) => ({ ...vertex, at: p(vertex.at) })),
    })),
    planes: wire.planes.map((plane) => ({ ...plane, frame: placedFrame(plane.frame, matrix) })),
    axes: wire.axes.map((axis) => ({ ...axis, point: p(axis.point), direction: d(axis.direction) })),
    systems: wire.systems.map((system) => ({ ...system, origin: p(system.origin), x: d(system.x), y: d(system.y), z: d(system.z) })),
    wcs: placedFrame(wire.wcs, matrix),
  };
}

/** The features of a part with the frames they report (`info.frame`) placed by `matrix`, for drawing in the assembly. */
export function placedFeatures<T extends { info: unknown }>(features: readonly T[], matrix: readonly number[]): T[] {
  return features.map((feature) => {
    const frame = (feature.info as { frame?: Frame } | null)?.frame;
    return frame ? { ...feature, info: { ...(feature.info as object), frame: placedFrame(frame, matrix) } } : feature;
  });
}

/**
 * The occurrences of `doc` given the counts of a solid of that part other than the engine's (the part
 * rolled back for an edit), every id range after them shifted so that the ranges stay apart. An
 * occurrence narrowed to some bodies keeps its counts: they are not those of the whole part.
 */
export function withPartCounts(occurrences: readonly AssemblyOccurrence[], doc: number, counts: { faces: number; edges: number; vertices: number }): AssemblyOccurrence[] {
  const kinds = [
    ["faceBase", "faceCount", counts.faces],
    ["edgeBase", "edgeCount", counts.edges],
    ["vertexBase", "vertexCount", counts.vertices],
  ] as const;
  const changed = occurrences.map((occurrence) => occurrence.doc === doc && occurrence.bodies === undefined);
  return occurrences.map((occurrence, index) => {
    const next = { ...occurrence };
    for (const [base, count, wanted] of kinds) {
      let shift = 0;
      occurrences.forEach((other, k) => {
        if (changed[k] && other[base] < occurrence[base]) shift += wanted - other[count];
      });
      next[base] = occurrence[base] + shift;
      if (changed[index]) next[count] = wanted;
    }
    return next;
  });
}

/** What `linkCopies` reads of a feature of a part. */
export interface LinkFeature {
  id: number;
  type: string;
  suppressed: boolean;
  params: unknown;
  info: unknown;
}

/**
 * The bodies of `occurrence` (indices in its part's bodies) that a position dependent interpart link made
 * in the displayed assembly copies from another component that is shown: the copy lies on its source,
 * and drawn it would take the picks meant for the source (a face of the plate that an extrusion of the
 * pin stops on comes back as a face of the pin). Left out of the assembly's drawing, as the source is
 * there to be seen and picked; a pick on the source links the same geometry again, which the engine
 * reuses.
 */
export function linkCopies(occurrence: AssemblyOccurrence, occurrences: readonly AssemblyOccurrence[], features: readonly LinkFeature[], bodies: readonly { feature: number }[]): number[] {
  const root = occurrences.find((each) => each.path.length === 0)?.part;
  const same = (a: unknown, b: readonly number[]) => Array.isArray(a) && a.length === b.length && a.every((id, index) => id === b[index]);
  const copying = new Set<number>();
  for (const feature of features) {
    if (feature.type !== "waveLink" || feature.suppressed) continue;
    const params = (feature.params ?? {}) as { positionIndependent?: boolean; fixed?: boolean; associative?: boolean };
    const link = (feature.info as { link?: { state?: string; source?: { assembly?: string; from?: unknown; to?: unknown } } } | null)?.link;
    if (params.positionIndependent || params.fixed || params.associative === false || link?.state !== "upToDate") continue;
    const source = link.source;
    if (!source || root === undefined || source.assembly !== root || !same(source.to, occurrence.path)) continue;
    const from = occurrences.find((each) => same(source.from, each.path));
    if (from?.visible) copying.add(feature.id);
  }
  return bodies.flatMap((body, index) => (copying.has(body.feature) ? [index] : []));
}

/** The occurrence narrowed to the bodies it shows, those of `left` taken out. */
export function withoutBodies(occurrence: AssemblyOccurrence, count: number, left: readonly number[]): AssemblyOccurrence {
  if (left.length === 0) return occurrence;
  const shown = occurrence.bodies ?? Array.from({ length: count }, (_, index) => index);
  return { ...occurrence, bodies: shown.filter((index) => !left.includes(index)) };
}

/** Where a face, an edge or a vertex picked by its id in the assembly lies: its occurrence and its id inside the part. */
export function locateEntity(occurrences: readonly AssemblyOccurrence[], kind: "face" | "edge" | "vertex", id: number): { path: number[]; doc: number; local: number; matrix: number[] } | null {
  for (const occurrence of occurrences) {
    const [base, count] = kind === "face" ? [occurrence.faceBase, occurrence.faceCount] : kind === "edge" ? [occurrence.edgeBase, occurrence.edgeCount] : [occurrence.vertexBase, occurrence.vertexCount];
    if (id > base && id - base <= count) return { path: [...occurrence.path], doc: occurrence.doc, local: id - base, matrix: occurrence.matrix };
  }
  return null;
}

/** An occurrence lies in the work part when its path goes through the work part's; everything lies in the assembly. */
export const insideWorkPart = (path: readonly number[], work: readonly number[] | null): boolean => !work || work.every((id, index) => path[index] === id);

export function componentAt(components: readonly AssemblyComponent[], path: readonly number[]): AssemblyComponent | undefined {
  for (const component of components) {
    if (component.path.length === path.length && component.path.every((id, index) => path[index] === id)) return component;
    const below = componentAt(component.children, path);
    if (below) return below;
  }
  return undefined;
}

/** What title bar says of a work part in context: the work part in the displayed assembly. */
export const workPartTitle = (assembly: string, work: string | null): string => (work ? `${work} in ${assembly}` : assembly);

export function findComponent(components: readonly AssemblyComponent[], id: number): AssemblyComponent | undefined {
  return components.find((each) => each.id === id);
}

/**
 * The part names of a session, read from what `session.save` gives, the displayed part left out.
 * A part with no name of its own, no feature and no component is a document File > New left
 * behind: such a document holds nothing to place, so it is not listed.
 */
export function loadedParts(documents: readonly { doc: number; content: string }[], displayed: number | null, labels: ReadonlyMap<number, string>): { doc: number; name: string; named: boolean }[] {
  return documents.flatMap(({ doc, content }) => {
    if (doc === displayed) return [];
    let file: { name?: unknown; features?: unknown; components?: unknown; assembly?: { components?: unknown }; drawing?: unknown } = {};
    try {
      file = JSON.parse(content) as typeof file;
    } catch {
      // A content that is not JSON still names an open part.
      file = { features: [content] };
    }
    // A drawing shows a part; Add Component never offers one.
    if (file.drawing !== undefined && file.drawing !== null) return [];
    const name = String(file.name ?? "");
    const held = (list: unknown) => Array.isArray(list) && list.length > 0;
    // A new part starts with the Datum Coordinate System of its template: that alone leaves it empty.
    const modelled = Array.isArray(file.features) && file.features.some((feature: unknown) => (feature as { type?: unknown } | null)?.type !== "datumCsys");
    if (!name && !modelled && !held(file.components) && !held(file.assembly?.components)) return [];
    return [{ doc, name: name || labels.get(doc) || `Untitled part ${doc}`, named: name !== "" }];
  });
}

/** The motion the Move Component dialog describes, or why it cannot be made. */
export function motionOf(dialog: MoveComponentDialog, origin: Vec3): ComponentMotion | string {
  if (dialog.motion === "distance") {
    const distance = Number(dialog.distance);
    if (dialog.distance.trim() === "" || !Number.isFinite(distance)) return "Type a distance";
    return { type: "distance", vector: dialog.vectorRef ? refOf(dialog.vectorRef) : axisVector(dialog.vector), distance };
  }
  if (dialog.motion === "angle") {
    const angle = Number(dialog.angle);
    if (dialog.angle.trim() === "" || !Number.isFinite(angle)) return "Type an angle";
    // A vector picked on a cylinder or an edge, with no axis point, is the axis itself.
    if (dialog.vectorRef && !dialog.axisPoint) return { type: "angle", axis: refOf(dialog.vectorRef), angle };
    return { type: "angle", axis: { point: dialog.axisPoint ? motionPointOf(dialog.axisPoint) : origin, direction: dialog.vectorRef ? refOf(dialog.vectorRef) : axisVector(dialog.vector) }, angle };
  }
  if (dialog.motion === "pointToPoint") {
    if (!dialog.from) return "Specify the From Point";
    if (!dialog.to) return "Specify the To Point";
    return { type: "pointToPoint", from: motionPointOf(dialog.from), to: motionPointOf(dialog.to) };
  }
  if (dialog.motion === "delta") {
    const values = (dialog.delta ?? ["0", "0", "0"]).map((text) => (text.trim() === "" ? 0 : Number(text)));
    if (!values.every(Number.isFinite)) return "Type a number in XC, YC and ZC";
    return { type: "delta", delta: values as Vec3, relativeTo: dialog.deltaReference ?? "absolute" };
  }
  const vector = dialog.vectorRef ? refOf(dialog.vectorRef) : axisVector(dialog.vector);
  if (dialog.motion === "threePoints") {
    if (!dialog.axisPoint) return "Specify the Pivot Point";
    if (!dialog.from) return "Specify the Start Point";
    if (!dialog.to) return "Specify the End Point";
    return { type: "threePoints", vector, pivot: motionPointOf(dialog.axisPoint), start: motionPointOf(dialog.from), end: motionPointOf(dialog.to) };
  }
  if (dialog.motion === "alignAxis") {
    const to = dialog.toVectorRef ? refOf(dialog.toVectorRef) : axisVector(dialog.toVector ?? "+X");
    return { type: "alignAxis", from: vector, to, pivot: dialog.axisPoint ? motionPointOf(dialog.axisPoint) : origin };
  }
  if (dialog.motion === "csysToCsys") {
    const first = dialog.components[0];
    if (!dialog.toCsys) return "Specify the To CSYS";
    const from = dialog.fromCsys?.ref ?? (first === undefined ? null : { occurrence: [first] });
    if (!from) return "Select the components to move";
    return { type: "csysToCsys", from, to: dialog.toCsys.ref };
  }
  return "Drag a handle of the component";
}

/** Copy and Collision Detection as the engine takes them, or why they cannot be read. */
export function moveOptionsOf(dialog: MoveComponentDialog): { copies?: number; collision?: CollisionAction } | string {
  if (dialog.copyMode === "copy") {
    const copies = Number(dialog.copies ?? "1");
    if (!Number.isInteger(copies) || copies < 1 || copies > 1000) return "Number of Copies is a whole number from 1 to 1000";
    return { copies };
  }
  return dialog.collision && dialog.collision !== "none" ? { collision: dialog.collision } : {};
}

/** The step after one of Move Component has taken an object. */
export function nextMoveStep(dialog: MoveComponentDialog): MoveComponentDialog["step"] {
  const { step, motion } = dialog;
  if (step === "vector") return motion === "angle" || motion === "threePoints" || motion === "alignAxis" ? "axisPoint" : step;
  if (step === "axisPoint") return motion === "threePoints" ? "from" : motion === "alignAxis" ? "toVector" : step;
  if (step === "from") return "to";
  return step;
}

export const originOf = (matrix: readonly number[]): Vec3 => [matrix[12]!, matrix[13]!, matrix[14]!];
export const axisOf = (matrix: readonly number[], index: number): Vec3 => [matrix[4 * index]!, matrix[4 * index + 1]!, matrix[4 * index + 2]!];

function rotate(v: Vec3, axis: Vec3, degrees: number): Vec3 {
  const t = (degrees * Math.PI) / 180;
  const [c, s] = [Math.cos(t), Math.sin(t)];
  const d = v[0] * axis[0] + v[1] * axis[1] + v[2] * axis[2];
  const cross: Vec3 = [axis[1] * v[2] - axis[2] * v[1], axis[2] * v[0] - axis[0] * v[2], axis[0] * v[1] - axis[1] * v[0]];
  return [0, 1, 2].map((k) => v[k]! * c + cross[k]! * s + axis[k]! * d * (1 - c)) as Vec3;
}

/** The first handle of Move Component's Dynamic motion; three arrows along the axes of the component, then three angular handles about them. */
export const DYNAMIC_HANDLE = 51;

/** The handles of Dynamic at a component: arrows along its axes and a ball on an arc about each. */
export function dynamicHandles(matrix: readonly number[], reach: number): DirectionArrow[] {
  const origin = originOf(matrix);
  const arrows = [0, 1, 2].map((k): DirectionArrow => ({ id: DYNAMIC_HANDLE + k, origin, direction: axisOf(matrix, k), length: reach }));
  const balls = [0, 1, 2].map((k): DirectionArrow => {
    const next = axisOf(matrix, (k + 1) % 3);
    return { id: DYNAMIC_HANDLE + 3 + k, origin, direction: axisOf(matrix, k), length: 45, radial: [next[0] * reach * 0.8, next[1] * reach * 0.8, next[2] * reach * 0.8] };
  });
  return [...arrows, ...balls];
}

/** Where a handle of Dynamic puts the component: along an axis by a length, or about it by degrees. */
export function draggedMatrix(matrix: readonly number[], handle: number, amount: number): number[] {
  const index = handle - DYNAMIC_HANDLE;
  const result = [...matrix];
  if (index >= 0 && index < 3) {
    const axis = axisOf(matrix, index);
    for (let k = 0; k < 3; k++) result[12 + k] = matrix[12 + k]! + axis[k]! * amount;
  } else if (index >= 3 && index < 6) {
    const axis = axisOf(matrix, index - 3);
    for (let column = 0; column < 3; column++) {
      const turned = rotate(axisOf(matrix, column), axis, amount);
      for (let k = 0; k < 3; k++) result[4 * column + k] = turned[k]!;
    }
  }
  return result;
}

/** A placement of the protocol from a matrix, column by column. */
export const placementOf = (matrix: readonly number[]) => ({ origin: originOf(matrix), x: axisOf(matrix, 0), y: axisOf(matrix, 1), z: axisOf(matrix, 2) });

export const CONSTRAINT_TYPES: [AssemblyConstraintType, string][] = [
  ["touchAlign", "Touch Align"],
  ["concentric", "Concentric"],
  ["distance", "Distance"],
  ["fix", "Fix"],
  ["parallel", "Parallel"],
  ["perpendicular", "Perpendicular"],
  ["alignLock", "Align/Lock"],
  ["fit", "Fit"],
  ["bond", "Bond"],
  ["center", "Center"],
  ["angle", "Angle"],
];

export const ORIENTATIONS: [TouchAlignOrientation, string][] = [["preferTouch", "Prefer Touch"], ["touch", "Touch"], ["align", "Align"], ["inferCenterAxis", "Infer Center/Axis"]];
export const CENTER_SUBTYPES: [CenterSubtype, string][] = [["1to2", "1 to 2"], ["2to1", "2 to 1"], ["2to2", "2 to 2"]];
export const ANGLE_SUBTYPES: ["3d" | "orient", string][] = [["3d", "3D Angle"], ["orient", "Orient Angle"]];

/** Fix holds one component, Bond two or more; every other type takes geometry. */
export const takesComponents = (type: AssemblyConstraintType): boolean => type === "fix" || type === "bond";
export const objectCount = (type: AssemblyConstraintType): 1 | 2 => (type === "fix" ? 1 : 2);
export const takesValue = (type: AssemblyConstraintType): boolean => type === "distance" || type === "angle";

const isOrient = (dialog: Pick<ConstraintsDialog, "type" | "angleType">): boolean => dialog.type === "angle" && dialog.angleType === "orient";

/** The objects a constraint of the dialog takes, in the order they are picked. */
export function constraintSteps(dialog: Pick<ConstraintsDialog, "type" | "subtype" | "angleType">): ConstraintStep[] {
  if (dialog.type === "fix") return ["first"];
  if (dialog.type === "center") {
    const subtype = dialog.subtype ?? "1to2";
    return subtype === "1to2" ? ["first", "second", "second2"] : subtype === "2to1" ? ["first", "first2", "second"] : ["first", "first2", "second", "second2"];
  }
  if (isOrient(dialog)) return ["axis", "first", "second"];
  return ["first", "second"];
}

/** What each type asks the user to pick, in words. */
export function objectPrompt(type: AssemblyConstraintType, step: ConstraintStep, subtype?: CenterSubtype): string {
  if (type === "fix") return "Select Component";
  if (type === "bond") return step === "first" ? "Select First Component" : "Select Second Component";
  if (type === "concentric") return step === "first" ? "Select First Circular Edge" : "Select Second Circular Edge";
  if (type === "center") {
    const pairFirst = subtype === "2to1" || subtype === "2to2";
    if (step === "first") return pairFirst ? "Select First Object to Center" : "Select Object to Center";
    if (step === "first2") return "Select Second Object to Center";
    if (step === "second") return subtype === "2to1" ? "Select Center Object" : "Select First Object";
    return "Select Second Object";
  }
  if (step === "axis") return "Select Orient Axis";
  return step === "first" ? "Select First Object" : "Select Second Object";
}

/** What the dialog makes: the fields of every constraint, and those of a Center and an Orient Angle. */
export type DialogConstraintInput = AssemblyConstraintInput & Pick<AssemblyConstraintInputNow, "subtype" | "a2" | "b2" | "axis">;

/** The constraint the dialog describes, or why it cannot be made yet. */
export function constraintInputOf(dialog: ConstraintsDialog): DialogConstraintInput | string {
  const steps = constraintSteps(dialog);
  for (const step of steps) if (!dialog[step]) return objectPrompt(dialog.type, step, dialog.subtype);
  const input: DialogConstraintInput = { type: dialog.type, a: dialog.first!.ref, ...(dialog.type !== "fix" && dialog.second ? { b: dialog.second.ref } : {}) };
  if (dialog.type === "touchAlign") input.orientation = dialog.orientation;
  if (dialog.type === "center") {
    input.subtype = dialog.subtype ?? "1to2";
    if (dialog.first2 && steps.includes("first2")) input.a2 = dialog.first2.ref;
    if (dialog.second2 && steps.includes("second2")) input.b2 = dialog.second2.ref;
  }
  if (isOrient(dialog) && dialog.axis) Object.assign(input, { subtype: "orient", axis: dialog.axis.ref });
  if (takesValue(dialog.type)) {
    const text = dialog.value.trim();
    if (text === "") return dialog.type === "angle" ? "Type an angle" : "Type a distance";
    input.value = Number.isFinite(Number(text)) ? Number(text) : text;
  }
  return input;
}

/** Bond of more than two: the further components, each bonded to the first. */
export function furtherBonds(dialog: ConstraintsDialog): DialogConstraintInput[] {
  const first = dialog.first;
  if (dialog.type !== "bond" || !first) return [];
  return (dialog.more ?? []).map((object): DialogConstraintInput => ({ type: "bond", a: first.ref, b: object.ref }));
}

const TYPE_NAMES = Object.fromEntries(CONSTRAINT_TYPES) as Record<AssemblyConstraintType, string>;

/** The name Monge3D gives the node of a constraint: its type, Touch or Align for a Touch Align, then its components. */
export function constraintTitle(constraint: AssemblyConstraint, name: (path: readonly number[]) => string): string {
  let type = TYPE_NAMES[constraint.type] ?? constraint.type;
  if (constraint.type === "touchAlign") {
    const orientation = constraint.orientation ?? "preferTouch";
    type = orientation === "touch" || (orientation === "preferTouch" && constraint.aligned !== true) ? "Touch" : "Align";
  }
  const owners = [constraint.a, constraint.b].flatMap((ref) => (ref ? [name(ref.occurrence ?? [])] : []));
  const value = takesValue(constraint.type) && constraint.value !== undefined ? ` = ${constraint.value}${constraint.type === "angle" ? "°" : ""}` : "";
  return `${constraint.name || type} (${owners.join(", ")})${value}`;
}

const STATUS_LABELS: Record<string, string> = { solved: "Solved", redundant: "Redundant", conflicting: "Conflicting", notConverged: "Not converged", lost: "Lost", inactive: "Inactive", suppressed: "Suppressed" };
export const constraintStatusLabel = (status: string): string => STATUS_LABELS[status] ?? status;
/** The statuses Constraint Navigator files under Error. */
export const constraintInError = (status: string): boolean => status === "conflicting" || status === "notConverged" || status === "lost";

/** A datum plane or axis the dialogs list: a feature of a component's part, or of the assembly itself. */
export interface ReferenceChoice {
  kind: "plane" | "axis";
  label: string;
  ref: AssemblyRef;
}

/** The datums of a part as the dialogs list them: datum planes and axes, and the three planes and axes of each coordinate system. */
export function datumChoices<F extends { id: number; type: string; suppressed?: boolean }>(features: readonly F[], owner: { occurrence: number[]; label: string } | null, name: (feature: F) => string, withAbsolute = true): ReferenceChoice[] {
  const wrap = (ref: AnyMeasureRef): AssemblyRef => (owner ? { occurrence: owner.occurrence, ref } : ref);
  const suffix = owner ? ` of ${owner.label}` : "";
  // Every part has the absolute Datum Coordinate System, which is no feature of it.
  const absolute = !withAbsolute ? [] : [
    ...(["XY", "XZ", "YZ"] as const).map((name): ReferenceChoice => ({ kind: "plane", label: `${name} Plane of DCS (0)${suffix}`, ref: wrap({ type: "datum", name }) })),
    ...(["X", "Y", "Z"] as const).map((name): ReferenceChoice => ({ kind: "axis", label: `${name} Axis of DCS (0)${suffix}`, ref: wrap({ type: "datum", name }) })),
  ];
  return [...absolute, ...features.flatMap((feature): ReferenceChoice[] => {
    if (feature.suppressed) return [];
    if (feature.type === "datumPlane") return [{ kind: "plane", label: `${name(feature)}${suffix}`, ref: wrap({ type: "feature", id: feature.id }) }];
    if (feature.type === "datumAxis") return [{ kind: "axis", label: `${name(feature)}${suffix}`, ref: wrap({ type: "feature", id: feature.id }) }];
    if (feature.type !== "datumCsys") return [];
    const planes = (["XY", "XZ", "YZ"] as const).map((plane): ReferenceChoice => ({ kind: "plane", label: `${plane} Plane of ${name(feature)}${suffix}`, ref: wrap({ type: "feature", id: feature.id, plane }) }));
    const axes = (["X", "Y", "Z"] as const).map((axis): ReferenceChoice => ({ kind: "axis", label: `${axis} Axis of ${name(feature)}${suffix}`, ref: wrap({ type: "feature", id: feature.id, axis }) }));
    return [...planes, ...axes];
  })];
}

type FaceEdgeMesh = Pick<Mesh, "faceRanges" | "edgeRanges" | "positions" | "indices" | "edgePositions">;

/**
 * A closed edge bounding a face, by its id in the part: the circular edge Concentric wants,
 * inferred from a cylindrical or conical face. An edge bounds the face when every point of its
 * polyline is a vertex of the face's triangles, which the tessellation shares between them.
 */
export function closedEdgeOfFace(mesh: FaceEdgeMesh, face: number, near?: Vec3): number | null {
  const key = (x: number, y: number, z: number) => `${Math.round(x * 1e4)},${Math.round(y * 1e4)},${Math.round(z * 1e4)}`;
  let points: Set<string> | null = null;
  for (let k = 0; k < mesh.faceRanges.length; k += 3) {
    if (mesh.faceRanges[k] !== face) continue;
    points ??= new Set();
    const [first, count] = [mesh.faceRanges[k + 1]!, mesh.faceRanges[k + 2]!];
    for (let i = first; i < first + count; i++) {
      const v = mesh.indices[i]! * 3;
      points.add(key(mesh.positions[v]!, mesh.positions[v + 1]!, mesh.positions[v + 2]!));
    }
  }
  if (!points) return null;
  const at = (i: number): [number, number, number] => [mesh.edgePositions[3 * i]!, mesh.edgePositions[3 * i + 1]!, mesh.edgePositions[3 * i + 2]!];
  let best: number | null = null;
  let bestDistance = Infinity;
  for (let k = 0; k < mesh.edgeRanges.length; k += 3) {
    const [id, first, count] = [mesh.edgeRanges[k]!, mesh.edgeRanges[k + 1]!, mesh.edgeRanges[k + 2]!];
    if (count < 3 || key(...at(first)) !== key(...at(first + count - 1))) continue;
    let inside = true;
    for (let i = first; i < first + count && inside; i++) inside = points.has(key(...at(i)));
    if (!inside) continue;
    if (!near) return id;
    let distance = Infinity;
    for (let i = first; i < first + count; i++) {
      const [x, y, z] = at(i);
      distance = Math.min(distance, (x - near[0]) ** 2 + (y - near[1]) ** 2 + (z - near[2]) ** 2);
    }
    if (distance < bestDistance) [best, bestDistance] = [id, distance];
  }
  return best;
}

/** The constraint dialog with an object in its active step, the next step made active. */
export function withObject(dialog: ConstraintsDialog, object: ConstraintObject): ConstraintsDialog {
  const step = dialog.step;
  if (dialog.type === "bond" && step === "second" && dialog.second) {
    const taken = [dialog.first, dialog.second, ...(dialog.more ?? [])].some((held) => held && JSON.stringify(held.ref) === JSON.stringify(object.ref));
    return taken ? { ...dialog, error: "This component is in the Bond already" } : { ...dialog, more: [...(dialog.more ?? []), object], error: "" };
  }
  const steps = constraintSteps(dialog);
  const after = steps.slice(steps.indexOf(step) + 1).find((each) => !dialog[each]);
  return { ...dialog, [step]: object, step: after ?? step, error: "" };
}

/**
 * The dialog once a component is designated, in the graphics window or the Assembly Navigator:
 * the active step gets it when it takes a whole component. A string says why it is refused; null
 * means the active step does not take a component.
 */
export function withComponent(dialog: AssemblyDialog, id: number, label: (id: number) => string): AssemblyDialog | string | null {
  if (dialog.kind === "moveComponent") {
    if (dialog.step !== "components") return null;
    const components = dialog.components.includes(id) ? dialog.components.filter((each) => each !== id) : [...dialog.components, id];
    return { ...dialog, components, dragged: null, handle: null, error: "" };
  }
  if (dialog.kind === "interference") {
    const other = dialog.step === "first" ? dialog.second : dialog.first;
    if (id === other) return "Select another component: a component does not interfere with itself";
    return { ...dialog, [dialog.step]: id, step: dialog.step === "first" && dialog.second === null ? "second" : dialog.step, result: null, error: "" };
  }
  if (dialog.kind === "replaceComponent") {
    if (dialog.step !== "components") return null;
    const components = dialog.components.includes(id) ? dialog.components.filter((each) => each !== id) : [...dialog.components, id];
    return { ...dialog, components, error: "" };
  }
  if (dialog.kind === "clearance") {
    if (dialog.objects !== "selected") return null;
    const components = dialog.components.includes(id) ? dialog.components.filter((each) => each !== id) : [...dialog.components, id];
    return { ...dialog, components, result: null, row: null, error: "" };
  }
  if (dialog.kind === "showHideConstraints") {
    const components = dialog.components.includes(id) ? dialog.components.filter((each) => each !== id) : [...dialog.components, id];
    return { ...dialog, components, error: "" };
  }
  if (dialog.kind === "makeUnique") {
    const components = dialog.components.includes(id) ? dialog.components.filter((each) => each !== id) : [...dialog.components, id];
    return { ...dialog, components, error: "" };
  }
  if (dialog.kind === "componentPattern") {
    if (dialog.step !== "component") return null;
    // Another seed takes what `defaultCarry` gives it.
    const next: ComponentPatternDialog = { ...dialog, seed: id, step: dialog.layout === "linear" ? "direction1" : dialog.layout === "circular" ? "axis" : "component", error: "" };
    delete next.of;
    return next;
  }
  if (dialog.kind === "mirrorAssembly") {
    if (dialog.step !== "components") return null;
    const components = dialog.components.includes(id) ? dialog.components.filter((each) => each !== id) : [...dialog.components, id];
    return { ...dialog, components, error: "" };
  }
  if (dialog.kind === "constraints" && takesComponents(dialog.type)) return withObject(dialog, { ref: { occurrence: [id] }, label: `Component ${label(id)}` });
  return null;
}

/** The dialog once a click in the background has emptied its active step; null when that step holds nothing. */
export function withoutActive(dialog: AssemblyDialog): AssemblyDialog | null {
  if (dialog.kind === "moveComponent") return dialog.step === "components" && dialog.components.length > 0 ? { ...dialog, components: [], dragged: null, handle: null, error: "" } : null;
  if (dialog.kind === "interference") return dialog[dialog.step] === null ? null : { ...dialog, [dialog.step]: null, result: null, error: "" };
  if (dialog.kind === "replaceComponent") return dialog.step === "components" && dialog.components.length > 0 ? { ...dialog, components: [], error: "" } : null;
  if (dialog.kind === "makeUnique") return dialog.components.length > 0 ? { ...dialog, components: [], error: "" } : null;
  if (dialog.kind === "showHideConstraints") return dialog.components.length > 0 ? { ...dialog, components: [], error: "" } : null;
  if (dialog.kind === "clearance") return dialog.objects === "selected" && dialog.components.length > 0 ? { ...dialog, components: [], result: null, row: null, error: "" } : null;
  if (dialog.kind === "mirrorAssembly") {
    if (dialog.step === "plane") return dialog.plane === null ? null : { ...dialog, plane: null, error: "" };
    return dialog.components.length > 0 ? { ...dialog, components: [], error: "" } : null;
  }
  if (dialog.kind === "constraints") {
    if (dialog.type === "bond" && dialog.step === "second" && (dialog.more ?? []).length > 0) return { ...dialog, more: [], error: "" };
    return dialog[dialog.step] ? { ...dialog, [dialog.step]: null, error: "" } : null;
  }
  if (dialog.kind === "componentPattern") {
    if (dialog.step === "component") return dialog.seed === null ? null : { ...dialog, seed: null, error: "" };
    const held = dialog[dialog.step];
    return held.ref === null ? null : { ...dialog, [dialog.step]: { ...held, ref: null }, error: "" };
  }
  return null;
}

/** The dialog that redefines a stored constraint, its objects kept until others are picked. */
export function editDialogOf(constraint: AssemblyConstraint, name: (path: readonly number[]) => string): ConstraintsDialog {
  const object = (ref: AssemblyConstraint["a"] | undefined): ConstraintObject | null => (ref ? { ref, label: storedObjectLabel(ref, name(ref.occurrence ?? [])) } : null);
  return {
    kind: "constraints",
    type: constraint.type,
    orientation: constraint.orientation ?? "preferTouch",
    value: constraint.value === undefined ? "" : String(constraint.value),
    first: object(constraint.a),
    second: object(constraint.b),
    first2: object(constraint.a2 as AssemblyConstraint["a"] | undefined),
    second2: object(constraint.b2 as AssemblyConstraint["a"] | undefined),
    axis: object(constraint.axis as AssemblyConstraint["a"] | undefined),
    ...(constraint.type === "center" ? { subtype: (constraint.subtype as CenterSubtype | undefined) ?? "1to2" } : {}),
    ...(constraint.type === "angle" ? { angleType: constraint.subtype === "orient" ? ("orient" as const) : ("3d" as const) } : {}),
    step: constraint.type === "angle" && constraint.subtype === "orient" ? "axis" : "first",
    editing: constraint.id,
    last: null,
    error: "",
  };
}

/** How an object of a stored constraint is named in the dialog that redefines it: what it is, and whose. */
export function storedObjectLabel(ref: AssemblyRef, owner: string): string {
  if (!("occurrence" in ref) || ref.ref === undefined) return `Component ${owner}`;
  const inner = ref.ref as { type: string; name?: string; id?: number; plane?: string; axis?: string };
  const kind =
    inner.type === "face" ? "Face"
    : inner.type === "edge" ? "Edge"
    : inner.type === "vertex" ? "Vertex"
    : inner.type === "point" ? "Point"
    : inner.type === "datum" ? `${inner.name ?? ""} ${(inner.name ?? "").length === 2 ? "Plane" : "Axis"} of DCS (0)`
    : inner.type === "feature" && inner.plane ? `${inner.plane} Plane of DCS (${inner.id})`
    : inner.type === "feature" && inner.axis ? `${inner.axis} Axis of DCS (${inner.id})`
    : inner.type === "feature" ? `Datum (${inner.id})`
    : "Object";
  return `${kind} of ${owner}`;
}

/** A reference as text whatever the order of its keys, to compare one the engine returns with one the interface built. */
export const canonicalRef = (ref: unknown): string => JSON.stringify(ref, (_, value: unknown) => (value && typeof value === "object" && !Array.isArray(value) ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1))) : value));

/**
 * What the objects of a stored constraint are in the graphics window: faces, edges and vertices by
 * their ids in the assembly, datums of components by the ids they are drawn with, and the whole
 * components it holds.
 */
export function constraintObjectPicks(
  constraint: Pick<AssemblyConstraint, "a" | "b">,
  occurrences: readonly AssemblyOccurrence[],
  namesOf: (doc: number) => { faces: string[]; edges: string[]; vertices: string[] } | undefined,
  datums: ReadonlyMap<number, ComponentDatum>,
): { picks: { kind: "face" | "edge" | "vertex" | "datum" | "axis"; id: number }[]; components: number[] } {
  const picks: { kind: "face" | "edge" | "vertex" | "datum" | "axis"; id: number }[] = [];
  const components: number[] = [];
  for (const object of [constraint.a, constraint.b]) {
    if (!object) continue;
    const path = object.occurrence ?? [];
    const occurrence = occurrences.find((each) => each.path.length === path.length && each.path.every((id, k) => id === path[k]));
    if (!occurrence) continue;
    const inner = object.ref as { type: string; id?: number; name?: string } | undefined;
    if (!inner) {
      if (path[0] !== undefined) components.push(path[0]);
      continue;
    }
    if (inner.type === "face" || inner.type === "edge" || inner.type === "vertex") {
      const kind = inner.type;
      const list = namesOf(occurrence.doc)?.[kind === "face" ? "faces" : kind === "edge" ? "edges" : "vertices"];
      const local = inner.id ?? (inner.name !== undefined && list ? list.indexOf(inner.name) + 1 : 0);
      const base = kind === "face" ? occurrence.faceBase : kind === "edge" ? occurrence.edgeBase : occurrence.vertexBase;
      if (local > 0) picks.push({ kind, id: base + local });
      continue;
    }
    const wanted = canonicalRef({ occurrence: path, ref: object.ref });
    for (const [id, datum] of datums) if (canonicalRef(datum.ref) === wanted) picks.push({ kind: datum.kind, id });
  }
  return { picks, components };
}

/** A datum of a component drawn in the graphics window: what a pick of it refers to, and its name. */
export interface ComponentDatum {
  kind: "datum" | "axis";
  component: number;
  ref: AssemblyRef;
  label: string;
  /** An axis or a plane of the absolute system of the work part, which its own features name without a link. */
  own?: true;
}

/** What `componentDatumsOf` needs of a part: its datums as the engine places them in the part, and how its coordinate systems are drawn. */
export interface PartDatums {
  wire: Pick<Wireframe, "planes" | "axes" | "systems">;
  csys: Record<number, CsysDisplay>;
  /** False once the part has deleted DCS (0), which its components then do not draw. */
  absoluteCsys?: boolean;
}

const transformPoint = (m: readonly number[], p: Vec3): Vec3 => [m[0]! * p[0] + m[4]! * p[1] + m[8]! * p[2] + m[12]!, m[1]! * p[0] + m[5]! * p[1] + m[9]! * p[2] + m[13]!, m[2]! * p[0] + m[6]! * p[1] + m[10]! * p[2] + m[14]!];
const transformVector = (m: readonly number[], v: Vec3): Vec3 => [m[0]! * v[0] + m[4]! * v[1] + m[8]! * v[2], m[1]! * v[0] + m[5]! * v[1] + m[9]! * v[2], m[2]! * v[0] + m[6]! * v[1] + m[10]! * v[2]];

/**
 * The datums of the top components, placed by their matrix, with the ids their picks report from
 * `firstId`. A component shown by a reference set that leaves datums out (Model) shows none, its
 * absolute Datum Coordinate System included, as the engine refuses them; the types hidden by Show
 * and Hide ("csys", "datumPlane", "datumAxis") are left out.
 */
export function componentDatumsOf(
  occurrences: readonly AssemblyOccurrence[],
  parts: ReadonlyMap<number, PartDatums>,
  options: { firstId: number; hidden: ReadonlySet<string>; label: (component: number) => string; csys: CsysDisplay; absolute: CsysDisplay; work?: readonly number[] | null; entirePart?: boolean; workHidden?: ReadonlySet<string> },
): { objects: DatumObject[]; systems: DatumSystem[]; table: Map<number, ComponentDatum> } {
  const objects: DatumObject[] = [];
  const systems: DatumSystem[] = [];
  const table = new Map<number, ComponentDatum>();
  let next = options.firstId;
  for (const occurrence of occurrences) {
    const component = occurrence.path[0];
    const part = parts.get(occurrence.doc);
    if (component === undefined || occurrence.path.length !== 1 || !occurrence.visible || !part) continue;
    const isWork = options.work?.length === 1 && options.work[0] === component;
    // With the Assemblies preference Display As Entire Part (on by default) the work part is shown as Entire Part
    // whatever its reference set: its features draw all its datums, so its absolute system goes with them.
    const allowed = occurrence.referenceSet === "entire" || (isWork && options.entirePart !== false) ? null : new Set(occurrence.features ?? []);
    if (allowed !== null && allowed.size === 0) continue;
    const shown = (feature: number) => allowed === null || allowed.has(feature);
    const m = occurrence.matrix;
    const suffix = ` of ${options.label(component)}`;
    // The datums of the work part are drawn with its features; only its absolute system is drawn here, where the component is.
    const add = (kind: "datum" | "axis", ref: AnyMeasureRef, label: string): number => {
      table.set(next, { kind, component, ref: { occurrence: [component], ref }, label: label + suffix, ...(isWork ? { own: true as const } : {}) });
      return next++;
    };
    type Named = { plane?: "XY" | "XZ" | "YZ"; axis?: "X" | "Y" | "Z" };
    const system = (origin: Vec3, axes: [Vec3, Vec3, Vec3], name: string, ref: (named: Named) => AnyMeasureRef, display: CsysDisplay, shownPlanes?: [boolean, boolean, boolean], shownAxes?: [boolean, boolean, boolean]) => {
      const axisIds = (["X", "Y", "Z"] as const).map((axis) => add("axis", ref({ axis }), `${axis} Axis of ${name}`)) as [number, number, number];
      const planeIds = (["XY", "XZ", "YZ"] as const).map((plane) => add("datum", ref({ plane }), `${plane} Plane of ${name}`)) as [number, number, number];
      systems.push({ origin: transformPoint(m, origin), x: transformVector(m, axes[0]), y: transformVector(m, axes[1]), z: transformVector(m, axes[2]), axes: axisIds, planes: planeIds, display, ...(shownPlanes ? { shownPlanes } : {}), ...(shownAxes ? { shownAxes } : {}) });
    };
    // What the Part Navigator hides of the work part's absolute system, while it is the work part.
    const workHidden = isWork ? (options.workHidden ?? new Set<string>()) : new Set<string>();
    if (!options.hidden.has("csys") && allowed === null && !workHidden.has("csys") && part.absoluteCsys !== false) {
      const shownPlanes = isWork && workHidden.size > 0 ? ((["XY", "XZ", "YZ"] as const).map((plane) => !workHidden.has(plane)) as [boolean, boolean, boolean]) : undefined;
      const shownAxes = isWork && workHidden.size > 0 ? ((["X", "Y", "Z"] as const).map((axis) => !workHidden.has(`axis:${axis}`)) as [boolean, boolean, boolean]) : undefined;
      system([0, 0, 0], [[1, 0, 0], [0, 1, 0], [0, 0, 1]], "DCS (0)", (named) => ({ type: "datum", name: (named.plane ?? named.axis)! }) as AnyMeasureRef, part.csys[0] ?? options.absolute, shownPlanes, shownAxes);
    }
    if (isWork) continue;
    if (!options.hidden.has("datumPlane")) {
      for (const plane of part.wire.planes) {
        if (!shown(plane.feature)) continue;
        const { origin, x, y, normal } = plane.frame;
        objects.push({ id: add("datum", { type: "feature", id: plane.feature }, `Datum Plane (${plane.feature})`), kind: "plane", frame: { origin: transformPoint(m, origin), x: transformVector(m, x), y: transformVector(m, y), normal: transformVector(m, normal) }, extent: plane.extent });
      }
    }
    if (!options.hidden.has("datumAxis")) {
      for (const axis of part.wire.axes) {
        if (!shown(axis.feature)) continue;
        objects.push({ id: add("axis", { type: "feature", id: axis.feature }, `Datum Axis (${axis.feature})`), kind: "axis", point: transformPoint(m, axis.point), direction: transformVector(m, axis.direction), extent: axis.extent });
      }
    }
    if (!options.hidden.has("csys")) {
      for (const each of part.wire.systems) {
        // DCS (0) of a component is drawn above as the absolute system of its part.
        if (each.feature === 0 || !shown(each.feature)) continue;
        system(each.origin, [each.x, each.y, each.z], `DCS (${each.feature})`, (named) => ({ type: "feature", id: each.feature, ...named }) as AnyMeasureRef, part.csys[each.feature] ?? options.csys);
      }
    }
  }
  return { objects, systems, table };
}

/**
 * The order of the steps of undo made while a component is the work part, by the document each
 * went to: the engine keeps one history per part, the user expects one for the session.
 */
export class UndoTrail {
  private done: number[] = [];
  private undone: number[] = [];
  private inFlight = 0;
  private waiting: Array<() => void> = [];
  /** A step sent whose document is known only when it ends, where it is recorded: `end` it whatever happens. */
  begin(): void {
    this.inFlight++;
  }
  end(): void {
    if (--this.inFlight === 0) this.waiting.splice(0).forEach((resolve) => resolve());
  }
  get pending(): boolean {
    return this.inFlight > 0;
  }
  /** Undo and Redo wait for it: the components are drawn moved before the step is recorded, so asked meanwhile they would go to the step before. */
  settled(): Promise<void> {
    return this.inFlight === 0 ? Promise.resolve() : new Promise((resolve) => this.waiting.push(resolve));
  }
  record(doc: number): void {
    this.done.push(doc);
    this.undone = [];
  }
  undo(): number | null {
    const doc = this.done.pop();
    if (doc === undefined) return null;
    this.undone.push(doc);
    return doc;
  }
  redo(): number | null {
    const doc = this.undone.pop();
    if (doc === undefined) return null;
    this.done.push(doc);
    return doc;
  }
  clear(): void {
    this.done = [];
    this.undone = [];
  }
}

/** Count of Add Component, or why it cannot be used. */
export function addCount(text: string): number | string {
  const count = Number(text.trim());
  return Number.isInteger(count) && count >= 1 && count <= 100 ? count : "Count must be a whole number from 1 to 100";
}

/** The components Add Component places: each part selected, `count` times, in the order of the selection. */
export function placedChoices<T>(parts: readonly T[], count: number): T[] {
  return parts.flatMap((part) => Array.from({ length: count }, () => part));
}

/**
 * The selection of a list after a click's lists: a plain click selects that row alone, Ctrl
 * adds or removes it, Shift selects the rows from `anchor` (the last row clicked without Shift) to it.
 */
export function listSelection<T>(order: readonly T[], selected: readonly T[], clicked: T, mode: "replace" | "toggle" | "range", anchor: T | null): T[] {
  if (mode === "toggle") return selected.includes(clicked) ? selected.filter((each) => each !== clicked) : [...selected, clicked];
  const from = anchor === null ? -1 : order.indexOf(anchor);
  const to = order.indexOf(clicked);
  if (mode === "replace" || from < 0 || to < 0) return [clicked];
  return order.slice(Math.min(from, to), Math.max(from, to) + 1);
}

/** The lowest and highest coordinates of a mesh along each axis, in the coordinates of its part; null for an empty one. */
export function meshExtent(mesh: Pick<Mesh, "positions"> | null | undefined): { lo: Vec3; hi: Vec3 } | null {
  const p = mesh?.positions;
  if (!p || p.length < 3) return null;
  const lo: Vec3 = [Infinity, Infinity, Infinity];
  const hi: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i + 2 < p.length; i += 3) {
    for (let a = 0; a < 3; a++) {
      lo[a] = Math.min(lo[a]!, p[i + a]!);
      hi[a] = Math.max(hi[a]!, p[i + a]!);
    }
  }
  return { lo, hi };
}

/** The gap left between two neighbours that are both empty parts, which have no length to scale it by. */
export const EMPTY_PART_GAP = 10;

/**
 * Where the absolute origin of each component of a multiple Add Component goes: the first at `origin`,
 * each next one along +X of the assembly, its box beyond the box of the one before by a quarter of the
 * longer of the two along X, so that no two overlap whatever their sizes across Y and Z. An empty part
 * counts as a point at its origin.
 */
export function scatteredOrigins(extents: readonly ({ lo: Vec3; hi: Vec3 } | null)[], origin: Vec3): Vec3[] {
  const placed: Vec3[] = [];
  let reached = 0;
  let previousLength = 0;
  extents.forEach((extent, k) => {
    const lo = extent?.lo[0] ?? 0;
    const hi = extent?.hi[0] ?? 0;
    const length = hi - lo;
    let x = origin[0];
    if (k > 0) {
      const longer = Math.max(length, previousLength);
      x = reached + (longer > 0 ? longer / 4 : EMPTY_PART_GAP) - lo;
    }
    placed.push([x, origin[1], origin[2]]);
    reached = x + hi;
    previousLength = length;
  });
  return placed;
}

/** The sizes of the meshing requests of an opening: the first parts alone, so that they are drawn soon, then full batches. */
export function openingBatches(count: number, first: number, batch: number): number[] {
  const sizes: number[] = [];
  for (let left = count, size = first; left > 0; left -= size, size = batch) sizes.push(Math.min(size, left));
  return sizes;
}

/** An opening rather than an edit: several parts to mesh, most of them never meshed in this page. */
export const isOpening = (stale: readonly { doc: number }[], held: ReadonlyMap<number, unknown>): boolean => stale.length > 1 && stale.filter((part) => !held.has(part.doc)).length * 2 > stale.length;

// --- Clearance sets, Show and Hide Constraints, Interpart Link Browser ----------------

const samePath = (a: readonly number[], b: readonly number[]): boolean => a.length === b.length && a.every((id, k) => b[k] === id);
const startsWith = (path: readonly number[], prefix: readonly number[]): boolean => prefix.length <= path.length && prefix.every((id, k) => path[k] === id);

/** The exception that holds for a pair of components, either way round. */
export function exceptionOf(exceptions: readonly ClearanceException[], a: readonly number[], b: readonly number[]): ClearanceException | null {
  return exceptions.find((each) => (samePath(each.a, a) && samePath(each.b, b)) || (samePath(each.a, b) && samePath(each.b, a))) ?? null;
}

/** The exceptions with one for this pair, replacing the one it had; `null` takes it away. */
export function withException(exceptions: readonly ClearanceException[], a: readonly number[], b: readonly number[], allow: ClearanceException["allow"] | null): ClearanceException[] {
  const others = exceptions.filter((each) => each !== exceptionOf(exceptions, a, b));
  return allow === null ? others : [...others, { a: [...a], b: [...b], allow }];
}

/** Interference, Containment, Touching, Clearance Below: the kind of a row of the Clearance Browser. */
export const CLEARANCE_KINDS: Record<InterferencePair["type"], string> = { hard: "Interference", contained: "Containment", touching: "Touching", soft: "Clearance Below", clear: "Clear" };

/** The paths of the components a constraint holds, the assembly itself left out. */
function heldPaths(constraint: Pick<AssemblyConstraint, "a" | "b">): number[][] {
  return [constraint.a, constraint.b].flatMap((ref) => (ref && (ref.occurrence ?? []).length > 0 ? [[...ref.occurrence!]] : []));
}

/**
 * The constraints Show and Hide Constraints leaves shown: those chosen, and those of the components chosen,
 * every component they hold among them (`between`) or any one (`connected`); a component holds what is under it.
 */
export function constraintsToShow(constraints: readonly AssemblyConstraint[], components: readonly number[], chosen: readonly number[], scope: ShowHideConstraintsDialog["scope"]): number[] {
  const inside = (path: readonly number[]) => components.some((id) => startsWith(path, [id]));
  return constraints
    .filter((constraint) => {
      if (chosen.includes(constraint.id)) return true;
      const held = heldPaths(constraint);
      if (held.length === 0 || components.length === 0) return false;
      return scope === "between" ? held.every(inside) : held.some(inside);
    })
    .map((constraint) => constraint.id);
}

/** The top components the constraints shown hold, each once: those Change Component Visibility leaves shown. */
export function componentsHeld(constraints: readonly AssemblyConstraint[], shown: readonly number[]): number[] {
  const held = new Set<number>();
  for (const constraint of constraints) if (shown.includes(constraint.id)) for (const path of heldPaths(constraint)) held.add(path[0]!);
  return [...held];
}

export const LINK_STATES: Record<InterpartLink["state"], string> = { upToDate: "Up to date", outOfDate: "Out of date", broken: "Broken", notLoaded: "Source not loaded", unlinked: "Link broken by the user" };

/**
 * A formula that reads a value of another part, with that reference written as the value last read.
 * The value is in millimetres to the power `length`: written plain, it would read in the unit of a `(...)[in]` around it.
 */
export function brokenFormula(formula: string, token: string, value: number, length = 0): string {
  const written = length === 0 ? String(value) : length === 1 ? `(${value})[mm]` : `(${value} * (1)[mm]^${length})`;
  const escaped = token.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  // `"p"::len` is not a reference in `"p"::length`.
  return formula.replace(new RegExp(`${escaped}(?![A-Za-z0-9_])`, "g"), () => written);
}
