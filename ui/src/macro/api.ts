// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import type { EngineClient } from "../engine/client";
import type {
  AnyMeasureRef,
  AssemblyComponent,
  AssemblyConstraint,
  AssemblyConstraintInput,
  AssemblyRef,
  BodyMeasure,
  BodyName,
  ClearanceResult,
  ComponentMotion,
  ComponentPatternInput,
  ComponentPosition,
  ConstraintOutcome,
  DistanceMeasure,
  EntityNames,
  Explosion,
  ExplosionSummary,
  ExpressionType,
  ExpressionUnit,
  ExtendedFeatureParams,
  ExtendedFeatureType,
  FeatureType,
  FastenerInserted,
  FinderRelationName,
  Frame,
  InterferencePair,
  MeasureRef,
  MirroredComponent,
  MirrorType,
  PlacedComponent,
  PlacementInput,
  SelectQuery,
  SheetMetalPreferences,
  StepSchema,
  StlUnits,
  Value,
  Vec3,
} from "../engine/types";
import { type JournalPlacement, placementOf } from "./placement";
import { profileSketch, type ProfileSketch } from "./profile";
import { SIMULATION_METHODS, type SimulationApi, type SimulationEngine, simulationMethods } from "./simulation";
import { HISTORY_METHODS, type HistoryApi, type HistoryEngine, historyMethods } from "./history";
import { APPEARANCE_METHODS, type AppearanceApi, type AppearanceEngine, appearanceMethods } from "./appearance";
import { flatPatternKindsOf, flatPatternSummary, sheetMetalPreferencesOf, type FlatPatternExportKind, type JournalFlatPattern } from "./sheetMetal";
import { declined, NO_FILES, NO_OPEN, openFormat, saveAsPath, type JournalFiles, type JournalOpened, type JournalSavedAs } from "./files";
import { DRAFTING_METHODS, type DraftingApi, type DraftingEngine, draftingMethods, dimensionRequestOf, drawingSummary, requireDrawing, sheetFieldsOf, viewCurvesOf, viewRequestOf, type JournalDimension, type JournalDimensionRequest, type JournalDrawing, type JournalSheetFields, type JournalViewCurves, type JournalViewRequest } from "./drafting";
import { ASSEMBLY_MORE_METHODS, assemblyMoreMethods, type AssemblyMoreApi, type AssemblyMoreEngine } from "./assemblyMore";
import { flex } from "./flex";
import { addPmi, journalPmiOf, removePmi, type JournalPmi, type JournalPmiParams, type JournalPmiType } from "./pmi";
import { LAYERS_METHODS, type LayersApi, type LayersEngine, layersMethods } from "./layers";

export interface JournalFeature {
  id: number;
  type: FeatureType;
  name: string;
  params: unknown;
  suppressed: boolean;
  error: string;
}

export interface JournalExpression {
  name: string;
  formula: string;
  unit: ExpressionUnit;
  value: number;
  error: string;
}

/** The solids of a part as `flex` compares them. */
export interface JournalShape {
  solids: number;
  volume: number;
  area: number;
  faces: number;
  edges: number;
  valid: boolean;
}

/** What `flex` saw with the trial values, the part given back after. */
export interface JournalFlex {
  /** Each expression tried: its value before and with the trial. */
  values: Record<string, [number, number]>;
  before: JournalShape;
  after: JournalShape;
  /** Features that fail with the trial values and did not before: `<id> <type>: <error>`. */
  failed: string[];
  /** The solids changed: a count, volume, area, faces or edges differ. */
  followed: boolean;
}

export interface JournalComponent {
  id: number;
  name: string;
  partName: string;
  /** The document of its part; 0 when the part is not loaded. */
  doc: number;
  /** Sixteen numbers, column by column. */
  matrix: number[];
  /** What its constraints leave it: fixed, fullyConstrained, partiallyConstrained, unconstrained or suppressed. */
  position?: ComponentPosition;
  /** The degrees of freedom its constraints leave it, 0 when fixed or fully constrained. */
  dof: number;
  suppressed: boolean;
  /** The component pattern it is an instance of. */
  pattern?: number;
}

/** Faces, edges or bodies found: `ids` hold for the part as it is now only, `names` persist. */
export interface JournalFound {
  ids: number[];
  names: string[];
}

export type EntityFilter = Omit<SelectQuery, "doc" | "kind" | "placement" | "faces"> & {
  /** Edges only: those that bound one of these faces, by the names `findFaces` answers. */
  faces?: string[];
  /** In an assembly: the faces, edges or bodies of the part of this component, by its id or the path of ids down to it; `normal`, `inside` and `extreme` are then read where the component is in the assembly, and the names answered are those its part gives, for a constraint's `ref`. */
  component?: number | number[];
};

// The journal side of the Assemblies tab beyond adding components and constraints (decision 559).

/** A component of the current part, by its id, or a nested one by the path of ids down to it. */
export type ComponentChoice = number | number[];

export interface JournalConstraint {
  id: number;
  type: AssemblyConstraint["type"];
  a: AssemblyConstraint["a"];
  b?: AssemblyConstraint["b"];
  orientation?: AssemblyConstraint["orientation"];
  value?: Value;
  flip?: boolean;
  name?: string;
  suppressed: boolean;
  /** solved, redundant, conflicting, lost, inactive or suppressed; `message` says why when not solved. */
  status: AssemblyConstraint["status"];
  message: string;
}

export interface JournalComponentPattern {
  id: number;
  layout: string;
  seed?: number | number[];
  /** The ids of the instances, the seed not among them. */
  components: number[];
  /** Why it cannot be followed now; empty when it is. */
  error: string;
}

/** A mirror plane: a planar face of a component, `{ occurrence: [id], ref: { type: "face", name } }`, or the plane through `point` square to `normal`. */
export type MirrorPlane = AssemblyRef | { point: Vec3; normal: Vec3 } | { type: "frame"; frame: Frame };

export interface FastenerOptions {
  /** The standard of the screw, "ISO 4762" by default. */
  screw?: string;
  /** "M6"...: the size that fits the hole by default. */
  size?: string;
  /** In mm: the length that fits what it clamps by default. */
  length?: number;
  /** A washer and a nut: by default for a hole through, never for a blind or threaded one. */
  washer?: boolean;
  nut?: boolean;
  /** Inserts from the other side of the hole. */
  reverse?: boolean;
}


export interface StlOptions {
  /** The largest distance in mm between a facet and the surface; 0.1 by default. */
  tolerance?: number;
  format?: "binary" | "text";
  /** The length in mm of the file's unit: 25.4 writes inches. */
  unit?: number;
  /** One body by its rank from 1; every body by default. */
  body?: number;
  /** In mm, 0 by default: points of edges left unmatched that lie within it are welded; for meshes of faces that do not meet exactly. Not negative. */
  adjacency?: number;
  /** Whether each facet carries its unit normal; false writes zero, which readers work out from the corners. True by default. */
  normals?: boolean;
}

export interface StlImportOptions {
  /** The unit of the file, which holds none: mm by default. */
  units?: StlUnits;
  /** Makes a solid of a mesh that closes, instead of a facet body. False by default. */
  convert?: boolean;
  /** In degrees, above 0 and up to 90, 30 by default: an edge is drawn where two triangles turn by more. Unused with `convert`. */
  foldAngle?: number;
}

/** What `part` acts through besides the engine: the window, or a batch run. */
export interface JournalHost {
  /** The name of the part the run starts on. */
  name: string;
  save(doc: number): Promise<void>;
  createPart(name: string, units: "mm" | "in"): Promise<number>;
  show(doc: number, name: string): Promise<void>;
  /** Hands an exported file to the user as File > Export does; absent where no one receives it. */
  download?(name: string, content: Uint8Array<ArrayBuffer>, type: string): void;
  /** Makes a component of the displayed assembly `doc` its work part, the assembly itself for an empty path, as Make Work Part does; the engine's request where absent. */
  setWorkPart?(doc: number, path: number[]): Promise<void>;
  /** Opens files and saves under another name, each asked of the user; absent where no one is asked, and every such request is refused. */
  files?: JournalFiles;
  /** The documents open in the session, as its tabs name them; a journal reaches each of them. */
  documents?(): Promise<{ doc: number; name: string }[]>;
  /** Takes a part a failed run made out of the session, without asking; absent where nothing holds it. */
  discard?(doc: number): Promise<void>;
}

/** Where a run starts and what it is told of each document it is about to change. */
export interface JournalSessionOptions {
  /** The document displayed, when the run starts on its work part, a component's part. */
  displayed?: number;
  /** Called once for each document other than the start, before the run first acts on it. */
  reached?(doc: number): Promise<void>;
  /** The start is an empty part made for this run, no part being open: the first `newPart` names it rather than making another. */
  blank?: boolean;
}

