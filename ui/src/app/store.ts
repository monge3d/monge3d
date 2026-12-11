// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import type { LanguageChoice } from "../i18n/i18n";
import type { EngineProgress } from "./engineBusy";
import type { MeasureFilter, MeasureItem, MeasureMethod, MeasureWhat } from "./measureItems";
import { useSyncExternalStore } from "react";

import type { GraphicsAdapter, GraphicsInterface } from "../desktop";
import type { EngineInfo } from "../engine/client";
import type { CommandState, Picked } from "../commands/model";
import type { AnyMeasureRef, AssemblyState, ExpressionUnit, MeasuredTerms, DocumentState, Explosion, EntityNames, Frame, Mesh, Vec2, Vec3, WireframeMesh } from "../engine/types";
import type { SketchItem, SketchSession } from "../sketch/editor";
import type { AssemblyDialog, AxisChoice, SelectionScope } from "./assemblyModel";
import type { FamilyChooser } from "./partFamiliesModel";
import type { FastenerDialog, ReusableDialog } from "./reuseLibraryModel";
import type { ConstraintGrouping, ConstraintSort } from "./constraintNavigator";
import type { HelpLocation } from "../help/route";
import type { SetsDialog } from "./referenceSetsModel";
import type { ExplosionDialog } from "./explosionModel";
import type { ThemeName } from "../theme";
import type { IconName } from "../panels/icons";
import type { Pick } from "../viewport/picking";
import type { BodyDisplay, RenderStyle } from "../viewport/ViewportScene";
import { DEFAULT_RAY_TRACE_SETTINGS, type RayTraceSettings } from "../render/rayTraceScene";
import { DEFAULT_BACKGROUND, DEFAULT_STUDIO_SCENE, type BackgroundSettings, type StudioScene } from "../viewport/rendering";
import type { NamedView, ViewMode, ViewSection } from "../viewport/viewtools";
import type { ReplaceViewState, SavedLayout, ViewLayout } from "./layouts";
import { DEFAULT_SNAP_SETTINGS, type PointSnapType, type SnapSettings } from "./snapPoints";
import type { NewFileTab } from "./newFile";
import { NO_WINDOWS, type OpenPart, type WindowLayout } from "./windows";

/** What the user chose once and for all visits. */
export interface Preferences {
  theme: ThemeName;
  /** Which way the wheel zooms in: turned away from oneself, or towards oneself. */
  wheelZoomIn: "away" | "toward";
  /** Ctrl+double-click anywhere in the graphics window fits the view. */
  ctrlDoubleClickFit: boolean;
  /** Emphasize Work Part: with a component as the work part, the rest of the assembly is drawn dull. */
  emphasizeWorkPart: boolean;
  /** Display As Entire Part: making a component the work part shows it with every datum, whatever its reference set. */
  displayAsEntirePart: boolean;
  /** Show Model View Names (Visualization Preferences, Names / Borders): each view of a layout writes its name, WORK on the Work View. */
  showModelViewNames: boolean;
  /** The side of the window the resource bar is docked on. */
  resourceBarSide: "left" | "right";
  /** Ask the system for the high-performance graphics card of a laptop with two; the desktop shell reads it at its next start. */
  highPerformanceGpu: boolean;
  /** The language of the interface; "auto" follows the system. */
  language: LanguageChoice;
}

/** One entry of a radial menu: the eight directions, clockwise from the top; null where there is none. */
export interface RadialItem {
  label: string;
  action(): void;
  disabled?: boolean;
}

export interface Radial {
  x: number;
  y: number;
  title: string;
  items: (RadialItem | null)[];
  /** The entry the cursor points at. */
  active: number | null;
}

/** What can be designated in the model: an entity of the graphics window, or a whole feature. */
export type Target = Pick | { kind: "feature"; id: number } | { kind: "body"; id: number } | { kind: "component"; id: number; path: number[] };