/** What a journal reaches as `part`: every method answers a promise, and acts on the current part, the work part when the run started unless `newPart`, `usePart` or `setWorkPart` changed it. */
export interface JournalApi extends SimulationApi, HistoryApi, AssemblyMoreApi, AppearanceApi, LayersApi, DraftingApi {
  /** Adds a feature at the end of the history; answers its id. */
  addFeature<T extends ExtendedFeatureType>(type: T, params: ExtendedFeatureParams[T]): Promise<number>;
  /** Adds a sketch drawn from shapes given by their sizes and places, numbers or formulas: its curves come with the constraints and dimensions that hold them fully from the sketch origin; answers its id, for the `sketch` of an extrude, a revolve or a hole. */
  addProfileSketch(profile: ProfileSketch): Promise<number>;
  /** Replaces the parameters of a feature. */
  editFeature<T extends ExtendedFeatureType>(id: number, params: ExtendedFeatureParams[T]): Promise<void>;
  /** Deletes a feature. */
  removeFeature(id: number): Promise<void>;
  /** The features of the history, in order. */
  features(): Promise<JournalFeature[]>;
  /** Adds an expression, of no unit unless `unit` gives one; a number unless `type` is point or vector. */
  addExpression(name: string, formula: string, unit?: ExpressionUnit, type?: ExpressionType): Promise<void>;
  /** Changes the formula of an expression. */
  setExpression(name: string, formula: string, unit?: ExpressionUnit): Promise<void>;
  /** Renames an expression. */
  renameExpression(name: string, to: string): Promise<void>;
  /** Deletes an expression. */
  removeExpression(name: string): Promise<void>;
  /** The expressions with their values. */
  expressions(): Promise<JournalExpression[]>;
  /** The persistent names of the faces, edges and vertices, and where each body starts in them. */
  names(): Promise<EntityNames>;
  /** Measures a body, or every body. */
  measureBody(body?: BodyName): Promise<BodyMeasure>;
  /** The minimum distance between two entities. */
  measureDistance(a: AnyMeasureRef, b: AnyMeasureRef): Promise<DistanceMeasure>;
  /** The area of a face. */
  measureArea(face: MeasureRef): Promise<number>;
  /** The length of an edge. */
  measureLength(edge: AnyMeasureRef): Promise<number>;
  /** Saves the part to its own file. */
  save(): Promise<void>;
  /** Suppresses a feature, or brings it back given `false`. */
  suppressFeature(id: number, suppressed?: boolean): Promise<void>;
  /** Names a feature; an empty name takes its name away. */
  renameFeature(id: number, name: string): Promise<void>;
  /** The angle in degrees between two entities. */
  measureAngle(a: AnyMeasureRef, b: AnyMeasureRef): Promise<number>;
  /** The faces that meet every condition given: `surface`, `radius`, `normal`, `inside`, `extreme`, `body`, `color`, `layers`, `material`; in an assembly, `component` reads the faces of that component's part. */
  findFaces(filter?: EntityFilter): Promise<JournalFound>;
  /** The edges that meet every condition given: `curve`, `radius`, `direction` (straight edges along it, or "thickness"), `faces` (those bounding faces named), `inside`, `extreme`, `body`, `color`, `layers`, `material`; in an assembly, `component` reads the edges of that component's part. */
  findEdges(filter?: EntityFilter): Promise<JournalFound>;
  /** The bodies that meet every condition given: `inside`, `extreme`, `body`, `color`, `layers`, `material`; their ids are their ranks from 1. */
  findBodies(filter?: EntityFilter): Promise<JournalFound>;
  /** Face Finder: for each relation, the faces of the same body that bear it to one of the faces named. */
  relatedFaces(faces: string[], relations?: FinderRelationName[]): Promise<{ relation: FinderRelationName; names: string[] }[]>;
  /** Imports a STEP file given as its text, as bodies without history; answers the id of the feature. */
  importStep(content: string): Promise<number>;
  /** Exports the part as STEP, AP214 or AP242 with its PMI when `pmi`; answers the size of the file in bytes. */
  exportStep(fileName?: string, options?: { schema?: StepSchema; pmi?: boolean }): Promise<number>;
  /** Exports the part as IGES; answers the size of the file in bytes. */
  exportIges(fileName?: string): Promise<number>;
  /** Imports an STL file given as its text (the ASCII form), as a facet body or a solid; answers the id of the feature. */
  importStl(content: string, options?: StlImportOptions): Promise<number>;
  /** Exports every body, or one, as STL; answers the size of the file in bytes. */
  exportStl(fileName?: string, options?: StlOptions): Promise<number>;
  /** Exports the drawing of the part: every sheet as PDF, or one sheet, by name or the first, as SVG or DXF; answers the size in bytes. */
  exportDrawing(format: "pdf" | "svg" | "dxf", fileName?: string, sheet?: string): Promise<number>;
  /** A new empty part in a tab of its own, which becomes the current part; answers its document, for `usePart` and `addComponent`. */
  newPart(name?: string, units?: "mm" | "in"): Promise<number>;
  /** Makes current, and shows, a document open in the session by its `doc` or its name (`openDocuments()` lists them), one `newPart` made, the displayed assembly (made its own work part again), or the part of one of its components by the `doc` that `components()` gives. */
  usePart(doc: number | string): Promise<void>;
  /** The document of the current part. */
  currentPart(): Promise<number>;
  /** The document displayed in the window: the assembly when the current part is one of its components. */
  displayedPart(): Promise<number>;
  /** Makes a component of the displayed assembly the work part, by its id or the path of ids down to it, and its part the current part; without one, the assembly itself. Answers the current part. */
  setWorkPart(component?: number | number[]): Promise<number>;
  /** Adds to the current part a component of the part `doc` (or its name, as `usePart` takes it), placed by `transform` or at the origin; answers its id. */
  addComponent(doc: number | string, name?: string, transform?: JournalPlacement): Promise<number>;
  /** The components directly in the current part. */
  components(): Promise<JournalComponent[]>;
  /** Moves components of the current part by a motion: `distance`, `angle`, `delta`, `pointToPoint`... */
  moveComponent(id: number | number[], motion: ComponentMotion): Promise<PlacedComponent[]>;
  /** Places a component at a transform from the origin of the current part: by its axes, its Z axis, turns, or a matrix. */
  placeComponent(id: number, transform: JournalPlacement): Promise<PlacedComponent>;
  /** Deletes a component; answers the ids of the constraints deleted with it. */
  removeComponent(id: number): Promise<number[]>;
  /** Adds an assembly constraint (`touchAlign`, `distance`, `angle`, `fix`...) and solves the assembly. */
  addConstraint(constraint: AssemblyConstraintInput): Promise<ConstraintOutcome>;

  // Sheet metal.
  /** The sheet metal preferences of the part: thickness, inside bend radius, relief depth and width in mm, neutral factor from 0 to 1 (flat length of a bend = (radius + neutralFactor x thickness) x angle in radians). */
  sheetMetalPreferences(): Promise<SheetMetalPreferences>;
  /** Sets some sheet metal preferences, numbers only; every sheet metal feature that has no value of its own rebuilds with them. */
  setSheetMetalPreferences(preferences: Partial<SheetMetalPreferences>): Promise<void>;
  /** The last flat pattern of the part, or the `sheetFlatPattern` feature given: its blank size, bends and cutouts. */
  flatPattern(feature?: number): Promise<JournalFlatPattern>;
  /** Exports the last flat pattern as DXF in mm, the lower left corner of the blank at the origin: the exterior and the `kinds` of curve given, all by default; answers the size of the file in bytes. */
  exportFlatPattern(fileName?: string, options?: { kinds?: FlatPatternExportKind[] }): Promise<number>;
  // Assemblies: constraints read and edited, components suppressed and replaced, patterns, mirrors, fasteners, explosions, clearance.
  /** The assembly constraints of the current part, each with its status. */
  constraints(): Promise<JournalConstraint[]>;
  /** Whether no constraint of the current part is conflicting or lost, and the degrees of freedom its components have left. */
  assemblyStatus(): Promise<{ solved: boolean; dof: number }>;
  /** Changes fields of a constraint (`value`, `flip`, `orientation`, `a`, `b`...) and solves the assembly. */
  editConstraint(id: number, changes: Partial<AssemblyConstraintInput>): Promise<ConstraintOutcome>;
  /** Deletes a constraint; the components stay where they are. */
  removeConstraint(id: number): Promise<void>;
  /** Suppresses a constraint, or brings it back given `false`, and solves the assembly. */
  suppressConstraint(id: number, suppressed?: boolean): Promise<ConstraintOutcome>;
  /** The other sense of a constraint: touch for align, the other side of a distance. */
  reverseConstraint(id: number): Promise<ConstraintOutcome>;
  /** Suppresses components, or brings them back given `false`: a suppressed component is not drawn, measured nor solved. */
  suppressComponent(id: number | number[], suppressed?: boolean): Promise<void>;
  /** Replaces the part of components by the part `doc` (from newPart or components()): they keep their ids, places and the constraints on faces of the same name; `lost` lists those that found none. */
  replaceComponent(id: number | number[], doc: number, options?: { maintainRelationships?: boolean }): Promise<{ replaced: number[]; lost: number[]; removed: number[] }>;
  /** Pattern Component: copies of the seed that follow it. `linear`: direction1 { direction: [x, y, z], count, pitch }, direction2 alike; `circular`: axis { point, direction }, angular { count, pitch } or { count, span: 360, spacing: "countAndSpan" }; `reference`: reference { occurrence: [id], feature } follows a pattern feature of a component's part. A count includes the seed; answers the pattern's id and its instances, the seed not among them. */
  addComponentPattern(pattern: ComponentPatternInput): Promise<{ id: number; components: number[] }>;
  /** Changes fields of a component pattern; answers its instances. */
  editComponentPattern(id: number, changes: Partial<ComponentPatternInput>): Promise<{ id: number; components: number[] }>;
  /** Deletes a component pattern with its instances, or leaves them as plain components given `keepInstances`; answers the components deleted. */
  removeComponentPattern(id: number, keepInstances?: boolean): Promise<number[]>;
  /** The component patterns and mirrors of the current part. */
  componentPatterns(): Promise<JournalComponentPattern[]>;
  /** Mirror Assembly: a mirrored copy of each component about a plane; a part symmetric about it is reused (`reuse`), another gets a mirrored part (`associative`); `types` by component id overrides. */
  mirrorComponents(id: number | number[], plane: MirrorPlane, options?: { types?: Record<number, MirrorType>; prefix?: string }): Promise<MirroredComponent[]>;
  /** Insert Fastener: a screw of the standard library in a round hole given by its wall, `{ occurrence: [id], ref: { type: "face", name } }`, with a washer and a nut for a hole through; size and length fit the hole unless given. Answers the components and constraints made and the members ("ISO 4762 M6x25"). */
  insertFastener(hole: AssemblyRef, options?: FastenerOptions): Promise<FastenerInserted & { screw: string; size: string; length: number }>;
  /** A new exploded view of the current assembly; answers its id. What it draws elsewhere does not move in the assembly. */
  createExplosion(name?: string): Promise<number>;
  /** The exploded views of the current assembly. */
  explosions(): Promise<ExplosionSummary[]>;
  /** Moves components in an exploded view by a motion, as moveComponent takes; answers where it draws each. */
  explode(explosion: number, components: ComponentChoice[], motion: ComponentMotion): Promise<Explosion>;
  /** Spreads components (every one by default) by `distance` mm along `direction`, or away from their middle without one. */
  autoExplode(explosion: number, distance: number, options?: { components?: ComponentChoice[]; direction?: Vec3 }): Promise<Explosion>;
  /** Draws components where they are in the assembly again, in that exploded view. */
  unexplode(explosion: number, components: ComponentChoice[]): Promise<Explosion>;
  /** Deletes an exploded view. */
  removeExplosion(explosion: number): Promise<void>;
  /** Simple Interference between two components: `type` hard (they overlap by `volume` mm3), contained, touching, soft (closer than `clearance`) or clear; `distance` the smallest gap in mm, 0 when they overlap; the solids in common are kept for `interferenceBodies`. */
  interference(a: ComponentChoice, b: ComponentChoice, options?: { clearance?: number }): Promise<InterferencePair>;
  /** Assembly Clearance over every pair of components, or of those listed: the pairs that are not clear, each with its type and distance; with `clearance` mm (0 by default) a closer pair is soft; the solids in common are kept for `interferenceBodies`. */
  clearance(options?: { clearance?: number; components?: ComponentChoice[] }): Promise<Pick<ClearanceResult, "pairs" | "checked" | "complete" | "clearance">>;

  // Drafting.
  /** A drawing of the current part on one sheet (A3 landscape, scale 1, first angle by default), shown in a window of its own; it becomes the current document. Answers its document and sheet. */
  newDrawing(sheet?: JournalSheetFields): Promise<{ doc: number; sheet: number }>;
  /** Adds a sheet to the current drawing; answers its id. */
  addSheet(sheet?: JournalSheetFields): Promise<number>;
  /** Changes a sheet: size, orientation, scale (its views drawn at it follow), projection (refused while it holds a projected view), name. */
  editSheet(sheet: number, changes: JournalSheetFields): Promise<void>;
  /** The sheets, views and dimensions of the current drawing; a view's scale is the one it is drawn at, a dimension's value in mm. */
  drawing(): Promise<JournalDrawing>;
  /** Adds a view; answers its id. base { sheet?, orientation, origin, scale? }; projected { parent, side: right, left, above, below, distance? }; section { parent, line: { points }, side?, distance? }; detail { parent, center, radius, origin, scale? }. Points of a parent are in mm at full scale, its own frame. */
  addView(view: JournalViewRequest): Promise<number>;
  /** Removes a view and the views and dimensions made from it. */
  removeView(view: number): Promise<void>;
  /** The visible curves of a view on its sheet, in sheet mm, each with the ref a dimension takes. */
  viewCurves(view: number): Promise<JournalViewCurves>;
  /** Adds a dimension between one or two curves of a view, type inferred unless given (horizontal, vertical, aligned, diameter, radius, angular...); answers it with its value. */
  addDimension(dimension: JournalDimensionRequest): Promise<JournalDimension>;
  /** Removes a dimension of the drawing. */
  removeDimension(dimension: number): Promise<void>;
  /** Updates the views out of date after the part changed; answers their ids. */
  updateViews(): Promise<number[]>;

  // PMI.
  /** Adds a PMI on faces and edges: a dimension (linear, radial, angular, chamfer, thickness, arcLength, ordinate, holeCallout), a datumFeature, a featureControlFrame, a note or a surfaceFinish; its annotation plane inferred; answers it as `pmi()` lists it. A `name` already kept is replaced. */
  addPmi<T extends JournalPmiType>(type: T, params: JournalPmiParams[T]): Promise<JournalPmi>;
  /** The PMI of the part, each measured again on the part as it is: a dimension's value and text, a frame's characteristic, tolerance and datums. */
  pmi(): Promise<JournalPmi[]>;
  /** Deletes a PMI by its name. */
  removePmi(name: string): Promise<void>;

  // Files.
  /** Opens a part or assembly (.mprt), STEP, IGES or STL file by its path in the work folder, once the user accepts; it is shown in a window of its own and becomes the current document. Answers it, or why not when the user said no. */
  openFile(path: string): Promise<JournalOpened>;
  /** Saves the current document as a part file (.mprt) under another name, once the user accepts, told when it replaces a file; the document takes that name. Answers the path written, or why not when the user said no. */
  saveAs(name: string): Promise<JournalSavedAs>;
  /** Tries values of expressions, `{ N: 28, D: "2 * R" }`: sets them, rebuilds, compares the solids before and after, then sets every formula back. Answers whether the part followed, what failed, and both measures: the check that a design value drives the part. */
  flex(values: Record<string, Value>): Promise<JournalFlex>;

  // Session.
  /** The documents open in the session (each tab), with the parts this run made: `doc` for `usePart` and `addComponent`, name, kind and which is current. */
  openDocuments(): Promise<JournalDocument[]>;
}

export interface JournalDocument {
  doc: number;
  name: string;
  kind: "part" | "assembly" | "drawing";
  current: boolean;
}

export type JournalMethod = keyof JournalApi;