/** The Create Sketch dialog in progress. */
export interface SketchCommand {
  kind: "createSketch";
  plane: Pick | null;
  /** Where the plane was picked, in its own coordinates: the origin is inferred from it. */
  pickedAt: Vec2 | null;
  frame: Frame | null;
  /** Turns the normal of the plane round. */
  reverse: boolean;
  /** Which axis of the sketch the reference gives, the reference itself, and whether it is taken the other way. */
  orientation: "horizontal" | "vertical";
  reference: Pick | null;
  referenceReverse: boolean;
  originMethod: "inferred" | "workPart" | "point";
  /** The point the origin of the sketch is put on, with the method Specify Point: a pick or a snap point. */
  originPoint: Picked | null;
  /** The origin of the sketch, in the coordinates of the plane. */
  origin: Vec2;
  /** The selection step in progress. */
  step: "plane" | "reference" | "origin";
  error: string;
}

/** A dialog in progress: Create Sketch, or a modelling command described in `commands/features.ts`. */
export type Command = SketchCommand | CommandState;

/** Selection intent, as last chosen on the Top Border Bar. */
export interface Intent {
  curve: "infer" | "single" | "connected" | "tangent" | "feature" | "faceEdges" | "region";
  edge: "single" | "tangent" | "faceEdges" | "vertexEdges" | "featureEdges" | "bodyEdges";
  face: "single" | "tangentFaces" | "regionFaces" | "adjacentFaces" | "featureFaces" | "bodyFaces";
  point: "single" | "sketchPoints" | "featurePoints";
}

/** The sketch held open while another window is active: its part and the window it is drawn in. */
export interface Consultation {
  doc: number;
  window: number;
  part: string;
}

/** Top Selection Priority: what a click on the model selects first when no command is active. */
export type SelectionPriority = "feature" | "face" | "body" | "edge";

export type TypeFilter = "none" | "feature" | "body" | "face" | "edge" | "curve" | "point" | "datum" | "datumPlane" | "datumAxis" | "csys" | "sketch" | "component";

/** The Measure command in progress: what is selected and what was measured on it. */
/** A row of the Results; `measure`, for a value an expression can take, is what the engine measures for it. */
export interface MeasuredResult {
  label: string;
  value: string;
  measure?: { unit: ExpressionUnit; terms: MeasuredTerms["terms"]; type?: "point" };
}

export type MeasureAlong = "none" | "object" | "twoPoints" | "coefficients" | AxisChoice;

export interface Measure {
  kind: "objects" | "body";
  /** Measure What: what the next click takes: an object, a point where the Snap Point options put it, the projection vector, or a member of a set. */
  what: MeasureWhat;
  /** The List: objects, points, bodies, axes and sets, measured across as `method` says. */
  objects: MeasureItem[];
  method: MeasureMethod;
  /** Whether the set the List ends with takes the next member; New Set closes it. */
  openSet: boolean;
  /** Planar faces, cylinders, straight and circular edges taken as their whole plane, axis, line and circle. */
  underlying: boolean;
  /** The direction distances are projected on: none, an axis of the WCS, the object picked for it, two points, or its components in the WCS. */
  along: MeasureAlong;
  alongObject: { ref: AnyMeasureRef; label: string } | null;
  alongPoints?: Vec3[];
  alongComponents?: [string, string, string];
  /** The kinds of results shown. */
  filters: Record<MeasureFilter, boolean>;
  /** Measure Body: the bodies measured as one, in the order taken. */
  bodies: string[];
  /** The part's only body, taken when Measure Body opened: a click on it keeps it rather than removing it. */
  implicitBody?: string | null;
  /** Whether Create Expression makes expressions measured again with every change of the part. */
  associative: boolean;
  /** An associative measure taken on the part as it is at the last feature now, whatever features follow. */
  fixed: boolean;
  /** Measure Body reopened on a centroid point: its bodies are changed instead of a point made. */
  editing: number | null;
  /** What the body is made of, as the part says: shown, assigned by Assign Materials. */
  material: string;
  /** Display Annotation: OK and Apply keep the measurement shown with the part. */
  annotation: boolean;
  /** The lines drawn, and the measurement whose two points ends the first of them, kept by Display Annotation. */
  drawn?: { lines: number[]; leader?: { what: string; params: Record<string, unknown>; a: string; b: string } };
  results: MeasuredResult[];
  /** Where the result is written in the graphics window. */
  at: Vec3 | null;
  note: string;
  error: string;
  /** Asked of the engine and not answered yet: what is shown above is not the selection's. */
  pending: boolean;
}