export const JOURNAL_METHODS: readonly JournalMethod[] = [
  "addFeature", "addProfileSketch", "editFeature", "removeFeature", "features",
  "addExpression", "setExpression", "renameExpression", "removeExpression", "expressions",
  "names", "measureBody", "measureDistance", "measureArea", "measureLength", "save",
  "suppressFeature", "renameFeature", "measureAngle", "findFaces", "findEdges", "findBodies", "relatedFaces",
  "importStep", "exportStep", "exportIges", "importStl", "exportStl", "exportDrawing",
  "newPart", "usePart", "currentPart", "displayedPart", "setWorkPart", "addComponent", "components", "moveComponent", "placeComponent", "removeComponent", "addConstraint",
  "sheetMetalPreferences", "setSheetMetalPreferences", "flatPattern", "exportFlatPattern",
  "constraints", "assemblyStatus", "editConstraint", "removeConstraint", "suppressConstraint", "reverseConstraint", "suppressComponent", "replaceComponent",
  "addComponentPattern", "editComponentPattern", "removeComponentPattern", "componentPatterns", "mirrorComponents", "insertFastener",
  "createExplosion", "explosions", "explode", "autoExplode", "unexplode", "removeExplosion", "interference", "clearance",
  "newDrawing", "addSheet", "editSheet", "drawing", "addView", "removeView", "viewCurves", "addDimension", "removeDimension", "updateViews",
  ...DRAFTING_METHODS,
  "addPmi", "pmi", "removePmi",
  "openFile", "saveAs",
  ...SIMULATION_METHODS,
  ...HISTORY_METHODS,
  ...ASSEMBLY_MORE_METHODS,
  ...APPEARANCE_METHODS,
  "flex",
  ...LAYERS_METHODS,
  "openDocuments",
];

export type JournalEngine = Pick<
  EngineClient,
  | "addFeature" | "updateFeature" | "removeFeature" | "documentState" | "expressions" | "addExpression" | "updateExpression" | "renameExpression" | "removeExpression"
  | "entityNames" | "measureBody" | "measureDistance" | "measureArea" | "measureLength" | "suppressFeature" | "renameFeature" | "measureAngle" | "selectQuery"
  | "selectRelated" | "importStep" | "importStl" | "exportStep" | "exportIges" | "exportStl" | "exportDrawing" | "steps" | "addComponent" | "assemblyState" | "moveComponents"
  | "setComponentTransform" | "partDocumentState" | "removeComponent" | "addConstraint"
  | "setSheetMetalPreferences" | "exportFlatPattern"
  | "updateConstraint" | "removeConstraint" | "suppressConstraint" | "reverseConstraint" | "updateComponents" | "replaceComponents" | "addComponentPattern" | "updateComponentPattern"
  | "removeComponentPattern" | "mirrorComponents" | "fitFastener" | "insertFastener" | "createExplosion" | "moveInExplosion" | "autoExplode" | "unexplode" | "removeExplosion"
  | "interference" | "clearance" | "assemblyStateInContext"
  | "createDrawing" | "addSheet" | "updateSheet" | "addDrawingView" | "removeDrawingView" | "drawingViewCurves" | "addDrawingDimension" | "removeDrawingDimension" | "listDrawingDimensions" | "updateDrawingViews"
  | "layPmi" | "layPmiAnnotation" | "savePmi" | "deletePmi" | "listPmi"
> &
  SimulationEngine &
  HistoryEngine &
  AssemblyMoreEngine &
  DraftingEngine &
  AppearanceEngine &
  LayersEngine &
  LevelEngine &
  Partial<Pick<EngineClient, "renamePart">>;

/** What reads the Undo steps of a document; an engine that holds no assembly may leave out the two of the work part. */
export type LevelEngine = Pick<EngineClient, "steps"> & Partial<Pick<EngineClient, "assemblyStateInContext" | "setWorkPart">>;

/**
 * `doc.steps` and `doc.revert` sent to a displayed assembly go to its work part when that is a component:
 * `action` runs with the assembly made its own work part, which is given back after, whatever happens.
 */
export async function atAssemblyLevel<T>(engine: LevelEngine, doc: number, action: () => Promise<T>): Promise<T> {
  if (!engine.assemblyStateInContext || !engine.setWorkPart) return action();
  const work = (await engine.assemblyStateInContext(doc)).workPart;
  if (!work || work.occurrence.length === 0) return action();
  await engine.setWorkPart(doc, []);
  try {
    return await action();
  } finally {
    await engine.setWorkPart(doc, work.occurrence);
  }
}

/** The Undo steps of the document itself, an assembly's own while a component is its work part. */
export const stepsOf = (engine: LevelEngine, doc: number): Promise<number> => atAssemblyLevel(engine, doc, () => engine.steps(doc));

const text = (value: unknown, what: string): string => {
  if (typeof value !== "string" || value === "") throw new Error(`${what} is a string`);
  return value;
};
const id = (value: unknown): number => {
  if (!Number.isInteger(value) || (value as number) <= 0) throw new Error("an id is a whole number above 0");
  return value as number;
};
const object = <T>(value: unknown, what: string): T => {
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw new Error(`${what} is an object`);
  return value as T;
};
const number = (value: unknown, what: string): number => {
  if (typeof value !== "number" || !Number.isFinite(value)) throw new Error(`${what} is a number`);
  return value;
};
const strings = (value: unknown, what: string): string[] => {
  if (!Array.isArray(value) || value.some((each) => typeof each !== "string")) throw new Error(`${what} is a list of strings`);
  return value as string[];
};
const UNITS: readonly ExpressionUnit[] = ["length", "angle", "none"];
const TYPES: readonly ExpressionType[] = ["number", "point", "vector"];
const expressionType = (value: unknown): ExpressionType => {
  if (value === undefined) return "number";
  if (!TYPES.includes(value as ExpressionType)) throw new Error(`a type is ${TYPES.join(", ")}`);
  return value as ExpressionType;
};
const unit = (value: unknown): ExpressionUnit | undefined => {
  if (value === undefined) return undefined;
  if (!UNITS.includes(value as ExpressionUnit)) throw new Error(`a unit is ${UNITS.join(", ")}`);
  return value as ExpressionUnit;
};
const choice = <T extends string>(value: unknown, allowed: readonly T[], fallback: T, what: string): T => {
  if (value === undefined) return fallback;
  if (!allowed.includes(value as T)) throw new Error(`${what} is ${allowed.join(" or ")}`);
  return value as T;
};
/** A csysToCsys motion whose frames are given as placements, each worked out as `placementOf` does; refs to geometry as given. */
function framedMotion(motion: ComponentMotion): ComponentMotion {
  if (motion.type !== "csysToCsys") return motion;
  const frame = (end: unknown) => (typeof end === "object" && end !== null && !("type" in end) && !("occurrence" in end) ? placementOf(end) : end);
  return { ...motion, from: frame(motion.from), to: frame(motion.to) } as ComponentMotion;
}