/** A dialog that is not a modelling command. */
export type Panel = "expressions" | "saveAs" | "exportStep" | "exportStl" | "importStl" | "importStep" | "exportIges" | "export3mf" | "importDxf" | "exportImage" | "turntable" | "recordMovie" | "objectDisplay" | "showHide" | "layerSettings" | "moveToLayer" | "information" | "assignMaterials" | "manageMaterials" | null | "visualMaterial" | "classSelection" | "partProperties" | "animation" | "animationMovie" | "renderImage" | "sheetMetalPreferences" | "exportFlatPattern" | "partFamilies" | "rayTracePreferences" | "lights" | "scenes" | "resultsMovie" | "shortcutKeys";

export interface MenuItem {
  label: string;
  action?: () => void;
  disabled?: boolean;
  /** The default action, which a double-click runs: shown in bold. */
  primary?: boolean;
  shortcut?: string;
  separator?: boolean;
  /** A heading inside a menu: not a command. */
  heading?: boolean;
  /** A cascade: the entries open beside this one. */
  children?: MenuItem[];
  /** A check mark before the label: a setting that is on, or the choice in force in a cascade. */
  checked?: boolean;
  icon?: IconName;
  /** The hover text, where the label does not say all (a file's full path). */
  title?: string;
}

export interface AppState {
  info: EngineInfo | null;
  doc: number | null;
  document: DocumentState | null;
  mesh: Mesh | null;
  preview: Mesh | null;
  names: EntityNames | null;
  /** The points, curves in space and datums of the part, as the dialog in progress sees it. */
  wire: WireframeMesh | null;
  /** Those of the feature a dialog is defining. */
  wirePreview: WireframeMesh | null;
  /** WCS triad is displayed. */
  wcsVisible: boolean;
  /** The radial menu the right button holds open. */
  radial: Radial | null;
  /** The help panel, open beside the work: the places visited and the one shown. */
  help: { history: HelpLocation[]; at: number } | null;
  /** The commands last started, the latest first: what Repeat Command offers. */
  recentCommands: string[];
  /** The Specify Point row whose Point dialog is open. */
  pointDialog: string | null;
  /** What a click would designate: Preselection. */
  hover: Target | null;
  selection: Target[];
  command: Command | null;
  sketch: SketchSession | null;
  /** A sketch is held open in another window while this one is consulted: read-only commands only. */
  consultation: Consultation | null;
  datumsVisible: boolean;
  busy: boolean;
  /** The engine has worked on what the user asked for long enough to show it: commands that change the model wait. */
  busyShown: boolean;
  /** Stop was asked for the work shown, which has not ended yet. */
  stopping: boolean;
  /** What the engine is doing for the user, said while `busyShown`. */
  busyLabel: string;
  /** Whether the work shown can be stopped: a save cannot, since its files are written whole or not at all. */
  busyStoppable: boolean;
  /** The stage an opening, an import or a meshing of parts has reached, while the engine reports one. */
  engineProgress: EngineProgress | null;
  /** The parts of an assembly drawn so far while it opens, said in place of the engine's stage. */
  pageProgress: EngineProgress | null;
  /** The bodies the engine is meshing now, drawn in the preselection colour. */
  meshingBodies: string[];
  /** The two sides of the joins selected in the Simulation Navigator, by face id, and the bodies and components they lie on; every other one is faded. Component faces go by their ids in the assembly. */
  joinSides: { source: number[]; target: number[]; bodies: string[]; components: { path: number[]; source: number[]; target: number[] }[] } | null;
  /** Face Finder of the dialog in progress: the faces its relations add, and those of the result under the cursor. */
  foundFaces: { found: number[]; hovered: number[] } | null;
  /** What the last action did or could not do, for the Status line. */
  status: string;
  /** The screen movie: off, recording the graphics window, or paused. */
  recording: "off" | "on" | "paused";
  /** Frames of a turntable rendered so far and in all, while one is rendered. */
  movieProgress: { done: number; total: number; samples?: { done: number; total: number } } | null;
  /** Samples of a ray traced image gathered so far and in all, while one is rendered. */
  imageProgress: { done: number; total: number } | null;
  /** A refusal the user must see and dismiss. */
  alert: string | null;
  /** A question to answer before something that cannot be taken lightly. */
  /** `listLabel` names the list of `lines` for assistive technology: dependent features by default. */
  confirm: { title: string; message: string; lines: string[]; listLabel?: string; accept: string; action: () => void; other?: { label: string; action: () => void } } | null;
  /** A context menu at a position of the window, or with `toolbox` the rows of icons a still click in empty space opens. */
  /** `frame`: the floating frame the menu opens in, absent for the main frame. */
  menu: { x: number; y: number; items: MenuItem[]; toolbox?: MenuItem[][]; frame?: number } | null;
  shortcutAt: { x: number; y: number } | null;
  /** QuickPick: several objects lie under the cursor. Armed after a rest, opened by a click. */
  quickPick: { x: number; y: number; candidates: Target[]; open: boolean; /** In a sketch: its objects, constraints and dimensions, listed instead of `candidates`. */ sketch?: SketchItem[] } | null;
  /** The list of the constraints of the selected sketch objects is open. */
  relationsOpen: boolean;
  /** Relation Finder Settings of the sketch is open. */
  finderOpen: boolean;
  /** Edit Parameters of the sketch: every driving dimension with a slider. */
  sketchParametersOpen: boolean;
  /** Animate Dimension of the sketch: its entries, and the step shown while it plays. */
  animateDimension: { dimension: number; lower: string; upper: string; steps: string; display: boolean; playing: { step: number; steps: number; keep: boolean } | null } | null;
  /** The feature whose name is being typed in the Part Navigator. */
  renaming: number | null;
  /** The component whose name is being typed in the Assembly Navigator. */
  renamingComponent: number | null;
  /** The constraint whose name is being typed in the Constraint Navigator. */
  renamingConstraint: number | null;
  constraintGrouping: ConstraintGrouping;
  constraintSort: ConstraintSort;
  /** The feature group whose name is being typed in the Part Navigator. */
  renamingGroup: number | null;
  /** What the left button does to the view: Rotate (F7), Pan, Zoom In/Out and Zoom (F6). */
  viewMode: ViewMode | null;
  /** The views saved with the displayed document, as the engine keeps them. */
  namedViews: NamedView[];
  /** The view layouts saved with the displayed document, as the engine keeps them. */
  savedLayouts: SavedLayout[];
  /** The name being typed in Save View As; null while it is closed. */
  savingView: string | null;
  /** The name being typed in Save Layout As; null while it is closed. */
  savingLayout: string | null;
  /** The Replace View dialog: the index of the view to replace, what replaces it (`view:<standard>` or `saved:<name>`), Fit View; null while it is closed. */
  replacingView: ReplaceViewState | null;
  /** Face Analysis by draft against ZC of the WCS, with its limit angle in degrees. */
  faceAnalysis: { limit: number } | null;
  /** The work section, shown while `sectionClipped`. */
  clipSection: ViewSection | null;
  sectionClipped: boolean;
  /** The view sections saved with the displayed part, whatever the work part. */
  sections: ViewSection[];
  /** The WCS of the displayed part, which the WCS orientation of Edit Section follows. */
  displayedWcs: { origin: [number, number, number]; x: [number, number, number]; y: [number, number, number]; normal: [number, number, number] } | null;
  /** What a click in the graphics window gives the work section while Edit Section is open. */
  sectionPicking: "origin" | "direction" | null;
  /** What a click in the graphics window gives the floor while Ray Traced Studio Preferences is open. */
  floorPicking: "face" | "vector" | null;
  /** Specify Vector of the Turntable: the next click in the graphics window gives its axis. */
  turntablePicking: boolean;
  turntableVector: Vec3 | null;
  /** Set Rotation Reference waits for a point in the graphics window. */
  rotationPicking: boolean;
  /** The axis of the absolute system a click on the view triad locked rotation about. */
  rotationLock: "X" | "Y" | "Z" | null;
  /** The reference of the X, Y and Z buttons of Edit Section. */
  sectionOrientation: "absolute" | "wcs" | "screen";
  /** Edit Section is open. */
  sectionOpen: boolean;
  preferences: Preferences;
  preferencesOpen: boolean;
  /** The part of the previous start, with changes no file holds, can be recovered on demand. */
  recoverable: boolean;
  /** A graphics setting changed since the start of the desktop shell: it counts after a restart. */
  restartPending: boolean;
  intent: Intent;
  typeFilter: TypeFilter;
  /** Several types at once, the first being `typeFilter`; null for `typeFilter` alone. */
  typeFilters: TypeFilter[] | null;
  /** The types the selection step of a running dialog takes, in the order the Type Filter lists them; null leaves every type to choose. */
  stepFilters: TypeFilter[] | null;
  selectionPriority: SelectionPriority;
  /** Snap Point options, shared by the sketch and the steps of the model that wait for a point. */
  pointSnap: SnapSettings;
  /** The snap point under the cursor while a step waits for a point, where its glyph is drawn. */
  snapHit: { type: PointSnapType; x: number; y: number } | null;
  measure: Measure | null;
  panel: Panel;
  /** The Type the New Expression row of the Expressions dialog opens with, set by Create Expression of a dialog By Expression. */
  newExpressionType: "point" | "vector" | null;
  /** Information window: a title and its lines. */
  information: { title: string; lines: string[] } | null;
  /** How each body is shown, by its name. */
  bodyDisplay: Record<string, BodyDisplay>;
  /** By document of a work part: what of its absolute Datum Coordinate System is hidden while it is the work part ("csys", "XY", "XZ", "YZ"). */
  hiddenWorkDatums: Record<number, string[]>;
  /** The types of Show and Hide ("csys", "datumPlane", "datumAxis") hidden in the components of the displayed assembly. */
  hiddenComponentTypes: string[];
  /** Changes each time the bodies of a component part are read, which the navigator lists. */
  componentBodiesRead: number;
  /** The constraint selected in the Constraints folder of the Assembly Navigator, its objects highlighted. */
  selectedConstraint: number | null;
  /** All the constraints selected, `selectedConstraint` the last; read only while `selectedConstraint` is not null. */
  selectedConstraints: number[];
  /** Hide on a constraint: its symbol is not drawn in the graphics window. */
  hiddenConstraints: number[];
  /** Display Constraints in Graphics Window, on the Constraints folder of the Assembly Navigator. */
  constraintsInGraphics: boolean;
  /** The components whose degrees of freedom are drawn, Show Degrees of Freedom. */
  freedomsShown: number[];
  renderStyle: RenderStyle;
  /** Perspective projection rather than parallel: a viewer preference, as the background is. */
  perspective: boolean;
  background: BackgroundSettings;
  studioScene: StudioScene;
  /** Ray Traced Studio in the graphics window, over the Studio style. */
  rayTraced: boolean;
  /** Why the graphics window cannot ray trace, null when it can or none is shown. */
  rayTraceProblem: string | null;
  rayTraceSettings: RayTraceSettings;
  /** The graphics card the graphics window draws with, as the browser names it. */
  graphicsCard: string | null;
  /** The adapters the desktop shell found, the one Chromium draws with marked; empty in a browser. */
  graphicsCards: GraphicsAdapter[];
  /** What the desktop shell on Windows draws through from its next start; null where there is no such choice. */
  graphicsInterface: GraphicsInterface | null;
  backgroundOpen: boolean;
  /** The part changed since it was last saved to a file. */
  dirty: boolean;
  fileName: string;
  /** The tab of the ribbon. */
  tab: "file" | "home" | "assemblies" | "curve" | "surface" | "analysis" | "view" | "render" | "tools" | "application" | "pmi" | "sheetMetal" | "simulation" | "simResults";
  /** New dialog, open on a tab; `part` is the part a drawing will show, chosen beforehand by Drafting. */
  newFile: { tab: NewFileTab; part: number | null } | null;
  /** Help > About Monge3D. */
  aboutOpen: boolean;
  /** Minimize Ribbon: only the tab names stay; the groups of a tab fly out over the graphics window. */
  ribbonCollapsed: boolean;
  /** The groups of a tab shown over the graphics window while the ribbon is minimized. */
  ribbonPeek: boolean;
  /** Assemblies application: its ribbon tab and the Assembly Navigator are shown. */
  assemblies: boolean;
  /** The components of the displayed part, when it holds any. */
  assembly: AssemblyState | null;
  navigatorTab: "part" | "assembly" | "constraints" | "pmi" | "simulation" | "library";
  /** PMI is on: the PMI tab and the PMI Navigator, over Modeling. */
  pmiApplication: boolean;
  /** Application > Sheet Metal: its tab, over the part's history like Modeling. */
  sheetMetalApplication: boolean;
  /** Application > Simulation: its Home and Results tabs and the Simulation Navigator, in place of Modeling's. */
  simulationApplication: boolean;
  /** The component the Assembly Navigator scrolls into view once shown; cleared when done. */
  revealComponent: number[] | null;
  assemblyDialog: AssemblyDialog | null;
  /** Choose Family Member, over Add Component or Replace Component. */
  familyChooser: FamilyChooser | null;
  /** Insert Fastener, on the hole it was opened on. */
  fastenerDialog: FastenerDialog | null;
  /** Edit Reusable Component, on a first-level component showing a library member. */
  reusableDialog: ReusableDialog | null;
  /** Reference Sets or Arrangements, open beside the graphics window. */
  setsDialog: SetsDialog | null;
  explosionDialog: ExplosionDialog | null;
  /** The explosion the graphics window shows, by displayed document; not saved. */
  workViewExplosion: Record<number, number>;
  /** Where the explosion shown draws each occurrence, read again at each refresh. */
  explodedView: Explosion | null;
  /** The part displayed whose window waits for its first answer of the engine: nothing of it is drawn yet. */
  partLoading: number | null;
  selectionScope: SelectionScope;
  /** The parts displayed before the one shown, by Make Displayed Part: what Display Parent goes back to. */
  displayStack: number[];
  /** The Part Navigator lists the history in order; otherwise by body. */
  timestampOrder: boolean;
  /** The parts with a tab, in the order of the tabs; `doc` is the displayed one. */
  openParts: OpenPart[];
  windowLayout: WindowLayout;
  /** The window whose tab is being dragged: the drop zones of the groups show. */
  draggingWindow: number | null;
  /** The view layout of each part's window; a part without one shows a single view. */
  viewLayouts: Record<number, ViewLayout>;
}

const initial: AppState = {
  info: null,
  doc: null,
  document: null,
  mesh: null,
  preview: null,
  names: null,
  wire: null,
  wirePreview: null,
  wcsVisible: true,
  radial: null,
  help: null,
  recentCommands: [],
  pointDialog: null,
  hover: null,
  selection: [],
  command: null,
  sketch: null,
  consultation: null,
  datumsVisible: true,
  busy: false,
  busyShown: false,
  stopping: false,
  busyLabel: "",
  busyStoppable: true,
  engineProgress: null,
  pageProgress: null,
  meshingBodies: [],
  joinSides: null,
  foundFaces: null,
  status: "",
  recording: "off",
  movieProgress: null,
  imageProgress: null,
  alert: null,
  confirm: null,
  menu: null,
  shortcutAt: null,
  quickPick: null,
  relationsOpen: false,
  finderOpen: false,
  sketchParametersOpen: false,
  animateDimension: null,
  renaming: null,
  renamingComponent: null,
  renamingConstraint: null,
  constraintGrouping: "constraints",
  constraintSort: "creation",
  renamingGroup: null,
  viewMode: null,
  namedViews: [],
  savedLayouts: [],
  savingView: null,
  savingLayout: null,
  replacingView: null,
  faceAnalysis: null,
  clipSection: null,
  sectionClipped: false,
  sections: [],
  displayedWcs: null,
  sectionPicking: null,
  floorPicking: null,
  turntablePicking: false,
  turntableVector: null,
  rotationPicking: false,
  rotationLock: null,
  sectionOrientation: "absolute",
  sectionOpen: false,
  preferences: { theme: "dark", wheelZoomIn: "away", ctrlDoubleClickFit: true, emphasizeWorkPart: true, displayAsEntirePart: true, showModelViewNames: true, resourceBarSide: "left", highPerformanceGpu: true, language: "auto" },
  preferencesOpen: false,
  recoverable: false,
  restartPending: false,
  intent: { curve: "infer", edge: "tangent", face: "single", point: "sketchPoints" },
  typeFilter: "none",
  typeFilters: null,
  stepFilters: null,
  selectionPriority: "feature",
  pointSnap: DEFAULT_SNAP_SETTINGS,
  snapHit: null,
  measure: null,
  panel: null,
  newExpressionType: null,
  information: null,
  bodyDisplay: {},
  hiddenWorkDatums: {},
  hiddenComponentTypes: [],
  componentBodiesRead: 0,
  selectedConstraint: null,
  selectedConstraints: [],
  hiddenConstraints: [],
  constraintsInGraphics: true,
  freedomsShown: [],
  renderStyle: "shadedEdges",
  perspective: false,
  background: DEFAULT_BACKGROUND,
  studioScene: DEFAULT_STUDIO_SCENE,
  rayTraced: false,
  rayTraceProblem: null,
  rayTraceSettings: DEFAULT_RAY_TRACE_SETTINGS,
  graphicsCard: null,
  graphicsCards: [],
  graphicsInterface: null,
  backgroundOpen: false,
  dirty: false,
  fileName: "model1",
  tab: "home",
  newFile: null,
  aboutOpen: false,
  ribbonCollapsed: false,
  ribbonPeek: false,
  assemblies: false,
  assembly: null,
  navigatorTab: "part",
  pmiApplication: false,
  sheetMetalApplication: false,
  simulationApplication: false,
  revealComponent: null,
  assemblyDialog: null,
  familyChooser: null,
  fastenerDialog: null,
  reusableDialog: null,
  setsDialog: null,
  explosionDialog: null,
  workViewExplosion: {},
  explodedView: null,
  partLoading: null,
  selectionScope: "entire",
  displayStack: [],
  timestampOrder: true,
  openParts: [],
  windowLayout: NO_WINDOWS,
  draggingWindow: null,
  viewLayouts: {},
};

let state = initial;
const listeners = new Set<() => void>();

export const store = {
  get: (): AppState => state,
  set(patch: Partial<AppState>): void {
    state = { ...state, ...patch };
    for (const listener of listeners) listener();
  },
  /**
   * Runs `draw` with the state seen through `patch`, telling no listener, then puts the state back:
   * for drawing a part that is not displayed by the code that draws the displayed one. `draw` is
   * synchronous; what it sets is seen until it returns, then dropped.
   */
  seen(patch: Partial<AppState>, draw: () => void): void {
    const held = state;
    const setting = this.set;
    state = { ...state, ...patch };
    this.set = (more: Partial<AppState>) => void (state = { ...state, ...more });
    try {
      draw();
    } finally {
      this.set = setting;
      state = held;
    }
  },
  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
};

/** Subscribes a component to one field of the application state. */
export function useApp<K extends keyof AppState>(key: K): AppState[K] {
  return useSyncExternalStore(store.subscribe, () => state[key]);
}