const IDENTITY: PlacementInput = { origin: [0, 0, 0], x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] };
const DRAWING_TYPES = { pdf: "application/pdf", svg: "image/svg+xml", dxf: "image/vnd.dxf" } as const;
const stem = (name: string) => name.replace(/[\\/:*?"<>|]+/g, "-").trim() || "part";

/**
 * The engine requests behind each method, on the current part; arguments come from the script and
 * are checked before they reach the engine. `marks` holds, for each part the run acts on, its count
 * of Undo steps before the run reached it, for `asOneStep`.
 */
export interface JournalSession {
  api: JournalApi;
  marks: Map<number, number>;
  /** Gives the displayed assembly back the work part it had before the run changed it, for a run taken back. */
  restoreWorkPart(): Promise<void>;
  /** Closes the parts the run made, the part it started on shown again, for a run taken back: reverting the steps leaves them empty. */
  discardMade(): Promise<void>;
}

const UNIT_MATRIX = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
/** `a` then `b`, both sixteen numbers column by column: `b` placed in the frame `a` places. */
const composed = (a: readonly number[], b: readonly number[]): number[] =>
  Array.from({ length: 16 }, (_, at) => {
    const column = Math.floor(at / 4);
    const row = at % 4;
    let sum = 0;
    for (let k = 0; k < 4; k++) sum += (a[k * 4 + row] ?? 0) * (b[column * 4 + k] ?? 0);
    return sum;
  });
const normalized = (v: readonly number[]): Vec3 => {
  const length = Math.hypot(v[0] ?? 0, v[1] ?? 0, v[2] ?? 0);
  if (!(length > 1e-12)) throw new Error("a direction is [x, y, z], not [0, 0, 0]");
  return [(v[0] ?? 0) / length, (v[1] ?? 0) / length, (v[2] ?? 0) / length];
};
const vector = (value: unknown, what: string): Vec3 => {
  if (!Array.isArray(value) || value.length !== 3 || value.some((each) => typeof each !== "number" || !Number.isFinite(each))) throw new Error(`${what} is [x, y, z]`);
  return value as Vec3;
};
/** The frame of a mirror plane given by a point and a normal: any two directions square to it and to each other. */
function planeFrame(point: Vec3, normal: Vec3): Frame {
  const n = normalized(normal);
  const away: Vec3 = Math.abs(n[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
  const along = away[0] * n[0] + away[1] * n[1] + away[2] * n[2];
  const x = normalized([away[0] - along * n[0], away[1] - along * n[1], away[2] - along * n[2]]);
  return { origin: point, x, y: [n[1] * x[2] - n[2] * x[1], n[2] * x[0] - n[0] * x[2], n[0] * x[1] - n[1] * x[0]], normal: n };
}
/** A pair of an analysis without what refers to the solids the engine keeps for the view. */
const pairOf = ({ a, b, type, volume, distance, pointA, pointB }: InterferencePair): InterferencePair => ({ a, b, type, volume, distance, ...(pointA ? { pointA } : {}), ...(pointB ? { pointB } : {}) });
const PATTERN_FORMS =
  '{ seed, layout: "linear", direction1: { direction: [1, 0, 0], count: 4, pitch: 25 } }, { seed, layout: "circular", axis: { point: [0, 0, 0], direction: [0, 0, 1] }, angular: { count: 4, span: 360, spacing: "countAndSpan" } } or { seed, layout: "reference", reference: { occurrence: [id], feature } }';

type TreeComponent = { path: number[]; doc: number; partName: string; loaded?: boolean; suppressed?: boolean; children?: TreeComponent[] };
const flattened = (components: readonly TreeComponent[]): TreeComponent[] => components.flatMap((each) => [each, ...flattened(each.children ?? [])]);
const samePath = (a: readonly number[], b: readonly number[]) => a.length === b.length && a.every((each, at) => each === b[at]);

export function journalSession(engine: JournalEngine, start: number, host: JournalHost, settings: JournalSessionOptions = {}): JournalSession {
  const marks = new Map<number, number>();
  const displayed = settings.displayed ?? start;
  const named = new Map<number, string>([[displayed, host.name]]);
  const made = new Set<number>();
  const told = new Set<number>([start]);
  let doc = start;
  let workBefore: number[] | null = null;
  const tree = async (owner: number) => flattened((await engine.assemblyState(owner)).components as TreeComponent[]);
  let blank = settings.blank === true;
  const opened = async () => (host.documents ? await host.documents() : []);
  const bare = (name: string) => name.replace(/\.mprt$/i, "").toLowerCase();
  /** The documents a journal reaches, each once: those of the session, those this run made, the parts of their components. */
  const reachable = async (): Promise<{ doc: number; name: string }[]> => {
    const all = new Map<number, string>([...named]);
    if (!all.has(start)) all.set(start, start === displayed ? host.name : `document ${start}`);
    for (const each of await opened()) if (!all.has(each.doc)) all.set(each.doc, each.name);
    for (const owner of [...all.keys()]) for (const found of await tree(owner).catch(() => [])) if (found.loaded !== false && !all.has(found.doc)) all.set(found.doc, found.partName);
    return [...all].map(([each, name]) => ({ doc: each, name }));
  };
  // Engine documents a session never showed (a lightweight copy, a drawing's hidden part) stay out of reach.
  const known = async (value: unknown): Promise<number> => {
    if (value === start || (typeof value === "number" && named.has(value))) return value;
    const all = await reachable();
    const listed = () => all.map((each) => `${each.doc} ${JSON.stringify(each.name)}`).join(", ");
    if (typeof value === "string") {
      const matching = all.filter((each) => bare(each.name) === bare(value));
      const distinct = [...new Set(matching.map((each) => each.doc))];
      if (distinct.length === 1) {
        named.set(distinct[0]!, matching[0]!.name);
        return distinct[0]!;
      }
      throw new Error(distinct.length > 1 ? `several documents are named ${JSON.stringify(value)}: give the doc, one of ${listed()}` : `no open document is named ${JSON.stringify(value)}; open documents: ${listed()}`);
    }
    const found = all.find((each) => each.doc === value);
    if (found) {
      if (!named.has(found.doc)) named.set(found.doc, found.name);
      return found.doc;
    }
    throw new Error(`a journal reaches the documents open in the session, the parts this run made and the parts of their components, by doc or name: ${listed()}`);
  };
  const reach = async (to: number) => {
    if (!told.has(to)) {
      told.add(to);
      await settings.reached?.(to);
    }
    if (!marks.has(to)) marks.set(to, await stepsOf(engine, to));
    doc = to;
  };
  const workNow = async (): Promise<number[]> => (engine.assemblyStateInContext ? [...((await engine.assemblyStateInContext(displayed)).workPart?.occurrence ?? [])] : []);
  const chooseWork = async (path: number[]) => {
    if (host.setWorkPart) return host.setWorkPart(displayed, path);
    if (!engine.setWorkPart) throw new Error("this run has no work part to change");
    await engine.setWorkPart(displayed, path);
  };
  const switchWork = async (path: number[]) => {
    const now = await workNow();
    workBefore ??= now;
    if (!samePath(now, path)) await chooseWork(path);
  };
  const hand = (fileName: unknown, extension: string, content: Uint8Array<ArrayBuffer>, type: string): number => {
    if (!host.download) throw new Error("a batch run exports no file: run the journal from the Journal Editor");
    host.download(fileName === undefined ? `${stem(named.get(doc) ?? "part")}.${extension}` : text(fileName, "a file name"), content, type);
    return content.length;
  };
  const componentsText = (level: readonly AssemblyComponent[]) => (level.length === 0 ? "none" : level.map((each) => `${each.id} ${JSON.stringify(each.name)}`).join(", "));
  /** A component of the current part by its id or path, and where it lies in the current part. */
  const componentAt = async (choice: unknown): Promise<{ found: AssemblyComponent; matrix: number[]; path: number[] }> => {
    const path = (Array.isArray(choice) ? choice : [choice]).map((each) => {
      if (!Number.isInteger(each) || (each as number) <= 0) throw new Error(`a component is its id from components(), or the list of ids down to a nested one; ${JSON.stringify(choice) ?? "nothing"} is neither`);
      return each as number;
    });
    if (path.length === 0) throw new Error("a component is its id from components(), or the list of ids down to a nested one, not []");
    let level = (await engine.assemblyState(doc)).components;
    let matrix = UNIT_MATRIX;
    let found: AssemblyComponent | undefined;
    for (const step of path) {
      found = level.find((each) => each.id === step);
      if (!found) throw new Error(`the current part has no component ${path.join("/")}; components${path.length > 1 ? ` at the level of ${step}` : ""}: ${componentsText(level)}`);
      matrix = composed(matrix, found.matrix);
      level = found.children ?? [];
    }
    return { found: found as AssemblyComponent, matrix, path };
  };
  const pathOf = async (choice: unknown): Promise<number[]> => (await componentAt(choice)).path;
  const choices = async (value: unknown, what: string): Promise<number[][]> => {
    if (!Array.isArray(value)) throw new Error(`${what} is a list of components, each its id or the path of ids down to it`);
    return Promise.all(value.map(pathOf));
  };
  const topIds = async (value: unknown): Promise<number[]> => Promise.all((Array.isArray(value) ? value : [value]).map(async (each) => (await componentAt(each)).found.id));
  const constraintIn = async (value: unknown): Promise<number> => {
    const wanted = id(value);
    const all = (await engine.assemblyState(doc)).constraints;
    if (all.some((each) => each.id === wanted)) return wanted;
    throw new Error(all.length === 0 ? "the current part has no assembly constraint; part.constraints() lists them, part.addConstraint makes one" : `no constraint ${wanted}; constraints: ${all.map((each) => `${each.id} ${each.type}`).join(", ")}`);
  };
  const inContext = () => {
    if (!engine.assemblyStateInContext) throw new Error("this run reads no component pattern nor exploded view");
    return engine.assemblyStateInContext(doc);
  };
  const explosionIn = async (value: unknown): Promise<number> => {
    const wanted = id(value);
    const all = (await inContext()).explosions;
    if (all.some((each) => each.id === wanted)) return wanted;
    throw new Error(all.length === 0 ? "the current part has no exploded view: part.createExplosion() makes one" : `no exploded view ${wanted}; exploded views: ${all.map((each) => `${each.id} ${JSON.stringify(each.name)}`).join(", ")}`);
  };
  const patternIn = async (value: unknown): Promise<number> => {
    const wanted = id(value);
    const all = (await inContext()).patterns;
    if (all.some((each) => each.id === wanted)) return wanted;
    throw new Error(all.length === 0 ? "the current part has no component pattern" : `no component pattern ${wanted}; patterns: ${all.map((each) => `${each.id} ${each.layout}`).join(", ")}`);
  };
  const patternOf = async (value: unknown, whole: boolean): Promise<Partial<ComponentPatternInput>> => {
    const given = object<Partial<ComponentPatternInput>>(value, "a component pattern");
    if (whole || given.layout !== undefined) {
      if (!["linear", "circular", "reference"].includes(given.layout as string)) throw new Error(`a component pattern's layout is linear, circular or reference: ${PATTERN_FORMS}`);
    }
    if (whole || given.seed !== undefined) await componentAt(given.seed);
    if (whole && given.layout === "linear" && !given.direction1) throw new Error(`a linear pattern takes direction1 { direction, count, pitch }: ${PATTERN_FORMS}`);
    if (whole && given.layout === "circular" && (!given.axis || !given.angular)) throw new Error(`a circular pattern takes axis { point, direction } and angular { count, pitch } or { count, span, spacing: "countAndSpan" }: ${PATTERN_FORMS}`);
    if (whole && given.layout === "reference" && !given.reference) throw new Error(`a reference pattern takes reference { occurrence: [id], feature }, a pattern feature of that component's part: ${PATTERN_FORMS}`);
    return given;
  };
  const find = async (kind: SelectQuery["kind"], filter: unknown): Promise<JournalFound> => {
    const { component, faces, ...given } = filter === undefined ? ({} as EntityFilter) : object<EntityFilter>(filter, "the filter");
    let target = doc;
    let placement: number[] | undefined;
    if (component !== undefined) {
      const { found, matrix } = await componentAt(component);
      if (!found.loaded || found.doc === 0) throw new Error(`the part of component ${found.id} ${JSON.stringify(found.name)} is not loaded`);
      target = found.doc;
      placement = matrix;
    }
    let faceIds: number[] | undefined;
    if (faces !== undefined) {
      if (kind !== "edge") throw new Error("faces goes with findEdges");
      const all = (await engine.entityNames(target)).faces;
      faceIds = strings(faces, "the faces").map((name) => {
        const at = all.indexOf(name);
        if (at < 0) throw new Error(`the part has no face ${name}: findFaces answers the names to give`);
        return at + 1;
      });
    }
    const [{ ids }, names] = await Promise.all([
      engine.selectQuery({ ...given, doc: target, kind, ...(placement ? { placement } : {}), ...(faceIds ? { faces: faceIds } : {}) }),
      engine.entityNames(target),
    ]);
    const list = kind === "face" ? names.faces : kind === "edge" ? names.edges : names.bodies.map((body) => body.name);
    if (list.length === 0 && component === undefined) {
      const level = (await engine.assemblyState(doc)).components;
      if (level.length > 0) throw new Error(`the current part is an assembly and has no ${kind} of its own: { component: id } finds those of a component's part; components: ${componentsText(level)}`);
    }
    return { ids, names: ids.map((each) => list[each - 1] ?? "") };
  };
  // The engine keeps a feature's expression names when an edit leaves them out, so `{ ...params, x }` from features() edits as given.
  const withoutNames = (params: unknown) => {
    if (!params || typeof params !== "object" || !("expressionNames" in params)) return params;
    return Object.fromEntries(Object.entries(params).filter(([key]) => key !== "expressionNames"));
  };
  const options = <T>(value: unknown): Partial<T> => (value === undefined ? {} : object<Partial<T>>(value, "the options"));
  const api: JournalApi = {
    addFeature: (type, params) => engine.addFeature(doc, text(type, "a feature type") as typeof type, object(params, "the parameters")),
    addProfileSketch: async (profile) => engine.addFeature(doc, "sketch", profileSketch(profile, await engine.expressions(doc))),
    editFeature: (feature, params) => engine.updateFeature(doc, id(feature), object(params, "the parameters")),
    removeFeature: (feature) => engine.removeFeature(doc, id(feature)),
    features: async () =>
      (await engine.documentState(doc)).features.map((each) => ({ id: each.id, type: each.type, name: each.name ?? "", params: withoutNames(each.params), suppressed: each.suppressed, error: each.error })),
    addExpression: (name, formula, given, type) => engine.addExpression(doc, text(name, "a name"), text(formula, "a formula"), unit(given) ?? "none", expressionType(type)),
    setExpression: (name, formula, given) => engine.updateExpression(doc, text(name, "a name"), text(formula, "a formula"), unit(given)),
    renameExpression: async (name, to) => void (await engine.renameExpression(doc, text(name, "a name"), text(to, "a name"))),
    removeExpression: (name) => engine.removeExpression(doc, text(name, "a name")),
    expressions: async () => (await engine.expressions(doc)).map(({ name, formula, unit: kind, value, error }) => ({ name, formula, unit: kind, value, error })),
    names: () => engine.entityNames(doc),
    measureBody: (body) => engine.measureBody(doc, body === undefined ? {} : { body: text(body, "a body name") }),
    measureDistance: (a, b) => engine.measureDistance(doc, object(a, "an entity"), object(b, "an entity")),
    measureArea: (face) => engine.measureArea(doc, object(face, "a face")),
    measureLength: (edge) => engine.measureLength(doc, object(edge, "an edge")),
    save: () => host.save(doc),
    suppressFeature: (feature, suppressed) => engine.suppressFeature(doc, id(feature), suppressed !== false),
    renameFeature: (feature, name) => {
      if (typeof name !== "string") throw new Error("a name is a string");
      return engine.renameFeature(doc, id(feature), name);
    },
    measureAngle: (a, b) => engine.measureAngle(doc, object(a, "an entity"), object(b, "an entity")),
    findFaces: (filter) => find("face", filter),
    findEdges: (filter) => find("edge", filter),
    findBodies: (filter) => find("body", filter),
    relatedFaces: async (faces, relations) => {
      const all = (await engine.entityNames(doc)).faces;
      const ids = strings(faces, "the faces").map((name) => {
        const at = all.indexOf(name);
        if (at < 0) throw new Error(`the part has no face ${name}`);
        return at + 1;
      });
      const answer = await engine.selectRelated({ doc, faces: ids, ...(relations === undefined ? {} : { relations: strings(relations, "the relations") as FinderRelationName[] }) });
      return answer.groups.map((group) => ({ relation: group.relation, names: group.ids.map((each) => all[each - 1] ?? "") }));
    },
    importStep: (content) => engine.importStep(doc, text(content, "the content of a STEP file")),
    exportStep: async (fileName, given) => {
      const { schema, pmi } = options<{ schema: StepSchema; pmi: boolean }>(given);
      return hand(fileName, "step", await engine.exportStep(doc, choice<StepSchema>(schema, ["ap214", "ap242"], "ap214", "a schema"), pmi === true), "model/step");
    },
    exportIges: async (fileName) => hand(fileName, "igs", await engine.exportIges(doc), "model/iges"),
    importStl: async (content, given) => {
      const { units, convert, foldAngle } = options<StlImportOptions>(given);
      const angle = foldAngle === undefined ? 30 : number(foldAngle, "a fold angle");
      if (!(angle > 0 && angle <= 90)) throw new Error("a fold angle is above 0 and at most 90 degrees");
      if (convert !== undefined && typeof convert !== "boolean") throw new Error("convert is true or false");
      return engine.importStl(doc, new TextEncoder().encode(text(content, "the content of an STL file")), choice<StlUnits>(units, ["mm", "in", "m"], "mm", "a unit"), convert === true, angle);
    },
    exportStl: async (fileName, given) => {
      const { tolerance, format, unit: scale, body, adjacency, normals } = options<StlOptions>(given);
      if (adjacency !== undefined && number(adjacency, "an adjacency tolerance") < 0) throw new Error("an adjacency tolerance is not negative");
      if (normals !== undefined && typeof normals !== "boolean") throw new Error("normals is true or false");
      const bytes = await engine.exportStl(
        doc,
        tolerance === undefined ? 0.1 : number(tolerance, "a tolerance"),
        choice<"binary" | "text">(format, ["binary", "text"], "binary", "a format"),
        scale === undefined ? 1 : number(scale, "a unit"),
        body === undefined ? 0 : id(body),
        [],
        0.5,
        adjacency ?? 0,
        normals !== false,
      );
      return hand(fileName, "stl", bytes, "model/stl");
    },
    exportDrawing: async (format, fileName, sheet) => {
      const kind = choice<"pdf" | "svg" | "dxf">(format, ["pdf", "svg", "dxf"], "pdf", "a format");
      const sheets = (await engine.partDocumentState(doc)).drawing?.sheets ?? [];
      const chosen = sheet === undefined ? sheets[0] : sheets.find((each) => each.name === text(sheet, "a sheet name"));
      if (!chosen) throw new Error(sheets.length === 0 ? "the part has no drawing sheet" : `the drawing has no sheet ${String(sheet)}`);
      return hand(fileName, kind, await engine.exportDrawing(doc, kind === "pdf" ? 0 : chosen.id, kind), DRAWING_TYPES[kind]);
    },
    newPart: async (name, units) => {
      const given = name === undefined ? `part${named.size + 1}` : text(name, "a name");
      if (blank && doc === start && (await engine.documentState(start)).features.length === 0) {
        blank = false;
        if (engine.renamePart) await engine.renamePart(start, given);
        named.set(start, given);
        made.add(start);
        await host.show(start, given);
        return start;
      }
      blank = false;
      const created = await host.createPart(given, choice<"mm" | "in">(units, ["mm", "in"], "mm", "units"));
      // An assembly names its components' parts by the engine's name: a host that made the part without one is made good.
      if (engine.renamePart && !(await engine.partDocumentState(created)).part?.name) await engine.renamePart(created, given);
      named.set(created, given);
      made.add(created);
      await reach(created);
      return created;
    },
    usePart: async (chosen) => {
      const to = await known(chosen);
      if (to === displayed && (await workNow()).length > 0) await switchWork([]);
      await reach(to);
      if (to === displayed || made.has(to) || (await opened()).some((each) => each.doc === to)) await host.show(to, named.get(to) as string);
    },
    currentPart: async () => doc,
    displayedPart: async () => displayed,
    setWorkPart: async (component) => {
      const path = component === undefined ? [] : (Array.isArray(component) ? component : [component]).map(id);
      if (path.length === 0) {
        await switchWork([]);
        await reach(displayed);
        return displayed;
      }
      const found = (await tree(displayed)).find((each) => samePath(each.path, path));
      if (!found) throw new Error(`the displayed assembly has no component ${path.join("/")}: components() of the assembly gives the ids, a nested one is the list of ids down to it`);
      if (found.loaded === false || found.suppressed) throw new Error("a component suppressed or whose part is not loaded cannot be the work part");
      await switchWork(found.path);
      named.set(found.doc, found.partName);
      await reach(found.doc);
      return found.doc;
    },
    addComponent: async (given, name, transform) => {
      const part = await known(given);
      if (part === doc) throw new Error("a part holds no component of itself");
      const placed = { name: name === undefined ? (named.get(part) ?? "part") : text(name, "a name"), transform: transform === undefined ? IDENTITY : placementOf(transform) };
      return (await engine.addComponent(doc, part, placed)).id;
    },
    components: async () =>
      (await engine.assemblyState(doc)).components
        .filter((each) => each.path.length <= 1)
        .map(({ id: component, name, partName, doc: of, matrix, position, dof, suppressed, pattern }) => ({
          id: component,
          name,
          partName,
          doc: of,
          matrix,
          ...(position ? { position } : {}),
          dof: dof?.count ?? 0,
          suppressed,
          ...(pattern === undefined ? {} : { pattern }),
        })),
    moveComponent: async (components, motion) => engine.moveComponents(doc, (Array.isArray(components) ? components : [components]).map(id), framedMotion(object(motion, "a motion"))),
    placeComponent: async (component, transform) => engine.setComponentTransform(doc, id(component), placementOf(transform)),
    removeComponent: (component) => engine.removeComponent(doc, id(component)),
    addConstraint: (constraint) => engine.addConstraint(doc, object(constraint, "a constraint")),

    sheetMetalPreferences: async () => {
      const preferences = (await engine.documentState(doc)).sheetMetal;
      if (!preferences) throw new Error("the part has no sheet metal preferences");
      return preferences;
    },
    setSheetMetalPreferences: (preferences) => engine.setSheetMetalPreferences(doc, sheetMetalPreferencesOf(preferences)),
    flatPattern: async (feature) => flatPatternSummary((await engine.documentState(doc)).features, feature === undefined ? undefined : id(feature)),
    exportFlatPattern: async (fileName, given) => {
      const kinds = flatPatternKindsOf(options<{ kinds: FlatPatternExportKind[] }>(given).kinds);
      flatPatternSummary((await engine.documentState(doc)).features);
      const { dxf } = await engine.exportFlatPattern(doc, kinds);
      return hand(fileName ?? `${stem(named.get(doc) ?? "part")}-flat-pattern.dxf`, "dxf", new TextEncoder().encode(dxf), DRAWING_TYPES.dxf);
    },
    constraints: async () =>
      (await engine.assemblyState(doc)).constraints.map(({ id: constraint, type, a, b, orientation, value, flip, name, suppressed, status, message }) => ({
        id: constraint,
        type,
        a,
        ...(b ? { b } : {}),
        ...(orientation ? { orientation } : {}),
        ...(value === undefined ? {} : { value }),
        ...(flip === undefined ? {} : { flip }),
        ...(name ? { name } : {}),
        suppressed,
        status,
        message,
      })),
    assemblyStatus: async () => {
      const { solved, dof } = await engine.assemblyState(doc);
      return { solved, dof };
    },
    editConstraint: async (constraint, changes) => engine.updateConstraint(doc, await constraintIn(constraint), object(changes, "the changes")),
    removeConstraint: async (constraint) => engine.removeConstraint(doc, await constraintIn(constraint)),
    suppressConstraint: async (constraint, suppressed) => engine.suppressConstraint(doc, await constraintIn(constraint), suppressed !== false),
    reverseConstraint: async (constraint) => {
      const { id: reversed, status, message } = await engine.reverseConstraint(doc, await constraintIn(constraint));
      return { id: reversed, status, message };
    },
    suppressComponent: async (components, suppressed) => engine.updateComponents(doc, await topIds(components), { suppressed: suppressed !== false }),
    replaceComponent: async (components, part, given) => {
      const ids = await topIds(components);
      const { maintainRelationships } = options<{ maintainRelationships: boolean }>(given);
      const { replaced, lost, removed } = await engine.replaceComponents(doc, ids, { doc: await known(part) }, { maintainRelationships: maintainRelationships !== false });
      return { replaced, lost, removed };
    },
    addComponentPattern: async (given) => {
      const { id: made, components } = await engine.addComponentPattern(doc, (await patternOf(given, true)) as ComponentPatternInput);
      return { id: made, components };
    },
    editComponentPattern: async (pattern, changes) => {
      const { id: edited, components } = await engine.updateComponentPattern(doc, await patternIn(pattern), await patternOf(changes, false));
      return { id: edited, components };
    },
    removeComponentPattern: async (pattern, keepInstances) => engine.removeComponentPattern(doc, await patternIn(pattern), keepInstances === true),
    componentPatterns: async () => (await inContext()).patterns.map(({ id: pattern, layout, seed, components, error }) => ({ id: pattern, layout, ...(seed === undefined ? {} : { seed }), components, error })),
    mirrorComponents: async (components, plane, given) => {
      const ids = await topIds(components);
      const form = object<Record<string, unknown>>(plane, "a mirror plane");
      const { types, prefix } = options<{ types: Record<number, MirrorType>; prefix: string }>(given);
      const through = "point" in form || "normal" in form ? { type: "frame" as const, frame: planeFrame(vector(form.point, "the point of a mirror plane"), vector(form.normal, "the normal of a mirror plane")) } : (plane as AssemblyRef | { type: "frame"; frame: Frame });
      return engine.mirrorComponents(doc, ids, through, { ...(types ? { types } : {}), ...(prefix === undefined ? {} : { prefix: text(prefix, "a prefix") }) });
    },
    insertFastener: async (hole, given) => {
      const face = object<AssemblyRef>(hole, "a hole, its wall { occurrence: [id], ref: { type: \"face\", name } }");
      const { screw, size, length, washer, nut, reverse } = options<FastenerOptions>(given);
      const fit = await engine.fitFastener(doc, face, {
        ...(screw === undefined ? {} : { screw: text(screw, "a screw standard") }),
        ...(size === undefined ? {} : { size: text(size, "a size") }),
        ...(washer === undefined ? {} : { washer }),
        ...(nut === undefined ? {} : { nut }),
        reverse: reverse === true,
      });
      const through = fit.hole === "through";
      const chosen = { screw: screw ?? fit.screws[0] ?? "ISO 4762", size: size ?? fit.size, length: length === undefined ? fit.length : number(length, "a length"), washer: washer ?? through, nut: nut ?? through, reverse: reverse === true };
      const made = await engine.insertFastener(doc, face, chosen);
      return { ...made, screw: chosen.screw, size: chosen.size, length: chosen.length };
    },
    createExplosion: (name) => engine.createExplosion(doc, name === undefined ? undefined : text(name, "a name")),
    explosions: async () => (await inContext()).explosions,
    explode: async (explosion, components, motion) => engine.moveInExplosion(doc, await explosionIn(explosion), await choices(components, "components"), object(motion, "a motion")),
    autoExplode: async (explosion, distance, given) => {
      const { components, direction } = options<{ components: ComponentChoice[]; direction: Vec3 }>(given);
      return engine.autoExplode(doc, await explosionIn(explosion), number(distance, "a distance"), {
        ...(components === undefined ? {} : { components: await choices(components, "components") }),
        ...(direction === undefined ? {} : { direction: vector(direction, "a direction") }),
      });
    },
    unexplode: async (explosion, components) => engine.unexplode(doc, await explosionIn(explosion), await choices(components, "components")),
    removeExplosion: async (explosion) => engine.removeExplosion(doc, await explosionIn(explosion)),
    interference: async (a, b, given) => {
      const { clearance } = options<{ clearance: number }>(given);
      return pairOf(await engine.interference(doc, await pathOf(a), await pathOf(b), { keepBody: true, ...(clearance === undefined ? {} : { clearance: number(clearance, "a clearance") }) }));
    },
    clearance: async (given) => {
      const { clearance, components } = options<{ clearance: number; components: ComponentChoice[] }>(given);
      const { pairs, checked, complete, clearance: zone } = await engine.clearance(doc, {
        keepBodies: true,
        ...(clearance === undefined ? {} : { clearance: number(clearance, "a clearance") }),
        ...(components === undefined ? {} : { components: await choices(components, "components") }),
      });
      return { pairs: pairs.map(pairOf), checked, complete, clearance: zone };
    },

    newDrawing: async (given) => {
      const fields = sheetFieldsOf(given);
      if (((await engine.partDocumentState(doc)).drawing?.sheets.length ?? 0) > 0) throw new Error("the current document is a drawing: part.usePart(doc) of the part first, a drawing shows a part");
      const partName = named.get(doc) ?? "part";
      const name = `${stem(partName)}-drawing`;
      const created = await engine.createDrawing(doc, { name, partName, sheet: fields });
      named.set(created.doc, name);
      made.add(created.doc);
      await reach(created.doc);
      await host.show(created.doc, name);
      return { doc: created.doc, sheet: created.sheet };
    },
    addSheet: async (given) => {
      const fields = sheetFieldsOf(given);
      requireDrawing((await engine.partDocumentState(doc)).drawing);
      return engine.addSheet(doc, fields);
    },
    editSheet: async (sheet, changes) => {
      const drawing = requireDrawing((await engine.partDocumentState(doc)).drawing);
      if (!drawing.sheets.some((each) => each.id === sheet)) throw new Error(`the drawing has no sheet ${String(sheet)}: its sheets are ${drawing.sheets.map((each) => each.id).join(", ")}`);
      await engine.updateSheet(doc, sheet, sheetFieldsOf(changes));
    },
    drawing: async () => {
      const drawing = requireDrawing((await engine.partDocumentState(doc)).drawing);
      return drawingSummary(drawing, (drawing.dimensions?.length ?? 0) > 0 ? (await engine.listDrawingDimensions(doc)).dimensions : []);
    },
    addView: async (view) => engine.addDrawingView(doc, viewRequestOf(view, requireDrawing((await engine.partDocumentState(doc)).drawing))),
    removeView: async (view) => engine.removeDrawingView(doc, id(view)),
    viewCurves: async (view) => {
      const drawing = requireDrawing((await engine.partDocumentState(doc)).drawing);
      if (!drawing.views.some((each) => each.id === view)) throw new Error(`the drawing has no view ${String(view)}: its views are ${drawing.views.map((each) => each.id).join(", ") || "none"}`);
      return viewCurvesOf(await engine.drawingViewCurves(doc, view));
    },
    addDimension: async (dimension) => {
      const added = await engine.addDrawingDimension(doc, dimensionRequestOf(dimension, requireDrawing((await engine.partDocumentState(doc)).drawing)));
      const laid = (await engine.listDrawingDimensions(doc)).dimensions.find((each) => each.id === added);
      return { id: added, view: laid?.view ?? 0, type: laid?.type ?? "", value: laid?.value ?? Number.NaN, text: laid?.text ?? "" };
    },
    removeDimension: async (dimension) => engine.removeDrawingDimension(doc, id(dimension)),
    updateViews: async () => {
      requireDrawing((await engine.partDocumentState(doc)).drawing);
      return engine.updateDrawingViews(doc);
    },

    ...draftingMethods(engine, () => doc),

    addPmi: (type, params) => addPmi(engine, doc, type, params),
    pmi: async () => (await engine.listPmi(doc)).map(journalPmiOf),
    removePmi: (name) => removePmi(engine, doc, name),

    openFile: async (given) => {
      const { path, format } = openFormat(given);
      if (!host.files) throw new Error(NO_FILES);
      if (!host.files.open) throw new Error(NO_OPEN);
      if (!(await host.files.exists(path))) throw new Error(`there is no file ${path} in the work folder or the search folders: ask the user for its name`);
      const request = { action: "open", path, format, replaces: false } as const;
      if (!(await host.files.confirm(request))) return { declined: declined(request) };
      const opened = await host.files.open(path);
      named.set(opened.doc, opened.name);
      made.add(opened.doc);
      await reach(opened.doc);
      return { doc: opened.doc, name: opened.name, format };
    },
    saveAs: async (given) => {
      const path = saveAsPath(given);
      if (!host.files) throw new Error(NO_FILES);
      const request = { action: "saveAs", path, format: "Monge3D part", replaces: await host.files.exists(path) } as const;
      if (!(await host.files.confirm(request))) return { declined: declined(request) };
      const written = await host.files.saveAs(doc, path);
      named.set(doc, written.replace(/^.*[\\/]/, "").replace(/\.mprt$/i, ""));
      return { path: written, replaced: request.replaces };
    },
    ...simulationMethods(engine, () => doc),
    ...historyMethods(engine, () => doc, hand),
    ...assemblyMoreMethods(engine, () => doc, { componentAt, newPart: (name) => api.newPart(name), usePart: (to) => api.usePart(to) }),
    ...appearanceMethods(engine, () => doc),
    flex: (values) => flex(engine, doc, values),
    ...layersMethods(engine, () => doc),
    openDocuments: async () => {
      const listed: JournalDocument[] = [];
      for (const each of await reachable()) {
        if (each.doc !== doc && each.doc !== start && !made.has(each.doc) && !(await opened()).some((open) => open.doc === each.doc)) continue;
        const state = await engine.partDocumentState(each.doc);
        const kind = (state.drawing?.sheets.length ?? 0) > 0 ? "drawing" : (state.assembly?.components.length ?? 0) > 0 ? "assembly" : "part";
        listed.push({ doc: each.doc, name: each.name, kind, current: each.doc === doc });
      }
      return listed;
    },
  };
  const restoreWorkPart = async () => {
    if (workBefore !== null && !samePath(await workNow(), workBefore)) await chooseWork(workBefore);
  };
  const discardMade = async () => {
    const own = [...made].filter((each) => each !== start && each !== displayed);
    if (own.length === 0 || !host.discard) return;
    await host.show(displayed, named.get(displayed) as string);
    for (const each of own.reverse()) await host.discard(each);
  };
  return { api, marks, restoreWorkPart, discardMade };
}

export function journalApi(engine: JournalEngine, doc: number, host: JournalHost): JournalApi {
  return journalSession(engine, doc, host).api;
}

/** Everything `run` changes in each part it acts on is joined into one step of Undo of that part, whether it ends or fails. */
export async function asOneStep<T>(engine: LevelEngine & Pick<EngineClient, "joinSteps">, doc: number, run: () => Promise<T>, marks = new Map<number, number>()): Promise<T> {
  if (!marks.has(doc)) marks.set(doc, await stepsOf(engine, doc));
  try {
    return await run();
  } finally {
    await joinSince(engine, marks);
  }
}

/** The steps each document took since its mark become one. */
export async function joinSince(engine: LevelEngine & Pick<EngineClient, "joinSteps">, marks: ReadonlyMap<number, number>): Promise<void> {
  for (const [each, mark] of marks)
    await atAssemblyLevel(engine, each, async () => {
      if ((await engine.steps(each)) > mark + 1) await engine.joinSteps(each, mark);
    });
}

/** Each document back as it was at its mark. */
export async function revertTo(engine: LevelEngine & Pick<EngineClient, "revert">, marks: ReadonlyMap<number, number>): Promise<void> {
  for (const [each, mark] of marks) await atAssemblyLevel(engine, each, () => engine.revert(each, mark));
}

/** A call from the sandbox: refused unless it names a method of the API. */
export function dispatch(api: JournalApi, method: unknown, args: unknown): Promise<unknown> {
  if (typeof method !== "string" || !(JOURNAL_METHODS as readonly string[]).includes(method)) return Promise.reject(new Error(`part.${String(method)} does not exist`));
  if (!Array.isArray(args)) return Promise.reject(new Error("the arguments are a list"));
  try {
    return Promise.resolve((api[method as JournalMethod] as (...given: unknown[]) => Promise<unknown>)(...args));
  } catch (error) {
    return Promise.reject(error instanceof Error ? error : new Error(String(error)));
  }
}
