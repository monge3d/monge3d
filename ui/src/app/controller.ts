// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { undrawnStatus } from "./undrawnFaces";
import { LANGUAGE_CHOICES, setLanguage, t, tm } from "../i18n/i18n";
import { noPartWorkbench } from "./workbench";
import { holdForDemand, loadOptions } from "./loadOptions";
import { inWcs } from "../commands/massProperties";
import { leavesPartsUnloaded, loadParams } from "./loadOptionsModel";
import type { ContextSurface } from "../panels/commandIndex";
import { defaultIsApply, runDefaultApply } from "./defaultApply";
import { recorder } from "../macro/recorder";
import { OPEN_ACCEPT, exchangeFormat, fillNewPart, nameOfFile, openKind, uniquePartName } from "./openFile";
import { dxfStatus } from "../sketch/dxfImport";
import { assemblyImportStatus, encodedSize, importStatus, importTooLarge } from "./importStatus";
import { refusalFaces } from "./refusalFaces";
import { steppedAssembly, steppedFeature } from "./undoName";
import { occurrenceFaceDisplay } from "./componentPropertiesModel";
import { axisVector, componentAt, occurrenceOf, DYNAMIC_HANDLE, insideWorkPart, placedFeatures, placedFrame, placedMesh, placedWireframe, planarFace, type AxisChoice, type SnappedPoint } from "./assemblyModel";
import { csysPieceName, samePath } from "./quickPickModel";
import { clipboardKey } from "./componentClipboard";
import { bodyPasteRefusal, copiedBodiesStatus, copiedBodyNames, featureBodyNames, featureMenuCopies, heldBodies, holdBodies, pastedBodiesStatus, pastesBodies } from "./bodyClipboard";
import { actedOn } from "./menuTargets";
import type { PickCandidate, PickItem } from "../sketch/picking";
import { withPartsSaved } from "./windows";
import { componentBodiesWithin, measuredComponentBody, measuredComponentBodyLabel, forgetReplacedParts, selectedComponentBodies, addComponentHover, hideSelectedComponentBodies, workUnits, assemblyLoadTimes, componentsDrawn, setCommandHighlights, assemblyContext, componentBodyFaces, elsewhere, setWorkAbsoluteHidden, workAbsoluteHidden, workPartNames, showWorkPartBefore, noteWorkRevision, replayingHistory, workTrail, makeWorkPart, runPositioning, workPartLabel, placementPending, refitAfterPlacement, workPart, assemblyArrowDrag, assemblyClick, assemblyDatumPicks, componentDatumOf, assemblyOk, assemblyRefOf, attachAssemblyViewport, closeAssemblyDialog, componentPathLabel, backgroundMenu, componentMenu, dialogTakesOwnGeometry, quickPickInComponents, selectComponent, topComponentIds, rootMenu, componentPick, componentProbe, componentOfDatum, componentShortcut, runComponentShortcut, drawComponents, geometryLabel, ownerOf, loadAssembly, rememberLabel, removeComponent, copyComponents, cutComponents, pasteComponents, clipboardHeld, showAllComponents, showComponents, syncAssemblyHandles, assemblyHandleReverse, assemblyHandleValue, assemblyEdge, partEntityNames } from "./assembly";
import { activeSet, COMMANDS, commandFor, isCentroidPoint, sectionOpenEnds, suppressedOf } from "../commands/features";
import { openContextHelp } from "../help/open";
import { backgroundClickRows, opensBackgroundMenu } from "./backgroundClickMenu";
import { expressionValue, namedEntry, readEntry, type Values } from "../commands/formula";
import { LINKED_LABELS, wholeComponent, wholeComponentRefusal } from "../commands/links";
import { ASSEMBLY_LEVEL_COMMANDS, isPromotion, linksAtAssembly } from "../commands/assemblyFeatures";
import { allRows, Getter, defaultValues, isLengthField, axisRef, bodyOfEntity, closeEmbedding, componentBodyOf, heldPointId, componentDatumPicks, describe, embeddingOf, embedRowOf, linksAnotherComponent, NESTED, openEmbedding, POINT_ACCEPTS, takesPoints, nestedPlace, seedConstructors, isCurveType, loadState, newState, nextStep, planeRef, rowDone, stepsAt, summarized, pointRef, pointType, samePicked, stepDone, steps, stepsForAction, unresolvedPoints, type Accept, type Block, type CommandDef, type CommandState, type Context, type Picked, type Place, type RuleKind, type RuleName, type Row, type RulePick, entityRef } from "../commands/model";
import { componentSources, confirmLabel, picksComponentGeometry, readsComponents, type SimulationEdit } from "../commands/simulation";
import { bodiesKept } from "./simulationModel";
import { readLights, type SceneLight } from "../viewport/lights";
import { EngineClient, EngineError, EngineInterrupted, type Exchange } from "../engine/client";
import { FLAT_PATTERN_STYLES, flatPatternKind, flatPatterns, type FlatPatternStyle } from "./flatPattern";
import { inheritedChange, shownFrom, widthPixels, type DisplayChange, type ShownDisplay } from "./objectDisplay";
import type { Expression, VisualMaterialRecord, FeatureInfo, ImportedStep, StepSchema, StlUnits, LayerDefaults, LayerStatus, LoadProblem, Mesh, PartDocumentState, RasterImageInfo, RasterImageParams, SavedSession } from "../engine/types";
import { imageFrame, opacityOf, pixelOn, type PixelSettings } from "./rasterImageModel";
import { base64Of, THUMBNAIL_SIZE, withThumbnail } from "./thumbnail";
import { IMAGE_TYPES, imageFileName, readImageOptions, type ImageOptions } from "../viewport/imageExport";
import { frameCount, MOVIE_MIME, MovieEncoder, movieFileName, movieSize, readTurntable, type MovieCodec, type MovieTexts, type TurntableOptions } from "../render/movie";
import { changedFaces } from "../viewport/changedFaces";
import { STANDARD_VIEWS } from "../viewport/views";
import { defaultSection, readNamedViews, reservedName, sameSection, sectionFrame, squareAxis, unitVector, ZOOM_STEP, type NamedView, type SectionType, type ViewMode, type ViewSection } from "../viewport/viewtools";
import type { AnyMeasureRef, AxisName, AxisRef, BodyAttributeChanges, CsysPart, DisplayObject, BodyMeasure, EntityNames, ExpressionType, ExpressionUnit, ExtendedFeatureParams, ExtendedFeatureType, Feature, FeatureGroup, FeatureParams, FinderRelationName, Frame, PlaneRef, PointParams, SketchEntity, SketchPlaneRef, Vec2, Vec3, WireframeMesh } from "../engine/types";
import type { ConstraintKind } from "../sketch/constraints";
import { buildDrawing, buildFramePreview } from "../sketch/drawing";
import { constraintStatus, deletable, describeEntity, describeSketchItem, parseNumber, SketchEditor, type EditorHost, type SketchFilter, type SketchItem, type SketchSession, type SketchSettings, type ToolId, type ToolOptions } from "../sketch/editor";
import { curveOf, pointAt, tangentAt, toPlane, toWorld, worldPoints, worldSegments } from "../sketch/geometry";
import { regionIndexAt } from "../sketch/regionPick";
import { isAngular, isDimension } from "../sketch/dimensions";
import { animationValues, frameAt as animationFrameAt } from "../sketch/animate";
import { sketchKeyAction } from "../sketch/keys";
import { entityOf, isCsysEntity, migrateDraft, shownFinished, type StoredSketch } from "../sketch/model";
import { projectedEntities, withSolvedPositions } from "../sketch/projection";
import { RELAXABLE } from "../sketch/relations";
import { freedomText } from "../sketch/states";
import { ribHandle } from "../commands/rib";
import { acrossOf, alongFace, arcAbout, arrowSense, boxSupport, draggedAnglePitch, draggedBoundedAngle, draggedCount, draggedDistance, draggedLength, draggedPitch, draggedRho, draggedSize, drawnAlong, intoCorner, lengthStep, polylineMiddle, polylineTangent, snapHandle, vectorPlacement } from "../viewport/handles";
import { setSpaceMove, spaceMoveOn } from "./spaceMove";
import { floorOnPlane, loadViewSettings, patchFloor, readFloor, readStudioScene, RENDER_STYLES, saveViewSettings, SCENES, type BackgroundSettings, type FloorSettings, type StudioScene } from "../viewport/rendering";
import { DEFAULT_RAY_TRACE_SETTINGS, rayTraceStatus, readRayTraceSettings, type RayTraceSettings } from "../render/rayTraceScene";
import type { Pick, PickKind } from "../viewport/picking";
import { floorStepKinds, floorStepTakes } from "./floorStep";
import type { SpaceMotion } from "../viewport/spacemouse";
import { ABSOLUTE_CSYS_DISPLAY, CSYS_DISPLAY, DATUM_NAMES, FIRST_DATUM_OBJECT, FIRST_MARKER, FIRST_WCS_AXIS, type BodyDisplay, type CsysDisplay, type DatumLook, type DatumObject, type LineStyle, type DatumSystem, type DirectionArrow, type Marker, type PointerInfo, type RadialEvent, type RectangleContents, type RenderStyle, type SavedView, type ShownRasterImage, type StandardView, type ViewportScene, type WireDisplay } from "../viewport/ViewportScene";
import { applyTheme, THEMES, type Rgb, type ThemeName } from "../theme";
import { readSavedLayouts, storedLayout } from "./layouts";
import { keepsShown } from "./measurePending";
import { BusyTracker, parseBodyEvents, parseProgress, ProgressPoller, SilenceWatch, StopRequest, stopStatus, viewKey, type EngineProgress, type MeshBodyEvent } from "./engineBusy";
import type { NewFileTab } from "./newFile";
import { datumPlaneEntries, editEntries, shortcutEntries, type ShortcutEntry, type ShortcutFeature } from "./shortcutBar";
import { commandContext, lacking } from "../panels/commandIndex";
import { consultationReason, copiedValue, keptForSketch, READ_ONLY_PANELS, readOnlyKey, refusedInConsultation, type SketchKept } from "./consultation";
import { store, type AppState, type Command, type Consultation, type Measure, type MeasureAlong, type MeasuredResult, type MenuItem, type Preferences, type RadialItem, type SelectionPriority, type SketchCommand, type Target, type TypeFilter } from "./store";
import { chosenFilters, filtersInStep, filtersOf, firstAccepted, narrowKinds, partSelection, SELECTION_DEFAULTS, uniqueBy, type PartSelection } from "./typeFilters";
import { partDrawsAbsoluteCsys, pickedComponentPath, stepFilterChoice } from "./assemblySelection";
import { assemblyStlFiles, ownPlacement, partStlBodies, type StlAssemblyOutput, type StlCoordinates } from "./stlExport";
import * as rules from "./rules";
import { macroMenu, shortcutBarRow } from "./macros";
import { featureShowHideType, layerDrawn, layerSelectable, layerState, SHOW_HIDE_TYPES, type LayerState, type ShowHideType } from "./visibility";
import { PICKING_CUES } from "../commands/wcs";
import { alignedFrame, axisOf, frameAt, reversedFrame, squaredAxes, type AxisIndex } from "./wcsFrame";
import { isAbsolute, middleOf, movedFrame, nearestPlace, previewedEntries, radialSector, WIRE_EDGE, wireChain, wireEdgeNamed, wireEdgeOf, wireEdgePick } from "./wire";
import { saveMemberAs } from "./partFamilies";
import { askMemberSaveAs, editedMembers } from "./saveParts";
import { closePart, cyclePart, displayPart, forgetReplacedPictures, freeName, noPartsLeft, onlyPart, restoreWindows, workViewItems } from "./partWindows";
import { engineLostText, engineTurns, reloadDocuments, reloadMessage, ReloadGuard, TaintedRestart, type Reload, type RestartCause, type RestartOutcome } from "./engineRecovery";
import { drawSavedPicture, dropSavedPicture, dropSavedPictureOnceDrawn, pictureLog } from "./facets";
import { reloadedVisit } from "./visit";
import { createAutosaveStore, MissingContent, type LoadedAutosave, type PooledPart, type TabLocks } from "./autosaveStore";
import { formerStorageCopied } from "./formerStorage";
import { keepTextsIn, sessionToGiveBack } from "./importedTexts";
import { leaveExplodedView } from "./explosions";
import { closePmiDialog, deleteSelectedPmi, pmiState } from "./pmi";
import { sketchOriginAccepts, sketchOriginSnaps, sketchOriginTaken } from "./sketchOrigin";
import { constraintPointStep, locationStep, measureEdgeSnap, measureObjectStep } from "./pointSteps";
import { edgePolyline, type EdgePolyline } from "./edgePolylines";
import { axisSpan, bodiesToMeasure, componentBodyOfKey, coordinates, inFrame, isMeasuredAxis, isMeasuredBody, isMeasuredPoint, isMeasuredSet, isPickItem, keysOfMeasured, liesOn, measuredPairs, movedUp, nearAxis, pointMeasures, takeBody, verticesOf, withMeasured, withSetMember, type MeasuredAxis, type MeasureFilter, type MeasureItem, type MeasureMethod, type MeasureWhat, type SetMember } from "./measureItems";
import { formatLength, fromUnits, lengthLabel, storedFormula, toUnits, type Units } from "./units";
import { circleOf, enabledTypes, nearestSnap, POINT_SNAP_LABELS, pointOnCurveAt, SNAP_REACH, snapCandidates, type Circle3, type PointSnapType, type SnapCandidate, type SnapSettings, type SnapSources, type SnapSpot } from "./snapPoints";
import { SNAP_TYPES } from "../sketch/snap";
import { Coalescer } from "./coalescer";
import { answerToDraw, prismOf, stretchPrism, type Prism } from "./previewStretch";
import { recordValues } from "./recentValues";
import { desktop, type GraphicsInterface } from "../desktop";
import { engineAnswered } from "../splash/startup";
import { recordOpened } from "./recentParts";
import { afterOpen, openFromDisk, openPartFile, saveToWorkFolder, workFolder } from "./partFiles";
import { memberSaveName } from "./partFamiliesModel";
import { inAnyFrame, menuOrigin } from "./floating";
import { restartNeeded, type GraphicsSettings } from "./restartModel";
import { partNameProblem, rootIdentity, type OpenedPartFile } from "./partFilesModel";

export const LINEAR_DEFLECTION = 0.08;
/** The components of an assembly: no finer than a part shown alone, coarser on a part whose box diagonal passes 160 mm. */
export const COMPONENT_TOLERANCE = { linear: LINEAR_DEFLECTION, relative: 0.0005, angular: 0.5 } as const;
const PREVIEW_DELAY_MS = 120;
/** How long the cursor rests on several objects before QuickPick offers itself. */
const QUICKPICK_DELAY_MS = 1000;

export let lastExchange: Exchange | null = null;
/** When the engine was last asked or answered: a tainted engine is restarted after a quiet moment. */
let engineActivity = 0;
// The engine answers one request at a time, in order. A preview still on its way when a dialog is
// confirmed must not have its exchange interleaved with the next one: requests wait for their turn.
const turns = engineTurns(send, () => {
  engineActivity = performance.now();
});

/** The engine process the document of this page lives in, as the development server names it. */
let engineSession: string | null = null;
/** No request stays unanswered for ever: one that does would hold back every later one. */
const silence = new SilenceWatch();

/** The engine was started again since the part was opened: its documents are gone. */
class SessionLost extends Error {
  constructor() {
    super("The modelling engine was restarted");
  }
}

async function send(request: ArrayBuffer): Promise<ArrayBuffer> {
  const watched = silence.begin();
  try {
    return await sendWatched(request, watched.signal);
  } catch (error) {
    if (watched.silent) throw new Error("Modelling engine: no answer in time", { cause: error });
    throw error;
  } finally {
    watched.end();
  }
}

async function sendWatched(request: ArrayBuffer, signal: AbortSignal): Promise<ArrayBuffer> {
  let response: Response;
  try {
    response = await fetch("/engine", { method: "POST", body: request, headers: engineSession ? { "X-Engine-Session": engineSession } : {}, signal });
  } catch (error) {
    throw new Error("Modelling engine: not reachable", { cause: error });
  }
  if (response.headers.has("X-Engine-Restarted")) {
    engineSession = null;
    engine.replaced();
    // Whoever asked is told; the part is given back to the new engine whatever they do with the refusal.
    setTimeout(() => void recover(), 0);
    throw new SessionLost();
  }
  if (!response.ok) {
    const text = await response.text();
    // The engine ended under this request (a fault outside every guard, an abort, no memory left):
    // the documents are given back to the one the next request starts, without waiting for it.
    if (response.status === 502 && engineLostText(text)) {
      engineSession = null;
      engine.replaced();
      setTimeout(() => void recover(), 0);
      throw new SessionLost();
    }
    throw new Error(`Modelling engine not available: ${text}`);
  }
  engineSession = response.headers.get("X-Engine-Session") ?? engineSession;
  return response.arrayBuffer();
}

/** The last exchanges with the engine since the bench last read them, in development only. */
const benchExchanges: Exchange[] = [];
const BENCH_EXCHANGES = 2000;

const stopRequest = new StopRequest(() => fetch("/engine/cancel", { method: "POST", headers: engineSession ? { "X-Engine-Session": engineSession } : {} }));

export const engine = new EngineClient(turns.transport, (exchange) => {
  lastExchange = exchange;
  if (import.meta.env.DEV && benchExchanges.push(exchange) > BENCH_EXCHANGES) benchExchanges.shift();
  engineActivity = performance.now();
  if (exchange.tainted) taintedRestart.taint();
  stopRequest.exchanged(exchange.operation, exchange.interrupted);
});

/** Stop on the busy panel, or Escape while it shows: the engine is asked to stop the work, which it does where it can. */
export function stopWork(): void {
  if (store.get().busyStoppable && stopRequest.ask(store.get().busyShown)) store.set({ stopping: true });
}

/** Whether Stop would ask the engine now: work is shown and no Stop was asked for it yet. */
function stopPossible(): boolean {
  return store.get().busyShown && store.get().busyStoppable && !stopRequest.pending;
}

let bodyEventsSeen = 0;
const progressListeners = new Set<(events: MeshBodyEvent[], progress: EngineProgress | null) => void>();

/** Hears each report read while the engine works, with the bodies done since the last one. */
export function onEngineProgress(listener: (events: MeshBodyEvent[], progress: EngineProgress | null) => void): () => void {
  progressListeners.add(listener);
  return () => progressListeners.delete(listener);
}

const progressPoller = new ProgressPoller(
  async () => {
    const response = await fetch(`/engine/progress?after=${bodyEventsSeen}`, { cache: "no-store" });
    if (response.status !== 200) return null;
    const body: unknown = await response.json();
    const events = parseBodyEvents(body);
    if (events.length > 0) silence.alive();
    bodyEventsSeen = events.at(-1)?.seq ?? bodyEventsSeen;
    const progress = parseProgress(body);
    for (const listener of progressListeners) listener(events, progress);
    return progress;
  },
  (engineProgress) => {
    if (engineProgress) silence.alive();
    store.set({ engineProgress });
  },
);

const busyTracker = new BusyTracker((busyShown) => {
  if (typeof document !== "undefined") {
    if (busyShown) document.documentElement.dataset.engineBusy = "";
    else delete document.documentElement.dataset.engineBusy;
  }
  store.set({ busyShown });
  if (busyShown) progressPoller.start();
  else progressPoller.stop();
  if (!busyShown) {
    const outcome = stopRequest.ended();
    store.set(outcome ? { stopping: false, status: stopStatus(outcome, store.get().busyLabel) } : { stopping: false });
  }
});
/** The faces of the part the refusal shown in the dialog names and the dialog did not pick, kept with that refusal. */
let refusal: { text: string; faces: number[] } | null = null;
let shownError = "";
store.subscribe(() => {
  const error = featureCommand()?.error ?? "";
  if (error === shownError) return;
  shownError = error;
  syncHighlights();
});
let wasBusy = false;
store.subscribe(() => {
  const { busy } = store.get();
  if (busy && !wasBusy) stopRequest.begin();
  wasBusy = busy;
  busyTracker.update(busy);
});

/** Whether a command that would change the model is held back: the engine is working for the user, as shown. */
export function heldWhileBusy(): boolean {
  return store.get().busyShown;
}

const TAINTED_IDLE_MS = 1500;

/** Nothing is under way that a restart would cut: no dialog, sketch, drag or request for a while. */
function engineIdle(): boolean {
  const state = store.get();
  const dialog =
    state.command !== null || state.panel !== null || state.preferencesOpen || state.newFile !== null || state.confirm !== null || state.pointDialog !== null || state.assemblyDialog !== null || state.setsDialog !== null || state.explosionDialog !== null || state.replacingView !== null || state.savingView !== null || state.savingLayout !== null || state.sectionOpen || state.backgroundOpen || state.menu !== null || state.quickPick !== null;
  const dragging = handleDragging || state.draggingWindow !== null || (viewport?.pointerHeld ?? false) || (viewport?.animating ?? false);
  return !dialog && !dragging && !state.busy && editor === null && !previews.busy && !recovering && performance.now() - engineActivity >= TAINTED_IDLE_MS;
}

function documentsOpen(): boolean {
  return store.get().doc !== null || store.get().openParts.length > 0;
}

/**
 * Saves the documents, restarts the engine and reloads them as one turn of requests, so that no
 * request is cut by the restart nor reaches the new engine before the documents are back in it.
 */
async function restartTainted(replaced: () => void): Promise<RestartOutcome> {
  recovering = true;
  let reload: Reload | null = null;
  let lost = false;
  let outcome: RestartOutcome;
  try {
    const open = documentsOpen();
    if (open && autosaveOfThisPage) lastContent ??= await autosaveStore.load().catch(() => null);
    outcome = await turns.hold(async (own): Promise<RestartOutcome> => {
      if (open) {
        let session: SavedSession;
        try {
          session = await sessionToGiveBack(engine, own);
        } catch (error) {
          if (!(error instanceof SessionLost)) return "unsaved";
          // Replaced meanwhile: the documents go to the new engine as after any loss.
          replaced();
          lost = true;
          return "restarted";
        }
        if (lastContent && !reloadGuard.mayTry(lastContent)) return "givenUp";
        lastSession = session;
      }
      const response = await fetch("/engine/restart", { method: "POST", headers: engineSession ? { "X-Engine-Session": engineSession } : {} }).catch(() => null);
      if (response?.status !== 204) return "refused";
      engineSession = null;
      engine.replaced();
      replaced();
      if (open) reload = await reloadWith(own);
      return "restarted";
    });
  } finally {
    recovering = false;
  }
  if (lost) await recover();
  else if (reload) await showReloaded(reload, "tainted");
  return outcome;
}

const taintedRestart = new TaintedRestart(
  {
    idle: engineIdle,
    hold: (on) => store.set(on ? { busy: true, busyLabel: "Restarting the engine" } : { busy: false }),
    restart: restartTainted,
    say: (status) => store.set({ status }),
  },
  TAINTED_IDLE_MS,
);

let viewport: ViewportScene | null = null;
if (import.meta.env.DEV && typeof window !== "undefined") {
  // For the visual bench: where a model point is drawn, so that a scenario aims at it rather than searching the view for it.
  Object.assign(window, { __monge3dView: { project: (at: Vec3) => viewport?.project(at) ?? null, stats: () => viewport?.stats() ?? null, probeFrames: (count: number) => viewport?.probeFrames(count) ?? null, probeHover: (count: number, x?: number, y?: number) => viewport?.probeHover(count, x, y) ?? null, assemblyLoad: () => ({ ...assemblyLoadTimes }), componentsDrawn: () => ({ ...componentsDrawn }), exchanges: () => benchExchanges.splice(0), heldTexts: () => engine.heldTextCharacters(), picture: () => ({ ...pictureLog }), savedFile: () => engine.saveFile(store.get().doc ?? 0).then((saved) => saved.content) } });
}
let editor: SketchEditor | null = null;
/** Where the sketch being edited is drawn when it is not in the 3D view: a sheet of a drawing. */
let surface: SketchSurface | null = null;
/** Where the camera was before the sketch in progress was entered. */
let viewBeforeSketch: SavedView | null = null;
let previewTimer: ReturnType<typeof setTimeout> | undefined;
let previewGeneration = 0;
// One preview at a time: the values changed meanwhile are asked for once it is back.
const previews = new Coalescer(() => runPreview());
/** The engine's tool body last drawn and the extrusion it was computed for, stretched as a handle moves. */
let shownPrism: { mesh: Mesh; prism: Prism } | null = null;
let handleDragging = false;
let dragHeld = false;
let quickPickTimer: ReturnType<typeof setTimeout> | undefined;
/** The plane picked in the Create Sketch dialog, in its persistent form. */
let pickedPlane: PlaneRef | null = null;
let redrawPending = false;
let savedSketchData: unknown = null;
/** The sketch in progress came back from a reload with changes its undo history no longer holds. */
let sketchResumed = false;
/** The graphics window shows the part as it was before the sketch being edited. */
let sketchRolledBack = false;
/** The model shown while an existing sketch is edited: as it was before the sketch. */
let sketchMesh: Mesh | null = null;

/** The part as last autosaved: what a restarted engine is given back when it cannot take the session. */
let lastContent: PooledPart | null = null;
/** Raised when the last part is closed: an autosave asked of the engine before then is not written. */
let autosaveGeneration = 0;
/** The documents of the engine with their undo history, after the last completed action. */
let lastSession: SavedSession | null = null;
let recovering = false;

const PREFERENCES_KEY = "monge3d.preferences";
const RAY_TRACE_KEY = "monge3d.rayTrace";
const DIRTY_KEY = "monge3d.part.unsaved";
const NAME_KEY = "monge3d.part.name";
const SKETCH_KEY = "monge3d.sketch";

export { parseNumber };

const AXIS_NAMES: AxisName[] = ["X", "Y", "Z"];
const DATUM_FRAME: Frame = { origin: [0, 0, 0], x: [1, 0, 0], y: [0, 1, 0], normal: [0, 0, 1] };
/** Ids of the points that are not vertices of a body, among the picks of kind "vertex". */
const EXTRA_POINT = 1_000_000;
/** What the picks of sketch curves, datum objects and extra points stand for; rebuilt with what is displayed. */
let curveTable: { sketch: number; entity: number }[] = [];
const curveIds = new Map<string, number>();
const datumTable = new Map<number, Picked>();
const datumKinds = new Map<number, "datum" | "axis">();
const pointTable = new Map<number, Picked>();
/** Where each extra point is, and the feature it belongs to. */
const pointPlaces = new Map<number, { at: Vec3; feature: number | null }>();
let vertices: { names: EntityNames | null; at: Map<number, Vec3>; loading: boolean } = { names: null, at: new Map(), loading: false };
/** The step whose last Region Faces rule still takes boundary faces: until the rule or the step changes. */
let regionOpen: string | null = null;

/** Names of the features. */
export const FEATURE_LABELS: Record<string, string> = {
  sketch: "Sketch",
  waveLink: "Linked Geometry",
  promoteBody: "Promoted Body",
  assemblyCut: "Assembly Cut",
  extrude: "Extrude",
  revolve: "Revolve",
  hole: "Simple Hole",
  block: "Block",
  cylinder: "Cylinder",
  cone: "Cone",
  sphere: "Sphere",
  unite: "Unite",
  subtract: "Subtract",
  intersect: "Intersect",
  datumPlane: "Datum Plane",
  datumAxis: "Datum Axis",
  datumCsys: "DCS",
  edgeBlend: "Edge Blend",
  faceBlend: "Face Blend",
  chamfer: "Chamfer",
  pattern: "Pattern Feature",
  mirrorFeature: "Mirror Feature",
  mirrorBody: "Mirror Geometry",
  extractBody: "Extracted Body",
  shell: "Shell",
  draft: "Draft",
  offsetFace: "Offset Face",
  scaleBody: "Scale Body",
  trimBody: "Trim Body",
  splitBody: "Split Body",
  deleteBody: "Delete Body",
  moveObject: "Move Object",
  importedBody: "Body",
  frozenBody: "Frozen Body",
  placeholder: "Not Rebuilt",
  point: "Point",
  line: "Line",
  arc: "Arc",
  circle: "Arc",
  rectangle: "Rectangle",
  polygon: "Polygon",
  helix: "Helix",
  spline: "Spline",
  projectCurve: "Projected Curve",
  intersectionCurve: "Intersection Curve",
  offsetCurve: "Offset Curve",
  extractCurve: "Composite Curve",
  compositeCurve: "Composite Curve",
  bridgeCurve: "Bridge Curve",
  sweepAlongGuide: "Sweep along Guide",
  tube: "Tube",
  rib: "Rib",
  sheetTab: "SB Tab",
  sheetFlange: "SB Flange",
  sheetContourFlange: "SB Contour Flange",
  sheetBend: "SB Bend",
  sheetJog: "SB Jog",
  sheetHem: "SB Hem Flange",
  sheetClosedCorner: "SB Closed Corner",
  sheetBreakCorner: "SB Break Corner",
  sheetUnbend: "SB Unbend",
  sheetRebend: "SB Rebend",
  sheetFlatSolid: "Flat Solid",
  sheetFlatPattern: "Flat Pattern",
  deleteFace: "Delete Face",
  moveFace: "Move Face",
  offsetRegion: "Offset Region",
  replaceFace: "Replace Face",
  resizeBlend: "Resize Blend",
  resizeHole: "Resize Hole",
  linearDimension: "Linear Dimension",
  boundedPlane: "Bounded Plane",
  thicken: "Thicken",
  sew: "Sew",
  trimSheet: "Trim Sheet",
  rasterImage: "Raster Image",
  extendSheet: "Extend Sheet",
  offsetSurface: "Offset Surface",
  variableOffset: "Variable Offset",
  variableOffsetFace: "Variable Offset Face",
  unsew: "Unsew",
  untrim: "Untrim",
  trimAndExtend: "Trim and Extend",
  patch: "Patch",
  throughCurves: "Through Curves",
  ruled: "Ruled",
  swept: "Swept",
  fillSurface: "Fill Surface",
  nSidedSurface: "N-Sided Surface",
  bridgeSurface: "Bridge Surface",
  lawExtension: "Law Extension",
  globalShaping: "Global Shaping",
  throughCurveMesh: "Through Curve Mesh",
  patchOpenings: "Patch Openings",
  boss: "Boss",
  pocket: "Pocket",
  pad: "Pad",
  slot: "Slot",
  groove: "Groove",
  thread: "Symbolic Thread",
  patternGeometry: "Pattern Geometry",
  patternFace: "Pattern Face",
  mirrorFace: "Mirror Face",
};

/** The type of a feature as the engine names it, which may be one the first features did not have. */
const typeOf = (found: Feature | undefined): string => (found?.type as string | undefined) ?? "";
const isDatumType = (type: string): boolean => type === "datumPlane" || type === "datumAxis" || type === "datumCsys";
/** Whether a feature shows as points, curves or datums rather than as faces. */
const isWireType = (type: string): boolean => isDatumType(type) || type === "point" || isCurveType(type);

function features(): Feature[] {
  return store.get().document?.features ?? [];
}

function feature(id: number | null | undefined): Feature | undefined {
  return features().find((candidate) => candidate.id === id);
}

/** The name a feature goes by: the one the user gave it, or "Type (number)". */
/** The id a pick of kind `datumFeature` gives the absolute datum coordinate system, which no feature makes. */
const ABSOLUTE_CSYS = 0;

/** What a hole is called, by its type of standard size, else by its form. */
function holeName(params: { type?: string; form?: string }): string {
  const standard = ({ screwClearance: "Screw Clearance Hole", threaded: "Threaded Hole" } as Record<string, string>)[params.type ?? ""];
  return standard ?? ({ counterbored: "Counterbored Hole", countersunk: "Countersunk Hole", tapered: "Tapered Hole" } as Record<string, string>)[params.form ?? ""] ?? "Simple Hole";
}

export function featureLabel(target: Feature | number): string {
  const found = typeof target === "number" ? feature(target) : target;
  if (target === ABSOLUTE_CSYS) return "DCS (0)";
  if (!found) return `Feature (${typeof target === "number" ? target : "?"})`;
  const given = (found as { name?: string }).name || (found.params as { name?: string }).name;
  const holeType = (found.params as { type?: string }).type;
  if ((found.type as string) === "thread" && holeType === "detailed" && !given) return `Detailed Thread (${found.id})`;
  const form = found.type === "hole" ? holeName(found.params as { type?: string; form?: string }) : undefined;
  const layouts: Record<string, string> = { circular: "Circular", general: "General", along: "Along" };
  const layout = found.type === "pattern" || typeOf(found) === "patternGeometry" || typeOf(found) === "patternFace" ? ` [${layouts[(found.params as { layout?: string }).layout ?? ""] ?? "Linear"}]` : "";
  const linked = isPromotion(found) ? "Promoted Body" : (found.type as string) === "waveLink" ? LINKED_LABELS[(found.params as { kind?: string }).kind ?? "body"] : undefined;
  return given ? given : `${t(form ?? linked ?? FEATURE_LABELS[found.type] ?? found.type)}${layout} (${found.id})`;
}

/** The name given with Rename, empty when none was. */
export const givenName = (found: Feature): string => (found as { name?: string }).name || (found.params as { name?: string }).name || "";

/** A row of the Part Navigator: the system name, then the name given with Rename in quotes after it. */
export function featureRowLabel(found: Feature): string {
  const given = givenName(found);
  return given ? `${systemLabel(found)} "${given}"` : featureLabel(found);
}

/** The name of a feature by its type and number, whatever name it was given. */
export const systemLabel = (found: Feature): string => featureLabel({ ...found, name: "", params: { ...found.params, name: undefined } } as unknown as Feature);

/** Which face of a feature a persistent name designates, in words. */
function faceWords(rest: string): string {
  const part = rest.split(/[;|)\]]/)[0]!.split(":").filter((word) => word !== "");
  const words: Record<string, string> = { end: "the end cap", start: "the start cap", side: "a side face", wall: "the wall", surface: "the surface", cut: "the cut face", xmin: "the face at minimum X", xmax: "the face at maximum X", ymin: "the face at minimum Y", ymax: "the face at maximum Y", zmin: "the bottom face", zmax: "the top face", cbore: "the counterbore", csink: "the countersink", tip: "the tip", offset: "an inner face", rim: "a rim face" };
  const named = part.map((word) => words[word]).find((word) => word !== undefined);
  return named ?? "a face";
}

/** Says in the user's words what an engine message says with internal names. */
function friendly(text: string): string {
  const spaced = (word: string) => word.replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase();
  const named = text
    .replace(/^the rule (\w+) of (\w+) selects nothing: (.+)$/s, (_, rule: string, param: string, why: string) => `the ${spaced(param)} chosen (${spaced(rule)}) are lost: ${why.replace(/: (edge|vertex)\([^\s]*\)(\[[^\s]*\])*$/, "").replace(/[.]$/, "")}. Edit the feature and select them again`)
    .replace(/\bfeature (\d+) \([a-zA-Z]+\)/g, "feature $1")
    .replace(/\b(edge|vertex)\([^\s]*\)(\[[^\s]*\])*/g, (_, kind: string) => (kind === "edge" ? "an edge" : "a vertex"))
    .replace(/\b[a-z]+:(\d+)([:#][^\s,.]*)/gi, (_, id: string, rest: string) => `${faceWords(rest)} of ${feature(Number(id)) ? featureLabel(Number(id)) : "a feature that no longer exists"}`)
    .replace(/\bfeature (\d+)\b/g, (whole: string, id: string) => (feature(Number(id)) ? featureLabel(Number(id)) : whole))
    // The engine ends with the name of what was lost, which the sentence already says in words.
    .replace(/: (an edge|a vertex)$/, "");
  return named.charAt(0).toUpperCase() + named.slice(1);
}

/**
 * Why a feature failed, in the user's words, with what to do about the one case that surprises: a
 * sweep whose section gained a separate region names its caps per region from then on, so what was
 * built on "the end cap" no longer finds it.
 */
export function explainFailure(failed: Feature): string {
  const lost = /\b[a-z]+:(\d+):(end|start)(?![:\w])/i.exec(failed.error);
  const owner = lost ? feature(Number(lost[1])) : undefined;
  const base = friendly(failed.error);
  if (!lost || !owner || (owner.info.bodies?.length ?? 0) < 2 && !(store.get().names?.faces ?? []).some((name) => name.startsWith(`${owner.type}:${owner.id}:${lost[2]}:loop:`))) return base;
  return `${base}. ${featureLabel(owner)} now sweeps several separate regions and has one ${lost[2]} cap per region, so ${featureLabel(failed)} no longer knows which one it was on. Take the added region out of the section of ${featureLabel(owner)}, or delete ${featureLabel(failed)} and make it again on the cap wanted.`;
}

function message(error: unknown): string {
  return friendly(error instanceof Error ? error.message : String(error));
}

/** A refusal of the dialog in progress, the other faces it names highlighted while it stands. */
function refuseInDialog(state: CommandState, error: unknown): void {
  const faceNames = store.get().names?.faces ?? [];
  const picked = new Set(Object.values(state.picks).flat().flatMap((pick) => (pick.kind === "face" && "id" in pick && faceNames[pick.id - 1] ? [faceNames[pick.id - 1]!] : [])));
  const words = (id: number, rest: string) => {
    const which = faceWords(rest);
    return which === "a face" ? null : `${which} of ${feature(id) ? featureLabel(id) : "a feature that no longer exists"}`;
  };
  const found = refusalFaces(error instanceof Error ? error.message : String(error), faceNames, picked, words);
  refusal = { text: friendly(found.text), faces: found.faces };
  store.set({ command: { ...state, error: refusal.text } });
}

/** Runs something that talks to the engine, showing what it refuses; `label` says what it does while it lasts. */
export async function run(action: () => Promise<void>, label = "Working", stoppable = true): Promise<void> {
  store.set({ busy: true, busyLabel: label, busyStoppable: stoppable });
  try {
    await action();
  } catch (error) {
    if (error instanceof SessionLost) await recover();
    // Stopped by the user, who is told in the Status line once the work ends.
    else if (!(error instanceof EngineInterrupted)) store.set({ alert: message(error) });
  } finally {
    store.set({ busy: false, busyStoppable: true });
  }
}

/** The feature a face or an edge comes from, read in its persistent name. */
export function ownerOfName(name: string | undefined): number | null {
  const owner = /^(?:edge\(|vertex\()?[a-z]+:(\d+)[:#]/i.exec(name ?? "");
  return owner ? Number(owner[1]) : null;
}

/**
 * A plane or an axis of DCS (0) as the fixed plane or axis it is, which part files have always named
 * `{"type": "datum"}`: what is made from it reads as before, in this engine and in older ones.
 */
function absolutePieceOf(object: Picked | undefined): Picked | undefined {
  if (object?.kind !== "datumFeature" || object.id !== ABSOLUTE_CSYS) return object;
  if (object.plane) return { kind: "datumPlane", name: object.plane };
  if (object.axis) return { kind: "datumAxis", name: object.axis };
  return object;
}

function ownerOf3d(pick: { kind: string; id: number }): number | null {
  const names = store.get().names;
  if (pick.kind === "sketch") return pick.id;
  if (pick.kind === "curve") return curveTable[pick.id - 1]?.sketch ?? null;
  if (pick.kind === "face") return ownerOfName(names?.faces[pick.id - 1]);
  if (pick.kind === "edge") return pick.id >= WIRE_EDGE ? (wireEdgeOf(store.get().wire, pick.id)?.curve.feature ?? null) : ownerOfName(names?.edges[pick.id - 1]);
  if (pick.kind === "vertex") return pick.id >= EXTRA_POINT ? (pointPlaces.get(pick.id)?.feature ?? null) : ownerOfName(names?.vertices[pick.id - 1]);
  if ((pick.kind === "datum" || pick.kind === "axis") && pick.id >= FIRST_DATUM_OBJECT) {
    const object = datumTable.get(pick.id);
    return object?.kind === "datumFeature" ? object.id : null;
  }
  return null;
}

/** Name of a body: the feature that created it. */
export function bodyLabel(name: string): string {
  const [creator, rest] = name.split(":");
  const body = store.get().document?.bodies.find((candidate) => candidate.name === name);
  const given = body?.attributes?.name;
  // A placed body of an assembly study is named after its component, not after a feature of the part.
  if (!body && componentSources().some((source) => source.name === name)) return `Solid Body "${name}"`;
  return `${body?.facet ? "Facet Body" : body?.kind === "sheet" ? "Sheet Body" : "Solid Body"} "${given || featureLabel(Number(creator))}"${rest && !given ? ` ${rest}` : ""}`;
}

function bodyFaces(name: string | undefined): Pick[] {
  const range = store.get().names?.bodies.find((candidate) => candidate.name === name);
  return range ? Array.from({ length: range.faceCount }, (_, k): Pick => ({ kind: "face", id: range.firstFace + k })) : [];
}

const bodyAt = (index: number): string | undefined => store.get().names?.bodies[index - 1]?.name;

/** What a target occupies in the graphics window: a feature shows all its faces. */
function expand(target: Target): Pick[] {
  if (target.kind === "component") return [];
  if (target.kind === "body") return bodyFaces(bodyAt(target.id));
  if (target.kind !== "feature") return [target];
  if (target.id === ABSOLUTE_CSYS) return shownPicked({ kind: "datumFeature", id: ABSOLUTE_CSYS });
  const found = feature(target.id);
  if (!found) return [];
  if (found.type === "sketch") return [{ kind: "sketch", id: found.id }];
  if (found.type === "datumPlane" || found.type === "datumAxis" || found.type === "datumCsys") return shownPicked({ kind: "datumFeature", id: found.id });
  if (typeOf(found) === "point") return shownPicked({ kind: "pointFeature", id: found.id });
  if (isCurveType(typeOf(found))) return shownPicked({ kind: "wireCurve", id: found.id });
  const faces = store.get().names?.faces ?? [];
  return faces.flatMap((name, index): Pick[] => (ownerOfName(name) === found.id ? [{ kind: "face", id: index + 1 }] : []));
}

/** "XY Plane of DCS (2)", "X Axis of DCS (2)", "Origin of DCS (2)": a piece of a datum coordinate system; null for anything else. */
export function csysPieceLabel(picked: Picked | undefined): string | null {
  if (picked?.kind !== "datumFeature" || (picked.id !== ABSOLUTE_CSYS && typeOf(feature(picked.id)) !== "datumCsys")) return null;
  return csysPieceName(picked.plane ?? picked.axis, featureLabel(picked.id));
}

export function describeTarget(target: Target | null): string {
  if (!target) return "";
  if (target.kind === "component") return `Component ${componentPathLabel(target.path)}`;
  const inComponent = target.kind === "face" || target.kind === "edge" || target.kind === "vertex" || target.kind === "datum" || target.kind === "axis" ? geometryLabel(target) : null;
  if (inComponent) return inComponent;
  if (target.kind === "feature") return featureLabel(target.id);
  if (target.kind === "body") return bodyLabel(bodyAt(target.id) ?? "");
  if (target.kind === "datum" && target.id <= 3) return csysPieceName(DATUM_NAMES[target.id - 1], featureLabel(ABSOLUTE_CSYS));
  if (target.kind === "axis" && target.id <= 3) return csysPieceName(AXIS_NAMES[target.id - 1], featureLabel(ABSOLUTE_CSYS));
  if ((target.kind === "datum" || target.kind === "axis") && target.id >= FIRST_DATUM_OBJECT) {
    const piece = csysPieceLabel(datumTable.get(target.id));
    if (piece) return piece;
  }
  if (target.kind === "axis" && target.id < FIRST_DATUM_OBJECT) return `${AXIS_NAMES[target.id - FIRST_WCS_AXIS] ?? ""}C axis of the WCS`;
  if (target.kind === "edge" && target.id >= WIRE_EDGE) {
    const found = wireEdgeOf(store.get().wire, target.id);
    return found ? `${found.curve.edges.length > 1 ? "Curve of " : ""}${featureLabel(found.curve.feature)}` : "Curve";
  }
  if (target.kind === "vertex" && target.id >= EXTRA_POINT) {
    const held = pointTable.get(target.id);
    return held ? describePicked(held) : "Point";
  }
  if (target.kind === "handle" && target.id >= DYNAMIC_HANDLE && target.id < DYNAMIC_HANDLE + 6) return target.id < DYNAMIC_HANDLE + 3 ? "Component arrow: drag to move the component along this axis" : "Component ball: drag to turn the component about this axis";
  if (target.kind === "handle" && isVectorArrow(target.id)) {
    const state = featureCommand();
    return state && handleReverse(state, target.id) ? "Vector: double-click to reverse it" : "Vector";
  }
  if (target.kind === "handle") return target.id >= FIRST_MARKER ? "Instance point: click to suppress or unsuppress this instance" : target.id === RESIZE_RADIUS ? "Radius handle: drag to change the radius" : target.id === 31 ? "Distance handle: drag to change the distance, double-click to reverse it" : target.id === 32 ? "Angle handle: drag to change the angle" : isCsysArrow(target.id) ? "CSYS arrow: drag to move the CSYS along this axis" : isWcsBall(target.id) ? "WCS ball: drag to turn the WCS about this axis, or click it and type the angle" : isWcsArrow(target.id) ? "WCS arrow: drag to move the WCS along this axis, click it then an edge or a face to align it, double-click to reverse it" : featureCommand()?.kind === "revolve" ? "Limit handle: drag to change the angle" : "Limit handle: drag to change the distance";
  const owner = ownerOf3d(target);
  if (target.kind === "sketch") return featureLabel(target.id);
  if (target.kind === "curve") return owner !== null ? `Curve of ${featureLabel(owner)}` : "Curve";
  if (target.kind === "datum" || target.kind === "axis") return owner !== null ? featureLabel(owner) : "Datum";
  if (target.kind === "vertex") return owner !== null && feature(owner) ? `Vertex of ${featureLabel(owner)}` : "Vertex";
  const kind = target.kind === "face" ? "Face" : "Edge";
  return owner !== null && feature(owner) ? `${kind} of ${featureLabel(owner)}` : kind;
}

// Component ids are those of the part that holds the component: a nested one is told apart by its path.
export const sameTarget = (a: Target | null, b: Target | null): boolean => a?.kind === b?.kind && a?.id === b?.id && (a?.kind !== "component" || b?.kind !== "component" || samePath(a.path, b.path));

// --- keeping the 3D view in step with the state ---------------------------------

/** Leaves a graphics window that is going away; the controller keeps drawing in the window it attached otherwise. */
export function detachViewport(scene: ViewportScene): void {
  if (viewport === scene) viewport = null;
}

/** A sketch is open: edited in the active window, or held while another window is consulted. */
export const sketchInProgress = (): boolean => editor !== null || heldSketch !== null;
/** A change of a model asked for while another window's sketch waits: refused, the status line saying why. */
function refusedWhileConsulting(): boolean {
  const { consultation } = store.get();
  if (consultation) store.set({ status: consultationReason(consultation) });
  return consultation !== null;
}

/** The sketch is edited in the active window, not held. */
export const sketchEditing = (): boolean => editor !== null;
/** A sketch on a drawing sheet is edited there alone: it cannot be held while another window is consulted. */
export const sketchCanBeHeld = (): boolean => editor !== null && surface === null;

interface HeldSketch {
  editor: SketchEditor;
  rolledBack: boolean;
  mesh: Mesh | null;
  viewBefore: SavedView | null;
  saved: unknown;
  resumed: boolean;
  kept: SketchKept;
}
let heldSketch: HeldSketch | null = null;

/**
 * The sketch edited in the active window held as it is, its editor untouched, while `consultation`
 * is opened on another window: the graphics window it is drawn in is left as it was.
 */
export function holdSketch(consultation: Consultation): boolean {
  if (!editor || surface) return false;
  heldSketch = { editor, rolledBack: sketchRolledBack, mesh: sketchMesh, viewBefore: viewBeforeSketch, saved: savedSketchData, resumed: sketchResumed, kept: keptForSketch(store.get()) };
  editor = null;
  sketchRolledBack = false;
  viewBeforeSketch = null;
  clearTimeout(quickPickTimer);
  armedPress = null;
  // In one change: a dimension box closing sees the consultation and keeps what was typed in it.
  store.set({ consultation, sketch: null, selection: [], hover: null, menu: null, shortcutAt: null, relationsOpen: false, finderOpen: false, sketchParametersOpen: false, animateDimension: null, quickPick: null, status: "" });
  return true;
}

/** Back in the window of the held sketch: the sketch as it was left, its tool, selection, dialogs and ribbon tab. */
export function resumeHeldSketch(): void {
  const held = heldSketch;
  if (!held) return;
  heldSketch = null;
  editor = held.editor;
  sketchRolledBack = held.rolledBack;
  sketchMesh = held.mesh;
  viewBeforeSketch = held.viewBefore;
  savedSketchData = held.saved;
  sketchResumed = held.resumed;
  store.set({ ...held.kept, sketch: held.editor.current, consultation: null, measure: null });
  viewport?.setPointerMode("sketch");
  viewport?.setBackground("plain");
  viewport?.setDatumLabels(false);
  if (sketchRolledBack) viewport?.setMesh(sketchMesh);
  const session = held.editor.current;
  const drawn = (entity: { id: number }) => !isCsysEntity(session.data, entity.id);
  const content = [...worldSegments(session.frame, session.data.entities, drawn, session.data.constraints), ...worldPoints(session.frame, session.data.entities, drawn)];
  viewport?.setFocus(content.length > 0 ? new Float32Array(content) : null);
  syncSketches();
  syncHighlights();
  drawSketch();
}

/** The graphics window the controller draws in, for overlays kept apart from the store. */
export const activeViewport = (): ViewportScene | null => viewport;

const attachListeners = new Set<() => void>();
/** Called when the controller's graphics window changes: what reads the view at mount may have found none. */
export const onViewportAttached = (listener: () => void): (() => void) => {
  attachListeners.add(listener);
  return () => void attachListeners.delete(listener);
};

export function attachViewport(scene: ViewportScene | null): void {
  if (scene === viewport) return;
  viewport?.setRayTraced(false);
  viewport?.lockRotationAbout(null);
  viewport = scene;
  if (store.get().rotationLock) store.set({ rotationLock: null });
  for (const listener of attachListeners) listener();
  if (!scene) return;
  scene.setWheelDirection(store.get().preferences.wheelZoomIn === "away" ? 1 : -1);
  scene.setMesh(store.get().mesh);
  scene.onViewChange(() => {
    // Arrowheads, axes and dashes have a size on screen: the sketch is redrawn when the zoom changes.
    if (redrawPending || (!editor && store.get().command?.kind !== "createSketch")) return;
    redrawPending = true;
    requestAnimationFrame(() => {
      redrawPending = false;
      drawSketch();
    });
  });
  scene.setStudioScene(store.get().studioScene);
  scene.setFloor(readFloor(store.get().document?.floor));
  scene.setSceneLights(readLights(store.get().document?.lights));
  scene.setRenderStyle(store.get().renderStyle);
  store.set({ rayTraceProblem: scene.rayTraceProblem(), graphicsCard: scene.graphicsCard() });
  void desktop?.graphicsCards?.().then((graphicsCards) => store.set({ graphicsCards }), () => {});
  if (!startedKnown) {
    startedKnown = true;
    startedWith = { ...startedWith, highPerformanceGpu: store.get().preferences.highPerformanceGpu };
    void desktop?.graphicsInterface?.().then((graphicsInterface) => {
      startedWith = { ...startedWith, graphicsInterface };
      store.set({ graphicsInterface });
    }, () => {});
  }
  scene.setRayTraceSettings(store.get().rayTraceSettings);
  scene.setRayTraced(store.get().rayTraced);
  scene.setPerspective(store.get().perspective);
  scene.setBackgroundSettings(store.get().background);
  scene.setViewMode(store.get().viewMode);
  applyAnalysis(scene);
  syncBodies();
  syncAll();
  attachAssemblyViewport(scene);
}

/** What a part that is not displayed is drawn from: what the engine gave for it, and what the user showed or hid in it. */
export interface PartPicture {
  document: PartDocumentState;
  mesh: Mesh | null;
  names: EntityNames | null;
  wire: WireframeMesh | null;
}

/** The part displayed as a picture, while what the store holds speaks of it alone: null while a component is the work part, whose features and curves the store holds placed in the assembly. */
export function displayedPicture(): PartPicture | null {
  const { document, mesh, names, wire } = store.get();
  if (!document || workPart()) return null;
  return { document: document as PartDocumentState, mesh, names, wire };
}

/** Set while `drawPicture` draws a part in its own window, away from any assembly it is the work part of. */
let picturing = false;

/**
 * Draws a part that is not displayed in `scene` by the code that draws the displayed one, so that
 * its window shows what the part would show displayed: bodies, sketches, datums, curves, points,
 * each hidden or shown as the user left it. Nothing is selected or previewed there. Its
 * components are drawn by the caller.
 */
export function drawPicture(scene: ViewportScene, picture: PartPicture): void {
  const attached = viewport;
  viewport = scene;
  picturing = true;
  try {
    store.seen({ document: picture.document, mesh: picture.mesh, names: picture.names, wire: picture.wire, bodyDisplay: displayFromDocument(picture.document), wirePreview: null, preview: null, selection: [], hover: null, sketch: null, command: null, measure: null }, () => {
      scene.setMesh(picture.mesh, (picture.names?.bodies ?? []).map((body) => drawnBody(body.name)));
      scene.setPreview(null);
      scene.setSketchDrawing(null);
      syncBodies();
      syncSketches();
      syncDatums();
      syncWire();
      syncPoints();
      scene.setHighlights([], []);
    });
  } finally {
    viewport = attached;
    picturing = false;
  }
  // The tables that turn a pick into an object were filled for the part drawn: filled again for the displayed one.
  if (attached) {
    syncSketches();
    syncDatums();
    syncWire();
    syncPoints();
    syncHighlights();
  }
}

const SKETCH_ACCEPTS: Accept[] = ["sketch", "curve", "sketchLine", "sketchPoint", "region"];

function sketchShown(candidate: Feature): boolean {
  const { selection, hover } = store.get();
  // A sketch a feature was built from is hidden, as its job is done, unless the user shows it,
  // a command is choosing one, or it is designated.
  const holeRule = (other: Feature) => ((other.params as { points?: { type?: string; sketch?: number }[] }).points ?? []).some((item) => item?.type === "rule" && item.sketch === candidate.id);
  const consumed = features().some((other) => (other.type === "extrude" || other.type === "revolve" || other.type === "hole") && !other.suppressed && (other.params.sketch === candidate.id || holeRule(other)));
  const choosing = activeStep()?.accepts.some((accept) => SKETCH_ACCEPTS.includes(accept)) ?? false;
  const designated = [...selection, hover].some((target) => target?.kind === "feature" && target.id === candidate.id);
  return storedVisibility()[candidate.id] ?? (!consumed || choosing || designated);
}

export function sketchVisible(id: number): boolean {
  const found = feature(id);
  return found?.type === "sketch" && sketchShown(found);
}

function syncSketches(): void {
  const editing = store.get().sketch?.featureId;
  curveTable = [];
  curveIds.clear();
  viewport?.setSketches(
    features().flatMap((candidate) => {
      if (candidate.type !== "sketch" || candidate.suppressed || candidate.inactive || !candidate.info.frame || candidate.id === editing || !sketchShown(candidate) || !layerDrawn(featureLayerState(candidate.id))) return [];
      const kept = candidate.params as StoredSketch;
      const stored = { ...kept, entities: withSolvedPositions(kept.entities, solvedEntitiesOf(candidate)) };
      const frame = candidate.info.frame;
      const drawn = (entity: SketchEntity) => shownFinished(stored, entity);
      const curves = stored.entities
        .filter((entity) => entity.type !== "point" && drawn(entity))
        .map((entity) => {
          curveTable.push({ sketch: candidate.id, entity: entity.id });
          curveIds.set(`${candidate.id}:${entity.id}`, curveTable.length);
          return { id: curveTable.length, segments: worldSegments(frame, stored.entities, (other) => other.id === entity.id, stored.constraints) };
        });
      // Only a point standing on its own is marked: the ends and centres of curves are not.
      const used = new Set(stored.entities.flatMap((entity) => [entity.p1, entity.p2, entity.center, ...(entity.points ?? [])].filter((id): id is number => id !== undefined)));
      const points = worldPoints(frame, stored.entities, (entity) => drawn(entity) && !used.has(entity.id));
      const style = featureLook(candidate.id);
      return [{ id: candidate.id, segments: worldSegments(frame, stored.entities, drawn, stored.constraints), points, curves, selectable: layerSelectable(featureLayerState(candidate.id)), ...(style ? { style } : {}) }];
    }),
  );
}

/** The features a dialog may refer to: those before the one it edits. */
function featuresInReach(): Feature[] {
  const editing = featureCommand()?.editing ?? null;
  const all = features();
  const index = editing === null ? -1 : all.findIndex((candidate) => candidate.id === editing);
  return (index < 0 ? all : all.slice(0, index)).filter((candidate) => !candidate.suppressed && !candidate.inactive && candidate.error === "");
}

/** The display settings saved in the part, by feature id (0: the absolute CSYS), a setting the engine does not hold being the default. */
function storedCsysDisplays(): Record<number, CsysDisplay> {
  const stored = store.get().document?.csysDisplay ?? {};
  const out: Record<number, CsysDisplay> = {};
  for (const [id, settings] of Object.entries(stored)) {
    out[Number(id)] = { size: settings.size ?? CSYS_DISPLAY.size, width: settings.width ?? CSYS_DISPLAY.width, color: settings.color ?? null };
  }
  // Edit Object Display on a datum CSYS gives its colour and width over those of CSYS Display.
  for (const id of Object.keys(store.get().document?.objectDisplay ?? {})) {
    const look = featureLook(Number(id));
    if (!look || (Number(id) !== ABSOLUTE_CSYS && typeOf(feature(Number(id))) !== "datumCsys")) continue;
    const own = out[Number(id)] ?? CSYS_DISPLAY;
    out[Number(id)] = { ...own, ...(look.width !== undefined ? { width: widthPixels(look.width, own.width) } : {}), ...(look.colour ? { color: [...look.colour] as [number, number, number] } : {}) };
  }
  return out;
}

/** Edit Object Display on a feature (a sketch, a datum, a curve, a point), as the graphics window draws it; none when nothing is set. */
function featureLook(id: number): DatumLook | undefined {
  const settings = store.get().document?.objectDisplay?.[id];
  if (!settings) return undefined;
  const shown = shownFrom(settings);
  return Object.keys(shown).length > 0 ? shown : undefined;
}

/** The datum planes, axes and coordinate systems of the part, as objects of the graphics window, with the extent the engine gives them. */
function syncDatums(): void {
  datumTable.clear();
  datumKinds.clear();
  const objects: DatumObject[] = [];
  const systems: DatumSystem[] = [];
  const { wire, wirePreview, sketch, wcsVisible } = store.get();
  const csysDisplay = storedCsysDisplays();
  const hidden = hiddenObjects();
  let next = FIRST_DATUM_OBJECT;
  const add = (kind: "datum" | "axis", picked: Picked): number => {
    datumTable.set(next, picked);
    datumKinds.set(next, kind);
    return next++;
  };
  const shown = (id: number) => !hidden.includes(`f${id}`);
  if (wire && !sketch) {
    const looked = (feature: number) => {
      const look = featureLook(feature);
      return look ? { look } : {};
    };
    for (const plane of wire.planes) if (shown(plane.feature)) objects.push({ id: add("datum", { kind: "datumFeature", id: plane.feature }), kind: "plane", frame: plane.frame, extent: plane.extent, ...looked(plane.feature) });
    for (const axis of wire.axes) if (shown(axis.feature)) objects.push({ id: add("axis", { kind: "datumFeature", id: axis.feature }), kind: "axis", point: axis.point, direction: axis.direction, extent: axis.extent, ...looked(axis.feature) });
    const drawsAbsolute = partDrawsAbsoluteCsys(workAbsoluteHidden() !== null, picturing);
    for (const system of wire.systems) {
      if (!shown(system.feature) || (!drawsAbsolute && system.feature === ABSOLUTE_CSYS)) continue;
      const axes = (["X", "Y", "Z"] as const).map((axis) => add("axis", { kind: "datumFeature", id: system.feature, axis })) as [number, number, number];
      // The planes of a system keep its axes: XY by X and Y, XZ by X and Z, YZ by Y and Z.
      const planes = (["XY", "XZ", "YZ"] as const).map((plane) => add("datum", { kind: "datumFeature", id: system.feature, plane })) as [number, number, number];
      // The pieces of DCS (0) are hidden under the keys of the absolute system, "axis:X" and "XY".
      const hiddenPart = (part: string) => hidden.includes(`f${system.feature}:${part}`) || (system.feature === ABSOLUTE_CSYS && hidden.includes(part.length === 1 ? `axis:${part}` : part));
      const shownAxes = (["X", "Y", "Z"] as const).map((axis) => !hiddenPart(axis)) as [boolean, boolean, boolean];
      const shownPlanes = (["XY", "XZ", "YZ"] as const).map((plane) => !hiddenPart(plane)) as [boolean, boolean, boolean];
      const parts = store.get().document?.objectDisplay?.[system.feature]?.parts;
      const lookOf = (part: CsysPart) => {
        const settings = parts?.[part];
        const look = settings ? shownFrom(settings) : {};
        return Object.keys(look).length > 0 ? look : undefined;
      };
      const looks = parts ? { axisLooks: (["X", "Y", "Z"] as const).map(lookOf), planeLooks: (["XY", "XZ", "YZ"] as const).map(lookOf) } : {};
      systems.push({ origin: system.origin, x: system.x, y: system.y, z: system.z, axes, planes, display: csysDisplay[system.feature] ?? CSYS_DISPLAY, ...(shownAxes.includes(false) ? { shownAxes } : {}), ...(shownPlanes.includes(false) ? { shownPlanes } : {}), ...looks });
    }
  }
  if (wirePreview) {
    for (const plane of wirePreview.planes) objects.push({ id: 0, kind: "plane", frame: plane.frame, extent: plane.extent, preview: true });
    for (const axis of wirePreview.axes) objects.push({ id: 0, kind: "axis", point: axis.point, direction: axis.direction, extent: axis.extent, preview: true });
    for (const system of wirePreview.systems) systems.push({ origin: system.origin, x: system.x, y: system.y, z: system.z, axes: [0, 0, 0], planes: [0, 0, 0], display: CSYS_DISPLAY, preview: true });
  }
  // Out of sketching the engine lists DCS (0) among the systems of the part, while the part keeps it.
  const absolute = (wire && !sketch) || store.get().document?.absoluteCsys === false ? null : (csysDisplay[ABSOLUTE_CSYS] ?? ABSOLUTE_CSYS_DISPLAY);
  viewport?.setDatumObjects(objects, new Set(hidden), systems, absolute);
  const frame = store.get().document?.wcs ?? wire?.wcs ?? null;
  // The axes of the WCS are designated only once it has left the absolute system, whose datum axes stand for the same directions until then.
  viewport?.setWcs(wcsVisible && !sketch ? frame : null, !isAbsolute(frame));
  syncRasterImages();
}

/** The pictures of raster images by `imageKey`, fetched once from the engine, which `doc.state` sends without them. */
const rasterPictures = new Map<string, Promise<string>>();

/** The raster images of the part, drawn under its curves; never picked. */
function syncRasterImages(): void {
  const { doc } = store.get();
  const hidden = hiddenObjects();
  const shown = features().flatMap((found) => {
    if (typeOf(found) !== "rasterImage" || found.suppressed || found.inactive || found.error !== "" || hidden.includes(`f${found.id}`)) return [];
    const info = found.info as unknown as RasterImageInfo;
    if (!info.corners || !info.imageKey) return [];
    return [{ id: found.id, info, params: found.params as unknown as RasterImageParams }];
  });
  if (doc === null || !viewport) return;
  const scene = viewport;
  void Promise.all(
    shown.map(async ({ id, info, params }): Promise<ShownRasterImage | null> => {
      let picture = rasterPictures.get(info.imageKey);
      if (!picture) {
        picture = engine.featureContent(doc, id).then((answer) => answer.content);
        void picture.catch(() => rasterPictures.delete(info.imageKey));
        rasterPictures.set(info.imageKey, picture);
      }
      const url = await picture.catch(() => null);
      if (url === null) return null;
      const pixels: PixelSettings = { colorMode: params.colorMode ?? "rgb", transparency: params.transparency ?? "fromImage", pixelColor: params.pixelColor ?? [255, 255, 255], tolerance: params.tolerance ?? 0 };
      return { id, key: info.imageKey, url, corners: info.corners, pixels, opacity: opacityOf(params.translucency ?? 0) };
    }),
  ).then((images) => scene.setRasterImages(images.filter((image): image is ShownRasterImage => image !== null)));
}

/** The points and the curves in space of the part, and those of the feature being defined. */
function syncWire(): void {
  const { wire, wirePreview, sketch } = store.get();
  const hidden = hiddenObjects();
  const patterns = new Map(flatPatterns(store.get().document?.features ?? []).map((pattern) => [pattern.feature, pattern]));
  const styleOf = (feature: number, edge: string): FlatPatternStyle | undefined => {
    const pattern = patterns.get(feature);
    const kind = pattern ? flatPatternKind(edge, pattern) : null;
    return kind ? FLAT_PATTERN_STYLES[kind] : undefined;
  };
  const display = (mesh: WireframeMesh | null, pickable: boolean): WireDisplay => ({
    edges: (mesh?.curves ?? [])
      .filter((curve) => !pickable || !hidden.includes(`f${curve.feature}`))
      .flatMap((curve) =>
        curve.edges.map((edge) => {
          const look: LineStyle | undefined = pickable ? featureLook(curve.feature) : undefined;
          return { id: pickable ? wireEdgePick(mesh!, edge) : 0, positions: mesh!.positions.subarray((edge.first ?? 0) * 3, ((edge.first ?? 0) + (edge.count ?? 0)) * 3), style: pickable ? styleOf(curve.feature, edge.name) : undefined, ...(look ? { look } : {}) };
        }),
      ),
    points: (mesh?.points ?? []).filter((point) => !pickable || !hidden.includes(`f${point.feature}`)).map((point) => point.at),
    pointColours: (mesh?.points ?? []).filter((point) => !pickable || !hidden.includes(`f${point.feature}`)).map((point) => (pickable ? featureLook(point.feature)?.colour : undefined)),
  });
  viewport?.setWire(sketch ? { edges: [], points: [] } : display(wire, true), wirePreview && !sketch ? display(wirePreview, false) : null);
}

/**
 * The points a step can take: point features always, and when a step asks for them the vertices
 * of the bodies and of the curves, the points of the sketches and the origins of coordinate systems.
 */
function syncPoints(): void {
  const { names, measure, wire, command } = store.get();
  // A point on a Visible Only layer is drawn by `syncWire` but offered to no step.
  const hidden = [...hiddenObjects(), ...features().filter((found) => !layerSelectable(featureLayerState(found.id))).map((found) => `f${found.id}`)];
  // The origin of a sketch is put on a vertex, the end of a curve, a point or the origin of a system.
  const row = command?.kind === "createSketch" ? undefined : activeStep();
  const byVertex: Accept[] = row?.row === "step" && row.intent === "edge" && store.get().intent.edge === "vertexEdges" ? ["vertex"] : [];
  const sketching = command?.kind === "createSketch" ? (command as SketchCommand) : undefined;
  const holding = sketching?.originMethod === "point" ? sketching.originPoint : null;
  const accepts: Accept[] = sketching ? (sketching.step === "origin" ? ["vertex", "wireVertex", "csysFeature", "sketchPoint"] : holding ? ["wireVertex", "csysFeature", "sketchPoint"] : []) : [...(row?.accepts ?? []), ...byVertex];
  pointTable.clear();
  pointPlaces.clear();
  const points: { id: number; at: Vec3 }[] = [];
  const measuring = measure?.kind === "objects";
  if (accepts.includes("vertex") || measuring || wcsOriginStep()) {
    if (vertices.names !== names && !vertices.loading) void loadVertices();
    if (vertices.names === names) for (const [id, at] of vertices.at) points.push({ id, at });
  }
  let next = EXTRA_POINT;
  const add = (picked: Picked, at: Vec3, owner: number | null) => {
    pointTable.set(next, picked);
    pointPlaces.set(next, { at, feature: owner });
    points.push({ id: next++, at });
  };
  if (!store.get().sketch) {
    if (accepts.includes("wireVertex") || measuring) {
      for (const curve of wire?.curves ?? []) if (!hidden.includes(`f${curve.feature}`)) for (const vertex of curve.vertices) add({ kind: "wireVertex", curve: curve.feature, name: vertex.name }, vertex.at, curve.feature);
    }
    if (accepts.includes("csysFeature") || measuring) for (const system of wire?.systems ?? []) if (!hidden.includes(`f${system.feature}`)) add({ kind: "datumFeature", id: system.feature }, system.origin, system.feature);
    for (const candidate of accepts.includes("sketchPoint") ? featuresInReach() : []) {
      if (candidate.type !== "sketch" || !candidate.info.frame || !sketchShown(candidate) || !layerSelectable(featureLayerState(candidate.id))) continue;
      const stored = candidate.params as StoredSketch;
      for (const entity of stored.entities) {
        if (entity.type !== "point" || (stored.csys && isCsysEntity({ csys: stored.csys }, entity.id))) continue;
        add({ kind: "sketchPoint", sketch: candidate.id, entity: entity.id }, toWorld(candidate.info.frame, [entity.x ?? 0, entity.y ?? 0]), candidate.id);
      }
    }
    // Last, so that a point wins over the end of a curve that lies on it.
    for (const point of wire?.points ?? []) if (!hidden.includes(`f${point.feature}`)) add({ kind: "pointFeature", id: point.feature }, point.at, point.feature);
  }
  // Past the origin step only the point held is kept, so that it stays highlighted.
  if (sketching && sketching.step !== "origin") {
    for (const [id, picked] of [...pointTable]) if (!holding || !samePicked(picked, holding)) pointTable.delete(id);
    viewport?.setPoints(points.filter((point) => pointTable.has(point.id)));
    return;
  }
  viewport?.setPoints(points);
}

/**
 * Where the vertices of the bodies are, once per state of the part and only when a step can take
 * vertices. An engine that does not list them yet is asked for each one as the point of that
 * vertex nearest to the origin.
 */
async function loadVertices(): Promise<void> {
  const { doc, names } = store.get();
  if (doc === null || !names) return;
  vertices = { names: vertices.names, at: vertices.at, loading: true };
  const at = new Map<number, Vec3>();
  const before = rolledBack ? (featureCommand()?.editing ?? undefined) : undefined;
  try {
    const listed = await engine.vertices(doc, before).catch((error: unknown) => (error instanceof EngineError ? null : Promise.reject(error)));
    if (listed) for (const vertex of listed) at.set(vertex.id, vertex.position);
    else {
      for (let id = 1; id <= Math.min(names.vertices.length, 800); id++) {
        at.set(id, (await engine.measureDistance(doc, { type: "vertex", id }, { type: "point", at: [0, 0, 0] }, before)).pointA);
        if (store.get().names !== names) break;
      }
    }
  } catch {
    at.clear();
  }
  vertices = { names, at, loading: false };
  if (store.get().names === names) {
    syncPoints();
    syncHighlights();
  } else syncPoints();
}

function featureLayerState(id: number): LayerState {
  return layerState(store.get().document?.layers, feature(id)?.layer);
}

function bodyLayerState(name: string | undefined): LayerState {
  const { document } = store.get();
  return layerState(document?.layers, document?.bodies.find((body) => body.name === name)?.layer);
}

/** The axes and planes of coordinate systems the part keeps hidden, as keys: "XY" and "axis:X" of the absolute system, "f3:X" and "f3:XY" of a feature's. */
export function storedHiddenParts(): string[] {
  return Object.entries(store.get().document?.csysDisplay ?? {}).flatMap(([id, settings]) =>
    (settings.hidden ?? []).map((part) => (Number(id) === 0 ? (part.length === 1 ? `axis:${part}` : part) : `f${id}:${part}`)),
  );
}

/** The system and the part named by a key of `storedHiddenParts`, or null for any other key. */
function storedPartOf(key: string): { feature: number; part: string } | null {
  const found = /^f(\d+):(X|Y|Z|XY|XZ|YZ)$/.exec(key);
  if (found) return { feature: Number(found[1]), part: found[2]! };
  const absolute = /^(?:axis:)?(X|Y|Z|XY|XZ|YZ)$/.exec(key);
  return absolute ? { feature: 0, part: absolute[1]! } : null;
}

/** Hide and Show of sketches, datums, curves and images the part keeps, by feature id, with the changes on their way to it. */
function storedVisibility(): Record<string, boolean> {
  const merged: Record<string, boolean> = { ...(store.get().document?.featureVisibility ?? {}) };
  for (const [id, visible] of [...Object.entries(sentVisibility), ...Object.entries(pendingVisibility)]) {
    if (visible === null) delete merged[id];
    else merged[id] = visible;
  }
  return merged;
}

/** Keys of the datums and curves hidden ("f3"), for the scene and the Part Navigator. */
function storedHiddenFeatures(): string[] {
  return Object.entries(storedVisibility()).flatMap(([id, visible]) => (visible ? [] : [`f${id}`]));
}

// Not sent yet, and sent but not read back in the state: both drawn at once.
let pendingVisibility: Record<string, boolean | null> = {};
let sentVisibility: Record<string, boolean | null> = {};
let visibilityQueued = false;

/**
 * Hides, shows or takes back the setting of features: kept by the part, saved with the file and undone
 * like any change. The changes of one command, made in a loop, are sent together as one step of undo.
 */
function setFeaturesVisible(changes: Record<number, boolean | null>): void {
  pendingVisibility = { ...pendingVisibility, ...changes };
  syncAll();
  if (visibilityQueued) return;
  visibilityQueued = true;
  queueMicrotask(sendVisibility);
}

function sendVisibility(): void {
  visibilityQueued = false;
  const asked = pendingVisibility;
  pendingVisibility = {};
  const { doc, document } = store.get();
  const before: Record<string, boolean | null> = { ...(document?.featureVisibility ?? {}), ...sentVisibility };
  const changed = Object.fromEntries(Object.entries(asked).filter(([id, visible]) => (before[id] ?? null) !== visible));
  if (doc === null || Object.keys(changed).length === 0) return syncAll();
  sentVisibility = { ...sentVisibility, ...changed };
  void run(async () => {
    try {
      await engine.setFeatureVisibility(doc, changed);
      const selection = store.get().selection;
      await refresh();
      store.set({ selection });
    } finally {
      for (const [id, visible] of Object.entries(changed)) if (sentVisibility[id] === visible) delete sentVisibility[id];
      syncAll();
    }
  });
}

/** The keys of the datums hidden for what the user hid and for what sits on an invisible layer. */
function hiddenObjects(): string[] {
  return [...storedHiddenFeatures(), ...storedHiddenParts(), ...features().filter((found) => !layerDrawn(featureLayerState(found.id))).map((found) => `f${found.id}`)];
}

/** How a body is drawn: as the user shows it, and as its layer lets it be. */
export function drawnBody(name: string): BodyDisplay {
  const shown = store.get().bodyDisplay[name] ?? {};
  const state = bodyLayerState(name);
  if (!layerDrawn(state)) return { ...shown, hidden: true };
  return layerSelectable(state) ? shown : { ...shown, unpickable: true };
}

/**
 * What a pick designates once layers are applied: nothing on a Visible Only layer. The scene lets
 * picks through such bodies; sketches, curves, points and datums are filtered here.
 */
export function selectablePick(pick: Pick | null): Pick | null {
  if (!pick || pick.kind === "handle") return pick;
  const ranges = store.get().names?.bodies ?? [];
  const within = (first: number, count: number) => pick.id >= first && pick.id < first + count;
  if (pick.kind === "face" || (pick.kind === "edge" && pick.id < WIRE_EDGE) || (pick.kind === "vertex" && pick.id < EXTRA_POINT)) {
    const body = ranges.find((range) => (pick.kind === "face" ? within(range.firstFace, range.faceCount) : pick.kind === "edge" ? within(range.firstEdge, range.edgeCount) : within(range.firstVertex, range.vertexCount)));
    return !body || layerSelectable(bodyLayerState(body.name)) ? pick : null;
  }
  const owner = ownerOf3d(pick);
  return owner === null || layerSelectable(featureLayerState(owner)) ? pick : null;
}

/** How faded a body is while the sides of joins are shown on others. */
export const JOIN_FADE = 85;

/** Edit Object Display while a slider or the colour picker moves: drawn on the bodies only, never sent to the engine. */
let displayPreview: { bodies: ReadonlySet<string>; look: PreviewedLook } | null = null;
type PreviewedLook = { colour?: Rgb; translucency?: number };

export function previewObjectsDisplay(targets: readonly DisplayTarget[], look: PreviewedLook | null): void {
  if (!look && !displayPreview) return;
  const bodies = new Set(targets.flatMap((target) => (!target.refused && "body" in target.object ? [target.object.body] : [])));
  displayPreview = look && bodies.size > 0 ? { bodies, look } : null;
  // The highlight of the selection would hide the look previewed: let go as a commit does.
  if (displayPreview && store.get().selection.length > 0) {
    store.set({ selection: [], shortcutAt: null });
    syncHighlights();
  }
  syncBodies();
}

/** Visual Material while a material is chosen or edited: drawn on its bodies or faces, never sent to the engine, until Apply. */
let visualPreview: { bodies: ReadonlySet<string>; faces: ReadonlySet<string>; record: VisualMaterialRecord } | null = null;

export function previewVisualMaterial(preview: { bodies: readonly string[]; faces: readonly string[]; record: VisualMaterialRecord } | null): void {
  const next = preview && preview.bodies.length + preview.faces.length > 0 ? { bodies: new Set(preview.bodies), faces: new Set(preview.faces), record: preview.record } : null;
  if (!next && !visualPreview) return;
  visualPreview = next;
  syncBodies();
  syncHighlights();
}

/** `shown` with the previewed material on the body, or on those of its faces previewed. */
function withVisualPreview(name: string, shown: BodyDisplay): BodyDisplay {
  const preview = visualPreview;
  if (!preview) return shown;
  if (preview.bodies.has(name)) return { ...shown, visual: { ...shown.visual, material: preview.record, source: "body" } };
  const range = store.get().names?.bodies.find((body) => body.name === name);
  const faceNames = store.get().names?.faces ?? [];
  if (!range) return shown;
  const ids = Array.from({ length: range.faceCount }, (_, k) => range.firstFace + k).filter((id) => preview.faces.has(faceNames[id - 1] ?? ""));
  if (ids.length === 0) return shown;
  const kept = (shown.visual?.faces ?? []).filter((face) => !ids.includes(face.id));
  return { ...shown, visual: { ...shown.visual, faces: [...kept, ...ids.map((id) => ({ id, name: faceNames[id - 1]!, material: preview.record }))] } };
}

/** The selection highlight would hide the material previewed: those bodies and faces are drawn without it meanwhile. */
function previewedPick(pick: Pick): boolean {
  if (!visualPreview || pick.kind !== "face") return false;
  if (visualPreview.faces.has(store.get().names?.faces[pick.id - 1] ?? "")) return true;
  const body = store.get().names?.bodies.find((range) => pick.id >= range.firstFace && pick.id < range.firstFace + range.faceCount);
  return body !== undefined && visualPreview.bodies.has(body.name);
}

function syncBodies(): void {
  const { names, document, joinSides } = store.get();
  const faded = (name: string, shown: BodyDisplay): BodyDisplay => (joinSides && !joinSides.bodies.includes(name) ? { ...shown, translucency: Math.max(shown.translucency ?? 0, JOIN_FADE) } : shown);
  const previewed = (name: string, shown: BodyDisplay): BodyDisplay => withVisualPreview(name, displayPreview?.bodies.has(name) ? { ...shown, ...displayPreview.look } : shown);
  viewport?.setBodyDisplay((names?.bodies ?? []).map((body) => ({ ...faded(body.name, previewed(body.name, drawnBody(body.name))), ...edgeLooks(body.name) })));
  const index = new Map((names?.bodies ?? []).map((body, at) => [body.name, at]));
  // Symbolic threads of the bodies shown; those of holes carry no axis to draw them along.
  const threads = (document?.bodies ?? []).flatMap((body) => (drawnBody(body.name).hidden ? [] : (body.threads ?? []).flatMap((thread) => (thread.start && thread.end ? [{ start: thread.start, end: thread.end, diameter: thread.internal ? thread.majorDiameter : thread.minorDiameter, body: index.get(body.name) }] : []))));
  viewport?.setThreads(threads);
}

/** What a held object occupies in the graphics window. */
function shownPicked(picked: Picked): Pick[] {
  switch (picked.kind) {
    case "face":
    case "edge":
    case "vertex":
      return picked.id > 0 ? [{ kind: picked.kind, id: picked.id }] : [];
    case "body":
      return bodyFaces(picked.name);
    case "datumPlane":
    case "datumAxis": {
      // DCS (0) is drawn among the systems of the part: an absolute plane or axis shows as its piece there.
      const drawn = shownPicked(picked.kind === "datumPlane" ? { kind: "datumFeature", id: ABSOLUTE_CSYS, plane: picked.name } : { kind: "datumFeature", id: ABSOLUTE_CSYS, axis: picked.name });
      if (drawn.length > 0) return drawn;
      return picked.kind === "datumPlane" ? [{ kind: "datum", id: DATUM_NAMES.indexOf(picked.name) + 1 }] : [{ kind: "axis", id: AXIS_NAMES.indexOf(picked.name) + 1 }];
    }
    case "datumFeature": {
      const drawnAbsolute = picked.id === ABSOLUTE_CSYS && [...datumTable.values()].some((object) => object.kind === "datumFeature" && object.id === ABSOLUTE_CSYS);
      if (picked.id === ABSOLUTE_CSYS && !drawnAbsolute) return AXIS_NAMES.map((_, k): Pick => ({ kind: "axis", id: k + 1 }));
      // A system as a whole shows by its axes; one of its axes or planes shows alone.
      const part = (object: Extract<Picked, { kind: "datumFeature" }>) => (picked.axis ? object.axis === picked.axis : picked.plane ? object.plane === picked.plane : !object.plane);
      const found = [...datumTable].flatMap(([id, object]): Pick[] => (object.kind === "datumFeature" && object.id === picked.id && part(object) ? [{ kind: datumKinds.get(id) ?? "datum", id }] : []));
      const origin = [...pointTable].flatMap(([id, object]): Pick[] => (!picked.axis && !picked.plane && samePicked(object, { kind: "datumFeature", id: picked.id }) ? [{ kind: "vertex", id }] : []));
      return [...found, ...origin];
    }
    case "wireEdge": {
      const { wire } = store.get();
      const found = wireEdgeNamed(wire, picked.curve, picked.name);
      return wire && found ? [{ kind: "edge", id: wireEdgePick(wire, found.edge) }] : [];
    }
    case "wireCurve": {
      const { wire } = store.get();
      return (wire?.curves.find((curve) => curve.feature === picked.id)?.edges ?? []).map((edge): Pick => ({ kind: "edge", id: wireEdgePick(wire!, edge) }));
    }
    case "wireVertex":
    case "pointFeature":
      return [...pointTable].flatMap(([id, object]): Pick[] => (samePicked(object, picked) ? [{ kind: "vertex", id }] : []));
    case "wcsAxis":
      return [{ kind: "axis", id: FIRST_WCS_AXIS + AXIS_NAMES.indexOf(picked.axis) }];
    case "location":
    case "embeddedPoint":
    case "fixedVector":
    case "fixedPlane":
    case "componentDatum":
      return [];
    case "componentBody":
      return componentBodyFaces(picked.occurrence, picked.body);
    case "feature":
      return expand({ kind: "feature", id: picked.id });
    case "sketch":
      return [{ kind: "sketch", id: picked.id }];
    case "curve": {
      const id = curveIds.get(`${picked.sketch}:${picked.entity}`);
      return id ? [{ kind: "curve", id }] : [];
    }
    case "sketchPoint":
      return [...pointTable].flatMap(([id, object]): Pick[] => (samePicked(object, picked) ? [{ kind: "vertex", id }] : []));
    case "region":
      return (picked.curves ?? []).flatMap((entity): Pick[] => {
        const id = curveIds.get(`${picked.sketch}:${entity}`);
        return id ? [{ kind: "curve", id }] : [];
      });
    case "rule":
      return ruleTargets(picked).shown;
    case "edgePoint":
      return picked.id > 0 ? [{ kind: "edge", id: picked.id }] : [];
  }
}

/** The ids of faces or edges by name, in the body given or in any. */
function idsNamed(kind: "face" | "edge", list: string[], body?: string): number[] {
  const names = store.get().names;
  if (!names) return [];
  const all = kind === "face" ? names.faces : names.edges;
  const range = body === undefined ? undefined : names.bodies.find((candidate) => candidate.name === body);
  return list.flatMap((name) => {
    const ids: number[] = [];
    all.forEach((candidate, k) => {
      const id = k + 1;
      const inside = !range || (kind === "face" ? id >= range.firstFace && id < range.firstFace + range.faceCount : id >= range.firstEdge && id < range.firstEdge + range.edgeCount);
      if (candidate === name && inside) ids.push(id);
    });
    return ids;
  });
}

function bodyRange(body: string | undefined) {
  const names = store.get().names;
  return body === undefined ? (names?.bodies.length === 1 ? names.bodies[0] : undefined) : names?.bodies.find((candidate) => candidate.name === body);
}

/** The free points of a sketch or of a feature, for a rule of points. */
function pointsOfFeature(id: number): { shown: Pick[]; count: number } {
  const found = feature(id);
  if (found?.type === "sketch") {
    const free = new Set(rules.freePoints(found.params.entities));
    const shown = [...pointTable].flatMap(([pickId, object]): Pick[] => (object.kind === "sketchPoint" && object.sketch === id && free.has(object.entity) ? [{ kind: "vertex", id: pickId }] : []));
    return { shown, count: free.size };
  }
  if (typeOf(found) === "point") return { shown: shownPicked({ kind: "pointFeature", id }), count: 1 };
  const curve = store.get().wire?.curves.find((candidate) => candidate.feature === id);
  const shown = [...pointTable].flatMap(([pickId, object]): Pick[] => (object.kind === "wireVertex" && object.curve === id ? [{ kind: "vertex", id: pickId }] : []));
  return { shown, count: curve?.vertices.length ?? 0 };
}

/**
 * What a rule held by a step takes on the part shown, and how many objects that is: as the engine
 * resolved it for the feature edited, while the rule is the one loaded; as worked out here otherwise.
 */
function ruleTargets(rule: RulePick): { shown: Pick[]; count: number | null } {
  const { names, mesh, wire } = store.get();
  const faces = (ids: number[]): Pick[] => ids.map((id) => ({ kind: "face", id }));
  const edges = (ids: number[]): Pick[] => ids.map((id) => ({ kind: "edge", id }));
  const seedId = rule.seed && (rule.seed.kind === "face" || rule.seed.kind === "edge" || rule.seed.kind === "vertex") ? rule.seed.id : 0;
  const owned = (kind: "face" | "edge", owner: number | undefined): number[] => {
    const facesOwned = (names?.faces ?? []).flatMap((name, index) => (ownerOfName(name) === owner ? [index + 1] : []));
    return kind === "face" ? facesOwned : [...new Set(facesOwned.flatMap((face) => (names ? rules.edgesOfFace(names, face) : [])))];
  };
  /** What a rule of curves takes from a sketch or a curve feature; null for a chain from an edge of a body. */
  const chained = (): Pick[] | null => {
    if (rule.rule === "featureCurves") return rule.feature === undefined ? [] : feature(rule.feature)?.type === "sketch" ? shownPicked({ kind: "sketch", id: rule.feature }) : shownPicked({ kind: "wireCurve", id: rule.feature });
    const seed = rule.seed;
    const tangent = rule.rule === "tangentCurves";
    if (seed?.kind === "curve") return chainOf(seed.sketch, seed.entity, tangent).flatMap((entity) => shownPicked({ kind: "curve", sketch: seed.sketch, entity }));
    if (seed?.kind === "wireEdge") {
      const found = wire ? wireEdgeNamed(wire, seed.curve, seed.name) : undefined;
      return found && wire ? wireChain(wire, found, tangent).flatMap((each) => shownPicked({ kind: "wireEdge", curve: each.curve.feature, name: each.edge.name })) : [];
    }
    return null;
  };
  const local = (): Pick[] => {
    // Chains of curves of sketches and in space need no body.
    if (!names) return rule.rule === "connectedCurves" || rule.rule === "tangentCurves" || rule.rule === "featureCurves" ? (chained() ?? []) : [];
    const range = bodyRange(rule.body ?? (seedId > 0 && rule.seed && rule.seed.kind !== "vertex" ? bodyOfEntity(context(), rule.seed.kind as "face" | "edge", seedId) : undefined));
    const all = (kind: "face" | "edge"): number[] => (range ? Array.from({ length: kind === "face" ? range.faceCount : range.edgeCount }, (_, k) => (kind === "face" ? range.firstFace : range.firstEdge) + k) : []);
    switch (rule.rule) {
      case "tangentFaces":
        return seedId > 0 && mesh ? faces(rules.tangentFaces(names, mesh, seedId)) : [];
      case "adjacentFaces":
        return seedId > 0 ? faces(rules.adjacentFaces(names, seedId)) : [];
      case "regionFaces": {
        const boundary = (rule.boundary ?? []).flatMap((face) => (face.kind === "face" && face.id > 0 ? [face.id] : []));
        return seedId > 0 ? faces(rules.regionFaces(names, seedId, boundary)) : [];
      }
      case "featureFaces":
        return faces(owned("face", rule.feature));
      case "bodyFaces":
        return faces(all("face"));
      case "tangentEdges":
        return seedId > 0 && mesh ? edges(rules.tangentEdges(names, mesh, seedId)) : [];
      case "faceEdges":
        return seedId > 0 ? edges(rules.edgesOfFace(names, seedId)) : [];
      case "vertexEdges": {
        const at = vertices.names === names ? vertices.at.get(seedId) : undefined;
        return at && mesh ? edges(rules.edgesAt(names, mesh, at)) : [];
      }
      case "featureEdges":
        return edges(owned("edge", rule.feature));
      case "bodyEdges":
        return edges(all("edge"));
      case "featureCurves":
        return chained() ?? [];
      case "connectedCurves":
      case "tangentCurves":
        return chained() ?? (seedId > 0 && mesh ? edges(rules.tangentEdges(names, mesh, seedId)) : []);
      default:
        return rule.feature === undefined ? [] : pointsOfFeature(rule.feature).shown;
    }
  };
  if (rule.of === "point") return { shown: rule.feature === undefined ? [] : pointsOfFeature(rule.feature).shown, count: rule.resolved?.count ?? (rule.feature === undefined ? 0 : pointsOfFeature(rule.feature).count) };
  if (rule.resolved && rule.of !== "curve" && names) {
    const shown = idsNamed(rule.of === "face" ? "face" : "edge", rule.resolved.names, rule.body).map((id): Pick => ({ kind: rule.of === "face" ? "face" : "edge", id }));
    return { shown, count: rule.resolved.count };
  }
  const shown = local();
  const curves = rule.rule === "featureCurves" && rule.feature !== undefined && feature(rule.feature)?.type === "sketch" ? (feature(rule.feature) as Extract<Feature, { type: "sketch" }>).params.entities.filter((entity) => entity.type !== "point" && !entity.construction).length : null;
  return { shown, count: rule.resolved?.count ?? curves ?? (shown.length > 0 || (rule.rule !== "tangentFaces" && rule.rule !== "tangentEdges") ? shown.length : null) };
}

/** How many objects a step holds, its rules counted by what they take, as `Select Face (n)` counts them. */
export function heldCount(state: CommandState, step: string): number {
  return heldBy(state.picks[step] ?? []);
}

function heldBy(picks: readonly Picked[]): number {
  return picks.reduce((sum, picked) => sum + (picked.kind === "rule" ? (ruleTargets(picked).count ?? 1) : 1), 0);
}

const SYNCHRONOUS: ReadonlySet<string> = new Set(["moveFace", "deleteFace", "offsetRegion", "replaceFace", "resizeBlend", "resizeHole", "linearDimension"]);


/**
 * Whether what the step in progress does not take may go to another step that waits. Not from a
 * section still empty: a plane or an axis picked then is not the section, and it is not quietly
 * make it the axis of a revolve.
 */
function handsOn(row: ReturnType<typeof activeStep>, state: CommandState): boolean {
  return !(row?.row === "step" && row.intent === "curve" && !row.optional && !stepDone(row, state));
}

/** What the step in progress takes, before the Type Filter; undefined with no command active. */
function stepKinds(): { kinds: PickKind[]; bodies: boolean } | undefined {
  const { command, measure, intent } = store.get();
  if (command?.kind === "createSketch") {
    const step = (command as SketchCommand).step;
    return { kinds: step === "origin" ? ["vertex", ...(store.get().pointSnap.enabled ? (["edge"] as PickKind[]) : [])] : step === "reference" ? ["edge", "axis", "face", "datum"] : ["face", "datum"], bodies: false };
  }
  // A distance measured with the Solid Body filter goes to the body of the face picked.
  if (measure) return { kinds: measure.kind === "body" ? ["face"] : ["face", "edge", "vertex", "datum", "axis"], bodies: true };
  const floor = store.get().floorPicking;
  if (floor && floorPicking()) return { kinds: floorStepKinds(floor), bodies: false };
  const state = featureCommand();
  if (!state) return undefined;
  const picking = state.kind === "wcsDynamics" ? state.values.picking : "";
  if (picking) return { kinds: picking === "origin" ? ["handle", "vertex", "edge", "face"] : ["handle", "edge", "face"], bodies: false };
  const row = activeStep(state);
  // The step in progress, and the required steps still waiting: a pick the first does not take goes to them.
  const def = defOf(state);
  const waiting = def && handsOn(row, state) ? stepsAt(def, state, context(), constructorScope()).filter((other) => other.id !== row?.id && !other.optional && !stepDone(other, state)) : [];
  const accepts = [...(row?.accepts ?? []), ...waiting.flatMap((other) => other.accepts)];
  const rule = row?.row === "step" && row.intent ? intent[row.intent] : "";
  const has = (...wanted: Accept[]) => wanted.some((accept) => accepts.includes(accept));
  const kinds: PickKind[] = ["handle"];
  // A rule that starts from a face takes a face where the step otherwise takes edges or curves.
  const fromFace = (row?.intent === "edge" && ["faceEdges", "featureEdges", "bodyEdges"].includes(rule)) || (row?.intent === "curve" && rule === "faceEdges") || sketchesOnFace(state, row, rule);
  if (has("face", "body", "componentBody", "feature", "faceHit") || fromFace || sketchesPoints(state, row)) kinds.push("face");
  if (sketchesPoints(state, row) && !has("datumPlane", "planeFeature", "csysFeature")) kinds.push("datum");
  if (has("edge", "wireEdge", "wireCurve", "edgePoint") || (row?.intent === "point" && rule === "featurePoints") || (row && takesPoints(row) && store.get().pointSnap.enabled)) kinds.push("edge");
  if (has("vertex", "sketchPoint", "csysFeature", "wireVertex", "pointFeature") || (row?.intent === "edge" && rule === "vertexEdges")) kinds.push("vertex");
  if (has("datumPlane", "planeFeature", "csysFeature")) kinds.push("datum");
  if (has("datumAxis", "axisFeature", "wcsAxis", "csysFeature")) kinds.push("axis");
  if (has("sketch", "curve", "sketchLine", "region") || (row?.intent === "point" && rule !== "single")) kinds.push("curve");
  return { kinds, bodies: has("body", "componentBody") };
}

/** The types of the Type Filter in effect: in a command, only those the step can use (`filtersInStep`). */
function filtersInEffect(): TypeFilter[] {
  const step = stepKinds();
  return step ? filtersInStep(filtersOf(store.get()), step.kinds, step.bodies) : filtersOf(store.get());
}

/** What the cursor may designate: what the step in progress takes, narrowed by the Type Filter. */
function pickFilter(): ReadonlySet<PickKind> | undefined {
  const step = stepKinds();
  if (step) return narrowKinds(filtersInStep(filtersOf(store.get()), step.kinds, step.bodies), step.kinds);
  return store.get().typeFilter === "none" ? new Set<PickKind>(["face", "edge", "vertex", "datum", "axis", "sketch", "handle"]) : narrowKinds(filtersOf(store.get()), ["face", "edge", "vertex", "datum", "axis", "sketch"]);
}

/** A step that takes curves and points designates a curve near its end, not the end: a point is taken only under the cursor. */
export function curvesFirst(): boolean {
  const state = featureCommand();
  const row = state && activeStep(state);
  if (!row) return false;
  return row.accepts.some((accept) => accept === "wireEdge" || accept === "wireCurve") && row.accepts.some((accept) => accept === "wireVertex" || accept === "vertex" || accept === "pointFeature" || accept === "sketchPoint");
}

/** Whether the point held as the origin has a mark of its own: a point at a place on an edge has none, the frame shown is its marker. */
const heldOrigin = (command: SketchCommand): boolean => !!command.originPoint && command.originMethod === "point" && !((command.originPoint.kind === "edge" || command.originPoint.kind === "wireEdge") && command.originPoint.at);

/** Shows what is selected and what is under the cursor, and what the dialog in progress has picked. */
export function syncHighlights(): void {
  const { command, selection, hover, sketch, measure } = store.get();
  if (sketch) {
    setCommandHighlights([], null);
    drawComponents();
    viewport?.setHighlights([], []);
    return;
  }
  const state = featureCommand(command);
  let picks = selection.flatMap(expand).filter((pick) => !previewedPick(pick));
  if (state) picks = Object.values(state.picks).flat().flatMap(shownPicked);
  // The bodies Delete Body takes are left out of its preview: highlighted, they would be drawn again over it.
  if (state?.kind === "deleteBody" && state.values.preview === "true") picks = [];
  picks = [...picks,...assemblyDatumPicks()];
  if (command?.kind === "createSketch") picks = [...[(command as SketchCommand).plane, (command as SketchCommand).reference].flatMap((pick) => (pick ? [pick] : [])), ...(heldOrigin(command as SketchCommand) ? shownPicked((command as SketchCommand).originPoint!) : [])];
  if (measure) picks = measure.kind === "body" ? measure.bodies.flatMap(measuredBodyFaces) : measure.objects.flatMap(measuredPicks);
  // Under the cursor: what the step in progress would take, which may be more than the object itself.
  const row = activeStep(state);
  const taken = hover && state && row ? interpret(hover, row, state, null).flatMap(shownPicked) : [];
  const under = taken.length > 0 ? taken : hover ? expand(hover) : [];
  // What is selected keeps the selection colour under the cursor.
  const meshing = store.get().meshingBodies.flatMap((name) => bodyFaces(name));
  const preselected = [...under, ...meshing].filter((pick) => !picks.some((other) => other.kind === pick.kind && other.id === pick.id));
  setCommandHighlights(state ? picks : [], state && taken.length > 0 ? preselected : null);
  drawComponents();
  const sides = store.get().joinSides;
  const problems = state?.error && refusal?.text === state.error ? refusal.faces.map((id): Pick => ({ kind: "face", id })) : [];
  const found = state ? store.get().foundFaces : null;
  const hovered = found ? found.hovered.map((id): Pick => ({ kind: "face", id })) : [];
  const shownSides = sides ? { source: sides.source, target: sides.target } : found && found.found.length > 0 ? { source: [], target: found.found } : null;
  viewport?.setHighlights(picks, [...preselected, ...hovered], shownSides && { source: shownSides.source.map((id) => ({ kind: "face", id })), target: shownSides.target.map((id) => ({ kind: "face", id })) }, problems);
  viewport?.setPickFilter(pickFilter(), curvesFirst());
}

/**
 * The line a face or an edge stands for as a vector, asked of the engine so that the preview takes the
 * same one as the feature: the axis of a cylindrical or conical face, the outward normal of a plane,
 * the direction of a straight edge, the axis of a circular one. The mesh cannot say it, and its mean
 * normal is meaningless round a cylinder. The answer comes later; the handles are drawn again then.
 */
const engineAxes = new Map<string, { point: Vec3; direction: Vec3 } | null>();
let engineAxesDoc: number | null = null;

function engineAxis(pick: Picked): { point: Vec3; direction: Vec3 } | null {
  if (pick.kind !== "face" && pick.kind !== "edge") return null;
  try {
    return engineAxisOf(axisRef(context(), pick));
  } catch {
    return null;
  }
}

function engineAxisOf(reference: AxisRef): { point: Vec3; direction: Vec3 } | null {
  const { doc } = store.get();
  if (doc === null) return null;
  if (engineAxesDoc !== doc) {
    engineAxes.clear();
    engineAnswers.clear();
    engineAxesDoc = doc;
  }
  const key = JSON.stringify(reference);
  if (engineAxes.has(key)) return engineAxes.get(key)!;
  engineAxes.set(key, null);
  void engine.evaluateAxis(doc, { reference }).then(
    (found) => {
      if (store.get().doc !== doc || engineAxes.get(key) !== null) return;
      engineAxes.set(key, found);
      syncHandles();
    },
    () => {},
  );
  return null;
}

const engineAnswers = new Map<string, unknown>();
let engineAnswersDoc: number | null = null;

/** What the engine says of a reference, asked once and kept until the part changes; the handles are drawn again when it answers. */
function engineAnswer<T>(key: string, ask: (doc: number) => Promise<T>): T | null {
  const { doc } = store.get();
  if (doc === null) return null;
  if (engineAnswersDoc !== doc) {
    engineAnswers.clear();
    engineAnswersDoc = doc;
  }
  if (engineAnswers.has(key)) return engineAnswers.get(key) as T | null;
  engineAnswers.set(key, null);
  void ask(doc).then(
    (found) => {
      if (store.get().doc !== doc || engineAnswers.get(key) !== null) return;
      engineAnswers.set(key, found);
      syncHandles();
    },
    () => {},
  );
  return null;
}

/** The outward normal of a face of the part at its point nearest `at`, which gives the side an offset of a sheet goes to. */
function faceNormalAt(face: number, at?: Vec3): { point: Vec3; normal: Vec3 } | null {
  let reference: Record<string, unknown>;
  try {
    reference = entityRef(context(), { kind: "face", id: face });
  } catch {
    return null;
  }
  return engineAnswer(JSON.stringify(["normal", reference, at ?? null]), (doc) => engine.evaluateNormal(doc, { face: reference, ...(at ? { at } : {}) }));
}

/** Where an instance of the pattern in progress falls, to draw its instance points. */
function directionOf(state: CommandState, id: string): { direction: Vec3; point: Vec3 } | null {
  const type = state.values[`${id}.type`] ?? "inferred";
  const sign = state.values[`${id}.reverse`] === "true" ? -1 : 1;
  const turned = (direction: Vec3, point: Vec3 = [0, 0, 0]) => ({ direction: direction.map((value) => value * sign) as Vec3, point });
  if (type !== "inferred") {
    if (!/^-?[xyz]c$/.test(type)) return null;
    const index = "xyz".indexOf(type.replace("-", "")[0]!);
    return turned([0, 1, 2].map((k) => (k === index ? (type.startsWith("-") ? -1 : 1) : 0)) as Vec3);
  }
  const picked = state.picks[id]?.[0];
  if (!picked) return null;
  if (picked.kind === "datumAxis") return turned([0, 1, 2].map((k) => (k === AXIS_NAMES.indexOf(picked.name) ? 1 : 0)) as Vec3);
  if (picked.kind === "face" || picked.kind === "edge") {
    const found = engineAxis(picked);
    return found && turned(found.direction, found.point);
  }
  if (picked.kind === "datumFeature") {
    const found = feature(picked.id);
    if (found?.type === "datumAxis" && found.info.axis) return turned(found.info.axis.direction, found.info.axis.point);
    if (found?.type === "datumPlane" && found.info.frame) return turned(found.info.frame.normal, found.info.frame.origin);
    if (found?.type === "datumCsys" && found.info.frame) return turned(picked.axis === "X" ? found.info.frame.x : picked.axis === "Y" ? found.info.frame.y : found.info.frame.normal, found.info.frame.origin);
  }
  if (picked.kind === "curve") {
    const sketch = feature(picked.sketch);
    const line = sketchEntity(picked.sketch, picked.entity);
    if (sketch?.type === "sketch" && sketch.info.frame && line?.type === "line") {
      const [a, b] = [toWorld(sketch.info.frame, pointAt(sketch.params.entities, line.p1)), toWorld(sketch.info.frame, pointAt(sketch.params.entities, line.p2))];
      const length = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]) || 1;
      return turned([(b[0] - a[0]) / length, (b[1] - a[1]) / length, (b[2] - a[2]) / length], a);
    }
  }
  return null;
}

/** The reference point of Pattern Feature: the middle of the faces its first feature made. */
function patternReference(state: CommandState): Vec3 | null {
  const { mesh, names } = store.get();
  const first = state.picks.features?.[0];
  if (first?.kind !== "feature" || !mesh || !names) return null;
  let [low, high]: [Vec3, Vec3] = [[Infinity, Infinity, Infinity], [-Infinity, -Infinity, -Infinity]];
  for (let i = 0; i < mesh.faceRanges.length; i += 3) {
    if (ownerOfName(names.faces[mesh.faceRanges[i]! - 1]) !== first.id) continue;
    for (let k = mesh.faceRanges[i + 1]!; k < mesh.faceRanges[i + 1]! + mesh.faceRanges[i + 2]!; k++) {
      const vertex = mesh.indices[k]! * 3;
      const at: Vec3 = [mesh.positions[vertex]!, mesh.positions[vertex + 1]!, mesh.positions[vertex + 2]!];
      low = low.map((value, axis) => Math.min(value, at[axis]!)) as Vec3;
      high = high.map((value, axis) => Math.max(value, at[axis]!)) as Vec3;
    }
  }
  return Number.isFinite(low[0]) ? (low.map((value, axis) => (value + high[axis]!) / 2) as Vec3) : null;
}

let markerInstances: [number, number][] = [];

/** The instance points of Pattern Feature: one per instance, clicked to leave that instance out. */
/** Where the embedded points a dialog holds are, once the engine has said so. */
function embeddedMarkers(state: CommandState | null): Marker[] {
  if (!state) return [];
  const def = defOf(state);
  if (!def) return [];
  return steps(def, state, context()).flatMap((step) =>
    (state.picks[step.id] ?? []).flatMap((picked, index): Marker[] => {
      const id = heldPointId(step.id, index);
      const at = state.values[`${id}.resolved`];
      return picked.kind === "embeddedPoint" && at && state.values[`${id}.resolvedFor`] === JSON.stringify(picked.params) ? [{ id: FIRST_MARKER + 2000 + index, at: JSON.parse(at) as Vec3, off: false }] : [];
    }),
  );
}

function syncMarkers(): void {
  const state = featureCommand();
  const setMarkers = (markers: Marker[]) => viewport?.setMarkers([...markers, ...embeddedMarkers(state)]);
  markerInstances = [];
  const { mesh, names } = store.get();
  // Where the section of an extrusion or a revolution is open, while a solid is asked for.
  if (state && (state.kind === "extrude" || state.kind === "revolve") && state.values.bodyType !== "sheet") {
    const open = sectionOpenEnds(state, context());
    const sketch = open ? feature(open.sketch) : undefined;
    const frame = sketch?.type === "sketch" ? sketch.info.frame : undefined;
    if (open && sketch?.type === "sketch" && frame) return void setMarkers(open.ends.map((end, k): Marker => ({ id: FIRST_MARKER + 1000 + k, at: toWorld(frame, pointAt(sketch.params.entities, end)), off: true })));
  }
  const first = state?.kind === "pattern" ? state.picks.features?.[0] : undefined;
  if (!state || first?.kind !== "feature" || !mesh || !names) return void setMarkers([]);
  const reference = patternReference(state);
  if (!reference) return void setMarkers([]);
  const value = (id: string): number => {
    const entry = readEntry(state.values[id] ?? "", context().expressions, fieldUnits(state, id));
    return "error" in entry ? NaN : entry.value;
  };
  const spacing = (key: string): { count: number; pitch: number } => {
    const kind = state.values[`spacing${key}`] ?? "countAndPitch";
    const [count, pitch, span] = [value(`count${key}`), value(`pitch${key}`), value(`span${key}`)];
    if (kind === "countAndSpan") return { count, pitch: key === "A" && Math.abs(span) === 360 ? span / count : span / Math.max(count - 1, 1) };
    if (kind === "pitchAndSpan") return { count: Math.floor(span / pitch + 1e-9) + 1, pitch };
    return { count, pitch };
  };
  const left = suppressedOf(state);
  const markers: Marker[] = [];
  const put = (i: number, j: number, at: Vec3) => {
    if (i === 0 && j === 0) return;
    markerInstances.push([i, j]);
    markers.push({ id: FIRST_MARKER + markerInstances.length - 1, at, off: left.some(([a, b]) => a === i && b === j) });
  };
  if (state.values.layout === "circular") {
    const axis = directionOf(state, "axis");
    const { count, pitch } = spacing("A");
    if (!axis || !(count >= 1) || !Number.isFinite(pitch)) return void setMarkers([]);
    const [k, p] = [axis.direction, axis.point];
    const v: Vec3 = [reference[0] - p[0], reference[1] - p[1], reference[2] - p[2]];
    for (let i = 1; i < Math.min(count, 500); i++) {
      // Rodrigues: v turned by the angle about the unit axis k.
      const angle = (i * pitch * Math.PI) / 180;
      const [c, s] = [Math.cos(angle), Math.sin(angle)];
      const dot = k[0] * v[0] + k[1] * v[1] + k[2] * v[2];
      const cross: Vec3 = [k[1] * v[2] - k[2] * v[1], k[2] * v[0] - k[0] * v[2], k[0] * v[1] - k[1] * v[0]];
      put(i, 0, [0, 1, 2].map((a) => p[a]! + v[a]! * c + cross[a]! * s + k[a]! * dot * (1 - c)) as Vec3);
    }
  } else {
    const first1 = directionOf(state, "direction1");
    const second = state.values.useDirection2 === "true" ? directionOf(state, "direction2") : null;
    const one = spacing("1");
    const two = second ? spacing("2") : { count: 1, pitch: 0 };
    if (!first1 || !(one.count >= 1) || !Number.isFinite(one.pitch) || !(two.count >= 1)) return void setMarkers([]);
    const range = (count: number, symmetric: boolean) => Array.from({ length: Math.min(symmetric ? 2 * count - 1 : count, 500) }, (_, k) => (symmetric ? k - (count - 1) : k));
    for (const i of range(one.count, state.values.symmetric1 === "true")) {
      for (const j of range(two.count, state.values.symmetric2 === "true")) {
        put(i, j, [0, 1, 2].map((a) => reference[a]! + i * one.pitch * first1.direction[a]! + (second ? j * two.pitch * second.direction[a]! : 0)) as Vec3);
      }
    }
  }
  setMarkers(markers);
}

/** An instance point was clicked: that instance is left out, or taken back. */
function toggleInstance(marker: number): void {
  const state = featureCommand();
  const instance = markerInstances[marker - FIRST_MARKER];
  if (!state || !instance) return;
  const left = suppressedOf(state);
  const without = left.filter(([i, j]) => i !== instance[0] || j !== instance[1]);
  setValue("suppressed", JSON.stringify(without.length === left.length ? [...left, instance] : without));
}

function drawSketch(): void {
  const { sketch, command } = store.get();
  if (!viewport) return;
  if (sketch) viewport.setSketchDrawing(buildDrawing(sketch, viewport.unitsPerPixel()));
  else if (command?.kind === "createSketch" && (command as SketchCommand).frame) viewport.setSketchDrawing(buildFramePreview((command as SketchCommand).frame!, (command as SketchCommand).origin, viewport.unitsPerPixel()));
  else viewport.setSketchDrawing(null);
}

/**
 * The displayed part itself as last read whole, its own document beside the work part's that the store may hold, and
 * `engine.changes()` before it was read: while that count stands, it is what the engine holds.
 */
let shownWhole: { doc: number; document: PartDocumentState; mesh: Mesh | null; names: EntityNames | null; changes: number } | null = null;

const wholeShown = (): typeof shownWhole => {
  const { doc, mesh, names } = store.get();
  return shownWhole && shownWhole.doc === doc && shownWhole.mesh === mesh && shownWhole.names === names ? shownWhole : null;
};

/** `engine.changes()` before the displayed part was read, or null when the store may hold something read since. */
export function displayedChanges(): number | null {
  const whole = wholeShown();
  return whole && !workPart() && whole.document === store.get().document ? whole.changes : null;
}

/** The displayed part's own document, bodies and names, read whole while a component is its work part. */
export function displayedWhole(): { document: PartDocumentState; mesh: Mesh | null; names: EntityNames | null } | null {
  const whole = wholeShown();
  return whole && workPart() ? { document: whole.document, mesh: whole.mesh, names: whole.names } : null;
}

/**
 * `workPartOnly`: after the work part changed and nothing else, so that the bodies of the part are those read before
 * when its revision has not moved, the sets of its components those read at the same revisions, and nothing is saved.
 */
export async function refresh(options: { workPartOnly?: boolean } = {}): Promise<void> {
  taintedRestart.changed();
  const { doc } = store.get();
  if (doc === null) return;
  const changes = engine.changes();
  const document = await engine.documentState(doc);
  const whole = wholeShown();
  const held = options.workPartOnly && whole?.document.revision === (document as Partial<PartDocumentState>).revision ? whole : null;
  const [mesh, names] = held ? [held.mesh, held.names] : document.hasSolid ? await Promise.all([engine.tessellate(doc, LINEAR_DEFLECTION), engine.entityNames(doc)]) : [null, null];
  const undrawn = undrawnStatus([mesh]);
  if (undrawn) store.set({ status: undrawn });
  await loadAssembly(doc, (document as PartDocumentState).assembly, held !== null);
  noteWorkRevision();
  // With a component as the work part, the Part Navigator and every feature command speak of its history;
  // its sketches, datums, points and curves are drawn and picked where the component is.
  const work = workPart();
  const wire = work ? placedWireframe(await engine.tessellateWireframe(work.doc, LINEAR_DEFLECTION), work.matrix) : await engine.tessellateWireframe(doc, LINEAR_DEFLECTION);
  const inWork = work ? await engine.documentState(work.doc) : null;
  const modelled = work && inWork ? { ...inWork, features: placedFeatures(inWork.features, work.matrix) } : document;
  // Entity ids belong to one state of the solid: after any change the previous
  // selection designates nothing, except whole features.
  const kept = store.get().selection.filter((target) => (target.kind === "feature" && modelled.features.some((candidate) => candidate.id === target.id)) || (target.kind === "component" && componentAt(store.get().assembly?.components ?? [], target.path) !== undefined));
  rolledBack = false;
  engineAxes.clear();
  store.set({ document: modelled, mesh, names, wire, wirePreview: null, preview: null, selection: kept, hover: null, quickPick: null, shortcutAt: null, dirty: true, bodyDisplay: displayFromDocument(document), namedViews: document.namedViews ?? [], sections: document.sections ?? [], displayedWcs: document.wcs ?? null, savedLayouts: readSavedLayouts(document.layouts) });
  shownWhole = { doc, document: document as PartDocumentState, mesh, names, changes };
  localStorage.setItem(DIRTY_KEY, "1");
  // The part survives a reload of the page, and a restart of the engine with its undo history.
  // An assembly comes back from its own file, which holds its parts.
  if (!held) autosave(doc);
  viewport?.setMesh(mesh, (names?.bodies ?? []).map((body) => drawnBody(body.name)));
  viewport?.setPreview(null);
  syncBodies();
  syncAll();
  drawComponents();
  if (store.get().measure) void remeasure(true);
}

/**
 * `refresh` for a change that leaves the bodies as they are: a study and what it holds, a material.
 * The bodies are neither tessellated nor named again; a change that moved a feature takes the whole `refresh`.
 */
export async function refreshDocument(): Promise<void> {
  const { doc, document: before } = store.get();
  if (doc === null) return;
  if (workPart() || !before) return refresh();
  const document = await engine.documentState(doc);
  if (!bodiesKept(before, document)) return refresh();
  taintedRestart.changed();
  // The engine client gives the assembly it holds, the same object, while its revision has not moved.
  const assembly = (document as PartDocumentState).assembly;
  if (assembly !== (before as PartDocumentState).assembly) await loadAssembly(doc, assembly);
  store.set({ document, preview: null, hover: null, quickPick: null, shortcutAt: null, dirty: true, bodyDisplay: displayFromDocument(document) });
  shownWhole = null;
  localStorage.setItem(DIRTY_KEY, "1");
  autosave(doc);
  syncBodies();
  syncAll();
}

/**
 * `refresh` for a part displayed again whose picture is not behind the engine: what it showed when left is shown again,
 * its components from the meshes and datums kept by revision. Nothing changed, so nothing is saved again.
 */
export async function revisit(picture: PartPicture, changes: number | null): Promise<void> {
  taintedRestart.changed();
  const { doc } = store.get();
  if (doc === null) return;
  const { document, mesh, names, wire } = picture;
  shownWhole = changes === null ? null : { doc, document, mesh, names, changes };
  await loadAssembly(doc, document.assembly, true);
  noteWorkRevision();
  const kept = store.get().selection.filter((target) => target.kind === "feature" && document.features.some((candidate) => candidate.id === target.id));
  rolledBack = false;
  engineAxes.clear();
  store.set({ document, mesh, names, wire, wirePreview: null, preview: null, selection: kept, hover: null, quickPick: null, shortcutAt: null, bodyDisplay: displayFromDocument(document), namedViews: document.namedViews ?? [], sections: document.sections ?? [], displayedWcs: document.wcs ?? null, savedLayouts: readSavedLayouts(document.layouts) });
  viewport?.setMesh(mesh, (names?.bodies ?? []).map((body) => drawnBody(body.name)));
  viewport?.setPreview(null);
  syncBodies();
  syncAll();
  drawComponents();
}

/** The session in memory for a restart of the engine, and the part in the browser's storage for a reload of the page. */
function autosave(doc: number): void {
  const generation = autosaveGeneration;
  void engine.saveSession(true).then(
    (session) => {
      if (generation === autosaveGeneration) lastSession = session;
    },
    () => {},
  );
  void engine.savePooled(doc).then(
    (saved) => {
      if (generation !== autosaveGeneration) return;
      lastContent = saved;
      autosaveOfThisPage = true;
      autosaveStore.save(saved);
    },
    (error: unknown) => {
      // Refused by the engine rather than written without parts the structure only left unloaded: said, the last copy kept.
      if (generation === autosaveGeneration && error instanceof EngineError && error.message.includes("left unloaded by Structure Only")) store.set({ status: `The automatic save keeps its last copy: ${error.message}` });
    },
  );
}

export const AUTOSAVE_REFUSED = "The automatic save cannot hold this part: a reload of the page would not bring it back. Save it to a file";
export const AUTOSAVE_UNAVAILABLE = "The browser does not let this page keep an automatic save (a private window, or storage blocked): a reload of the page would not bring the part back. Save it to a file";

function browserStorage(): Storage | undefined {
  try {
    return window.localStorage;
  } catch {
    return undefined;
  }
}

function browserSession(): Storage | undefined {
  try {
    return window.sessionStorage;
  } catch {
    return undefined;
  }
}

function browserLocks(): TabLocks | undefined {
  try {
    return navigator.locks ?? undefined;
  } catch {
    return undefined;
  }
}

function browserDatabases(): IDBFactory | undefined {
  try {
    return window.indexedDB ?? undefined;
  } catch {
    return undefined;
  }
}

/** The last copy kept stays when a write fails; the session in memory is unaffected. Said once, until a copy is kept again. */
const autosaveStore = createAutosaveStore(browserDatabases(), browserStorage(), { locks: browserLocks(), ready: formerStorageCopied });
autosaveStore.onOutcome = (outcome) => {
  // A part that named a text the store lost is written again at once, the texts asked of the engine.
  if (outcome === "full" || outcome === "unavailable") store.set({ status: outcome === "full" ? AUTOSAVE_REFUSED : AUTOSAVE_UNAVAILABLE });
};
keepTextsIn(engine, autosaveStore, () => {
  const { doc } = store.get();
  if (doc !== null) autosave(doc);
});
window.addEventListener("pagehide", () => autosaveStore.flushNow());

const reloadGuard = new ReloadGuard();

/**
 * Gives the documents back to the new engine inside the held turn of requests: every document under
 * its id, so that the windows showing them show them again, or the displayed part alone.
 */
function reloadWith(own: <T>(call: () => Promise<T>) => Promise<T>): Promise<Reload> {
  dropPreview();
  return reloadDocuments(lastSession, lastContent, reloadGuard, {
    restore: async (saved) => {
      const ready = await engine.withTexts(saved);
      const { documents, problems } = await own(() => engine.restoreSession(ready));
      const doc = store.get().doc;
      return { restored: doc === null ? documents.length > 0 : documents.includes(doc), documents: documents.length, history: !problems.some((problem) => problem.type === "history") };
    },
    reopen: async (saved) => {
      const texts = await engine.textsOf(saved.keys ?? saved.contents.keys(), saved.contents);
      return own(() => engine.loadDocument(saved.content, { contents: texts }));
    },
    fresh: () => own(() => engine.createDocument()),
    lost: (error) => error instanceof SessionLost,
  });
}

/** Shows the reloaded documents and tells the user once. */
async function showReloaded(reload: Reload, cause: RestartCause): Promise<void> {
  try {
    const said = reloadMessage(reload, cause);
    if (reload.kind === "givenUp" || reload.kind === "lostAgain") {
      if (said) store.set({ alert: said });
      return;
    }
    if (reload.kind === "part" || reload.kind === "empty") await onlyPart(reload.doc, store.get().fileName);
    suspended = null;
    nested = null;
    store.set({ command: null, preview: null, wirePreview: null, pointDialog: null });
    viewport?.setPreview(null);
    viewport?.setHandles([]);
    viewport?.setMarkers([]);
    await refresh();
    // A restart at an idle moment cut nothing: the status bar says it. One under a request lost that request: an alert.
    if (said) store.set(cause === "tainted" ? { status: said } : { alert: said });
  } catch (error) {
    store.set({ alert: `The modelling engine was restarted and the part could not be reopened. Reload the page. ${message(error)}` });
  }
}

/**
 * The engine lost the documents: they are given back as they were after the last completed action.
 * A reload that ends the engine again is not tried again for the same documents.
 */
async function recover(): Promise<void> {
  // With no document open nothing was lost: the next part is made in the new engine.
  if (recovering || !documentsOpen()) return;
  recovering = true;
  taintedRestart.replaced();
  let reload: Reload | null = null;
  try {
    // Kept, so that the guard knows it again: each load of the autosave is a new object.
    if (autosaveOfThisPage) lastContent ??= await autosaveStore.load().catch(() => null);
    reload = await turns.hold(reloadWith);
  } catch (error) {
    store.set({ alert: `The modelling engine was restarted and the part could not be reopened. Reload the page. ${message(error)}` });
  } finally {
    recovering = false;
  }
  if (reload) await showReloaded(reload, "lost");
}

/** Something failed outside of any action that reports its own refusals: it is said, never swallowed. */
export function reportFailure(reason: unknown): void {
  if (reason instanceof SessionLost) return void recover();
  // The browser reports this one about its own layout pass; nothing was lost.
  if (String(reason instanceof Error ? reason.message : reason).startsWith("ResizeObserver")) return;
  store.set({ busy: false, alert: `Something went wrong and the last action may not have been carried out. ${message(reason)}` });
}

function applyPreferences(preferences: Preferences): void {
  setLanguage(preferences.language);
  applyTheme(document.documentElement, THEMES[preferences.theme]);
  viewport?.setWheelDirection(preferences.wheelZoomIn === "away" ? 1 : -1);
  viewport?.refreshTheme();
  syncAll();
  syncHandles();
}

/** Reads what the user chose on an earlier visit. Called before anything is drawn. */
export function loadPreferences(): void {
  const read = (): Partial<Preferences> => {
    try {
      return JSON.parse(localStorage.getItem(PREFERENCES_KEY) ?? "{}") as Partial<Preferences>;
    } catch {
      return {};
    }
  };
  const saved = read();
  const initial = store.get().preferences;
  const preferences: Preferences = { theme: typeof saved.theme === "string" && Object.hasOwn(THEMES, saved.theme) ? (saved.theme as ThemeName) : initial.theme, wheelZoomIn: saved.wheelZoomIn === "toward" || saved.wheelZoomIn === "away" ? saved.wheelZoomIn : initial.wheelZoomIn, ctrlDoubleClickFit: typeof saved.ctrlDoubleClickFit === "boolean" ? saved.ctrlDoubleClickFit : initial.ctrlDoubleClickFit, emphasizeWorkPart: typeof saved.emphasizeWorkPart === "boolean" ? saved.emphasizeWorkPart : initial.emphasizeWorkPart, displayAsEntirePart: typeof saved.displayAsEntirePart === "boolean" ? saved.displayAsEntirePart : initial.displayAsEntirePart, showModelViewNames: typeof saved.showModelViewNames === "boolean" ? saved.showModelViewNames : initial.showModelViewNames, resourceBarSide: saved.resourceBarSide === "right" ? "right" : "left", highPerformanceGpu: typeof saved.highPerformanceGpu === "boolean" ? saved.highPerformanceGpu : initial.highPerformanceGpu, language: LANGUAGE_CHOICES.some(([choice]) => choice === saved.language) ? saved.language! : initial.language };
  const view = loadViewSettings();
  let rayTraceSettings = DEFAULT_RAY_TRACE_SETTINGS;
  try {
    rayTraceSettings = readRayTraceSettings(JSON.parse(localStorage.getItem(RAY_TRACE_KEY) ?? "null"));
  } catch {
    // Unreadable or blocked storage: the defaults.
  }
  viewerScene = view.studio;
  store.set({ preferences, renderStyle: view.style, perspective: view.perspective, background: view.background, studioScene: view.studio, rayTraceSettings });
  applyPreferences(preferences);
}

/** Ray Traced Studio Preferences: applied to every graphics window at once and kept for the next visits. */
export function setRayTraceSettings(patch: Partial<RayTraceSettings>): void {
  const rayTraceSettings = { ...store.get().rayTraceSettings, ...patch };
  store.set({ rayTraceSettings });
  try {
    localStorage.setItem(RAY_TRACE_KEY, JSON.stringify(rayTraceSettings));
  } catch {
    // Kept for this visit only.
  }
  viewport?.setRayTraceSettings(rayTraceSettings);
}

// The graphics settings the shell started with: a change counts at the next start only.
let startedKnown = false;
let startedWith: GraphicsSettings = { highPerformanceGpu: true, graphicsInterface: null };

function noteGraphicsChange(): void {
  if (!desktop?.restart) return;
  const { preferences, graphicsInterface } = store.get();
  const restartPending = restartNeeded(startedWith, { highPerformanceGpu: preferences.highPerformanceGpu, graphicsInterface });
  if (restartPending === store.get().restartPending) return;
  store.set({ restartPending, ...(restartPending ? { status: "Applies after a restart" } : {}) });
}

/** Kept by the desktop shell for its next start. */
export function setGraphicsInterface(chosen: GraphicsInterface): void {
  store.set({ graphicsInterface: chosen });
  void desktop?.setGraphicsInterface?.(chosen);
  noteGraphicsChange();
}

export function setPreferences(patch: Partial<Preferences>): void {
  const preferences = { ...store.get().preferences, ...patch };
  store.set({ preferences });
  localStorage.setItem(PREFERENCES_KEY, JSON.stringify(preferences));
  applyPreferences(preferences);
  if ("emphasizeWorkPart" in patch || "displayAsEntirePart" in patch) drawComponents();
  if ("highPerformanceGpu" in patch) {
    void desktop?.setHighPerformanceGpu?.(preferences.highPerformanceGpu);
    noteGraphicsChange();
  }
}

export const togglePreferences = (open = !store.get().preferencesOpen) => store.set({ preferencesOpen: open });

// --- file -------------------------------------------------------------------------

// A file opened while the session of the previous page is coming back waits for it: restoring the tabs would overwrite the one it opens.
let started: Promise<void> = Promise.resolve();

export function start(): Promise<void> {
  started = run(async () => {
    const info = await engine.hello();
    store.set({ info });
    engineAnswered(info, engine);
    // A start of the application opens an empty part; only a reload of the page brings the previous parts back.
    const reloaded = reloadedVisit(browserSession(), await desktop?.launch?.().catch(() => undefined));
    if (await restoreWindows(reloaded)) {
      await adoptBrowserStores();
      return void (await resumeSketch());
    }
    if (!reloaded) return startAnew();
    // The previous visit ended with every part closed: it starts again with none.
    if (noPartsLeft()) return;
    let saved: LoadedAutosave | null = null;
    try {
      saved = await autosaveStore.load();
    } catch (error) {
      if (!(error instanceof MissingContent)) throw error;
      await autosaveStore.setAside(error.loaded);
      store.set({ alert: `The part of the previous session could not be reopened and was set aside: ${error.message}.` });
    }
    if (saved) {
      try {
        // Drawn from the saved facets while the engine builds the part; replaced once it is shown.
        await askedForPicture((replied) => drawSavedPicture(engine, saved.content, saved.contents, replied));
        const doc = await engine.loadDocument(saved.content, { contents: saved.contents, load: loadOptions().load });
        dropSavedPictureOnceDrawn(fitView);
        await displayPart(doc, { name: localStorage.getItem(NAME_KEY) ?? "model1", dirty: localStorage.getItem(DIRTY_KEY) === "1" });
        await adoptBrowserStores();
        await resumeSketch();
        return;
      } catch (error) {
        dropSavedPicture();
        // The part that could not be reopened is kept aside rather than lost.
        await autosaveStore.setAside(saved);
        store.set({ alert: `The part of the previous session could not be reopened and was set aside. ${message(error)}` });
      }
    }
    await createPart();
  });
  return started;
}

// The autosave of the previous start, held until Recover Session: the new part's autosave replaces it in the browser.
let recoverable: { part: LoadedAutosave; name: string } | null = null;
// After a new start the browser's autosave belongs to the previous one until this page writes its own.
let autosaveOfThisPage = true;

async function startAnew(): Promise<void> {
  autosaveOfThisPage = false;
  const unsaved = localStorage.getItem(DIRTY_KEY) === "1" && !noPartsLeft();
  const name = localStorage.getItem(NAME_KEY) ?? "model1";
  const part = unsaved ? await autosaveStore.load().catch(() => null) : null;
  await createPart();
  if (!part) return;
  recoverable = { part, name };
  store.set({ recoverable: true, status: "Unsaved work of the previous session: File > Recover Session" });
}

/** File > Recover Session: the part the previous start left with changes no file holds, in a tab of its own. */
export function recoverSession(): void {
  const kept = recoverable;
  if (!kept || sketchInProgress()) return;
  void run(async () => {
    const doc = await engine.loadDocument(kept.part.content, { contents: kept.part.contents, load: loadOptions().load });
    recoverable = null;
    store.set({ recoverable: false });
    const blank = untouched() ? store.get().doc : null;
    await displayPart(doc, { name: kept.name, dirty: true, displayStack: [], assembly: false });
    if (blank !== null) await closePart(blank);
    fitView();
    store.set({ status: `${kept.name} recovered` });
    autosave(doc);
  });
}

/** The last part closed: nothing speaks of it any more, and neither a reload nor a restarted engine brings it back. */
export function showNoPart(): void {
  styleBeforeStudio = "shadedEdges";
  dropPreview();
  lastContent = null;
  lastSession = null;
  autosaveGeneration++;
  autosaveStore.clear();
  viewport = null;
  filterBeforeStep = null;
  store.set({
    ...SELECTION_DEFAULTS,
    stepFilters: null,
    doc: null,
    document: null,
    mesh: null,
    preview: null,
    names: null,
    wire: null,
    wirePreview: null,
    selection: [],
    hover: null,
    command: null,
    panel: null,
    measure: null,
    menu: null,
    quickPick: null,
    shortcutAt: null,
    information: null,
    faceAnalysis: null,
    assembly: null,
    assemblies: false,
    assemblyDialog: null,
    fastenerDialog: null,
    reusableDialog: null,
    setsDialog: null,
    explosionDialog: null,
    workViewExplosion: {},
    explodedView: null,
    ...noPartWorkbench(),
    navigatorTab: "part",
    displayStack: [],
    namedViews: [],
    savedLayouts: [],
    sections: [],
    displayedWcs: null,
    clipSection: null,
    sectionClipped: false,
    sectionOpen: false,
    sectionPicking: null,
    floorPicking: null,
    turntablePicking: false,
    turntableVector: null,
    rotationPicking: false,
    bodyDisplay: {},
    selectedConstraint: null,
    freedomsShown: [],
    dirty: false,
    fileName: "",
    status: "",
  });
}

/** Whether the part has changes no file holds, remembered across a reload with the part itself. */
export const markSaved = (saved: boolean, fileName: string): void => setSaved(saved, fileName);

/**
 * After a save of some files only: each tab, and the Modified column of the displayed assembly, as
 * the engine now counts them; `unwritten`, documents whose file the disk refused.
 */
export async function refreshSavedFlags(unwritten: ReadonlySet<number> = new Set()): Promise<void> {
  const parts = store.get().openParts;
  const saved = await Promise.all(parts.map((part) => (unwritten.has(part.doc) ? Promise.resolve(false) : engine.partDocumentState(part.doc).then((state) => state.saved ?? !part.dirty, () => !part.dirty))));
  const { doc } = store.get();
  store.set({ openParts: store.get().openParts.map((part) => {
    const index = parts.findIndex((each) => each.doc === part.doc);
    return index < 0 || part.doc === doc || part.dirty === !saved[index] ? part : { ...part, dirty: !saved[index] };
  }) });
  const shown = parts.findIndex((each) => each.doc === doc);
  setSaved(shown >= 0 ? saved[shown]! : !store.get().dirty, store.get().fileName, true);
}

function setSaved(saved: boolean, fileName = store.get().fileName, components = false): void {
  store.set({ dirty: !saved, fileName });
  // Saving an assembly saves its parts without changing their revisions: only the assembly state says they are saved.
  const { doc, assembly } = store.get();
  if ((saved || components) && doc !== null && assembly !== null) {
    void engine.assemblyState(doc).then(
      (state) => {
        if (store.get().doc !== doc) return;
        const written = new Set(state.parts.filter((each) => each.saved && each.doc !== doc).map((each) => each.doc));
        const openParts = withPartsSaved(store.get().openParts, written);
        if (openParts !== store.get().openParts) store.set({ openParts });
        return loadAssembly(doc, state);
      },
      () => {},
    );
  }
  rememberLabel(store.get().doc, fileName);
  localStorage.setItem(DIRTY_KEY, saved ? "0" : "1");
  localStorage.setItem(NAME_KEY, fileName);
}

/** New, Model template: a new part in a tab of its own, the parts open staying open. */
async function createPart(name?: string, units: Units = "mm"): Promise<void> {
  if (sketchInProgress()) return store.set({ status: "Finish or exit the sketch before starting a new part" });
  await displayPart(await engine.createDocument(units), { name: name ?? freeName(), displayStack: [], assembly: false });
  if (store.get().renderStyle !== noPartWorkbench().renderStyle || store.get().rayTraced) setRenderStyle(noPartWorkbench().renderStyle);
  store.set({ status: "" });
}

/** New, Model template, or Sheet Metal template: the part then opens in the Sheet Metal application. */
export function newPart(name?: string, units: Units = "mm", sheetMetal = false): void {
  void run(async () => {
    await createPart(name, units);
    if (sheetMetal && store.get().doc !== null) store.set({ sheetMetalApplication: true, tab: "sheetMetal" });
  });
}

/** File > New (Ctrl+N): New dialog, on the Model tab unless Drafting asked for a drawing of `part`. */
export function openNewFile(tab: NewFileTab = "model", part: number | null = null): void {
  if (sketchInProgress()) return store.set({ status: "Finish or exit the sketch before starting a new file" });
  store.set({ newFile: { tab, part }, menu: null });
}
export const closeNewFile = () => store.set({ newFile: null });

/** The part displayed is the empty one the application started with, untouched: a file opened takes its tab. */
function untouched(): boolean {
  const { dirty, assembly, fileName, openParts } = store.get();
  return !editor && !dirty && assembly === null && features().length === 0 && /^model\d+$/.test(fileName) && openParts.length === 1;
}

/** Open: the file in a new tab. */
/** Starts drawing the saved picture and resolves once the engine has read it, before the page decodes it. */
function askedForPicture(draw: (replied: () => void) => Promise<boolean>): Promise<void> {
  return new Promise((resolve) => {
    draw(resolve)
      .catch((error: unknown) => {
        pictureLog.skipped = message(error);
      })
      .finally(resolve);
  });
}

/** `path` is where the file is in the work folder; `replace` puts its parts in the place of those open. */
export function openPart(content: string, name = "model1", options: { path?: string; replace?: boolean } = {}): void {
  void openPartNow(content, name, options);
}

/** `openPart`, done when the part is shown or refused. */
export function openPartNow(content: string, name = "model1", options: { path?: string; replace?: boolean } = {}): Promise<void> {
  if (sketchInProgress()) return Promise.resolve(store.set({ status: "Finish or exit the sketch before opening a file" }));
  return started.then(() => run(async () => {
      let doc: number;
      let problems: LoadProblem[];
      let unresolved: OpenedPartFile["unresolved"];
      // What this open brought into the session, the documents it replaced left out: what Cancel Load on Failure closes.
      let brought: number[];
      // A replaced assembly stays drawn in its window until it is built again: no saved picture over it.
      if (!options.replace) await askedForPicture((replied) => drawSavedPicture(engine, content, undefined, replied));
      try {
        let replaced: number[];
        let documents: number[];
        const chosen = loadOptions();
        ({ doc, problems, unresolved, replaced, documents } = await engine.loadPartFile<OpenedPartFile>({ content, file: true, ...options, ...loadParams(chosen) }));
        brought = (documents ?? []).filter((each) => !(replaced ?? []).includes(each));
        if (leavesPartsUnloaded(chosen)) holdForDemand({ path: options.path ?? name, content });
        forgetReplacedParts(replaced ?? []);
        forgetReplacedPictures(replaced ?? []);
        // A replaced document keeps its id, so the explosion chosen for the former file would be shown on the new one.
        const kept = { ...store.get().workViewExplosion };
        for (const each of replaced ?? []) delete kept[each];
        store.set({ workViewExplosion: kept });
      } catch (error) {
        dropSavedPicture();
        store.set({ alert: `This file is not a part that can be opened. ${error instanceof SyntaxError || !(error instanceof EngineError) ? "" : message(error)}`.trim() });
        return;
      }
      const blank = untouched() ? store.get().doc : null;
      dropSavedPictureOnceDrawn(fitView);
      // A copy of a part open already is not shown under the same tab name.
      const tabName = options.replace ? name.replace(/\.[^.]*$/, "") : uniquePartName(name.replace(/\.[^.]*$/, ""), store.get().openParts.filter((each) => each.doc !== doc).map((each) => each.name));
      await displayPart(doc, { name: tabName, dirty: false, displayStack: [], assembly: false });
      if (blank !== null) await closePart(blank);
      // A replaced document keeps its id: its tab is there already and is not drawn again by `displayPart`.
      if (options.replace) {
        await refresh();
        store.set({ status: `${name.replace(/\.[^.]*$/, "")} replaced by the file opened` });
      }
      if (problems.some((problem) => problem.type === "keptView")) {
        store.set({ status: "Some drawing views could not get back the geometry they were frozen on: they show the part as it is now, out of date" });
      }
      const identity = options.path === undefined ? null : rootIdentity(content);
      await afterOpen(unresolved, identity === null || options.path === undefined ? undefined : { doc, identity, path: options.path }, { doc, brought });
    }, `Opening ${name}`));
}

/** Shows another document of the session in the graphics window: Displayed part. */
export async function showDocument(doc: number, name: string): Promise<void> {
  await displayPart(doc, { name, dirty: false, displayStack: store.get().displayStack.filter((each) => each !== doc) });
}

export function download(name: string, content: BlobPart, type: string): void {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  URL.revokeObjectURL(url);
}

/**
 * The picture kept in the file of the displayed part (decision 231), as base64; null when the
 * window shows nothing or cannot draw, in which case the file is written without one.
 */
export async function displayedThumbnail(): Promise<string | null> {
  try {
    const png = viewport ? await viewport.captureThumbnail(THUMBNAIL_SIZE) : null;
    return png ? base64Of(png) : null;
  } catch {
    return null;
  }
}

/** Part `doc` written to a file of the browser's downloads under `name`; the name written is returned. */
export async function writePartFile(doc: number, name: string): Promise<string> {
  const clean = name.trim().replace(/\.mprt$/i, "") || "model1";
  // The engine's name of the document feeds Loaded Parts, parts lists and title blocks: the file name is its name.
  await engine.renamePart(doc, clean);
  const content = await engine.saveToFile(doc);
  if (doc === store.get().doc) store.set({ pageProgress: { stage: "thumbnail", done: 0, total: 0 } });
  try {
    download(`${clean}.mprt`, doc === store.get().doc ? withThumbnail(content, await displayedThumbnail()) : content, "application/json");
  } finally {
    store.set({ pageProgress: null });
  }
  return clean;
}

/** Save, and Save As with a name: the part is written to a file of the browser's downloads. */
export function savePart(name = store.get().fileName, askMembers = true): Promise<void> {
  return run(async () => {
    let { doc } = store.get();
    if (doc === null) return;
    // Save As of a member under another name gives an independent part, displayed and saved in its place; the member is left as it is.
    const member = store.get().document?.member;
    const typed = name.trim().replace(/\.mprt$/i, "");
    const target = member ? memberSaveName(typed, member.row) : { name: typed, independent: false };
    const edited = askMembers ? (await editedMembers([doc])).filter((each) => !(member && target.independent && each.doc === doc)) : [];
    if (edited.length > 0) {
      const asked = doc;
      return askMemberSaveAs(edited[0]!, (savedAs) => {
        if (savedAs || desktop) void savePart(store.get().doc === asked ? name : store.get().fileName, savedAs);
      });
    }
    if (member && target.independent) {
      // Name and folder are settled first, so a refusal leaves no copy behind.
      if (desktop) {
        const problem = partNameProblem(typed);
        if (problem) return void store.set({ alert: problem });
        if (!(await workFolder())) return;
      }
      const copy = await saveMemberAs(doc, typed);
      if (copy === null) return;
      if ((await engine.partDocumentState(doc)).memberEdited) await engine.discardMemberChanges(doc);
      await showDocument(copy, typed);
      doc = copy;
    }
    if (desktop) return saveToWorkFolder(doc, target.name || "model1", name !== store.get().fileName);
    const clean = await writePartFile(doc, name);
    setSaved(true, clean);
    const parts = store.get().assembly?.parts.length ?? 0;
    store.set({ panel: null, status: parts > 0 ? `Assembly saved as ${clean}.mprt with its ${parts} part${parts === 1 ? "" : "s"}` : `Part saved as ${clean}.mprt` });
  }, "Saving", false);
}

/** Import To: the bodies added to the work part, or a new part made of the file as Open makes it. */
export type ImportTo = "workPart" | "newPart";

/** Import To is asked only when the displayed part holds something: into an empty part both choices are the same. */
export function importAsksWhere(): boolean {
  return store.get().doc !== null && (features().length > 0 || store.get().assembly !== null);
}

/** Import STEP or IGES, the file chosen waiting for the Import To of its dialog. */
let pendingImport: File | null = null;

/** File > Import > STEP from the file chosen: refused before it is read when the engine could not take it. */
export function importStepFile(file: File): void {
  const refused = importTooLarge(file.name, file.size);
  if (refused) return void store.set({ alert: refused });
  if (!importAsksWhere()) return readAndImport(file, "workPart");
  pendingImport = file;
  store.set({ panel: "importStep" });
}

export function pendingImportName(): string {
  return pendingImport?.name ?? "";
}

/** The OK of the Import STEP dialog. */
export function importPending(to: ImportTo): void {
  const file = pendingImport;
  pendingImport = null;
  store.set({ panel: null });
  if (file !== null) readAndImport(file, to);
}

export function cancelImport(): void {
  pendingImport = null;
  store.set({ panel: null });
}

function readAndImport(file: File, to: ImportTo): void {
  void file.text().then((content) => {
    const escaped = importTooLarge(file.name, encodedSize(content));
    if (escaped) store.set({ alert: escaped });
    else void importStep(content, file.name, to);
  });
}

/**
 * File > Import > STEP into the work part: each solid of the file becomes a body without history of
 * the part, an assembly flattened; into a blank part, or to a new part, a file that holds an assembly
 * opens instead as an assembly of new parts, in a tab of its own, as a file opened.
 */
export function importStep(content: string, name: string, to: ImportTo = "workPart"): Promise<void> {
  return run(() => importStepAction(content, name, to === "newPart"), `Importing ${name}`);
}

async function importStepAction(content: string, name: string, inNewPart: boolean): Promise<void> {
  if (!inNewPart) {
    // With no part open the file is imported into a new part.
    if (store.get().doc === null) await createPart();
    const { doc } = store.get();
    if (doc === null) return;
    const failure = await importStepInto(doc, content, name, null, importAsksWhere());
    if (failure !== null) store.set({ alert: failure });
    return;
  }
  // The name and the blank part are read here, in the serialized action, not when the file was chosen.
  const blank = untouched() ? store.get().doc : null;
  const tabName = uniquePartName(nameOfFile(name), store.get().openParts.map((each) => each.name));
  const { filled, failure } = await fillNewPart(
    async () => {
      const before = store.get().doc;
      await createPart(tabName);
      const doc = store.get().doc;
      return doc === before ? null : doc;
    },
    (doc) => importStepInto(doc, content, name, tabName),
    (doc) => closePart(doc),
  );
  // Said once the part made for the file is gone, so that no tab shows behind the alert.
  if (failure !== null) store.set({ alert: failure });
  if (filled && blank !== null) await closePart(blank);
}

/** The length in mm of one unit of an STL file. */
export const STL_UNIT_LENGTHS: Record<StlUnits, number> = { mm: 1, in: 25.4, m: 1000 };

/** STL import: the file chosen waits for the dialog of its units and of the conversion to a solid. */
let pendingStl: File | null = null;

/** The bytes a request carrying an STL file takes: its base64 is a third larger. */
function stlRequestSize(bytes: number): number {
  return Math.ceil(bytes / 3) * 4 + 256;
}

/** File > Import > STL from the file chosen: refused before it is read when the engine could not take it. */
export function chooseStlFile(file: File): void {
  const refused = importTooLarge(file.name, stlRequestSize(file.size));
  if (refused) return void store.set({ alert: refused });
  pendingStl = file;
  store.set({ panel: "importStl" });
}

export function pendingStlName(): string {
  return pendingStl?.name ?? "";
}

/** Import DXF of a sketch: the file read once for its layers and units, then again with those the dialog chose. */
let pendingDxf: { name: string; content: string; read: Awaited<ReturnType<typeof engine.readDxf>> } | null = null;

export function chooseDxfFile(file: File): void {
  if (!editor) return void store.set({ status: "Import DXF adds curves to the sketch being edited" });
  const refused = importTooLarge(file.name, file.size);
  if (refused) return void store.set({ alert: refused });
  void run(async () => {
    const content = await file.text();
    try {
      pendingDxf = { name: file.name, content, read: await engine.readDxf(content) };
    } catch (error) {
      if (!(error instanceof EngineError)) throw error;
      return void store.set({ alert: `${file.name} could not be read. ${message(error)}` });
    }
    store.set({ panel: "importDxf" });
  }, `Reading ${file.name}`);
}

export function pendingDxfFile(): { name: string; units: string; layers: { name: string; curves: number }[] } | null {
  return pendingDxf && { name: pendingDxf.name, units: pendingDxf.read.units, layers: pendingDxf.read.layers };
}

/** The OK of the Import DXF dialog: the curves of the layers chosen added to the sketch, as one step of undo. */
export function importDxf(options: { layers: string[]; unitLength: number }): Promise<void> {
  const pending = pendingDxf;
  pendingDxf = null;
  store.set({ panel: null });
  if (pending === null || !editor) return Promise.resolve();
  return run(async () => {
    const read = await engine.readDxf(pending.content, options);
    editor?.importCurves(read.entities);
    store.set({ status: dxfStatus(pending.name, read) });
  }, `Importing ${pending.name}`);
}

export function cancelDxf(): void {
  pendingDxf = null;
  store.set({ panel: null });
}

/** The OK of the Import STL dialog. */
export function importStl(options: StlOptions): Promise<void> {
  const file = pendingStl;
  pendingStl = null;
  store.set({ panel: null });
  if (file === null) return Promise.resolve();
  return run(async () => importStlAction(new Uint8Array(await file.arrayBuffer()), file.name, options, options.to === "newPart"), `Importing ${file.name}`);
}

export interface StlOptions {
  units: StlUnits;
  convert: boolean;
  to?: ImportTo;
  /** Degrees, as typed: the fold from which an edge of the mesh is drawn. */
  featureAngle?: string;
}

async function importStlAction(bytes: Uint8Array, name: string, options: StlOptions, inNewPart: boolean): Promise<void> {
  if (!inNewPart) {
    if (store.get().doc === null) await createPart();
    const { doc } = store.get();
    if (doc === null) return;
    const failure = await importStlInto(doc, bytes, name, options);
    if (failure !== null) store.set({ alert: failure });
    return;
  }
  const blank = untouched() ? store.get().doc : null;
  const tabName = uniquePartName(nameOfFile(name), store.get().openParts.map((each) => each.name));
  const { filled, failure } = await fillNewPart(
    async () => {
      const before = store.get().doc;
      await createPart(tabName);
      const doc = store.get().doc;
      return doc === before ? null : doc;
    },
    (doc) => importStlInto(doc, bytes, name, options),
    (doc) => closePart(doc),
  );
  if (failure !== null) store.set({ alert: failure });
  if (filled && blank !== null) await closePart(blank);
}

async function importStlInto(doc: number, bytes: Uint8Array, name: string, options: StlOptions): Promise<string | null> {
  const fold = readEntry(options.featureAngle ?? "30", {});
  if ("error" in fold || !(fold.value > 0 && fold.value <= 90)) return "Feature Angle must be a number greater than 0, 90 at most";
  await cancelCommand();
  let id: number;
  try {
    id = await engine.importStl(doc, bytes, options.units, options.convert, fold.value);
  } catch (error) {
    if (!(error instanceof EngineError)) throw error;
    return `${name} could not be imported. ${message(error)}`;
  }
  await refresh();
  const info = (features().find((found) => found.id === id)?.info ?? {}) as FeatureInfo;
  const triangles = `${info.triangles ?? 0} triangles`;
  const count = info.bodies?.length ?? 1;
  const what = info.converted ? (count > 1 ? `${count} solids` : "a solid") : count > 1 ? `${count} facet bodies` : "a facet body";
  store.set({
    status: info.converted
      ? `${name} imported as ${what} from ${triangles}`
      : `${name} imported as ${what} of ${triangles}${info.closed ? "" : count > 1 ? `, ${info.open ?? 0} of ${count} not closed` : ", not closed: it has no volume"}${info.displaySimplified ? ", display simplified" : ""}`,
  });
  fitView();
  return null;
}

/** Null when the file was imported, else why not; `tabName` is the name of the part made for it, whose tab an assembly replaces. */
async function importStepInto(doc: number, content: string, name: string, tabName: string | null, bodies = false): Promise<string | null> {
  await cancelCommand();
  let imported: ImportedStep;
  try {
    imported = await engine.importStepFile(doc, content, nameOfFile(name), exchangeFormat(name), bodies);
  } catch (error) {
    if (!(error instanceof EngineError)) throw error;
    return `${name} could not be imported. ${message(error)}`;
  }
  if (imported.assembly) {
    const blank = tabName !== null || untouched() ? doc : null;
    const assemblyName = tabName ?? uniquePartName(nameOfFile(name), store.get().openParts.filter((each) => each.doc !== doc).map((each) => each.name));
    await displayPart(imported.doc, { name: assemblyName, dirty: true, displayStack: [], assembly: true });
    if (blank !== null) await closePart(blank);
    store.set({ status: assemblyImportStatus(name, imported.counts, store.get().assembly?.counts.occurrences ?? 0, imported.pmi) });
    // No fit here: the window is new, so it was framed when shown, on its first parts when they came one by one.
    return null;
  }
  // The tabs can have changed while the engine worked: the part that received the file is shown again before it is refreshed.
  if (store.get().doc !== doc) {
    const own = store.get().openParts.find((each) => each.doc === doc);
    if (!own || !(await displayPart(doc, { name: own.name }))) return null;
  }
  const ids = imported.features ?? [imported.id];
  await refresh();
  const infos = ids.map((id) => (features().find((found) => found.id === id)?.info ?? {}) as FeatureInfo);
  const info: FeatureInfo = infos.length === 1 ? infos[0]! : { ...infos[0], bodies: infos.flatMap((each) => each.bodies ?? []) };
  store.set({ status: importStatus(name, info, imported.structureNotRead, imported.warnings, imported.pmi) });
  fitView();
  return null;
}

/** File > Open by its shortcut: the system's dialog on the desktop, else the browser's file chooser, which a key press may open. */
export function chooseFileToOpen(): void {
  if (desktop) return openFromDisk();
  const input = document.createElement("input");
  input.type = "file";
  input.accept = OPEN_ACCEPT;
  input.addEventListener("change", () => {
    const file = input.files?.[0];
    if (file) openFile(file);
  });
  input.click();
}

/** Open: a Monge3D part, or a STEP or STL file as a new unsaved part holding the bodies it imports. */
export function openFile(file: File): void {
  void openFileNow(file);
}

/** `openFile`, done when the file is shown or refused. */
export async function openFileNow(file: File): Promise<void> {
  const kind = openKind(file.name);
  if (kind === "part") {
    void recordOpened({ name: file.name });
    return openPartFile(await file.text(), file.name);
  }
  if (sketchInProgress()) return store.set({ status: "Finish or exit the sketch before opening a file" });
  const refused = importTooLarge(file.name, kind === "stl" ? stlRequestSize(file.size) : file.size);
  if (refused) return store.set({ alert: refused });
  if (kind === "stl") {
    // Opened as Import STL leaves it by default: millimetres, a facet body.
    return started.then(() => run(async () => importStlAction(new Uint8Array(await file.arrayBuffer()), file.name, { units: "mm", convert: false }, true), `Opening ${file.name}`));
  }
  // The read is inside the serialized action: Open and Import stay disabled while a big file is read.
  return started.then(() => run(async () => {
    const content = await file.text();
    const escaped = importTooLarge(file.name, encodedSize(content));
    if (escaped) return void store.set({ alert: escaped });
    await importStepAction(content, file.name, true);
  }, `Opening ${file.name}`));
}

/** Export Flat Pattern: the last flat pattern of the part as a DXF, with the kinds of curve checked besides its exterior. */
export function exportFlatPattern(name: string, kinds: string[]): Promise<void> {
  return run(async () => {
    const { doc } = store.get();
    if (doc === null) return;
    const clean = name.trim().replace(/\.dxf$/i, "") || store.get().fileName;
    const made = await engine.exportFlatPattern(doc, kinds);
    download(`${clean}.dxf`, made.dxf, "image/vnd.dxf");
    store.set({ panel: null, status: `${made.view} exported as ${clean}.dxf` });
  });
}

/** The components selected for an STL export of the assembly shown, by their paths. */
export function selectedStlComponents(): number[][] {
  return store.get().selection.flatMap((target) => (target.kind === "component" ? [target.path] : []));
}

/** The bodies selected for an STL export of the part: picked as bodies, not through a feature that stays selected. */
export function selectedStlBodies(): string[] {
  return [...new Set(store.get().selection.flatMap((target) => (target.kind === "body" ? [bodyAt(target.id) ?? ""] : [])))].filter((name) => name !== "");
}

/** File > Export: STEP, STL with its output type, its chordal and angular tolerances and the objects selected, IGES. */
export function exportPart(
  format: "step" | "stl" | "iges" | "3mf",
  name: string,
  options: {
    binary?: boolean;
    tolerance?: string;
    angle?: string;
    adjacency?: string;
    normals?: boolean;
    units?: StlUnits;
    perBody?: boolean;
    schema?: StepSchema;
    pmi?: boolean;
    output?: StlAssemblyOutput;
    coordinates?: StlCoordinates;
    /** The unit the chordal and adjacency tolerances are typed in: the part's. */
    lengthUnit?: Units;
  } = {},
): Promise<void> {
  return run(async () => {
    const { doc } = store.get();
    if (doc === null) return;
    const clean = name.trim().replace(/\.(step|stp|stl|igs|iges|3mf)$/i, "") || store.get().fileName;
    if (format === "step") download(`${clean}.step`, await engine.exportStep(doc, options.schema ?? "ap214", options.pmi ?? false), "model/step");
    else if (format === "iges") download(`${clean}.igs`, await engine.exportIges(doc), "model/iges");
    else {
      const tolerance = readEntry(options.tolerance ?? "", {});
      if ("error" in tolerance || !(tolerance.value > 0)) return store.set({ alert: "Chordal Tolerance must be a number greater than 0" });
      const angle = readEntry(options.angle ?? "", {});
      if ("error" in angle || !(angle.value > 0 && angle.value <= 90)) return store.set({ alert: "Angular Tolerance must be a number greater than 0, 90 at most" });
      const radians = (angle.value * Math.PI) / 180;
      const adjacency = readEntry(options.adjacency ?? "0", {});
      if ("error" in adjacency || !(adjacency.value >= 0)) return store.set({ alert: "Adjacency Tolerance must be a number, 0 or more" });
      const scale = options.lengthUnit === "in" ? 25.4 : 1;
      const chordal = tolerance.value * scale;
      const near = adjacency.value * scale;
      const normals = options.normals !== false;
      const type = options.binary === false ? "text" : "binary";
      const unit = STL_UNIT_LENGTHS[options.units ?? "mm"];
      const bodies = store.get().document?.bodies ?? [];
      const assembly = store.get().assembly;
      if (format === "3mf") {
        // One package, each body an object: the occurrences of an assembly are placed in its axes.
        const files = assembly?.occurrences.some((each) => each.path.length > 0) ? assemblyStlFiles(assembly, clean, "one", "assembly", bodies.length, selectedStlComponents()) : null;
        if (files?.length === 0) return store.set({ alert: "There is no solid to export" });
        const ranks = partStlBodies(bodies, selectedStlBodies());
        const placed = files ? files[0]!.placed : ranks.length < bodies.length ? [ownPlacement(doc, ranks)] : [];
        download(`${clean}.3mf`, await engine.export3mf(doc, chordal, unit, 0, placed, radians), "model/3mf");
        store.set({ panel: null, status: `${files ? "Assembly" : "Part"} exported as ${clean}.3mf` });
        return;
      }
      if (assembly?.occurrences.some((each) => each.path.length > 0)) {
        const files = assemblyStlFiles(assembly, clean, options.output ?? "one", options.coordinates ?? "assembly", bodies.length, selectedStlComponents());
        if (files.length === 0) return store.set({ alert: "There is no solid to export" });
        for (const each of files) download(each.name, await engine.exportStl(doc, chordal, type, unit, 0, each.placed, radians, near, normals), "model/stl");
        store.set({ panel: null, status: files.length === 1 ? `Assembly exported as ${files[0]!.name}` : `Assembly exported as ${files.length} STL files, ${clean}-<component>.stl` });
        return;
      }
      const ranks = partStlBodies(bodies, selectedStlBodies());
      if (options.perBody && ranks.length > 1) {
        for (const rank of ranks) {
          download(`${clean}-${bodies[rank]!.name.replace(/:/g, "-")}.stl`, await engine.exportStl(doc, chordal, type, unit, rank + 1, [], radians, near, normals), "model/stl");
        }
        store.set({ panel: null, status: `Part exported as ${ranks.length} STL files, ${clean}-<body>.stl` });
        return;
      }
      const placed = ranks.length < bodies.length ? [ownPlacement(doc, ranks)] : [];
      download(`${clean}.stl`, await engine.exportStl(doc, chordal, type, unit, 0, placed, radians, near, normals), "model/stl");
    }
    const whole = format === "step" && store.get().assembly?.occurrences.some((each) => each.path.length > 0) ? "Assembly" : "Part";
    store.set({ panel: null, status: `${whole} exported as ${clean}.${format === "iges" ? "igs" : format}` });
  });
}

/** File > Export > Image: the graphics window drawn off screen and saved as PNG or JPEG. */
let imageCancelled = false;

export async function exportImage(name: string, options: ImageOptions, widthText: string, heightText = "", samplesText: Parameters<typeof readImageOptions>[3] = ""): Promise<void> {
  const read = readImageOptions(options, widthText, heightText, samplesText);
  if ("error" in read) return void store.set({ alert: read.error });
  if (!viewport) return void store.set({ alert: "There is no graphics window to capture" });
  if (store.get().imageProgress) return;
  imageCancelled = false;
  const total = read.samples;
  try {
    const file = imageFileName(name, read.format, store.get().fileName);
    if (total !== undefined) store.set({ imageProgress: { done: 0, total } });
    const shown = viewport;
    const blob = await inStudio(total !== undefined, () =>
      shown.captureImage(read, (done) => {
        if (total !== undefined) store.set({ imageProgress: { done, total } });
        return !imageCancelled;
      }),
    );
    download(file, blob, IMAGE_TYPES[read.format].mime);
    store.set({ panel: null, imageProgress: null, status: `Image exported as ${file}` });
  } catch (error) {
    if (imageCancelled) return void store.set({ imageProgress: null, status: "Image cancelled" });
    store.set({ imageProgress: null, alert: error instanceof Error ? error.message : String(error) });
  }
}

/** Save Image of the Ray Traced Studio bar: the image gathered so far, as it is shown, without tracing it again. */
export async function saveRayTracedImage(): Promise<void> {
  const blob = viewport?.rayTracedImage();
  if (!blob) return void store.set({ status: "No ray traced image yet" });
  try {
    const file = imageFileName("", "png", store.get().fileName);
    download(file, await blob, "image/png");
    store.set({ status: `Image saved as ${file}` });
  } catch (error) {
    store.set({ alert: error instanceof Error ? error.message : String(error) });
  }
}

/** Cancel of the image dialog: a ray traced image being rendered stops after the sample under way. */
export function cancelImage(): void {
  if (store.get().imageProgress) imageCancelled = true;
  else closePanel();
}

let turntableCancelled = false;

/** Turntable: the view turned a whole turn, frame by frame off screen, encoded into a WebM movie. */
export async function exportTurntable(name: string, options: TurntableOptions, texts: MovieTexts): Promise<void> {
  const read = readTurntable(options, texts);
  if ("error" in read) return void store.set({ alert: read.error });
  const window = viewport?.windowSize();
  if (!viewport || !window) return void store.set({ alert: "There is no graphics window to capture" });
  if (store.get().movieProgress) return;
  const size = movieSize(window, read);
  const frames = frameCount(read);
  turntableCancelled = false;
  let encoder: MovieEncoder | null = null;
  try {
    encoder = await MovieEncoder.open(read.codec, size.width, size.height, read.frameRate);
    const opened = encoder;
    store.set({ movieProgress: { done: 0, total: frames } });
    const samples = read.samples;
    const shown = viewport;
    store.set({ turntablePicking: false });
    const frameOptions = { size, frames, axis: read.axis, vector: read.vector, direction: read.direction, background: read.background, datums: read.datums, samples, quality: read.quality, noise: read.noise, ratio: read.ratio };
    await inStudio(samples !== undefined, () =>
      shown.renderTurntable(frameOptions, async (canvas, index) => {
        await opened.add(canvas, (index * 1e6) / read.frameRate);
        store.set({ movieProgress: { done: index + 1, total: frames } });
        await new Promise((resolve) => setTimeout(resolve, 0));
        return !turntableCancelled;
      }, (done) => {
        if (samples !== undefined) store.set({ movieProgress: { done: store.get().movieProgress?.done ?? 0, total: frames, samples: { done, total: samples } } });
        return !turntableCancelled;
      }),
    );
    if (turntableCancelled) {
      encoder.abort();
      return void store.set({ movieProgress: null, status: "Turntable cancelled" });
    }
    const file = movieFileName(name, store.get().fileName);
    download(file, await encoder.finish(read.seconds * 1e6), MOVIE_MIME);
    store.set({ panel: null, movieProgress: null, status: `Movie exported as ${file}` });
  } catch (error) {
    encoder?.abort();
    store.set({ movieProgress: null, alert: error instanceof Error ? error.message : String(error) });
  }
}

export function cancelTurntable(): void {
  if (store.get().movieProgress) turntableCancelled = true;
  else {
    store.set({ turntablePicking: false });
    closePanel();
  }
}

interface Recording {
  encoder: MovieEncoder;
  canvas: HTMLCanvasElement;
  timer: ReturnType<typeof setInterval>;
  file: string;
  /** Time recorded before the last pause, and when recording last started or resumed, in ms. */
  kept: number;
  since: number;
  frames: number;
}

let recording: Recording | null = null;

const recordedMs = (each: Recording) => each.kept + (store.get().recording === "on" ? performance.now() - each.since : 0);
const clock = (ms: number) => `${Math.floor(ms / 60000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, "0")}`;

/** Record: the graphics window as it is drawn, dialogs left out, until Stop Recording saves the movie. */
export async function startRecording(name: string, codec: MovieCodec, frameRate: number): Promise<void> {
  const window = viewport?.windowSize();
  if (!viewport || !window) return void store.set({ alert: "There is no graphics window to capture" });
  if (recording) return;
  const size = movieSize(window, { size: "window", width: 0, height: 0 });
  try {
    const encoder = await MovieEncoder.open(codec, size.width, size.height, frameRate);
    const canvas = document.createElement("canvas");
    canvas.width = size.width;
    canvas.height = size.height;
    const context = canvas.getContext("2d")!;
    const each: Recording = { encoder, canvas, file: movieFileName(name, store.get().fileName), kept: 0, since: performance.now(), frames: 0, timer: 0 as unknown as ReturnType<typeof setInterval> };
    each.timer = setInterval(() => {
      if (store.get().recording !== "on" || !viewport) return;
      // A frame is dropped rather than queued when the encoder falls behind: the movie keeps real time.
      if (encoder.queued > frameRate) return;
      try {
        viewport.drawLive(context);
        encoder.push(canvas, recordedMs(each) * 1000);
        each.frames++;
        if (each.frames % frameRate === 0) store.set({ status: `Recording ${clock(recordedMs(each))}` });
      } catch (error) {
        void stopRecording();
        store.set({ alert: error instanceof Error ? error.message : String(error) });
      }
    }, 1000 / frameRate);
    recording = each;
    store.set({ panel: null, recording: "on", status: "Recording 0:00" });
  } catch (error) {
    store.set({ alert: error instanceof Error ? error.message : String(error) });
  }
}

export function pauseRecording(): void {
  if (!recording) return;
  if (store.get().recording === "on") {
    recording.kept = recordedMs(recording);
    store.set({ recording: "paused", status: `Recording paused at ${clock(recording.kept)}` });
  } else {
    recording.since = performance.now();
    store.set({ recording: "on", status: `Recording ${clock(recording.kept)}` });
  }
}

export async function stopRecording(): Promise<void> {
  const each = recording;
  if (!each) return;
  const duration = recordedMs(each);
  clearInterval(each.timer);
  recording = null;
  store.set({ recording: "off" });
  if (each.frames === 0) {
    each.encoder.abort();
    return void store.set({ status: "Nothing was recorded" });
  }
  try {
    download(each.file, await each.encoder.finish(duration * 1000), MOVIE_MIME);
    store.set({ status: `Movie of ${clock(duration)} saved as ${each.file}` });
  } catch (error) {
    store.set({ alert: error instanceof Error ? error.message : String(error) });
  }
}

function history(step: "undo" | "redo"): Promise<void> {
  if (refusedWhileConsulting()) return Promise.resolve();
  if (editor) {
    editor[step]();
    return Promise.resolve();
  }
  return run(async () => {
    await workTrail.settled();
    const { doc, document } = store.get();
    if (doc === null) return;
    // With a component as the work part, the step undone is the last one made, in the work part or in the assembly.
    const target = workPart() ? (step === "undo" ? workTrail.undo() : workTrail.redo()) : null;
    if (target === null && !(step === "undo" ? document?.canUndo : document?.canRedo)) {
      store.set({ status: `Nothing to ${step}` });
      return;
    }
    await cancelCommand();
    replayingHistory(true);
    const before = target === null ? features() : [];
    const assemblyBefore = store.get().assembly;
    try {
      await engine[step](target ?? workPart()?.doc ?? doc);
      await refresh();
    } finally {
      replayingHistory(false);
    }
    const stepped = target === null ? steppedFeature(before, features()) : null;
    const assemblyAfter = store.get().assembly;
    const placed = stepped ? null : step === "undo" ? steppedAssembly(assemblyBefore, assemblyAfter) : steppedAssembly(assemblyAfter, assemblyBefore);
    const named = stepped ? featureLabel(stepped) : placed;
    store.set({ status: `${step === "undo" ? "Undo" : "Redo"}${named ? `: ${named}` : ""}` });
  });
}
export const undo = () => history("undo");
export const redo = () => history("redo");

// --- view -------------------------------------------------------------------------

/** Fit: frames the part in what the open dialog leaves free of the graphics window. */
export function fitView(): void {
  // Dialogs are drawn in a portal of the page, not inside the graphics window: those over its left side are what the framing avoids.
  const main = document.querySelector("main")?.getBoundingClientRect();
  const covering = main ? [...document.querySelectorAll<HTMLElement>('form[role="dialog"]:not([aria-modal])')].map((dialog) => dialog.getBoundingClientRect()).filter((box) => box.right > main.left && box.left - main.left < main.width * 0.3 && box.bottom > main.top && box.top < main.bottom) : [];
  viewport?.setInset(main && covering.length > 0 ? Math.max(...covering.map((box) => box.right)) - main.left : 0);
  viewport?.fit();  // The engine has not yet answered with the new placement: framing the old one would cut the components that moved.
  if (placementPending()) refitAfterPlacement();
}
export const setView = (view: StandardView) => viewport?.setStandardView(view);
export const navigateView = (motion: SpaceMotion, now: number, showCenter = true) => viewport?.navigate(motion, now, showCenter);
/** The view as the camera holds it, for automation that checks a change of view. */
export const currentView = () => viewport?.saveView() ?? null;
let viewChanges = 0;
export const onViewChange = (listener: () => void, scene: ViewportScene | null = viewport) =>
  (surface && editor && scene === viewport ? surface.onChange(listener) : undefined) ??
  scene?.onViewChange(() => {
    viewChanges++;
    listener();
  }) ?? (() => {});
/** Changes with every change of view: what is written over the model reads it to follow the view. */
export const viewStamp = () => viewChanges;
export const viewAxes = () => viewport?.axes() ?? [];

const ABSOLUTE_AXES: Record<"X" | "Y" | "Z", Vec3> = { X: [1, 0, 0], Y: [0, 1, 0], Z: [0, 0, 1] };

/** A click on an axis of the view triad: rotation turns about it alone until Escape or a click on the triad's origin. */
export function lockRotation(axis: "X" | "Y" | "Z" | null): void {
  viewport?.lockRotationAbout(axis ? ABSOLUTE_AXES[axis] : null);
  store.set({ rotationLock: axis, status: axis ? `Rotation locked about ${axis}` : "Rotation unlocked" });
}

/** F8: with a planar face or a datum plane selected, looks straight at it; otherwise the nearest orthographic view. */
export function snapView(): void {
  const { selection, doc } = store.get();
  const plane = selection.find((target): target is Pick => target.kind === "face" || target.kind === "datum");
  const ref = plane ? planeOf(plane) : null;
  if (!ref || doc === null || editor) return viewport?.snapView();
  void resolvePlaced(doc, ref).then(
    ({ frame }) => viewport?.lookAt(frame, false),
    () => viewport?.snapView(),
  );
}

export function orientToSketch(): void {
  const sketch = store.get().sketch;
  if (sketch) viewport?.lookAt(sketch.frame, false);
}

export function toggleDatums(): void {
  // While a component is the work part, the navigator's Datum Coordinate System is the work part's, drawn where the component is.
  const work = workAbsoluteHidden();
  if (work) return setWorkAbsoluteHidden("csys", !work.includes("csys"));
  const datumsVisible = !store.get().datumsVisible;
  store.set({ datumsVisible });
  viewport?.setDatumsVisible(datumsVisible);
}

/** Rotate, Pan, Zoom In/Out and Zoom (F6): one drag mode at a time, left by MB2, Esc or the same command again. */
export function setViewMode(viewMode: ViewMode | null): void {
  store.set({ viewMode });
  viewport?.setViewMode(viewMode);
}
export const toggleViewMode = (mode: ViewMode, on = store.get().viewMode !== mode) => setViewMode(on ? mode : null);
export const toggleRotateMode = (on?: boolean) => toggleViewMode("rotate", on);

/** Zoom In and Zoom Out by a button: the view scaled about its centre. */
export const zoomView = (direction: "in" | "out") => viewport?.zoomBy(direction === "in" ? 1 / ZOOM_STEP : ZOOM_STEP);

export function setSketchVisible(id: number, visible: boolean): void {
  setFeaturesVisible({ [id]: visible });
}

// --- selection ----------------------------------------------------------------------

/** Whether a datum pick is an axis or a plane of a datum coordinate system of the part, DCS (0) included. */
function csysPiece(pick: Pick): boolean {
  const object = pick.id >= FIRST_DATUM_OBJECT ? datumTable.get(pick.id) : undefined;
  return object?.kind === "datumFeature" && (object.plane !== undefined || object.axis !== undefined) && (object.id === ABSOLUTE_CSYS || typeOf(feature(object.id)) === "datumCsys");
}

/** What a pick stands for: with no command active, the Selection Priority (the feature by default) unless the Type Filter asks otherwise. */
function targetOf(pick: Pick | null, filter?: TypeFilter): Target | null {
  if (filter === undefined) return firstAccepted(filtersInEffect(), (each) => targetOf(pick, each)) ?? null;
  const typeFilter = filter;
  if (!pick || pick.kind === "handle") return pick;
  const component = componentPick(pick, typeFilter);
  if (component !== undefined) return component;
  const { command, measure, names } = store.get();
  if (command || measure || pmiState().dialog || pmiState().annotation) {
    // In a dialog too, a plane or an axis is only what the filter names when it belongs to that sort of object; the fixed ones belong to the absolute system.
    if (typeFilter !== "datumPlane" && typeFilter !== "datumAxis" && typeFilter !== "csys") return pick;
    if (pick.kind !== "datum" && pick.kind !== "axis") return pick;
    // A plane of a coordinate system is a datum plane, and its axis a datum axis, as those of DCS (0) always were.
    if (typeFilter === "datumPlane") return pick.kind === "datum" ? pick : null;
    if (typeFilter === "datumAxis") return pick.kind === "axis" ? pick : null;
    return pick.id <= 3 || csysPiece(pick) ? pick : null;
  }
  // The Type Filter, when set, decides over the Selection Priority.
  const priority = typeFilter === "none" ? store.get().selectionPriority : "feature";
  if ((typeFilter === "body" || priority === "body") && pick.kind === "face") {
    const index = names?.bodies.findIndex((body) => pick.id >= body.firstFace && pick.id < body.firstFace + body.faceCount) ?? -1;
    if (index >= 0) return { kind: "body", id: index + 1 };
    if (typeFilter === "body") return null;
  }
  if ((priority === "face" || priority === "edge") && pick.kind === "face") return pick;
  if (typeFilter === "face" || (typeFilter === "edge" && pick.id < WIRE_EDGE)) return pick;
  if (typeFilter === "edge" || (typeFilter === "curve" && pick.id < WIRE_EDGE)) return null;
  const piece = (pick.kind === "datum" || pick.kind === "axis") && (pick.id <= 3 || csysPiece(pick));
  if (typeFilter === "datumPlane" || typeFilter === "datumAxis" || typeFilter === "csys" || typeFilter === "point") {
    // A plane or an axis of a coordinate system is a datum plane or axis of its own; Datum CSYS takes the system whole.
    if (piece && typeFilter === "csys") return { kind: "feature", id: pick.id <= 3 ? ABSOLUTE_CSYS : (ownerOf3d(pick) ?? ABSOLUTE_CSYS) };
    if (piece && typeFilter !== "point") return (typeFilter === "datumPlane") === (pick.kind === "datum") ? pick : null;
    const owner = typeOf(feature(ownerOf3d(pick)));
    const wanted = typeFilter === "csys" ? "datumCsys" : typeFilter === "point" ? "point" : typeFilter;
    if (owner !== wanted) return null;
  }
  // The plane or the axis of a coordinate system under the cursor is designated by itself, as those of DCS (0) always were.
  if (piece) return pick;
  const wireframe = (pick.kind === "edge" && pick.id >= WIRE_EDGE) || (pick.kind === "vertex" && pick.id >= EXTRA_POINT);
  if (pick.kind === "face" || pick.kind === "sketch" || wireframe || ((pick.kind === "datum" || pick.kind === "axis") && pick.id >= FIRST_DATUM_OBJECT)) {
    const owner = ownerOf3d(pick);
    return owner !== null && feature(owner) ? { kind: "feature", id: owner } : pick;
  }
  return pick;
}

function closePopups(): void {
  clearTimeout(quickPickTimer);
  const { menu, quickPick } = store.get();
  if (menu || quickPick) store.set({ menu: null, quickPick: null });
  // A row hovered in the list leaves its highlight behind otherwise.
  if (quickPick?.open) hoverTarget(null);
  viewport?.setCursor("");
}

function probe(pick: Pick | null): string {
  const names = store.get().names;
  if (!pick) return "";
  const ofComponent = componentDatumOf(pick);
  if (ofComponent) return `componentDatum:${ofComponent.label}`;
  if (pick.kind === "face") return `face:${names?.faces[pick.id - 1] ?? pick.id}`;
  if (pick.kind === "edge" && pick.id >= WIRE_EDGE) {
    const found = wireEdgeOf(store.get().wire, pick.id);
    return found ? `curve:${found.curve.feature}:edge:${found.edge.name}` : "";
  }
  if (pick.kind === "edge") return `edge:${names?.edges[pick.id - 1] ?? pick.id}`;
  if (pick.kind === "vertex" && pick.id < EXTRA_POINT) return `vertex:${names?.vertices[pick.id - 1] ?? pick.id}`;
  if (pick.kind === "vertex") {
    const held = pointTable.get(pick.id);
    if (held?.kind === "pointFeature") return `point:${held.id}`;
    if (held?.kind === "wireVertex") return `curve:${held.curve}:vertex:${held.name}`;
    if (held?.kind === "datumFeature") return `origin:feature:${held.id}`;
    if (held?.kind === "sketchPoint") return `sketch:${held.sketch}:point:${held.entity}`;
  }
  if (pick.kind === "axis" && pick.id >= FIRST_WCS_AXIS && pick.id < FIRST_DATUM_OBJECT) return `wcs:${AXIS_NAMES[pick.id - FIRST_WCS_AXIS]}`;
  // The pieces of DCS (0) keep the keys of the absolute planes and axes, "datum:XY" and "axis:X".
  const absolutePiece = (pick.kind === "datum" || pick.kind === "axis") && pick.id >= FIRST_DATUM_OBJECT ? datumTable.get(pick.id) : undefined;
  if (absolutePiece?.kind === "datumFeature" && absolutePiece.id === ABSOLUTE_CSYS && (absolutePiece.plane || absolutePiece.axis)) return absolutePiece.plane ? `datum:${absolutePiece.plane}` : `axis:${absolutePiece.axis}`;
  if (pick.kind === "datum" && pick.id > 3) return `datum:feature:${ownerOf3d(pick) ?? 0}${(datumTable.get(pick.id) as { plane?: string } | undefined)?.plane ? `:${(datumTable.get(pick.id) as { plane?: string }).plane}` : ""}`;
  if (pick.kind === "datum" && pick.id <= 3) return `datum:${DATUM_NAMES[pick.id - 1]}`;
  if (pick.kind === "axis" && pick.id <= 3) return `axis:${AXIS_NAMES[pick.id - 1]}`;
  if (pick.kind === "datum" || pick.kind === "axis") return `${pick.kind}:feature:${ownerOf3d(pick) ?? 0}${pick.kind === "axis" ? `:${(datumTable.get(pick.id) as { axis?: string } | undefined)?.axis ?? ""}` : ""}`;
  if (pick.kind === "curve") return `sketch:${curveTable[pick.id - 1]?.sketch}:curve:${curveTable[pick.id - 1]?.entity}`;
  return `${pick.kind}:${pick.id}`;
}

export function hover(pick: Pick | null, pointer?: PointerInfo): void {
  viewport?.setProbe(probe(pick), componentProbe(pick));
  measureAxisHover(pick, pointer);
  const target = targetOf(pick);
  const { quickPick } = store.get();
  if (quickPick?.open) return;
  if (!addComponentHover(pick, pointer)) showSnap(pick, pointer);
  if (quickPick && pointer && Math.hypot(pointer.x - quickPick.x, pointer.y - quickPick.y) > 6) {
    store.set({ quickPick: null });
    viewport?.setCursor("");
  }
  clearTimeout(quickPickTimer);
  if (pick && pointer && pick.kind !== "handle") {
    quickPickTimer = setTimeout(() => {
      const found = quickPickCandidates(pointer.x, pointer.y);
      if (found.length < 2) return;
      store.set({ quickPick: { x: pointer.x, y: pointer.y, candidates: found, open: false } });
      viewport?.setCursor(QUICKPICK_CURSOR);
    }, QUICKPICK_DELAY_MS);
  }
  if (sameTarget(target, store.get().hover)) return;
  store.set({ hover: target, status: axisShown?.taken ? axisShown.axis.label : describeTarget(target) });
  viewport?.setCursor(target?.kind === "handle" ? "grab" : store.get().quickPick ? QUICKPICK_CURSOR : "");
  syncSketches();
  syncHighlights();
}

/** A crosshair with three dots: several objects lie under the cursor. */
const QUICKPICK_CURSOR = `url("data:image/svg+xml,${encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" width="28" height="28"><path d="M10 2v16M2 10h16" stroke="black" stroke-width="1.5"/><rect x="14" y="16" width="13" height="8" fill="white" stroke="black"/><circle cx="17.500" cy="20" r="1"/><circle cx="20.500" cy="20" r="1"/><circle cx="23.500" cy="20" r="1"/></svg>',
)}") 10 10, crosshair`;

/** Everything under the cursor, features first, as QuickPick lists it. */
function quickPickCandidates(x: number, y: number): Target[] {
  const picks = (viewport?.candidatesAt(x, y) ?? []).filter((pick) => pick.kind !== "handle" && selectablePick(pick));
  const found: Target[] = [];
  const offer = (target: Target) => {
    if (!found.some((other) => sameTarget(other, target))) found.push(target);
  };
  const { command, measure, typeFilter, assemblyDialog } = store.get();
  for (const target of quickPickInComponents(picks)) offer(target);
  const own = picks.filter((pick) => ownerOf(pick) === null && !componentDatumOf(pick));
  if (assemblyDialog) {
    for (const pick of own) if (dialogTakesOwnGeometry(pick)) offer(pick);
    return found;
  }
  if (!command && !measure && typeFilter !== "none") {
    // What the Type Filter lets through, as a click would take it.
    for (const pick of own) {
      const target = targetOf(pick);
      if (target) offer(target);
    }
    return found;
  }
  if (!command) {
    for (const pick of own) {
      const owner = ownerOf3d(pick);
      if (owner !== null && feature(owner)) offer({ kind: "feature", id: owner });
    }
  }
  for (const kind of ["vertex", "edge", "curve", "face", "datum", "axis", "sketch"] as const) {
    for (const pick of own) if (pick.kind === kind && (kind !== "sketch" || store.get().command)) offer(pick);
  }
  return found;
}

/** Preselects from somewhere else than the graphics window: the Part Navigator, the QuickPick list. */
export function hoverTarget(target: Target | null): void {
  if (sameTarget(target, store.get().hover) || editor) return;
  store.set({ hover: target });
  syncSketches();
  syncHighlights();
}

/** Selects one more object; with `remove`, takes it out of the selection instead (Shift). */
export function select(target: Target | null, remove = false, replace = false): void {
  const { selection } = store.get();
  if (!target) store.set({ selection: [], shortcutAt: null });
  else {
    const without = selection.filter((other) => !sameTarget(other, target));
    store.set({ selection: remove ? without : replace ? [target] : [...without, target] });
  }
  syncSketches();
  syncHighlights();
}

/** The faces Face Finder adds to the dialog in progress, drawn apart from those picked. */
export function showFoundFaces(found: AppState["foundFaces"]): void {
  if (JSON.stringify(found) === JSON.stringify(store.get().foundFaces)) return;
  store.set({ foundFaces: found });
  syncHighlights();
}

/** Face Finder: the faces related to faces picked, in the part the dialog picks on; none in a component made the work part. */
export async function findRelated(faces: number[], reference: Frame | undefined): Promise<{ relation: FinderRelationName; ids: number[] }[]> {
  const { doc, command } = store.get();
  const state = featureCommand(command);
  if (doc === null || faces.length === 0 || workPart()) return [];
  const answer = await engine.selectRelated({ doc, faces, ...(state?.editing ? { before: state.editing } : {}), ...(reference ? { reference } : {}) });
  return answer.groups;
}

/** The sides of joins shown in the view, null for the plain view. */
export function showJoinSides(sides: AppState["joinSides"]): void {
  if (JSON.stringify(sides) === JSON.stringify(store.get().joinSides)) return;
  store.set({ joinSides: sides });
  syncBodies();
  syncHighlights();
}

/** The selection replaced at once, by Class Selection and Select All. */
export function replaceSelection(selection: Target[], status?: string): void {
  store.set({ selection, shortcutAt: null, ...(status ? { status } : {}) });
  syncSketches();
  syncHighlights();
}

/** A row chosen in the QuickPick list. */
export function quickPickChoose(target: Target): void {
  const at = store.get().quickPick;
  store.set({ quickPick: null, hover: null });
  viewport?.setCursor("");
  if (target.kind === "component") {
    if (store.get().measure || store.get().command) return;
    if (store.get().assemblyDialog) return selectComponent(target.id, false, target.path);
    select(target);
    return store.set({ status: describeTarget(target) });
  }
  if (floorPicking() && target.kind !== "feature" && target.kind !== "body") return void floorPick(target, at ? { x: at.x, y: at.y, button: 0, shift: false, ctrl: false, alt: false } : null);
  if (store.get().assemblyDialog) return target.kind === "feature" || target.kind === "body" ? undefined : assemblyClick(target, at ? (viewport?.componentPointAt(at.x, at.y, target) ?? null) : null);
  if (store.get().measure && target.kind !== "feature" && target.kind !== "body") return measurePick(target);
  if (store.get().command && target.kind !== "feature" && target.kind !== "body") return commandPick(target, null);
  select(target);
  if (at) store.set({ shortcutAt: { x: at.x, y: at.y } });
}

/** The body a feature of the Part Navigator makes or changes. */
function bodyOfFeature(id: number): string | undefined {
  const names = store.get().names;
  const found = feature(id);
  const info = found && found.type !== "sketch" ? (found.info as { bodies?: string[]; target?: string; body?: string }) : undefined;
  return names?.bodies.find((body) => body.feature === id)?.name ?? info?.bodies?.[0] ?? info?.target ?? info?.body;
}

/**
 * The plane or the axis of the graphics window that a datum feature of the tree is drawn as: a datum
 * plane or axis itself, the XY plane or the Z axis of a coordinate system.
 */
function datumPickOf(id: number, kind: "datum" | "axis"): Pick | null {
  if (id === ABSOLUTE_CSYS) return { kind, id: kind === "datum" ? 1 : 3 };
  const type = typeOf(feature(id));
  if (type !== (kind === "datum" ? "datumPlane" : "datumAxis") && type !== "datumCsys") return null;
  for (const [pick, object] of datumTable) {
    if (object.kind !== "datumFeature" || object.id !== id || datumKinds.get(pick) !== kind) continue;
    if (type !== "datumCsys" || (kind === "datum" ? object.plane === "XY" : object.axis === "Z")) return { kind, id: pick };
  }
  return null;
}

/** A body row of the Part Navigator: it fills a step that takes a body, Measure Body included, or is selected. */
export function selectBody(name: string, toggle = false): void {
  if (editor) return;
  if (store.get().measure?.kind === "body") return measureBodyTake(name, false);
  if (store.get().measure) return measureTake({ kind: "body", name, label: bodyLabel(name) });
  const state = featureCommand();
  const row = activeStep(state);
  if (state && row) return row.accepts.includes("body") ? addPicks(row.id, [{ kind: "body", name }], false) : store.set({ status: `${bodyLabel(name)}: the active step does not take a body` });
  if (store.get().command) return;
  const index = store.get().names?.bodies.findIndex((body) => body.name === name) ?? -1;
  if (index < 0) return;
  const target: Target = { kind: "body", id: index + 1 };
  const selected = store.get().selection.some((other) => sameTarget(other, target));
  select(target, toggle && selected, !toggle);
  store.set({ shortcutAt: null, status: bodyLabel(name) });
}

/** Designates a feature in the Part Navigator: a click replaces the selection, Ctrl+click adds or removes. */
export function selectFeature(id: number, toggle = false): void {
  if (editor) return;
  if (store.get().measure?.kind === "objects") {
    // Measure takes from the Part Navigator what a feature shows as one object: a datum, a point, a curve of one edge.
    const found = feature(id);
    const type = typeOf(found);
    const picks = type === "datumCsys" ? shownPicked({ kind: "datumFeature", id }).filter((pick) => pick.kind === "vertex") : isWireType(type) ? expand({ kind: "feature", id }) : [];
    if (picks.length === 1) measurePick(picks[0]!);
    else store.set({ status: found ? `Select the object of ${featureLabel(found)} to measure in the graphics window` : "" });
    return;
  }
  if (floorPicking()) {
    const plane = store.get().floorPicking === "face" ? datumPickOf(id, "datum") : null;
    return plane ? void floorPick(plane, null) : store.set({ status: store.get().floorPicking === "face" ? "Select a planar face or a datum plane" : "Select a face, an edge or a circle" });
  }
  if (store.get().measure?.kind === "body") {
    const body = bodyOfFeature(id);
    return body ? measureBodyTake(body, false) : store.set({ status: `${featureLabel(id)} makes no body to measure` });
  }
  const sketching = store.get().command;
  if (sketching?.kind === "createSketch") {
    // Create Sketch takes from the tree what it takes in the graphics window: a datum plane, an axis for the reference.
    const { step } = sketching as SketchCommand;
    const wanted = step === "reference" ? "axis" : "datum";
    const pick = step === "origin" ? null : datumPickOf(id, wanted);
    if (pick) return commandPick(pick, null);
    return store.set({ status: `Select ${step === "reference" ? "an edge, a face or a datum axis" : step === "origin" ? "a point" : "a planar face or a datum plane"} for the sketch` });
  }
  const state = featureCommand();
  const row = activeStep(state);
  if (state && row) return addPicks(row.id, interpret({ kind: "feature", id }, row, state, null), false);
  if (store.get().command || (id === ABSOLUTE_CSYS && store.get().document?.absoluteCsys === false)) return;
  const target: Target = { kind: "feature", id };
  const selected = store.get().selection.some((other) => sameTarget(other, target));
  select(target, toggle && selected, !toggle);
  store.set({ shortcutAt: null, status: featureLabel(id) });
}

/**
 * A Shift click in the Part Navigator: the rows between the anchor and the clicked row replace the selection, or are
 * added to it. In a command's selection step each row is offered to the step as a click on it would be.
 */
export function selectFeatureRange(rows: readonly ({ feature: number } | { body: string })[], add: boolean): void {
  if (editor) return;
  if (store.get().command || store.get().measure) {
    rows.forEach((row, index) => ("feature" in row ? selectFeature(row.feature, add || index > 0) : selectBody(row.body, add || index > 0)));
    return;
  }
  const bodies = store.get().names?.bodies ?? [];
  const targets = rows.flatMap((row): Target[] => {
    if ("feature" in row) return row.feature === ABSOLUTE_CSYS && store.get().document?.absoluteCsys === false ? [] : [{ kind: "feature", id: row.feature }];
    const index = bodies.findIndex((body) => body.name === row.body);
    return index < 0 ? [] : [{ kind: "body", id: index + 1 }];
  });
  const kept = add ? store.get().selection.filter((held) => !targets.some((target) => sameTarget(held, target))) : [];
  const selection = [...kept, ...targets];
  store.set({ selection, shortcutAt: null, status: selection.length === 1 ? describeTarget(selection[0]!) : `${selection.length} objects selected` });
  syncSketches();
  syncHighlights();
}

/** A click in the graphics window outside of a sketch. */
export function click(pick: Pick | null, pointer: PointerInfo): void {
  const { command, quickPick, menu } = store.get();
  if (menu) store.set({ menu: null });
  if (store.get().selectedConstraint !== null) store.set({ selectedConstraint: null });
  if (quickPick && !quickPick.open) {
    clearTimeout(quickPickTimer);
    store.set({ quickPick: { ...quickPick, open: true } });
    return;
  }
  if (quickPick?.open) {
    store.set({ quickPick: null });
    hoverTarget(null);
  }
  if (pick?.kind === "handle") return pick.id >= FIRST_MARKER ? toggleInstance(pick.id) : undefined;
  if (store.get().rotationPicking) return rotationReferencePick(pick, pointer);
  if (store.get().sectionOpen && store.get().sectionPicking) return sectionPick(pick, pointer);
  if (floorPicking()) return void floorPick(pick, pointer);
  if (store.get().turntablePicking && store.get().panel === "turntable") return turntablePick(pick, pointer);
  const dynamics = featureCommand();
  if (dynamics?.kind === "wcsDynamics" && dynamics.values.picking) return wcsDynamicsPick(dynamics, pick, pointer);
  if (store.get().assemblyDialog) return assemblyClick(pick, viewport?.componentPointAt(pointer.x, pointer.y) ?? null, pointer);
  const owned = componentPick(pick);
  // Geometry of a component cannot be referred to by a feature of the displayed part; with a component as the work part it is design in context.
  if (command && owned && ((!workPart() && !ASSEMBLY_LEVEL_COMMANDS.has(command.kind) && !linksAtAssembly(command.kind) && !readsComponents(command.kind)) || owned.kind === "component")) return;
  if (store.get().measure?.what === "point" || store.get().measure?.what === "pointSet" || store.get().measure?.what === "vectorPoints") return measurePoint(pick, pointer);
  if (store.get().measure && pick && axisTaken(pick, pointer)) return measureAxisPick(axisShown!.axis);
  const edgeSnap = measureObjectStep(store.get().measure) ? measureObjectSnap(pick, pointer) : null;
  if (edgeSnap) return measureTake({ kind: "location", at: edgeSnap.at, label: `${POINT_SNAP_LABELS[edgeSnap.type]} (${coordinates(edgeSnap.at, partUnits())})` });
  if (store.get().measure) {
    if (!pick) return clearMeasureSelection();
    return owned !== null && owned?.kind !== "component" ? measurePick(pick, pointer.shift) : undefined;
  }
  if (command) return pick && targetOf(pick) === null ? undefined : commandPick(pick, pointer);
  const target = targetOf(pick);
  const opens = opensBackgroundMenu({ hit: pick !== null, selected: store.get().selection.length, waiting: store.get().sketch !== null || editor !== null || store.get().rotationPicking, sincePress: menuPressedAt === null ? null : performance.now() - menuPressedAt });
  menuPressedAt = null;
  // A click in the background deselects everything outside of a command.
  select(target, pointer.shift);
  store.set({ shortcutAt: target && !pointer.shift ? { x: pointer.x, y: pointer.y } : null });
  if (opens) backgroundClickMenu(pointer);
}

let menuPressedAt: number | null = null;
/** A left press closed a menu: the click it ends closes nothing more and opens none. */
export function noteMenuPress(): void {
  menuPressedAt = performance.now();
}

function backgroundClickMenu(pointer: PointerInfo): void {
  const { recentCommands, sketch, document, busy, renderStyle } = store.get();
  const last = recentCommands[0];
  const toolbox = backgroundClickRows({
    repeatName: last ? commandName(last) : null,
    canUndo: Boolean(sketch ? sketch.canUndo : document?.canUndo),
    canRedo: Boolean(sketch ? sketch.canRedo : document?.canRedo),
    busy,
    renderStyle,
    actions: { fit: fitView, orient: setView, style: setRenderStyle, measure: () => startMeasure(), repeat: repeatCommand, undo: () => void undo(), redo: () => void redo() },
  });
  const macros = shortcutBarRow();
  store.set({ menu: { ...inMain(pointer.x, pointer.y), items: [], toolbox: macros.length > 0 ? [...toolbox, macros] : toolbox } });
}

/** Double-click in the graphics window: the default action of the object, or Fit in the background. */
export function doubleClick(pick: Pick | null, pointer?: PointerInfo): void {
  if (pointer?.ctrl && store.get().preferences.ctrlDoubleClickFit) return fitView();
  const dynamics = featureCommand();
  if (dynamics?.kind === "wcsDynamics" && pick?.kind === "handle" && isWcsArrow(pick.id)) {
    const next = foldedWcs(dynamics, reversedFrame(wcsDynamicFrame(dynamics), (pick.id - WCS_ARROW) as AxisIndex));
    return next ? putCommand({ ...next, values: { ...next.values, picking: "" } }) : undefined;
  }
  if (pick?.kind === "handle" && assemblyHandleReverse(pick.id)) return;
  const reverse = dynamics && pick?.kind === "handle" ? handleReverse(dynamics, pick.id) : undefined;
  if (dynamics && reverse) return setValue(reverse, dynamics.values[reverse] === "true" ? "" : "true");
  if (store.get().command || store.get().measure) return;
  if (pick?.kind === "axis" && pick.id >= FIRST_WCS_AXIS && pick.id < FIRST_DATUM_OBJECT) return void startCommand("wcsDynamics");
  if (!pick) return fitView();
  const component = ownerOf(pick);
  if (component !== null && workPart()?.occurrence[0] !== component) return makeWorkPart([component]);
  const owner = ownerOf3d(pick);
  if (owner !== null) editFeature(owner);
}

/**
 * One point per place among the vertex picks of a rectangle, so that a point feature on the end of a curve or a sketch
 * point on a vertex of a body gives one hole, not two stacked. The one kept is the one a click there designates: the
 * last offered by `syncPoints`, whose grip is drawn over the others.
 */
function onePerPlace(ids: number[]): number[] {
  const kept = new Map<string, number>();
  for (const id of ids) {
    const at = id >= EXTRA_POINT ? pointPlaces.get(id)?.at : vertices.at.get(id);
    const key = at ? at.map((value) => Math.round(value * 1e4) + 0).join(",") : `id${id}`;
    kept.set(key, Math.max(kept.get(key) ?? id, id));
  }
  return [...kept.values()];
}

/** The components drawn wholly inside a rectangle, as a click designates them, within the Selection Scope; once each. */
function componentsInRectangle(faceBases: readonly number[]): Target[] {
  const { assembly, selectionScope } = store.get();
  const work = workPart()?.occurrence ?? null;
  const found: Target[] = [];
  for (const occurrence of assembly?.occurrences ?? []) {
    // A subassembly draws no face of its own: its base is that of its first component, which is not it.
    if (occurrence.path.length === 0 || occurrence.faceCount === 0 || !faceBases.includes(occurrence.faceBase)) continue;
    if (selectionScope === "workPart" && !insideWorkPart(occurrence.path, work)) continue;
    const path = pickedComponentPath(occurrence.path, selectionScope, work);
    const target: Target = { kind: "component", id: path.at(-1)!, path };
    if (!found.some((other) => sameTarget(other, target))) found.push(target);
  }
  return found;
}

/** A rectangle dragged in the model: what lies wholly inside it is selected, or given to the step in progress. */
export function rectangle(inside: RectangleContents, pointer: PointerInfo): void {
  const state = featureCommand();
  const row = activeStep(state);
  if (state && row) {
    if (!row.multiple) return;
    // A rectangle collects single objects whatever the selection intent, of the kinds the Type Filter lets through.
    const kinds = pickFilter();
    const shown = (kind: PickKind) => !kinds || kinds.has(kind);
    const { wire } = store.get();
    const edgeOf = (id: number): Picked | null => {
      if (id < WIRE_EDGE) return { kind: "edge", id };
      const found = wireEdgeOf(wire, id);
      return found ? { kind: "wireEdge", curve: found.curve.feature, name: found.edge.name } : null;
    };
    const picked: Picked[] = [
      ...(shown("face") ? inside.faces.map((id): Picked => ({ kind: "face", id })) : []),
      ...(shown("edge") ? inside.edges.flatMap((id) => edgeOf(id) ?? []) : []),
      ...(shown("curve") ? inside.curves.flatMap((id): Picked[] => (curveTable[id - 1] ? [{ kind: "curve", ...curveTable[id - 1]! }] : [])) : []),
      ...(shown("vertex") ? onePerPlace(inside.points).map((id): Picked => pointTable.get(id) ?? { kind: "vertex", id }) : []),
    ].filter((candidate) => accepted(candidate, row.accepts));
    return addPicks(row.id, picked, pointer.shift);
  }
  const measure = store.get().measure;
  if (measure?.kind === "body") {
    // A body is in the rectangle when every face of it is, as with the Type Filter on Solid Body.
    const faces = new Set(inside.faces);
    const own = (store.get().names?.bodies ?? []).filter((body) => body.faceCount > 0 && Array.from({ length: body.faceCount }, (_, k) => body.firstFace + k).every((id) => faces.has(id))).map((body) => body.name);
    const names = [...own, ...componentBodiesWithin(inside.faces)];
    return setMeasure({ bodies: pointer.shift ? measure.bodies.filter((body) => !names.includes(body)) : [...measure.bodies, ...names.filter((body) => !measure.bodies.includes(body))] });
  }
  if (store.get().command || measure || editor) return;
  const { names } = store.get();
  const inFilter = (typeFilter: TypeFilter): Target[] => {
    let targets: Target[];
    if (typeFilter === "face") targets = inside.faces.map((id): Target => ({ kind: "face", id }));
    else if (typeFilter === "edge") targets = inside.edges.map((id): Target => ({ kind: "edge", id }));
    else if (typeFilter === "body") targets = (names?.bodies ?? []).flatMap((body, index): Target[] => (Array.from({ length: body.faceCount }, (_, k) => body.firstFace + k).every((id) => inside.faces.includes(id)) ? [{ kind: "body", id: index + 1 }] : []));
    else if (typeFilter === "none" || typeFilter === "feature") {
      // A feature is inside when every face it made is.
      const owned = new Map<number, boolean>();
      (names?.faces ?? []).forEach((name, index) => {
        const owner = ownerOfName(name);
        if (owner !== null) owned.set(owner, (owned.get(owner) ?? true) && inside.faces.includes(index + 1));
      });
      targets = [...owned].flatMap(([id, all]): Target[] => (all && feature(id) ? [{ kind: "feature", id }] : []));
    } else targets = [];
    if (typeFilter === "component" || typeFilter === "none") targets = [...targets, ...componentsInRectangle(inside.components)];
    return targets;
  };
  const targets = uniqueBy(filtersOf(store.get()).flatMap(inFilter), sameTarget);
  store.set({ selection: pointer.shift ? store.get().selection.filter((other) => !targets.some((target) => sameTarget(target, other))) : targets, shortcutAt: null, status: `${targets.length} object${targets.length === 1 ? "" : "s"} selected` });
  syncSketches();
  syncHighlights();
}

/** The middle button, clicked: accepts the dialog, or the step of the sketch command in progress. */
export function middleClick(): void {
  if (store.get().viewMode) return setViewMode(null);
  const assemblyKind = store.get().assemblyDialog?.kind;
  if (editor) editor.middleClick(["Mirror Curve", "Offset Curve", "Pattern Curve"].some(defaultIsApply));
  else if (assemblyKind) {
    const title = ({ addComponent: "Add Component", moveComponent: "Move Component", constraints: "Assembly Constraints" } as Record<string, string>)[assemblyKind];
    if (title === undefined || !runDefaultApply(title)) assemblyOk();
  } else if (store.get().command) {
    // MB2 goes to the next step that waits; with none waiting it is the default action, OK until Apply is pressed.
    const state = featureCommand();
    const def = defOf(state);
    const waiting = state && def ? nextStep(def, state, context(), constructorScope()) : null;
    if (state && waiting !== null && waiting !== state.step) activateStep(waiting);
    else if (store.get().pointDialog !== null) closePointDialog();
    else if (!state || !runDefaultApply(commandTitle(state))) void confirmCommand();
  }
}

// --- context menus ------------------------------------------------------------------

const separator: MenuItem = { label: "", separator: true };

function viewMenu(): MenuItem[] {
  const { document, sketch } = store.get();
  const layout = workViewItems();
  return [
    ...(layout.length > 0 ? [...layout, separator] : []),
    ...(sketch ? [{ label: "Finish Sketch", shortcut: "Ctrl+Q", action: () => void finishSketch() }, { label: "Orient View to Sketch", shortcut: "Shift+F8", action: orientToSketch }] : []),
    { label: "Fit", shortcut: "Ctrl+F", action: fitView },
    { label: "Rotate", shortcut: "F7", action: () => toggleRotateMode(true) },
    { label: "Snap View", shortcut: "F8", action: snapView },
    { label: "Restore", action: restoreView },
    separator,
    { label: "Rendering Style", heading: true },
    ...RENDER_STYLES.map(({ style, label }): MenuItem => ({ label, action: () => setRenderStyle(style), disabled: store.get().renderStyle === style })),
    { label: store.get().perspective ? "Parallel Projection" : "Perspective", action: () => togglePerspective() },
    { label: "Background…", action: () => toggleBackgroundDialog(true) },
    separator,
    { label: "Set Rotation Reference", shortcut: "Ctrl+F2", action: setRotationReference, disabled: editor !== null },
    { label: "Clear Rotation Reference", action: clearRotationReference, disabled: !viewport?.rotationReference },
    separator,
    { label: "Undo", shortcut: "Ctrl+Z", action: () => void undo(), disabled: sketch ? !sketch.canUndo : !document?.canUndo },
    { label: "Redo", shortcut: "Ctrl+Y", action: () => void redo(), disabled: sketch ? !sketch.canRedo : !document?.canRedo },
  ];
}

/** Where a feature may be moved: before a feature it uses or after one that uses it is not offered. */
/** Whether a feature dragged in the Model History may be dropped just before another: never before what it uses, nor after what uses it. */
export function canMoveBefore(id: number, before: number): boolean {
  const moved = feature(id);
  if (!moved || id === before) return false;
  const others = features().filter((candidate) => candidate.id !== id);
  const index = others.findIndex((candidate) => candidate.id === before);
  return index >= 0 && others.every((other, at) => (moved.dependsOn.includes(other.id) ? at < index : other.dependsOn.includes(id) ? at >= index : true));
}

function reorderMenu(id: number, side: "before" | "after"): MenuItem[] {
  const all = features();
  const moved = feature(id);
  if (!moved) return [];
  const others = all.filter((candidate) => candidate.id !== id);
  const here = all.findIndex((candidate) => candidate.id === id);
  const legal = (index: number): boolean => others.every((other, at) => (moved.dependsOn.includes(other.id) ? at < index : other.dependsOn.includes(id) ? at >= index : true));
  return others.flatMap((other, at): MenuItem[] => {
    const index = side === "before" ? at : at + 1;
    return legal(index) && index !== here ? [{ label: featureLabel(other), action: () => void reorderFeature(id, side === "before" ? { before: other.id } : { after: other.id }) }] : [];
  });
}

/** An internal sketch is listed under the one feature that uses it, and goes with it. */
function makeSketchInternal(id: number, internal: boolean): Promise<void> {
  return run(async () => {
    const { doc } = store.get();
    const found = feature(id);
    if (doc === null || found?.type !== "sketch") return;
    const params = { ...found.params, internal: true };
    if (!internal) delete (params as { internal?: boolean }).internal;
    await engine.updateFeature(doc, id, params);
    recorder.record("editFeature", id, params);
    await refresh();
  });
}

/** The sketch a feature sweeps or drills from, its internal sketch first. */
function sketchOf(found: Feature): number | null {
  const owned = features().find((candidate) => candidate.owner === found.id);
  if (owned) return owned.id;
  if (found.type !== "extrude" && found.type !== "revolve" && found.type !== "hole") return null;
  if (found.params.sketch !== undefined) return found.params.sketch;
  // Holes at points of one sketch edit that sketch; points clicked on a face have none.
  const points = found.type === "hole" ? ((found.params as { points?: { type?: string; rule?: string; sketch?: number }[] }).points ?? []) : [];
  const sketches = new Set(points.map((point) => (point.type === "sketch" || (point.type === "rule" && point.rule === "sketchPoints") ? point.sketch : undefined)));
  const [only] = [...sketches];
  return sketches.size === 1 && only !== undefined ? only : null;
}

/** MB3 menu of a feature, with the entries this version can honour. */
/** `under` is the body under the cursor when the menu was opened on one of its faces. */
export function featureMenu(id: number, at: { x: number; y: number } = { x: 0, y: 0 }, under?: string): MenuItem[] {
  // DCS (0) is fixed at the absolute origin: nothing to edit, suppress or reorder, but it is shown, hidden and deleted as any datum.
  if (id === ABSOLUTE_CSYS && store.get().document?.absoluteCsys !== false) {
    return [
      { label: "Edit Display…", shortcut: "Ctrl+J", action: () => openPanel("objectDisplay") },
      { label: "Delete", shortcut: "Delete", action: () => requestDelete([ABSOLUTE_CSYS]) },
    ];
  }
  const found = feature(id);
  if (!found) return [];
  const section = sketchOf(found);
  const hidden = featureHidden(found);
  const [before, after] = [reorderMenu(id, "before"), reorderMenu(id, "after")];
  const sub = (label: string, items: MenuItem[]): MenuItem => ({ label: `${label}…`, disabled: items.length === 0, action: () => store.set({ menu: { ...at, items: [{ label: `${label}:`, heading: true }, ...items] } }) });
  const current = store.get().document?.current ?? 0;
  const last = features().at(-1)?.id;
  const shared = shortcutFeatureOf(found);
  const copied = featureMenuCopies(bodiesOfFeature(id), under);
  const group = actedOn(id, store.get().selection.flatMap((target) => (target.kind === "feature" ? [target.id] : [])));
  return [
    ...[...datumPlaneEntries(shared), ...editEntries(shared)].map((entry) => shortcutItem(entry, { kind: "feature", id })),
    ...(section !== null ? [{ label: "Edit Sketch", action: () => editFeature(section) }] : []),
    ...(found.type === "sketch" && found.owner !== undefined ? [{ label: "Make Sketch External", action: () => void makeSketchInternal(id, false) }] : []),
    ...(found.type === "sketch" && found.owner === undefined && features().filter((other) => other.dependsOn.includes(id)).length === 1 ? [{ label: "Make Sketch Internal", action: () => void makeSketchInternal(id, true) }] : []),
    { label: found.suppressed ? "Unsuppress" : "Suppress", action: () => void suppressFeatures(group, !found.suppressed) },
    ...((found.type as string) === "waveLink" ? [{ label: "Break Link", disabled: (found.params as { associative?: boolean }).associative === false, action: () => void breakLink(id) }] : []),
    sub("Reorder Before", before),
    sub("Reorder After", after),
    { label: "Make Current Feature", disabled: (current === 0 ? last : current) === id, action: () => void makeCurrent(id) },
    separator,
    ...(hidden !== null ? [{ label: hidden ? "Show" : "Hide", shortcut: hidden ? undefined : "Ctrl+B", action: () => { for (const each of group) if (featureHiddenNow(each) === hidden) setFeatureHidden(each, !hidden); } }] : []),
    ...(copied.length > 0 ? [{ label: "Copy", shortcut: "Ctrl+C", action: () => copyBodies(copied) }] : []),
    { label: "Move to Layer", action: () => openMoveToLayer({ kind: "feature", id }) },
    { label: "Rename", action: () => store.set({ renaming: id }) },
    { label: "Feature Group", action: () => void groupFeatures([...new Set([id, ...store.get().selection.flatMap((target) => (target.kind === "feature" ? [target.id] : []))])]) },
    { label: "Delete", shortcut: "Ctrl+D", action: () => requestDelete(group) },
    separator,
    { label: "Select Whole Branch", action: () => selectFeatureRange(wholeBranch(id).map((each) => ({ feature: each })), false) },
    ...visualMaterialOfBody(under),
    { label: "Information", shortcut: "Ctrl+I", action: () => showInformation({ kind: "feature", id }) },
  ];
}

/** Visual Material for the body under the pointer, whatever the Selection Priority picked: the look is a body's or a face's, never a feature's. */
function visualMaterialOfBody(name: string | undefined): MenuItem[] {
  const index = name === undefined ? -1 : (store.get().names?.bodies.findIndex((body) => body.name === name) ?? -1);
  if (index < 0) return [];
  const body: Target = { kind: "body", id: index + 1 };
  return [{ label: "Visual Material", action: () => (store.set({ selection: [body] }), syncHighlights(), openPanel("visualMaterial")) }];
}

/** A feature and every feature that depends on it, directly or not, in history order. */
function wholeBranch(id: number): number[] {
  const taken = new Set([id]);
  for (const candidate of features()) if (candidate.dependsOn.some((parent) => taken.has(parent))) taken.add(candidate.id);
  return features().filter((candidate) => taken.has(candidate.id)).map((candidate) => candidate.id);
}

/** While a dialog edits a feature with the part rolled back before it, that feature: what follows it is not built. */
export const rolledBackAt = (): number | null => (rolledBack ? (featureCommand()?.editing ?? null) : null);

/** Whether every feature of a group is suppressed, for the check box of its row. */
export const groupSuppressed = (id: number): boolean => {
  const members = groupMembers(id);
  return members.length > 0 && members.every((each) => feature(each)?.suppressed);
};

export const toggleGroupSuppressed = (id: number): Promise<void> => suppressFeatures(groupMembers(id), !groupSuppressed(id));

/** The menu of the empty space of the Part Navigator. */
export function navigatorBackgroundMenu(x: number, y: number, folds: { expandAll(): void; collapseAll(): void }): void {
  const { timestampOrder } = store.get();
  store.set({
    menu: {
      x,
      y,
      items: [
        { label: "Timestamp Order", checked: timestampOrder, action: toggleTimestampOrder },
        separator,
        { label: "Expand All", disabled: featureGroups().length === 0, action: folds.expandAll },
        { label: "Collapse All", disabled: featureGroups().length === 0, action: folds.collapseAll },
      ],
    },
  });
}

/** What the shortcut toolbar and the MB3 menus need of a feature. */
function shortcutFeatureOf(found: Feature): ShortcutFeature {
  return { type: found.type, suppressed: !!found.suppressed, editable: isCentroidPoint(found) || commandFor(found) !== undefined, hidden: featureHidden(found) };
}

/** The buttons of the shortcut toolbar for `target`, greyed with the reason the ribbon gives when the part lacks what a command needs. */
export function shortcutBar(target: Target): ShortcutEntry[] {
  const owner = target.kind === "component" ? target.path : componentOfDatum(target) === null ? null : [componentOfDatum(target)!];
  const found = target.kind === "feature" ? feature(target.id) : undefined;
  const entries = shortcutEntries(target, {
    feature: found ? shortcutFeatureOf(found) : null,
    component: owner ? componentShortcut(owner) : null,
    hideable: target.kind === "datum" && (target.id <= 3 || ownAbsolutePlane(target) !== null),
  });
  const needs = commandContext(store.get());
  return entries.map((entry) => {
    const reason = entry.disabled ? null : (refusedInConsultation(entry.label, store.get().consultation) ?? (entry.run.kind === "command" ? lacking(entry.run.needs, needs) : null));
    return reason ? { ...entry, disabled: reason } : entry;
  });
}

/** Runs an entry of the shortcut toolbar, or of an MB3 menu built from the same model, on `target`. */
export function runShortcut(entry: ShortcutEntry, target: Target): void {
  if (entry.disabled) return store.set({ status: entry.disabled });
  const { run } = entry;
  if (run.kind === "command") {
    // The Part Navigator's menu may be opened on a feature that is not selected: the command takes the one the entry is for.
    if (!store.get().selection.some((other) => sameTarget(other, target))) store.set({ selection: [target] });
    return startCommand(run.command);
  }
  const datumOwner = componentOfDatum(target);
  const component: Target | null = target.kind === "component" ? target : datumOwner === null ? null : { kind: "component", id: datumOwner, path: [datumOwner] };
  if (component?.kind === "component") {
    if (run.action === "information") return showInformation(component);
    if (run.action !== "objectDisplay") return runComponentShortcut(run.action, component.path);
    if (!store.get().selection.some((other) => sameTarget(other, component))) store.set({ selection: [component] });
    syncHighlights();
    return openPanel("objectDisplay");
  }
  switch (run.action) {
    case "hide":
      return target.kind === "feature" ? setFeatureHidden(target.id, true) : hideSelection();
    case "objectDisplay":
      return openPanel("objectDisplay");
    case "information":
      return showInformation(target);
    default:
      break;
  }
  if (target.kind !== "feature") return;
  if (run.action === "editParameters") return editFeature(target.id, false);
  if (run.action === "editWithRollback" || run.action === "editSketch") return editFeature(target.id);
  if (run.action === "suppress") return void toggleSuppressed(target.id);
  if (run.action === "delete") return requestDelete([target.id]);
}

const shortcutItem = (entry: ShortcutEntry, target: Target): MenuItem => ({ label: entry.label, ...(entry.primary ? { primary: true } : {}), ...(entry.disabled ? { disabled: true } : {}), action: () => runShortcut(entry, target) });

function targetMenu(target: Target, at: { x: number; y: number }, under?: string): MenuItem[] {
  if (target.kind === "feature") return featureMenu(target.id, at, under);
  const datumOwner = componentOfDatum(target);
  if (datumOwner !== null) return componentMenu(datumOwner);
  const information: MenuItem = { label: "Information", shortcut: "Ctrl+I", action: () => showInformation(target) };
  if (target.kind === "body") {
    const name = bodyAt(target.id) ?? "";
    const picked = store.get().selection.flatMap((each) => (each.kind === "body" ? [bodyAt(each.id) ?? ""] : []));
    const simulated = store.get().simulationApplication ? simulationBodyMenu(picked.includes(name) ? picked : [name]) : [];
    return [
      ...(simulated.length > 0 ? [...simulated, separator] : []),
      { label: "Hide", shortcut: "Ctrl+B", action: hideSelection },
      { label: "Edit Display", shortcut: "Ctrl+J", action: () => openPanel("objectDisplay") },
      { label: "Copy", shortcut: "Ctrl+C", action: () => copyBodies(store.get().selection.some((other) => sameTarget(other, target)) ? undefined : [name]) },
      { label: "Move to Layer", action: () => openMoveToLayer(target) },
      { label: "Measure Body", action: () => startMeasure("body", name) },
      { label: "Assign Materials", action: () => (store.set({ selection: [target] }), openPanel("assignMaterials")) },
      { label: "Visual Material", action: () => (store.set({ selection: [target] }), openPanel("visualMaterial")) },
      information,
    ];
  }
  if (target.kind === "axis" && (target.id <= 3 || ownAbsoluteOf(target as Pick))) {
    return [{ label: "Hide", shortcut: "Ctrl+B", action: hideSelection }, { label: "Hide DCS", action: toggleDatums }];
  }
  if ((target.kind === "datum" && target.id <= 3) || ownAbsolutePlane(target)) {
    return [{ label: "Sketch", primary: true, action: () => startCommand("createSketch") }, { label: "Hide", shortcut: "Ctrl+B", action: hideSelection }, { label: "Hide DCS", action: toggleDatums }];
  }
  const owner = ownerOf3d(target);
  const owned = owner !== null && feature(owner) ? [separator, ...featureMenu(owner, at, under)] : [];
  const part = systemPartKey(target);
  if (part && !part.work && target.id > 3) return [{ label: "Hide", shortcut: "Ctrl+B", action: hideSelection }, ...owned];
  if (target.kind === "face") return [{ label: "Sketch", primary: true, action: () => startCommand("createSketch") }, { label: "Visual Material", action: () => (store.set({ selection: [target] }), openPanel("visualMaterial")) }, information, ...owned.filter((item) => item.label !== "Visual Material")];
  if (target.kind === "edge") return [{ label: "Edge Blend", action: () => startCommand("edgeBlend") }, { label: "Chamfer", action: () => startCommand("chamfer") }, information, ...owned];
  return owned.slice(1);
}

/** The right button, clicked in the graphics window. */
export function contextMenu(pick: Pick | null, pointer: PointerInfo, host?: Element): void {
  closePopups();
  if (editor) {
    const session = editor.current;
    const position = screenToSketch(pointer.x, pointer.y);
    if (session.tool !== "select") return sketchCommandMenu(pointer.x, pointer.y);
    const item = position ? editor.itemAt(position) : null;
    return sketchItemMenu(item, pointer.x, pointer.y);
  }
  const at = inMain(pointer.x, pointer.y, host);
  if (store.get().measure) return store.set({ menu: { ...at, items: [{ label: "Close", shortcut: "Esc", action: closeMeasure }, separator, ...viewMenu()] } });
  if (store.get().command) return store.set({ menu: { ...at, items: [{ label: "OK", shortcut: "MB2", action: () => void confirmCommand() }, { label: "Cancel", shortcut: "Esc", action: cancelFromMenu }, separator, ...viewMenu()] } });
  if (store.get().assemblyDialog) return store.set({ menu: { ...at, items: [{ label: "OK", shortcut: "MB2", action: assemblyOk }, { label: "Cancel", shortcut: "Esc", action: closeAssemblyDialog }, separator, ...viewMenu()] } });
  const target = targetOf(pick);
  if (!target) return store.set({ menu: { ...at, items: [...backgroundMenu(), ...pasteBodiesMenu(), ...macroMenu(), ...viewMenu()] } });
  if (!store.get().selection.some((other) => sameTarget(other, target))) select(target, false, true);
  if (target.kind === "component") return store.set({ menu: { ...at, items: componentMenu(target.id, target.path) }, shortcutAt: null });
  const under = pick?.kind === "face" ? (bodyOfEntity(context(), "face", pick.id) ?? undefined) : undefined;
  store.set({ menu: { ...at, items: targetMenu(target, at, under) }, shortcutAt: null });
}

/**
 * A point of the displayed part's window, or of the view `host` of its layout, in the coordinates of
 * the graphics area where menus are placed: the main frame's, or that of the floating `frame`.
 */
export function inMain(x: number, y: number, host?: Element): { x: number; y: number; frame?: number } {
  const element = host ?? inAnyFrame('[data-testid="viewport"]');
  const window = element?.getBoundingClientRect();
  const { frame, element: origin } = menuOrigin(element);
  const main = origin?.getBoundingClientRect();
  const at = window && main ? { x: x + window.left - main.left, y: y + window.top - main.top } : { x, y };
  return frame === null ? at : { ...at, frame };
}

/** The expressions of the part, without those of the sketch `featureId` being edited, whose own come from the editor. */
function partExpressions(featureId: number | null | undefined) {
  return (store.get().document?.expressions ?? []).filter((expression) => !featureId || expression.owner !== featureId);
}

function partValues(featureId: number | null | undefined): Values {
  return Object.fromEntries(partExpressions(featureId).filter((expression) => !expression.error).map((expression) => [expression.name, expressionValue(expression)]));
}

/** Select From List, offered where several objects lie under the cursor: their Pick List, open at once. */
function selectFromList(windowX: number, windowY: number, overlay: readonly PickCandidate[]): MenuItem[] {
  const at = editor && screenToSketch(windowX, windowY);
  const listed = at && editor ? editor.pickList(at, overlay) : [];
  if (listed.length < 2) return [];
  return [{ label: "Select From List…", action: () => store.set({ quickPick: { x: windowX, y: windowY, candidates: [], sketch: listed, open: true } }) }];
}

/** The right button inside a sketch command: what MB2 and Esc do, Profile's own choices, then the view. */
function sketchCommandMenu(windowX: number, windowY: number): void {
  if (!editor) return;
  const { x, y } = inMain(windowX, windowY);
  const session = editor.current;
  const profile: MenuItem[] =
    session.tool === "profile" && editor.chained
      ? [
          { label: "Line", action: () => sketchOptions({ profileMode: "line" }), disabled: session.options.profileMode === "line" },
          { label: "Arc", action: () => sketchOptions({ profileMode: "arc" }), disabled: session.options.profileMode === "arc" },
          { label: "Break Chain", shortcut: "MB2", action: () => editor?.breakChain() },
          separator,
        ]
      : [];
  const ok: MenuItem[] = session.tool === "profile" ? [] : [{ label: "OK", shortcut: "MB2", action: () => middleClick() }];
  const listed = selectFromList(windowX, windowY, []);
  store.set({
    menu: {
      x,
      y,
      items: [...profile, ...ok, { label: "Cancel", shortcut: "Esc", action: () => sketchTool("select") }, ...(listed.length > 0 ? [separator, ...listed] : []), separator, ...viewMenu()],
    },
  });
}

/** The context menu of an object of the sketch, or of its background; `overlay` holds the symbols and dimension texts under the cursor. */
export function sketchItemMenu(item: SketchItem | null, windowX: number, windowY: number, overlay: readonly PickCandidate[] = []): void {
  if (!editor) return;
  const { x, y } = inMain(windowX, windowY);
  const session = editor.current;
  if (!item) return store.set({ menu: { x, y, items: [...(session.data.hidden?.length ? [{ label: "Show All", action: () => editor?.showAll() }, separator] : []), ...viewMenu()] } });
  if (!session.selection.some((other) => other.kind === item.kind && other.id === item.id)) editor.select(item, false);
  const constraint = item.kind === "constraint" ? [...session.data.constraints, ...session.data.references].find((candidate) => candidate.id === item.id) : undefined;
  const dimension = constraint !== undefined && isDimension(constraint);
  const items: MenuItem[] = [];
  if (item.kind === "constraint" && dimension) {
    const driving = session.data.constraints.some((candidate) => candidate.id === item.id);
    if (driving) items.push({ label: "Edit", primary: true, action: () => editor?.editDimension(item.id) });
    if (driving) {
      const named = session.data.constraints.find((candidate) => candidate.id === item.id)?.name;
      items.push(named ? { label: "Remove Expression", action: () => editor?.removeExpression() } : { label: "Convert to Expression", action: () => editor?.convertToExpression() });
    }
    items.push({ label: driving ? "Convert to Reference" : "Convert to Driving", action: () => editor?.toggleReference() }, { label: "Edit Parameters", action: () => store.set({ sketchParametersOpen: true }) }, { label: "Hide", shortcut: "Ctrl+B", action: () => editor?.hideSelection() });
  } else if (item.kind === "constraint" && constraint && RELAXABLE.has(constraint.type)) {
    const relaxed = session.relaxedConstraints.includes(item.id);
    items.push({ label: relaxed ? "Honour Relation" : "Relax Relation", action: () => editor?.relaxConstraint(item.id) });
  } else if (item.kind === "entity") {
    const curve = !isCsysEntity(session.data, item.id) && entityOf(session.data, item.id)?.type !== "point";
    if (curve) items.push({ label: "Edit Parameters", primary: true, action: () => editor?.editCurve(item.id) });
    items.push({ label: "Convert To/From Reference", action: () => editor?.toggleReference() }, { label: "Show/Remove Constraints", action: () => store.set({ relationsOpen: true }) });
    if (!isCsysEntity(session.data, item.id)) items.push({ label: "Hide", shortcut: "Ctrl+B", action: () => editor?.hideSelection() });
  }
  const listed = selectFromList(windowX, windowY, overlay);
  if (listed.length > 0) items.unshift(...listed, separator);
  if (deletable(session.data, editor.current.selection)) items.push(separator, { label: "Delete", shortcut: "Ctrl+D", action: () => editor?.deleteSelection() });
  store.set({ menu: { x, y, items } });
}

/** The context menu of a found relation, in the graphics window or the Sketch Navigator. */
export function sketchFoundMenu(key: string, windowX: number, windowY: number): void {
  if (!editor) return;
  const { x, y } = inMain(windowX, windowY);
  const relaxed = editor.current.relaxed.includes(key);
  store.set({
    menu: {
      x,
      y,
      items: [
        { label: "Convert to Persistent Relation", primary: true, action: () => editor?.makePersistent(key) },
        { label: relaxed ? "Honour Relation" : "Relax Relation", action: () => editor?.relax(key) },
        { label: "Ignore Relation", action: () => editor?.ignore(key) },
      ],
    },
  });
}

/** The context menu of an ignored relation, by its key as `ignoredKey` gives it. */
export function sketchIgnoredMenu(key: string, windowX: number, windowY: number): void {
  if (!editor) return;
  const { x, y } = inMain(windowX, windowY);
  store.set({ menu: { x, y, items: [{ label: "Delete", primary: true, action: () => editor?.unignore(key) }] } });
}

/** The context menu of a feature in the Part Navigator. */
export function navigatorMenu(id: number, x: number, y: number): void {
  if (store.get().command || editor || store.get().measure) return;
  if (!store.get().selection.some((other) => sameTarget(other, { kind: "feature", id }))) select({ kind: "feature", id }, false, true);
  store.set({ menu: { x, y, items: featureMenu(id, { x, y }) }, shortcutAt: null });
}

/** The context menu of a body listed under its feature in the Part Navigator: that of the body in the graphics window. */
export function navigatorBodyMenu(name: string, x: number, y: number): void {
  if (store.get().command || editor || store.get().measure) return;
  const index = store.get().names?.bodies.findIndex((body) => body.name === name) ?? -1;
  if (index < 0) return;
  const target: Target = { kind: "body", id: index + 1 };
  if (!store.get().selection.some((other) => sameTarget(other, target))) select(target, false, true);
  store.set({ menu: { x, y, items: targetMenu(target, { x, y }) }, shortcutAt: null });
}

/**
 * The entries MB3 would offer on the current selection, for one surface of the context menus:
 * what the Command Finder runs, so that a command found there behaves as from the menu itself.
 * Null when the selection is not of that surface.
 */
export function selectionMenu(surface: ContextSurface): MenuItem[] | null {
  if (surface === "root") return store.get().assembly ? rootMenu() : null;
  if (surface === "background") return viewMenu();
  const target = store.get().selection[0];
  if (!target) return null;
  const nowhere = { x: 0, y: 0 };
  if (surface === "component") return target.kind === "component" ? componentMenu(target.id, target.path) : null;
  if (surface === "body") return target.kind === "body" ? targetMenu(target, nowhere) : null;
  const owner = target.kind === "feature" ? target.id : target.kind === "face" || target.kind === "edge" ? ownerOf3d(target) : null;
  return owner !== null && feature(owner) ? featureMenu(owner, nowhere) : null;
}

export const closeMenu = () => store.set({ menu: null });

// --- dialogs ----------------------------------------------------------------------

/** The values each dialog was last confirmed with: a dialog reopens with them. */
let remembered: Record<string, Record<string, string>> = {};

/** Under what the values typed in a dialog are kept: a length typed in a part in inches is in inches. */
export const valuesKey = (kind: string): string => (workUnits() === "in" ? `${kind}@in` : kind);
/** What a dialog does not carry over to its next use: they belong to what was selected. */
const NOT_REMEMBERED = ["direction.reverse", "direction.chosen", "showResult", "sets", "set", "suppressed"];
/** A dialog on an existing feature shows the part as it was before that feature. */
let rolledBack = false;
/**
 * Sketch Section: the dialog the Create Sketch dialog and then the sketch were started from, as it
 * was left. Finishing or cancelling the sketch returns to it; any other way of leaving drops it.
 */
let suspended: CommandState | null = null;
/**
 * The sketches made from the open dialog by Sketch Section, in `doc`, and how many steps of undo
 * `doc` had before the first one. They belong to the dialog: its OK keeps them, any other way of
 * closing it reverts `doc` to `mark`, which leaves Undo nothing of them to bring back.
 */
let nested: { doc: number; mark: number; sketches: number[] } | null = null;
/** While a Sketch Section of a dialog editing a feature runs, the part is seen and the sketch made as they are before that feature. */
const sketchBefore = (): number | undefined => suspended?.editing ?? undefined;
let handleBase = 0;
let handleTurn = 0;
let handleMoved = false;

const defOf = (command: Command | null): CommandDef | null => (command && command.kind !== "createSketch" ? (COMMANDS[command.kind] ?? null) : null);
const featureCommand = (command: Command | null = store.get().command): CommandState | null => (command && command.kind !== "createSketch" ? (command as CommandState) : null);

/** What the pure description of a command needs to know of the part as the dialog sees it. */
export function context(): Context {
  const { document, names } = store.get();
  return {
    features: document?.features ?? [],
    names,
    bodies: names?.bodies ?? [],
    expressions: Object.fromEntries((document?.expressions ?? []).filter((expression) => expression.error === "" && !expression.type).map((expression) => [expression.name, expressionValue(expression)])),
    pointExpressions: (document?.expressions ?? []).filter((expression) => expression.type === "point").map((expression) => expression.name),
    vectorExpressions: (document?.expressions ?? []).filter((expression) => expression.type === "vector").map((expression) => expression.name),
    units: workUnits(),
    // With a component as the work part, the solid that Boolean combines with is that part's.
    hasSolid: ((workPart() ? workPartNames() : names)?.bodies.length ?? 0) > 0,
    wire: store.get().wire,
    wcs: isAbsolute(document?.wcs) ? null : document!.wcs!,
    inAssembly: assemblyContext(linksAtAssembly(store.get().command?.kind) || readsComponents(store.get().command?.kind)),
    elsewhere: elsewhere(),
    held: heldBy,
  };
}

function activeStep(command: CommandState | null = featureCommand()): ReturnType<typeof steps>[number] | undefined {
  const def = defOf(command);
  if (!def || !command) return undefined;
  return steps(def, command, context()).find((row) => row.id === command.step);
}

/** Whether the step in progress takes faces or edges of components, as a face step of a load of an assembly study. */
export function stepPicksComponentGeometry(): boolean {
  const command = featureCommand();
  return picksComponentGeometry(command?.kind, activeStep(command)?.accepts);
}

/** F4: Repeat Command starts the command last started again. */
export function repeatCommand(): void {
  const last = store.get().recentCommands[0];
  if (last) startCommand(last);
  else store.set({ status: "No command to repeat yet" });
}

const RECENT_COMMANDS = 10;

/** The command whose dialog was reopened by Apply: Apply stays its default action until it is closed. */
let appliedCommand: string | null = null;
export const commandApplied = (kind: string): boolean => appliedCommand === kind;

/** The plane a selected datum plane feature shows, to sketch on. */
function datumPlaneOf(selection: readonly Target[]): Pick | undefined {
  const target = selection.find((candidate) => candidate.kind === "feature" && feature(candidate.id)?.type === "datumPlane");
  return target ? expand(target).find((pick) => pick.kind === "datum") : undefined;
}

/** Why a command cannot start now, or null when it can. */
function startRefusal(): string | null {
  const { sketch, busy, doc, consultation } = store.get();
  if (doc === null) return "Open or create a part first";
  if (sketch) return "Finish the sketch first";
  if (consultation) return consultationReason(consultation);
  if (busy) return "Wait for the part to update, then start the command again";
  return null;
}

/** `parent`: the dialog whose Sketch Section starts the Create Sketch dialog, suspended until the sketch is finished or cancelled. */
export function startCommand(kind: string, applied = false, parent?: CommandState): void {
  const refusal = startRefusal();
  if (refusal) return store.set({ status: refusal });
  if (parent) suspended = parent;
  store.set({ rotationPicking: false, recentCommands: [kind, ...store.get().recentCommands.filter((other) => other !== kind)].slice(0, RECENT_COMMANDS), pointDialog: null });
  const { selection } = store.get();
  void (async () => {
    await cancelCommand(parent !== undefined);
    appliedCommand = applied ? kind : null;
    if (kind === "createSketch") {
      setCommand({ kind, plane: null, pickedAt: null, frame: null, reverse: false, orientation: "horizontal", reference: null, referenceReverse: false, originMethod: "inferred", originPoint: null, origin: [0, 0], step: "plane", error: "" });
      const plane = selection.find((target): target is Pick => target.kind === "face" || target.kind === "datum") ?? datumPlaneOf(selection);
      if (plane) commandPick(plane, null);
      return;
    }
    const def = COMMANDS[kind];
    if (!def) return;
    regionOpen = null;
    let state = newState(def, context(), remembered[valuesKey(kind)]);
    // Each step that collects by rule starts with the rule Monge3D gives it in this command.
    const defaults = Object.fromEntries(steps(def, state, context()).flatMap((row) => (row.intent && row.rule ? [[row.intent, row.rule]] : [])));
    // The rule chosen in a command is kept for its next use.
    if (Object.keys(defaults).length > 0) store.set({ intent: { ...store.get().intent, ...defaults, ...rulesChosen[kind] } });
    // What is selected when the command starts is taken by the first steps that accept it.
    for (const target of selection) {
      for (const row of steps(def, state, context())) {
        if ((state.picks[row.id] ?? []).length > 0 && !row.multiple) continue;
        const picked = interpret(target, row, state, null)[0];
        if (!picked) continue;
        state = { ...state, picks: { ...state.picks, [row.id]: [...(state.picks[row.id] ?? []), picked] } };
        break;
      }
    }
    const only = store.get().names?.bodies;
    if (def.soleBody && only?.length === 1 && (state.picks.body ?? []).length === 0) state = { ...state, picks: { ...state.picks, body: [{ kind: "body", name: only[0]!.name }] } };
    if (def.picked) state = def.picked(newState(def, context(), remembered[valuesKey(kind)]), state);
    setCommand({ ...state, step: nextStep(def, state, context()) ?? state.step });
    if (def.assemblyLevel) leaveExplodedView(def.title);
  })();
}

/** Reset: the factory values of the dialog, keeping what it is editing and what is selected. */
export function resetCommand(): void {
  const { command } = store.get();
  const def = defOf(command);
  const state = featureCommand(command);
  if (!command) return;
  if (!def || !state) return setCommand({ kind: "createSketch", plane: null, pickedAt: null, frame: null, reverse: false, orientation: "horizontal", reference: null, referenceReverse: false, originMethod: "inferred", originPoint: null, origin: [0, 0], step: "plane", error: "" });
  delete remembered[valuesKey(state.kind)];
  setCommand({ ...state, values: defaultValues(def, context()), error: "" });
}

/** The glyph of a snap belongs to a step that snaps: it goes once none is in progress, whatever ended it. */
function dropStaleSnap(): void {
  if (store.get().snapHit && !snapPointStep()) store.set({ snapHit: null });
}
store.subscribe(dropStaleSnap);

/** The shortcut toolbar belongs to a selection made with no other mode open: a mode that opens takes it away. */
store.subscribe(() => {
  const state = store.get();
  if (state.shortcutAt && (state.measure || state.assemblyDialog || state.quickPick?.open || state.rotationPicking || (state.sectionOpen && state.sectionPicking) || state.viewMode)) store.set({ shortcutAt: null });
});

function setCommand(command: Command | null): void {
  pickedPlane = null;
  store.set({ command, selection: [], hover: null, shortcutAt: null, menu: null, quickPick: null, status: "" });
  syncAll();
  schedulePreview();
}

function syncAll(): void {
  syncSketches();
  syncDatums();
  syncWire();
  syncPoints();
  syncHighlights();
  drawSketch();
}

/** A change to the Create Sketch dialog. */
export function updateCommand(patch: Record<string, unknown>): void {
  const { command } = store.get();
  if (command?.kind !== "createSketch") return;
  const next = { ...command, ...patch, error: "" } as SketchCommand;
  if (next.originMethod === "point" && !next.originPoint && "originMethod" in patch) next.step = "origin";
  store.set({ command: next });
  syncPoints();
  syncHighlights();
  if (Object.keys(patch).some((key) => key !== "step")) resolveSketchCommand();
  else drawSketch();
}

/** A reference of the Create Sketch dialog as the engine takes it: an edge, an axis, a face or a plane. */
function sketchReference(pick: Pick): AxisRef | PlaneRef {
  const { wire } = store.get();
  if (pick.kind === "edge") {
    const found = wireEdgeOf(wire, pick.id);
    return found ? ({ type: "edge", curve: found.curve.feature, name: found.edge.name } as unknown as AxisRef) : axisRef(context(), { kind: "edge", id: pick.id });
  }
  if (pick.kind === "axis") return pick.id <= 3 ? { type: "datum", name: AXIS_NAMES[pick.id - 1]! } : axisRef(context(), absolutePieceOf(datumTable.get(pick.id))!);
  // `commandPick` takes no plane the displayed part cannot refer to.
  return planeOf(pick)!;
}

/** The plane the Create Sketch dialog describes, with its options, or null while no plane is selected. */
function sketchPlaneOf(command: SketchCommand): PlaneRef | null {
  const plane = command.plane ? planeOf(command.plane) : null;
  if (!plane) return null;
  const origin = command.originMethod !== "point" || !command.originPoint ? undefined : pointRef(context(), command.originPoint);
  return {
    ...plane,
    ...(command.reverse ? { reverse: true } : {}),
    ...(command.reference ? { orientation: { axis: command.orientation, reference: sketchReference(command.reference), ...(command.referenceReverse ? { reverse: true } : {}) } } : {}),
    ...(origin ? { origin } : {}),
  } as PlaneRef;
}

/** Asks the engine for the frame the sketch would have, to show it before OK; what it refuses is said in the dialog. */
function resolveSketchCommand(): void {
  const { command, doc } = store.get();
  if (command?.kind !== "createSketch" || doc === null) return;
  const asked = sketchPlaneOf(command as SketchCommand);
  if (!asked) return drawSketch();
  void resolvePlaced(doc, asked, sketchBefore()).then(
    ({ plane, frame }) => {
      const current = store.get().command as SketchCommand | null;
      if (current?.kind !== "createSketch" || JSON.stringify(sketchPlaneOf(current)) !== JSON.stringify(asked)) return;
      // Where the plane was picked is kept in space: the frame may turn under it.
      const pickedAt = sketchPickedAt ? toPlane(frame, sketchPickedAt) : null;
      const origin = current.originMethod === "inferred" && current.plane ? inferOrigin(current.plane, frame, pickedAt) : ([0, 0] as Vec2);
      store.set({ command: { ...current, frame, pickedAt, origin, error: "" } });
      pickedPlane = plane;
      syncHighlights();
      drawSketch();
    },
    (error: unknown) => {
      const current = store.get().command;
      if (current?.kind === "createSketch") store.set({ command: { ...current, frame: null, error: message(error) } as SketchCommand });
      pickedPlane = null;
      drawSketch();
    },
  );
}
let sketchPickedAt: Vec3 | null = null;

function putCommand(state: CommandState): void {
  const def = defOf(state);
  // A step that no longer exists gives way to the next one that waits.
  const scope = constructorScope();
  const known = def ? stepsAt(def, state, context(), scope).some((row) => row.id === state.step) : false;
  store.set({ command: known || !def ? state : { ...state, step: nextStep(def, state, context(), scope) ?? (scope === "" ? null : stepsAt(def, state, context(), scope)[0]?.id ?? null) } });
  syncAll();
  schedulePreview();
}

/** A field of the dialog in progress changed. */
export function setValue(id: string, value: string): void {
  const state = featureCommand();
  const def = defOf(state);
  if (!state || !def) return;
  let next: CommandState = { ...state, values: { ...state.values, [id]: value }, error: "" };
  if (id === "direction.reverse") next.values["direction.chosen"] = "true";
  if (id === "boolean" && state.editing === null) delete next.values["direction.chosen"];
  if (id.endsWith(".type")) {
    // What was picked for one type of point or vector says nothing for another.
    const row = id.slice(0, -5);
    if (value !== "inferred" || pointRowOf(state, row)) next = { ...next, picks: { ...next.picks, [row]: [], [`${row}.2`]: [] } };
  }
  next = def.changed?.(next, id, context()) ?? next;
  if (id.endsWith(".type")) next = seedConstructors(def, next, context());
  // Choosing how a point or a vector is given makes its first step the one in progress.
  if (id.endsWith(".type") && steps(def, next, context()).some((row) => row.id === id.slice(0, -5))) next = { ...next, step: id.slice(0, -5) };
  putCommand(next);
}

export function commandAction(id: string): void {
  const state = featureCommand();
  const def = defOf(state);
  if (!state || !def) return;
  if (id === "showResult") return setValue("showResult", state.values.showResult === "true" ? "" : "true");
  if (id === "sketchSection") return startCommand("createSketch", false, state);
  if (id.endsWith(".createPointExpression") || id.endsWith(".createVectorExpression")) {
    store.set({ newExpressionType: id.endsWith(".createPointExpression") ? "point" : "vector" });
    return openPanel("expressions");
  }
  putCommand(def.action?.(state, id, context()) ?? state);
}

export function activateStep(id: string): void {
  regionOpen = null;
  const state = featureCommand();
  if (state) putCommand({ ...state, step: id });
}

export function removePick(step: string, index: number): void {
  const state = featureCommand();
  if (!state) return;
  putCommand({ ...state, picks: { ...state.picks, [step]: (state.picks[step] ?? []).filter((_, k) => k !== index) }, error: "" });
}

/**
 * With a component as the work part, a datum that its features reach through a link: one of another
 * component, or one of the absolute system of the displayed assembly, drawn at its origin.
 */
function linkedDatumOf(pick: Pick): { ref: { occurrence: number[]; ref: Record<string, unknown> }; label: string } | null {
  if (pick.kind !== "datum" && pick.kind !== "axis") return null;
  if (pick.id <= 3) {
    const name = pick.kind === "datum" ? DATUM_NAMES[pick.id - 1]! : AXIS_NAMES[pick.id - 1]!;
    return { ref: { occurrence: [], ref: { type: "datum", name } }, label: `${name} ${pick.kind === "datum" ? "Plane" : "Axis"} of the assembly` };
  }
  const found = componentDatumOf(pick);
  return found && !found.own ? { ref: found.ref as unknown as { occurrence: number[]; ref: Record<string, unknown> }, label: found.label } : null;
}

/** An axis or a plane of the work part's absolute system, drawn where the component is. */
function ownAbsoluteOf(pick: Pick): Picked | null {
  const found = componentDatumOf(pick);
  const name = found?.own ? ((found.ref as unknown as { ref: { name?: string } }).ref.name ?? null) : null;
  if (!found || !name) return null;
  return found.kind === "datum" ? { kind: "datumPlane", name: name as (typeof DATUM_NAMES)[number] } : { kind: "datumAxis", name: name as AxisName };
}

const COMPONENT_PLANE_REFUSAL = "A plane of a component is sketched on with that component as the work part: Make Work Part first";

/** The plane a pick names to the displayed part, null for a plane of a component it cannot refer to. */
function planeOf(pick: Pick): PlaneRef | null {
  const own = workPart() ? ownAbsoluteOf(pick) : null;
  if (own) return planeRef(context(), own);
  const across = workPart() ? linkedDatumOf(pick) : null;
  if (across) return across.ref as unknown as PlaneRef;
  if (pick.kind === "face" && workPart()) return planeRef(context(), { kind: "face", id: pick.id });
  if (pick.kind !== "datum") return { type: "face", id: pick.id };
  if (pick.id <= 3) return { type: "datum", name: DATUM_NAMES[pick.id - 1]! };
  const datum = absolutePieceOf(datumTable.get(pick.id));
  return datum ? (planeRef(context(), datum) as PlaneRef) : null;
}

/**
 * `doc.plane` with its frame in the axes of the displayed part. With a component as the work part
 * the engine answers in the work part's coordinates, and a plane of another component, which only a
 * feature links, is asked of that component's part and placed where the component is.
 */
async function resolvePlaced(doc: number, plane: PlaneRef, beforeFeature?: number): Promise<{ plane: PlaneRef; frame: Frame }> {
  const work = workPart();
  if (!work) return engine.resolvePlane(doc, plane, beforeFeature);
  const across = plane as unknown as { occurrence?: number[]; ref?: PlaneRef };
  if (across.occurrence && across.ref) {
    const path = across.occurrence;
    // A datum of the absolute system of the displayed assembly: the same frame as the work part's own, unplaced.
    if (path.length === 0) return { plane, frame: (await engine.resolvePlane(doc, across.ref)).frame };
    const owner = store.get().assembly?.occurrences.find((each) => each.path.length === path.length && each.path.every((id, k) => path[k] === id));
    if (!owner) throw new Error("This component is no longer in the assembly");
    const { frame } = await engine.resolvePlane(owner.doc, across.ref);
    return { plane, frame: placedFrame(frame, owner.matrix) };
  }
  const resolved = await engine.resolvePlane(doc, plane, beforeFeature);
  return { plane: resolved.plane, frame: placedFrame(resolved.frame, work.matrix) };
}

/**
 * The origin given to a sketch on a face: the corner of the face nearest to where it was
 * picked. A datum plane, or a face without corners, takes the origin of the part projected on it.
 */
function inferOrigin(plane: Pick, frame: Frame, pickedAt: Vec2 | null): Vec2 {
  const { mesh } = store.get();
  if (plane.kind !== "face" || !mesh || !pickedAt) return [0, 0];
  const key = (x: number, y: number, z: number) => `${x.toFixed(4)},${y.toFixed(4)},${z.toFixed(4)}`;
  const onFace = new Set<string>();
  for (let i = 0; i < mesh.faceRanges.length; i += 3) {
    if (mesh.faceRanges[i] !== plane.id) continue;
    for (let k = mesh.faceRanges[i + 1]!; k < mesh.faceRanges[i + 1]! + mesh.faceRanges[i + 2]!; k++) {
      const vertex = mesh.indices[k]! * 3;
      onFace.add(key(mesh.positions[vertex]!, mesh.positions[vertex + 1]!, mesh.positions[vertex + 2]!));
    }
  }
  let best: Vec2 = [0, 0];
  let nearest = Infinity;
  for (let i = 0; i < mesh.edgeRanges.length; i += 3) {
    const [first, count] = [mesh.edgeRanges[i + 1]!, mesh.edgeRanges[i + 2]!];
    for (const vertex of [first, first + count - 1]) {
      const world: Vec3 = [mesh.edgePositions[vertex * 3]!, mesh.edgePositions[vertex * 3 + 1]!, mesh.edgePositions[vertex * 3 + 2]!];
      if (!onFace.has(key(...world))) continue;
      const at = toPlane(frame, world);
      const d = Math.hypot(at[0] - pickedAt[0], at[1] - pickedAt[1]);
      if (d < nearest) [best, nearest] = [at, d];
    }
  }
  return best;
}

// --- from what is under the cursor to what a step holds ---------------------------



function sketchEntity(sketch: number, entity: number): SketchEntity | undefined {
  const found = feature(sketch);
  return found?.type === "sketch" ? found.params.entities.find((candidate) => candidate.id === entity) : undefined;
}

/** The curves that continue a curve of a sketch from end to end; with `tangent`, without a corner. */
function chainOf(sketch: number, entity: number, tangent: boolean): number[] {
  const found = feature(sketch);
  if (found?.type !== "sketch") return [entity];
  const entities = found.params.entities;
  const joined = (a: number, b: number): boolean => a === b || found.params.constraints.some((constraint) => constraint.type === "coincident" && constraint.refs.includes(a) && constraint.refs.includes(b));
  const ends = (curve: SketchEntity): number[] => (curve.type === "line" || curve.type === "arc" ? [curve.p1!, curve.p2!] : []);
  const smooth = (a: SketchEntity, b: SketchEntity, at: number): boolean => {
    const [first, second] = [curveOf(entities, a), curveOf(entities, b)];
    if (!first || !second) return false;
    const where = pointAt(entities, at);
    const [u, v] = [tangentAt(first, where), tangentAt(second, where)];
    return Math.abs(u[0] * v[1] - u[1] * v[0]) < 1e-3;
  };
  const chain = new Set([entity]);
  const queue = [entity];
  while (queue.length > 0) {
    const id = queue.pop();
    const current = entities.find((candidate) => candidate.id === id)!;
    for (const other of entities) {
      if (chain.has(other.id) || other.construction || other.type === "point") continue;
      const shared = ends(current).flatMap((a) => ends(other).filter((b) => joined(a, b)).map(() => a));
      if (shared.length === 0 || (tangent && !shared.some((at) => smooth(current, other, at)))) continue;
      chain.add(other.id);
      queue.push(other.id);
    }
  }
  return [...chain];
}

function accepted(picked: Picked, accepts: Accept[]): boolean {
  if (picked.kind === "fixedVector" || picked.kind === "fixedPlane") return false;
  if (picked.kind === "componentDatum") return picked.as === "plane" ? accepts.includes("planeFeature") || accepts.includes("datumPlane") : picked.as === "axis" ? accepts.includes("axisFeature") || accepts.includes("datumAxis") : accepts.includes("csysFeature");
  if (picked.kind === "curve") return accepts.includes("curve") || (accepts.includes("sketchLine") && sketchEntity(picked.sketch, picked.entity)?.type === "line");
  if (picked.kind !== "datumFeature") return accepts.includes(picked.kind as Accept);
  const type = picked.id === ABSOLUTE_CSYS ? "datumCsys" : feature(picked.id)?.type;
  if (type === "datumPlane" || picked.plane) return accepts.includes("planeFeature");
  if (type === "datumAxis" || picked.axis) return accepts.includes("axisFeature");
  return type === "datumCsys" && accepts.includes("csysFeature");
}

/**
 * The rule of Selection Intent a target starts, where the rule of the step stores one: null when the
 * target is taken as itself (Single Face, Single Curve, Single Point, a rule that does not apply to it).
 */
function byRule(target: Target, row: ReturnType<typeof steps>[number], of: RuleKind, rule: string): Picked[] | null {
  const make = (name: RuleName, more: Partial<RulePick> = {}): Picked[] => [{ kind: "rule", of, rule: name, ...more }];
  const several = context().bodies.length > 1;
  const bodyOf = (kind: "face" | "edge", id: number) => {
    const body = several ? bodyOfEntity(context(), kind, id) : undefined;
    return body !== undefined ? { body } : {};
  };
  const owner = target.kind === "face" ? ownerOf3d(target) : null;
  if (of === "face") {
    if (target.kind !== "face" || !row.accepts.includes("face")) return null;
    const seed: Picked = { kind: "face", id: target.id };
    if (rule === "tangentFaces" || rule === "adjacentFaces") return make(rule, { seed });
    if (rule === "regionFaces") return make(rule, { seed, boundary: [] });
    if (rule === "featureFaces") return owner !== null ? make(rule, { feature: owner }) : [];
    if (rule === "bodyFaces") return make(rule, bodyOf("face", target.id));
    return null;
  }
  if (of === "edge") {
    if (target.kind === "face") {
      if (rule === "faceEdges") return make(rule, { seed: { kind: "face", id: target.id } });
      if (rule === "featureEdges") return owner !== null ? make(rule, { feature: owner }) : [];
      if (rule === "bodyEdges") return make(rule, bodyOf("face", target.id));
      return [];
    }
    if (target.kind === "edge" && target.id < WIRE_EDGE) {
      if (rule === "tangent") return make("tangentEdges", { seed: { kind: "edge", id: target.id } });
      if (rule === "bodyEdges") return make(rule, bodyOf("edge", target.id));
      return null;
    }
    if (target.kind === "vertex" && rule === "vertexEdges" && !pointTable.has(target.id)) return make(rule, { seed: { kind: "vertex", id: target.id } });
    return null;
  }
  if (of === "curve") {
    const chained = rule === "connected" ? "connectedCurves" : rule === "tangent" ? "tangentCurves" : null;
    if (target.kind === "curve") {
      const curve = curveTable[target.id - 1];
      return curve && chained && row.accepts.includes("curve") ? make(chained, { seed: { kind: "curve", ...curve } }) : null;
    }
    if (target.kind === "face") return rule === "faceEdges" ? make("faceEdges", { seed: { kind: "face", id: target.id } }) : null;
    if (target.kind !== "edge") return null;
    if (target.id >= WIRE_EDGE) {
      const found = wireEdgeOf(store.get().wire, target.id);
      return found && chained ? make(chained, { seed: { kind: "wireEdge", curve: found.curve.feature, name: found.edge.name } }) : null;
    }
    // An edge of a body chains by tangency only: the engine's Connected Curves starts from a curve.
    if (rule === "tangent") return make("tangentCurves", { seed: { kind: "edge", id: target.id } });
    return rule === "single" || rule === "infer" ? [{ kind: "edge", id: target.id }] : [];
  }
  // Points: every free point of a sketch, or every point of a point or a curve feature.
  if (rule === "single") return null;
  let owned: number | null = null;
  if (target.kind === "vertex") {
    const object = pointTable.get(target.id);
    owned = object?.kind === "sketchPoint" ? object.sketch : object?.kind === "pointFeature" ? object.id : object?.kind === "wireVertex" ? object.curve : null;
    if (object?.kind === "sketchPoint") {
      const sketch = feature(object.sketch);
      if (sketch?.type === "sketch" && !rules.seedsSketchPoints(sketch.params.entities, object.entity)) return null;
    }
  } else if (target.kind === "curve") owned = curveTable[target.id - 1]?.sketch ?? null;
  else if (target.kind === "sketch" || target.kind === "feature") owned = target.id;
  else if (target.kind === "edge" && target.id >= WIRE_EDGE) owned = wireEdgeOf(store.get().wire, target.id)?.curve.feature ?? null;
  if (owned === null) return null;
  const type = typeOf(feature(owned));
  if (type !== "sketch" && type !== "point" && !isCurveType(type)) return null;
  return make(type === "sketch" && rule === "sketchPoints" ? "sketchPoints" : "featurePoints", { feature: owned });
}

/** What a target stands for in a selection step, by its selection intent: nothing when the step does not take it. */
function interpret(target: Target, row: ReturnType<typeof steps>[number], state: CommandState, pointer: PointerInfo | null): Picked[] {
  const { names, intent } = store.get();
  if (row.row === "step" && row.intent) {
    const ruled = byRule(target, row, row.intent, intent[row.intent]);
    if (ruled) return ruled;
  }
  const accepts = row.accepts;
  const take = (...candidates: Picked[]): Picked[] => {
    const first = candidates.find((candidate) => accepted(candidate, accepts));
    return first ? [first] : [];
  };
  const rule = row.row === "step" && row.intent ? intent[row.intent] : "";
  // A step of a Specify Point reads where on the edge it was picked: its end, its middle, its centre.
  const pointRow = pointRowOf(state, row.id);
  const mode = pointRow ? pointType(state, pointRow) : null;
  switch (target.kind) {
    case "face": {
      if (accepts.includes("componentBody")) {
        const across = componentBodyOf(context(), target.id, componentPathLabel);
        if (across || !accepts.includes("body")) return across ? [across] : [];
      }
      const body = bodyOfEntity(context(), "face", target.id);
      const owner = ownerOf3d(target);
      return take({ kind: "face", id: target.id }, ...(body !== undefined ? [{ kind: "body", name: body } as Picked] : []), ...(owner !== null && feature(owner) ? [{ kind: "feature", id: owner } as Picked] : []));
    }
    case "edge": {
      const { wire } = store.get();
      if (target.id >= WIRE_EDGE) {
        const found = wireEdgeOf(wire, target.id);
        if (!wire || !found) return [];
        const single: Picked = { kind: "wireEdge", curve: found.curve.feature, name: found.edge.name };
        const whole: Picked = { kind: "wireCurve", id: found.curve.feature };
        if (mode !== null) return take(placedOnEdge(single, mode, pointer));
        if (row.intent === "curve" && accepts.includes("wireEdge")) {
          if (rule === "single") return [single];
          // Infer Curves and Feature Curves: every curve of the feature.
          return rule === "region" ? [] : accepts.includes("wireCurve") ? [whole] : found.curve.edges.map((edge): Picked => ({ kind: "wireEdge", curve: found.curve.feature, name: edge.name }));
        }
        return take(single, whole, { kind: "feature", id: found.curve.feature });
      }
      return take(mode !== null ? placedOnEdge({ kind: "edge", id: target.id }, mode, pointer) : { kind: "edge", id: target.id });
    }
    case "vertex": {
      const held = pointTable.get(target.id);
      // The end of a curve is not a point object: where curves come first it designates its curve.
      const { wire } = store.get();
      const edge = held?.kind === "wireVertex" && wire && curvesFirst() ? wire.curves.find((curve) => curve.feature === held.curve)?.edges[0] : undefined;
      if (edge) return interpret({ kind: "edge", id: wireEdgePick(wire!, edge) }, row, state, pointer);
      return take(held ?? { kind: "vertex", id: target.id });
    }
    case "datum":
    case "axis": {
      const across = workPart() ? linkedDatumOf(target) : null;
      if (across) return take(...componentDatumPicks(target.kind, across.ref, across.label));
      const own = ownAbsoluteOf(target);
      if (own) return take(own);
      const wcsAxis = target.kind === "axis" && target.id >= FIRST_WCS_AXIS && target.id < FIRST_DATUM_OBJECT;
      const object: Picked | undefined = wcsAxis ? { kind: "wcsAxis", axis: AXIS_NAMES[target.id - FIRST_WCS_AXIS]! } : target.id > 3 ? absolutePieceOf(datumTable.get(target.id)) : target.kind === "datum" ? { kind: "datumPlane", name: DATUM_NAMES[target.id - 1]! } : { kind: "datumAxis", name: AXIS_NAMES[target.id - 1]! };
      const taken = object ? take(object) : [];
      // A step that asks for a coordinate system takes it by any of its axes or planes.
      if (taken.length === 0 && object?.kind === "datumFeature" && accepts.includes("csysFeature") && typeOf(feature(object.id)) === "datumCsys") return [{ kind: "datumFeature", id: object.id }];
      // The fixed planes and axes are those of the absolute system.
      if (taken.length === 0 && (object?.kind === "datumPlane" || object?.kind === "datumAxis") && accepts.includes("csysFeature")) return [{ kind: "datumFeature", id: ABSOLUTE_CSYS }];
      return taken;
    }
    case "curve": {
      const curve = curveTable[target.id - 1];
      if (!curve) return [];
      const whole: Picked = { kind: "sketch", id: curve.sketch };
      const single: Picked = { kind: "curve", ...curve };
      if (!accepts.includes("curve")) return take(whole, single);
      if (rule === "single") return [single];
      return rule === "region" ? [] : [whole];
    }
    case "sketch":
      return take({ kind: "sketch", id: target.id });
    case "feature": {
      if (target.id === ABSOLUTE_CSYS) return take({ kind: "datumFeature", id: ABSOLUTE_CSYS });
      const found = feature(target.id);
      if (!found) return [];
      if (found.type === "sketch") return take({ kind: "sketch", id: found.id });
      if (found.type === "datumPlane" || found.type === "datumAxis" || found.type === "datumCsys") return take({ kind: "datumFeature", id: found.id });
      if (typeOf(found) === "point") return take({ kind: "pointFeature", id: found.id });
      if (isCurveType(typeOf(found))) {
        const edges = store.get().wire?.curves.find((curve) => curve.feature === found.id)?.edges ?? [];
        const all = edges.map((edge): Picked => ({ kind: "wireEdge", curve: found.id, name: edge.name }));
        return accepts.includes("wireCurve") ? [{ kind: "wireCurve", id: found.id }] : accepts.includes("wireEdge") ? (row.multiple ? all : all.slice(0, 1)) : take({ kind: "feature", id: found.id });
      }
      const body = names?.bodies.find((candidate) => candidate.feature === found.id)?.name;
      return take({ kind: "feature", id: found.id }, ...(body !== undefined ? [{ kind: "body", name: body } as Picked] : []));
    }
    default:
      return [];
  }
}

/** The Specify Point row a step belongs to: the step itself, or its second one. */
function pointRowOf(state: CommandState, stepId: string): string | null {
  const def = defOf(state);
  if (!def) return null;
  const id = stepId.endsWith(".2") ? stepId.slice(0, -2) : stepId;
  return allRows(def, state, context()).some((row) => row.row === "point" && row.id === id) ? id : null;
}

/**
 * An edge picked for a point: the place of it the type of the point asks for, nearest to the
 * cursor. End Point takes an end; Control Point and Inferred Point an end or the middle; the
 * centre of an arc is asked for by its own type.
 */
function placedOnEdge(picked: { kind: "edge"; id: number } | Extract<Picked, { kind: "wireEdge" }>, mode: string, pointer: PointerInfo | null): Picked {
  const { wire, mesh } = store.get();
  if (mode === "splinePole" || mode === "splineDefiningPoint") {
    const drawn = picked.kind === "wireEdge" ? wireEdgeNamed(wire, picked.curve, picked.name)?.edge : null;
    const points = picked.kind === "wireEdge" ? (drawn && wire ? wireCurve(wire, drawn).points : null) : meshEdgePoints(picked.id);
    const view = viewport;
    const near = points && pointer && view ? pointOnCurveAt(points, (at) => view.project(at), [pointer.x, pointer.y])?.at : null;
    return near ? { ...picked, near: near.map((value) => Math.round(value * 1e6) / 1e6 + 0) as Vec3 } : picked;
  }
  if (mode === "centre" || !pointer || !viewport || !["inferred", "endPoint", "controlPoint", "between"].includes(mode)) return picked;
  let ends: [Vec3, Vec3] | null = null;
  let middle: Vec3 | null = null;
  let round = false;
  if (picked.kind === "wireEdge") {
    const found = wireEdgeNamed(wire, picked.curve, picked.name);
    if (!found || !wire) return picked;
    ends = [found.edge.start, found.edge.end];
    middle = middleOf(wire.positions.subarray((found.edge.first ?? 0) * 3, ((found.edge.first ?? 0) + (found.edge.count ?? 0)) * 3));
    round = found.edge.kind === "circle";
  } else if (mesh) {
    for (let i = 0; i < mesh.edgeRanges.length; i += 3) {
      if (mesh.edgeRanges[i] !== picked.id) continue;
      const polyline = mesh.edgePositions.subarray(mesh.edgeRanges[i + 1]! * 3, (mesh.edgeRanges[i + 1]! + mesh.edgeRanges[i + 2]!) * 3);
      if (polyline.length < 6) break;
      ends = [[polyline[0]!, polyline[1]!, polyline[2]!], [polyline[polyline.length - 3]!, polyline[polyline.length - 2]!, polyline[polyline.length - 1]!]];
      middle = middleOf(polyline);
    }
  }
  if (!ends || !middle) return picked;
  const closed = Math.hypot(ends[0][0] - ends[1][0], ends[0][1] - ends[1][1], ends[0][2] - ends[1][2]) < 1e-6;
  const places: { place: Place; at: Vec2 }[] = closed ? [] : [{ place: "start", at: viewport.project(ends[0]) }, { place: "end", at: viewport.project(ends[1]) }];
  // The middle of an arc is not a point the engine gives by reference: its own default there is the centre.
  if (mode !== "endPoint" && !round) places.push({ place: "middle", at: viewport.project(middle) });
  const place = nearestPlace(places, [pointer.x, pointer.y]);
  if (!place) return picked;
  if (picked.kind === "edge" && place !== "middle") {
    // The ends of an edge of a body are its vertices, which are designated by name: which end of the
    // polyline the engine calls the start is not known here.
    const at = place === "start" ? ends[0] : ends[1];
    for (const [id, where] of vertices.names === store.get().names ? vertices.at : []) if (Math.hypot(where[0] - at[0], where[1] - at[1], where[2] - at[2]) < 1e-5) return { kind: "vertex", id };
  }
  return { ...picked, at: place };
}

/**
 * The step in progress when it waits for a point the Snap Point options choose: a step of a
 * Specify Point row whose type is Inferred Point (or Between Two Points, whose two points are
 * inferred), or a plain step that takes points only. A typed point takes what its type says.
 */
function snapStep(): { state: CommandState; row: NonNullable<ReturnType<typeof activeStep>> } | null {
  const { command, sketch } = store.get();
  if (!command || command.kind === "createSketch" || sketch) return null;
  const state = featureCommand(command);
  const row = state ? activeStep(state) : undefined;
  if (!state || !row || row.row !== "step") return null;
  const owner = pointRowOf(state, row.id);
  const snaps = owner !== null ? ["inferred", "between"].includes(pointType(state, owner)) : takesPoints(row);
  return snaps ? { state, row } : null;
}

export const sectionOriginStep = (): boolean => store.get().sectionOpen && store.get().sectionPicking === "origin";
const wcsOriginStep = (): boolean => {
  const state = featureCommand();
  return state?.kind === "wcsDynamics" && state.values.picking === "origin";
};

const sketchOriginStep = (): boolean => {
  const { command } = store.get();
  return command?.kind === "createSketch" && sketchOriginSnaps(command as SketchCommand);
};

const sketchOriginPoint = (target: Pick): Picked | undefined =>
  sketchOriginTaken(target, (id) => pointTable.get(id), EXTRA_POINT, (id) => {
    const found = wireEdgeOf(store.get().wire, id);
    return found ? { kind: "wireEdge", curve: found.curve.feature, name: found.edge.name } : undefined;
  }, WIRE_EDGE);

/** What a step waiting for a snap point takes for an object under the cursor, or null when no such step is in progress. */
function snapTaker(): ((target: Pick) => Picked | undefined) | null {
  if (sketchOriginStep()) return sketchOriginPoint;
  const found = snapStep();
  if (!found) return null;
  const { state, row } = found;
  // A plain step of points takes no edge, yet the ends, the middle and the centre of one are points.
  const asPoint = row.accepts.includes("edge") ? row : { ...row, accepts: [...new Set([...row.accepts, ...POINT_ACCEPTS])] };
  return (target) => interpret(target, target.kind === "edge" ? asPoint : row, state, null)[0];
}

export const snapPointStep = (): boolean => sectionOriginStep() || wcsOriginStep() || store.get().rotationPicking || sketchOriginStep() || snapStep() !== null || locationStep(store.get().assemblyDialog, store.get().measure) !== null || constraintPointStep(store.get().assemblyDialog) || measureObjectStep(store.get().measure);

function meshEdgePoints(id: number): readonly Vec3[] | null {
  const mesh = store.get().mesh;
  return mesh ? (edgePolyline(mesh, id)?.points ?? null) : null;
}

function meshEdge(id: number): EdgePolyline | null {
  const mesh = store.get().mesh;
  return mesh ? edgePolyline(mesh, id) : null;
}

const fixedPoint = (at: Vec3): Picked => ({ kind: "location", at: at.map((value) => Math.round(value * 1e6) / 1e6) as Vec3 });

/** A point clicked on a face, with that face as the step's part designates it, for the steps that keep a point on its face. */
function onFacePoint(at: Vec3, pick: Pick): Picked {
  const point = fixedPoint(at) as Extract<Picked, { kind: "location" }>;
  const found = snapStep();
  const face = found ? interpret(pick, { ...found.row, accepts: ["face"] }, found.state, null)[0] : undefined;
  return face?.kind === "face" ? { ...point, face: { kind: "face", id: face.id, ...(face.name !== undefined ? { name: face.name } : {}), ...(face.body !== undefined ? { body: face.body } : {}) } } : point;
}

/** Reference Scaling: the pixel of the edited raster image under the cursor, typed into the dialog's image point. */
function pickImagePoint(state: CommandState, stepId: string, pointer: PointerInfo): void {
  const edited = features().find((found) => found.id === state.editing && typeOf(found) === "rasterImage");
  const corners = (edited?.info as unknown as RasterImageInfo | undefined)?.corners;
  const [w, h] = (state.values["image.px"] ?? "").split("x").map(Number);
  if (!corners || !w || !h || !viewport) return store.set({ status: "The image is not shown: type its points" });
  const { frame, size } = imageFrame(corners);
  const at = viewport.screenToPlane(frame, pointer.x, pointer.y);
  const pixel = at ? pixelOn(size, [w, h], at) : null;
  if (!at || !pixel) return store.set({ status: "Click on the image" });
  const k = stepId.slice(-1);
  putCommand({ ...state, values: { ...state.values, [`imageX${k}`]: String(pixel[0]), [`imageY${k}`]: String(pixel[1]) }, error: "" });
  addPicks(stepId, [fixedPoint(toWorld(frame, at))], false);
}

/**
 * The snap point under the cursor while a step waits for a point, with what the step takes for it:
 * a vertex, an end, the middle or the centre of an edge by reference, which the engine resolves
 * again at every update; a quadrant, the middle of an arc, a point on a curve or on a face as
 * coordinates, since the engine designates no such point of an edge. "ignored" when the cursor is
 * on a curve or a point whose snap types are all off, so that the click takes nothing;
 * null where no snap applies and the click goes on as without snapping.
 */
function snapAt(pick: Pick | null, pointer: PointerInfo): SnapCandidate<Picked> | "ignored" | null {
  if (sectionOriginStep() || wcsOriginStep() || store.get().rotationPicking) return sectionPoint(pick, pointer);
  const taken = snapTaker();
  const { pointSnap, names, wire } = store.get();
  if (!taken || !viewport || pointer.alt || !pointSnap.enabled) return null;
  const view = viewport;
  const cursor: Vec2 = [pointer.x, pointer.y];
  const vertexAt = (at: Vec3): Picked | undefined => {
    for (const [id, where] of vertices.names === names ? vertices.at : []) if (Math.hypot(where[0] - at[0], where[1] - at[1], where[2] - at[2]) < 1e-5) return taken({ kind: "vertex", id });
    return undefined;
  };
  const edgeOf = (target: Pick) => {
    const base = taken(target);
    return base?.kind === "edge" || base?.kind === "wireEdge" ? base : undefined;
  };
  const sources: SnapSources = {
    project: (at) => view.project(at),
    vertex: (target) => {
      const at = target.id < EXTRA_POINT ? (vertices.names === names ? vertices.at.get(target.id) : undefined) : pointPlaces.get(target.id)?.at;
      return at && taken(target) ? { at, type: target.id < EXTRA_POINT || pointTable.get(target.id)?.kind === "wireVertex" ? "end" : "existing" } : null;
    },
    curve: (target) => {
      const base = edgeOf(target);
      if (!base) return null;
      if (base.kind === "wireEdge") {
        const edge = wireEdgeNamed(wire, base.curve, base.name)?.edge;
        return edge && wire ? wireCurve(wire, edge) : null;
      }
      return meshEdge(target.id);
    },
    face: pointSnap.types.onFace ? view.modelPointAt(pointer.x, pointer.y) : null,
    rimOnCircles: true,
  };
  const { list, under, onObject } = snapCandidates([...(pick ? [pick] : []), ...view.candidatesAt(pointer.x, pointer.y)], cursor, sources);
  if (list.length === 0) return null;
  const found = nearestSnap(list, cursor, enabledTypes(pointSnap), SNAP_REACH, under);
  if (!found) return onObject ? "ignored" : null;
  const { target, on, circle } = found.payload;
  const base = target && on !== "vertex" ? edgeOf(target) : undefined;
  const payload: Picked | undefined =
    on === "vertex" ? taken(target!)
    : on === "start" || on === "end" ? ((base?.kind === "edge" ? vertexAt(found.at) : undefined) ?? (base?.kind === "wireEdge" ? { ...base, at: on } : undefined))
    : on === "middle" && !circle && base ? { ...base, at: "middle" }
    : on === "centre" && base ? { ...base, at: "centre" }
    : undefined;
  const face = on === "face" ? view.modelFaceAt(pointer.x, pointer.y) : null;
  return { ...found, payload: payload ?? (face !== null ? onFacePoint(found.at, { kind: "face", id: face }) : fixedPoint(found.at)) };
}

/** The polyline of a curve of the wireframe, and its circle as the engine gives it, else as its points make it. */
function wireCurve(wire: NonNullable<ReturnType<typeof store.get>["wire"]>, edge: NonNullable<ReturnType<typeof wireEdgeOf>>["edge"]): { points: Vec3[]; circle: Circle3 | null } {
  const first = edge.first ?? 0;
  const points = Array.from({ length: edge.count ?? 0 }, (_, k): Vec3 => [...wire.positions.subarray((first + k) * 3, (first + k) * 3 + 3)] as Vec3);
  const start = points[0];
  const circle = edge.kind === "circle" && edge.center && edge.axis && start ? { centre: edge.center, normal: edge.axis, radius: Math.hypot(start[0] - edge.center[0], start[1] - edge.center[1], start[2] - edge.center[2]) } : circleOf(points);
  return { points, circle };
}

/**
 * The snap point under the cursor for a step that takes a location, as coordinates of the
 * assembly as drawn: the vertices and existing points, the ends, middle, centre and quadrants of
 * an edge or a curve, a point on it except on a circle, or a point on a face with its normal,
 * among the Snap Point types on; null with Alt held or where none of them is in reach.
 */
export function locationSnap(pick: Pick | null, pointer: PointerInfo): { point: SnappedPoint; type: PointSnapType; screen: Vec2 } | null {
  const found = locationCandidates(pick, pointer);
  if (!found) return null;
  const { list, under, surface } = found;
  const hit = nearestSnap(list, [pointer.x, pointer.y], enabledTypes(store.get().pointSnap), SNAP_REACH, under);
  return hit ? { point: { at: hit.at, normal: surface?.normal ?? null, label: POINT_SNAP_LABELS[hit.type] }, type: hit.type, screen: hit.screen } : null;
}

/**
 * The snap point in reach of the cursor for a step that takes an object or a point, as Assembly
 * Constraints do, with where it lies on its object. Only definite points snap: a point on a curve
 * or on a face, or the centre of a circle from anywhere on its rim, would take the place of every
 * edge and face clicked.
 */
export function objectPointSnap(pick: Pick | null, pointer: PointerInfo): { spot: SnapSpot; at: Vec3; type: PointSnapType; screen: Vec2 } | null {
  const found = store.get().pointSnap.enabled ? locationCandidates(pick, pointer, false) : null;
  if (!found) return null;
  const enabled = enabledTypes(store.get().pointSnap);
  enabled.delete("onCurve");
  enabled.delete("onFace");
  const hit = nearestSnap(found.list, [pointer.x, pointer.y], enabled, SNAP_REACH);
  return hit ? { spot: hit.payload, at: hit.at, type: hit.type, screen: hit.screen } : null;
}

/** The snap point of a body edge that a click takes in place of the object under the cursor while Measure takes objects. */
function measureObjectSnap(pick: Pick | null, pointer: PointerInfo): { at: Vec3; type: PointSnapType; screen: Vec2 } | null {
  if (pick && axisTaken(pick, pointer)) return null;
  const found = store.get().pointSnap.enabled ? locationCandidates(pick, pointer, false) : null;
  return found ? measureEdgeSnap(found.list, [pointer.x, pointer.y], enabledTypes(store.get().pointSnap), SNAP_REACH, WIRE_EDGE) : null;
}

/** `onFace` false spares the ray cast through every triangle of the bodies, for a step that takes no point on a face. */
function locationCandidates(pick: Pick | null, pointer: PointerInfo, onFace = true): { list: SnapCandidate<SnapSpot>[]; under: Set<string>; surface: { at: Vec3; normal: Vec3 } | null } | null {
  const view = viewport;
  const { names, wire, assembly } = store.get();
  if (!view || pointer.alt) return null;
  const cursor: Vec2 = [pointer.x, pointer.y];
  const surface = onFace ? view.surfacePointAt(pointer.x, pointer.y) : null;
  // Ids of the assembly's own bodies are offset from those of its part: their vertices come as the ends of their edges.
  const ownVertices = (assembly?.occurrences.length ?? 0) === 0 && vertices.names === names;
  const sources: SnapSources = {
    project: (at) => view.project(at),
    vertex: (target) => {
      if (target.id < EXTRA_POINT) {
        const at = ownVertices && !componentPick(target) ? vertices.at.get(target.id) : undefined;
        return at ? { at, type: "end" } : null;
      }
      const at = pointPlaces.get(target.id)?.at;
      return at ? { at, type: pointTable.get(target.id)?.kind === "wireVertex" ? "end" : "existing" } : null;
    },
    curve: (target) => {
      const curve = wireEdgeOf(wire, target.id);
      if (curve && wire) return wireCurve(wire, curve.edge);
      return assemblyEdge(target.id);
    },
    face: surface?.at ?? null,
    rimOnCircles: false,
  };
  const { list, under } = snapCandidates([...(pick ? [pick] : []), ...view.candidatesAt(pointer.x, pointer.y)], cursor, sources);
  return { list, under, surface };
}

/** Shows the glyph of the snap point under the cursor while a point is expected. */
function showSnap(pick: Pick | null, pointer: PointerInfo | undefined): void {
  const located = locationStep(store.get().assemblyDialog, store.get().measure) !== null;
  const snap = !pointer ? null : constraintPointStep(store.get().assemblyDialog) ? objectPointSnap(pick, pointer) : measureObjectStep(store.get().measure) ? measureObjectSnap(pick, pointer) : located ? (store.get().pointSnap.enabled ? locationSnap(pick, pointer) : null) : snapAt(pick, pointer);
  const hit = snap && snap !== "ignored" ? { type: snap.type, x: Math.round(snap.screen[0]), y: Math.round(snap.screen[1]) } : null;
  const shown = store.get().snapHit;
  if (hit?.type !== shown?.type || hit?.x !== shown?.x || hit?.y !== shown?.y) store.set({ snapHit: hit });
}

/** The region of a shown sketch under the cursor, for Region Boundary Curves. */
async function regionAt(pointer: PointerInfo): Promise<Picked | null> {
  const { doc } = store.get();
  if (doc === null || !viewport) return null;
  for (const candidate of features()) {
    if (candidate.type !== "sketch" || candidate.suppressed || candidate.inactive || !candidate.info.frame || !sketchShown(candidate)) continue;
    const at = viewport.screenToPlane(candidate.info.frame, pointer.x, pointer.y);
    if (!at) continue;
    const { entities, constraints } = candidate.params;
    const regions = await engine.sketchRegions(doc, candidate.id).catch(() => []);
    const found = regionIndexAt(entities, constraints, regions.map((region) => region.point), at);
    if (found >= 0) return { kind: "region", sketch: candidate.id, curves: regions[found]!.curves, point: regions[found]!.point };
  }
  return null;
}

/** An object picked, or a click in the background, while a dialog is open. */
/**
 * The plane step a click goes to once the features of a step of features are chosen: the cue then asks for the plane,
 * and a face would otherwise add the feature that made it. A Shift+click stays with the features, to take one off.
 */
function cuedPlaneStep(state: CommandState, row: ReturnType<typeof steps>[number], pick: Pick | null, pointer: PointerInfo | null): ReturnType<typeof steps>[number] | undefined {
  if (!pick || pointer?.shift || !row.accepts.includes("feature") || !stepDone(row, state)) return undefined;
  const def = defOf(state)!;
  const all = steps(def, state, context());
  const next = all.slice(all.findIndex((other) => other.id === row.id) + 1).find((other) => !other.optional && !stepDone(other, state));
  const plane = next && allRows(def, state, context()).some((other) => other.row === "plane" && other.id === next.id);
  return plane && interpret(pick, next, state, pointer).length > 0 ? next : undefined;
}

function commandPick(pick: Pick | null, pointer: PointerInfo | null): void {
  const { command, doc } = store.get();
  if (!command || doc === null) return;
  if (command.kind === "createSketch") {
    const sketching = command as SketchCommand;
    if (sketching.step === "origin") {
      const snap = pointer && !pointer.shift ? snapAt(pick, pointer) : null;
      if (snap === "ignored") return;
      const taken = snap ? snap.payload : pick ? sketchOriginPoint(pick) : undefined;
      return taken && sketchOriginAccepts(taken) ? updateCommand({ originPoint: taken, step: "plane" }) : undefined;
    }
    if (!pick) return;
    if (sketching.step === "reference") {
      if (pick.kind !== "edge" && pick.kind !== "axis" && pick.kind !== "face" && pick.kind !== "datum") return;
      if (pick.kind === "datum" && !planeOf(pick)) return updateCommand({ error: COMPONENT_PLANE_REFUSAL });
      return updateCommand({ reference: pick, step: "plane" });
    }
    if (pick.kind !== "face" && pick.kind !== "datum") return;
    const plane = planeOf(pick);
    if (!plane) return updateCommand({ error: COMPONENT_PLANE_REFUSAL });
    // Where the plane was picked, to infer the origin: on the plane as it is before any option turns its frame.
    void resolvePlaced(doc, plane, sketchBefore()).then(
      ({ frame }) => {
        const at = pointer ? (viewport?.screenToPlane(frame, pointer.x, pointer.y) ?? null) : null;
        sketchPickedAt = at ? toWorld(frame, at) : null;
        updateCommand({ plane: pick });
      },
      (error: unknown) => {
        const current = store.get().command;
        if (current?.kind === "createSketch") store.set({ command: { ...current, error: message(error) } });
      },
    );
    return;
  }
  const state = featureCommand(command)!;
  const row = activeStep(state);
  if (!row) return;
  const cued = cuedPlaneStep(state, row, pick, pointer);
  if (cued) {
    putCommand({ ...state, step: cued.id });
    return commandPick(pick, pointer);
  }
  const rule = row.row === "step" && row.intent ? store.get().intent[row.intent] : "";
  // A point the snap finds on an edge or a vertex is taken as is; a planar face itself starts the sketch.
  const snapped = pointer && !pointer.shift && sketchesPoints(state, row) ? snapAt(pick, pointer) : null;
  const onObject = snapped !== null && snapped !== "ignored" && snapped.type !== "onFace";
  if (pick && !pointer?.shift && !onObject && sketchesPoints(state, row) && sketchPointsOn(state, pick, pointer)) return;
  if (pick?.kind === "face" && !pointer?.shift && sketchesOnFace(state, row, rule)) {
    store.set({ selection: [pick] });
    return startCommand("createSketch", false, state);
  }
  if (row.accepts.includes("region") && rule === "region" && pointer) {
    void regionAt(pointer).then((region) => region && addPicks(row.id, [region], pointer.shift));
    return;
  }
  const located = (): Picked[] => {
    const frame = store.get().document?.wcs ?? DATUM_FRAME;
    const at = pointer && viewport ? viewport.screenToPlane(frame, pointer.x, pointer.y) : null;
    return at ? [{ kind: "location", at: toWorld(frame, at).map((value) => Math.round(value * 1e6) / 1e6) as Vec3 }] : [];
  };
  if (row.accepts.includes("imagePoint")) {
    if (pointer && !pointer.shift) pickImagePoint(state, row.id, pointer);
    return;
  }
  if (pick?.kind === "face" && row.accepts.includes("faceHit") && pointer && !pointer.shift) {
    const at = viewport?.modelPointAt(pointer.x, pointer.y) ?? null;
    if (at) return addPicks(row.id, [fixedPoint(at)], false);
  }
  if (pointer && !pointer.shift) {
    const snap = snapAt(pick, pointer);
    if (snap === "ignored") return;
    if (snap) return addPicks(row.id, [snap.payload], false);
  }
  // Edges hover for their snap points; without snapping (Alt) a step of points has no use for one.
  if (pointer?.alt && pick?.kind === "edge" && takesPoints(row) && !row.accepts.includes("edge")) return;
  if (!pick && row.accepts.includes("location")) return addPicks(row.id, located(), pointer?.shift ?? false);
  // A click in the background empties the active step; Shift+click there keeps it.
  if (!pick) return pointer?.shift || (state.picks[row.id] ?? []).length === 0 ? undefined : putCommand({ ...state, picks: { ...state.picks, [row.id]: [] }, error: "" });
  if (pointer?.shift && row.row === "step" && row.intent) return deselect(row.id, pick, state, pointer);
  // A point of variable radius: where on the edge it was picked, and the radius of its set to start with.
  if (row.accepts.includes("edgePoint") && pick.kind === "edge" && pick.id < WIRE_EDGE && pointer && !pointer.shift) {
    const percent = percentAlong(pick.id, pointer);
    if (percent === null) return;
    const set = row.id.split(".")[1] ?? "0";
    const k = (state.picks[row.id] ?? []).length;
    const values = { ...state.values, [`vpercent.${set}.${k}`]: String(percent), [`vradius.${set}.${k}`]: state.values[`radius.${set}`] ?? "3" };
    return putCommand({ ...state, values, picks: { ...state.picks, [row.id]: [...(state.picks[row.id] ?? []), { kind: "edgePoint", id: pick.id, percent }] }, error: "" });
  }
  const taken = interpret(pick, row, state, pointer);
  const held = state.picks[row.id] ?? [];
  const last = held.at(-1);
  // Region Faces: the seed, then the faces that bound the region, until the rule is chosen again.
  if (regionOpen === row.id && last?.kind === "rule" && last.rule === "regionFaces" && pick.kind === "face" && taken[0]?.kind === "rule" && taken[0].rule === "regionFaces") {
    const seed = last.seed?.kind === "face" ? last.seed.id : 0;
    if (pick.id !== seed) {
      const boundary = [...(last.boundary ?? []).filter((face) => !(face.kind === "face" && face.id === pick.id)), { kind: "face" as const, id: pick.id }];
      return putCommand({ ...state, picks: { ...state.picks, [row.id]: [...held.slice(0, -1), { ...last, boundary, resolved: undefined }] }, error: "" });
    }
  }
  if (taken[0]?.kind === "rule" && taken[0].rule === "regionFaces") regionOpen = row.id;
  if (taken.length === 0 && row.accepts.length === 1 && row.accepts[0] === "location") return addPicks(row.id, located(), pointer?.shift ?? false);
  if (taken.length > 0) return addPicks(row.id, taken, pointer?.shift ?? false);
  if (row.accepts.includes("componentBody") && pick.kind === "face")
    return store.set({ status: defOf(state)?.assemblyLevel ? "That body is the assembly's own: select a body of a component" : "That face is the work part's own: a link copies bodies of another component" });
  if (!handsOn(row, state)) return;
  // What the step in progress does not take goes to the first required step still waiting that does.
  const def = defOf(state)!;
  const others = stepsAt(def, state, context(), constructorScope()).filter((other) => other.id !== row.id);
  const next = others.filter((other) => !other.optional && !stepDone(other, state)).find((other) => interpret(pick, other, state, pointer).length > 0);
  if (next) addPicks(next.id, interpret(pick, next, state, pointer), pointer?.shift ?? false, true);
}

/** How far along an edge of the mesh the pointer is, as a percent of its length from its first point, to one decimal. */
function percentAlong(edge: number, pointer: PointerInfo): number | null {
  const mesh = store.get().mesh;
  if (!mesh || !viewport) return null;
  for (let i = 0; i < mesh.edgeRanges.length; i += 3) {
    if (mesh.edgeRanges[i] !== edge) continue;
    const [first, count] = [mesh.edgeRanges[i + 1]!, mesh.edgeRanges[i + 2]!];
    const points = Array.from({ length: count }, (_, k): Vec3 => [mesh.edgePositions[(first + k) * 3]!, mesh.edgePositions[(first + k) * 3 + 1]!, mesh.edgePositions[(first + k) * 3 + 2]!]);
    const lengths = points.slice(1).map((point, k) => Math.hypot(point[0] - points[k]![0], point[1] - points[k]![1], point[2] - points[k]![2]));
    const total = lengths.reduce((sum, value) => sum + value, 0);
    if (points.length < 2 || total === 0) return null;
    let best = { distance: Infinity, along: 0 };
    let walked = 0;
    for (let k = 0; k + 1 < points.length; k++) {
      const [a, b] = [viewport.project(points[k]!), viewport.project(points[k + 1]!)];
      const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
      const t = Math.min(1, Math.max(0, ((pointer.x - a[0]) * dx + (pointer.y - a[1]) * dy) / (dx * dx + dy * dy || 1)));
      const distance = Math.hypot(a[0] + t * dx - pointer.x, a[1] + t * dy - pointer.y);
      if (distance < best.distance) best = { distance, along: walked + t * lengths[k]! };
      walked += lengths[k]!;
    }
    return Math.round((best.along / total) * 1000) / 10;
  }
  return null;
}

/** Shift+click in a step that collects by rule: takes out the object itself, or the whole rule that took it. */
function deselect(stepId: string, pick: Pick, state: CommandState, pointer: PointerInfo | null): void {
  const row = activeStep(state);
  const held = state.picks[stepId] ?? [];
  const itself = row ? interpret(pick, row, state, pointer) : [];
  const covers = (picked: Picked) => shownPicked(picked).some((shown) => shown.kind === pick.kind && shown.id === pick.id);
  const kept = held.filter((picked) => !itself.some((gone) => samePicked(gone, picked)) && !covers(picked));
  if (kept.length !== held.length) putCommand({ ...state, picks: { ...state.picks, [stepId]: kept }, error: "" });
}

/** Adds objects to a step, or with Shift takes them out; the dialog then moves to the next step that waits. */
function addPicks(stepId: string, picked: Picked[], remove: boolean, activate = false): void {
  const state = featureCommand();
  const def = defOf(state);
  const row = state && def ? steps(def, state, context()).find((candidate) => candidate.id === stepId) : undefined;
  if (!state || !def || !row || picked.length === 0) return;
  const held = state.picks[stepId] ?? [];
  let next: Picked[];
  if (remove) next = held.filter((other) => !picked.some((gone) => samePicked(gone, other)));
  else if (!row.multiple) next = [picked[0]!];
  else {
    // A section is made of one sort of object of one sketch: another sort starts it again.
    const first = picked[0]!;
    const seedOf = (item: Picked): Picked => (item.kind === "rule" && item.seed ? item.seed : item);
    const sketchOf = (item: Picked) => {
      const seed = seedOf(item);
      return seed.kind === "sketch" ? seed.id : "sketch" in seed ? seed.sketch : -1;
    };
    // Curves in space, edges of bodies and the rules that start from them all go in the list of curves of a section.
    const sort = (item: Picked) => {
      const seed = seedOf(item);
      return seed.kind === "curve" || seed.kind === "region" || seed.kind === "sketch" ? (item.kind === "rule" ? "curve" : item.kind) : "inSpace";
    };
    const mixed = stepId === "section" && held.some((other) => sort(other) !== sort(first) || sketchOf(other) !== sketchOf(first));
    const kept = mixed || first.kind === "sketch" ? [] : held;
    next = [...kept, ...picked.filter((added) => !kept.some((other) => samePicked(other, added)))];
    if (row.exactly !== undefined) next = next.slice(-row.exactly);
  }
  let after: CommandState = { ...state, picks: { ...state.picks, [stepId]: next }, error: "", ...(activate ? { step: stepId } : {}) };
  if (!remove && def.picked) after = def.picked(state, after);
  if (stepId === "section" && state.editing === null) delete after.values["direction.chosen"];
  const complete = row.exactly !== undefined ? next.length === row.exactly : !row.multiple && next.length > 0;
  // Once complete, a step gives way to the next required one, or to the second step of the same point.
  const second = steps(def, after, context()).find((other) => other.id === `${stepId}.2` && !stepDone(other, after));
  if (complete) after = { ...after, step: nextStep(def, after, context(), constructorScope()) ?? second?.id ?? after.step };
  putCommand(after);
}

/** Whether OK and Apply are available, what the dialog says is wrong, and what the cue line asks for. */
export function commandState(command: Command): { complete: boolean; problem: string; cue: string } {
  if (command.kind === "createSketch") {
    const sketchCommand = command as SketchCommand;
    const cue = sketchCommand.step === "reference" ? "Select an edge, an axis, a face or a plane to orient the sketch" : sketchCommand.step === "origin" ? "Select the point the origin of the sketch is put on" : sketchCommand.plane ? "Click OK or MB2 to create the sketch, or select another planar face or plane" : "Select a planar face or a datum plane for the sketch";
    return { complete: sketchCommand.plane !== null && sketchCommand.frame !== null && sketchCommand.error === "", problem: sketchCommand.error, cue };
  }
  const state = command as CommandState;
  const def = COMMANDS[state.kind]!;
  const described = describe(def, state, context());
  const row = activeStep(state);
  if ("error" in described) return { complete: false, problem: described.error, cue: "Correct the value shown in the dialog" };
  if ("missing" in described) return { complete: false, problem: state.error, cue: row && !stepDone(row, state) ? row.cue : described.missing };
  if (state.error) return { complete: false, problem: state.error, cue: row?.cue ?? "Change the selection or the values" };
  // A step put in progress that still waits for its object asks for it, even when the dialog could be confirmed without it.
  const ready = (typeof def.ready === "function" ? def.ready(state) : def.ready) ?? "Click OK or MB2";
  // Editing creates nothing: a cue that says so would mislead.
  const said = state.editing !== null && ready.startsWith("Click OK or MB2 to create") ? "Click OK or MB2 to update the feature" : ready;
  return { complete: true, problem: "", cue: row && !stepDone(row, state) ? row.cue : said };
}

export function commandBlocks(command: CommandState): Block[] {
  return COMMANDS[command.kind]?.blocks(command, context()) ?? [];
}

/** Every row of the dialog in progress, those of the planes, vectors and points it builds in place included. */
export function commandRows(command: CommandState): Row[] {
  const def = COMMANDS[command.kind];
  return def ? allRows(def, command, context()) : [];
}

/** Name of a command. */
export const commandName = (kind: string): string => (kind === "createSketch" ? "Create Sketch" : (COMMANDS[kind]?.title ?? kind));
export const commandTitle = (command: Command): string => (command.kind === "createSketch" ? "Create Sketch" : (COMMANDS[command.kind]?.title ?? command.kind));

/** What a held object is called in the list of a step. */
export function describePicked(picked: Picked): string {
  switch (picked.kind) {
    case "face":
    case "edge":
    case "vertex": {
      const word = picked.kind === "face" ? "Face" : picked.kind === "edge" ? "Edge" : "Vertex";
      if (picked.id === 0) return `${word} that no longer exists`;
      const owner = ownerOf3d(picked);
      const where = picked.at === "start" || picked.at === "end" ? "End of " : picked.at === "middle" ? "Middle of " : picked.at === "centre" ? "Centre of " : "";
      return `${where}${owner !== null && feature(owner) ? `${word} of ${featureLabel(owner)}` : word}`;
    }
    case "body":
      return bodyLabel(picked.name);
    case "datumPlane":
    case "datumAxis":
      return csysPieceName(picked.name, featureLabel(ABSOLUTE_CSYS));
    case "datumFeature":
      return picked.plane || picked.axis ? csysPieceName(picked.plane ?? picked.axis, featureLabel(picked.id)) : featureLabel(picked.id);
    case "feature":
    case "sketch":
      return featureLabel(picked.id);
    case "curve":
      return `Curve of ${featureLabel(picked.sketch)}`;
    case "sketchPoint":
      return `Point of ${featureLabel(picked.sketch)}`;
    case "region":
      return `Region of ${featureLabel(picked.sketch)}`;
    case "wireEdge": {
      const several = (store.get().wire?.curves.find((curve) => curve.feature === picked.curve)?.edges.length ?? 1) > 1;
      const where = picked.at === "start" || picked.at === "end" ? "End of " : picked.at === "middle" ? "Middle of " : picked.at === "centre" ? "Centre of " : "";
      return `${where}${several ? "Curve of " : ""}${featureLabel(picked.curve)}`;
    }
    case "wireVertex":
      return `End of ${featureLabel(picked.curve)}`;
    case "wireCurve":
    case "pointFeature":
      return featureLabel(picked.id);
    case "wcsAxis":
      return `${picked.axis}C axis of the WCS`;
    case "location":
      return `Point (${picked.at.map((value) => mm(toUnits(value, partUnits()), 3)).join(", ")})`;
    case "embeddedPoint":
      return "Point (embedded)";
    case "fixedVector":
      return `Vector (${picked.direction.map((value) => mm(value, 4)).join(", ")})`;
    case "fixedPlane":
      return "Fixed plane";
    case "componentDatum":
    case "componentBody":
      return picked.label;
    case "edgePoint":
      return `${picked.percent}% along ${picked.id > 0 && ownerOf3d({ kind: "edge", id: picked.id }) !== null ? `Edge of ${featureLabel(ownerOf3d({ kind: "edge", id: picked.id })!)}` : "an Edge"}`;
    case "rule": {
      const count = ruleTargets(picked).count;
      const owner = picked.feature !== undefined ? ` of ${featureLabel(picked.feature)}` : picked.rule === "regionFaces" ? `, ${(picked.boundary ?? []).length} boundary` : "";
      return `${RULE_LABELS[picked.of][picked.rule] ?? picked.rule} (${count ?? "?"})${owner}`;
    }
  }
}

/** What a rule is called in the list of a step, by the list it is in. */
const RULE_LABELS: Record<RuleKind, Partial<Record<RuleName, string>>> = {
  face: { tangentFaces: "Tangent Faces", adjacentFaces: "Adjacent Faces", regionFaces: "Region Faces", featureFaces: "Feature Faces", bodyFaces: "Body Faces" },
  edge: { tangentEdges: "Tangent Edges", faceEdges: "Face Edges", vertexEdges: "Vertex Edges", featureEdges: "Feature Edges", bodyEdges: "Body Edges" },
  curve: { featureCurves: "Feature Curves", connectedCurves: "Connected Curves", tangentCurves: "Tangent Curves", faceEdges: "Face Edges", bodyEdges: "Body Edges" },
  point: { sketchPoints: "All Points of Sketch", featurePoints: "Points of Feature" },
};

/**
 * The direction of a new extrusion is the one in which it can be built, when only one is: into
 * the material to remove, or onto the body to add to. A direction the user chose is kept.
 */
function infersDirection(state: CommandState | null): boolean {
  if (!state || state.kind !== "extrude" || state.values["direction.chosen"] === "true" || state.editing !== null) return false;
  return (state.values["direction.type"] ?? "inferred") === "inferred" && (state.picks.direction ?? []).length === 0;
}

/**
 * Resize Blend opens on the radius the first blend face picked has, as long as that face stays the
 * first: a radius typed afterwards is kept, and an edited feature keeps its own.
 */
async function recognisedRadius(doc: number, state: CommandState): Promise<CommandState> {
  const first = state.picks.faces?.[0];
  if (state.kind !== "resizeBlend" || state.editing !== null || workPart() || first?.kind !== "face" || !("id" in first)) return state;
  const name = store.get().names?.faces[first.id - 1];
  const key = `${first.id}:${name ?? ""}`;
  if (state.values["radius.resolvedFor"] === key) return state;
  // No radius noted at a pick: the faces came with the dialog, selected before it opened.
  const untouched = state.values["radius.before"] === undefined || (state.values.radius ?? "") === state.values["radius.before"];
  const measured = untouched ? engine.measureRadius(doc, name ? { type: "face", name } : { type: "face", id: first.id }) : null;
  const round = await measured?.catch((error: unknown) => {
    if (error instanceof EngineError) return null;
    throw error;
  });
  const radius = round ? String(Number(toUnits(round.radius, fieldUnits(state, "radius")).toFixed(4))) : (state.values.radius ?? "");
  return { ...state, values: { ...state.values, radius, "radius.resolvedFor": key } };
}

async function inferDirection(state: CommandState): Promise<CommandState> {
  const { doc } = store.get();
  if (!infersDirection(state) || doc === null) return state;
  const forward = describe(COMMANDS.extrude!, { ...state, values: { ...state.values, "direction.reverse": "" } }, context());
  if (!("type" in forward) || !("sketch" in forward.params) || forward.params.sketch === undefined || linksAnotherComponent(forward.params)) return state;
  const { direction } = await engine.extrudeDirection(doc, 0, forward.params as FeatureParams["extrude"]);
  return direction === 0 ? state : { ...state, values: { ...state.values, "direction.reverse": direction === -1 ? "true" : "" } };
}

/** Where the section of a sweep is, to place its handles: the frame of its sketch and the middle of its points. */
function sectionPlace(state: CommandState): { frame: Frame; centre: Vec3 } | null {
  const first = state.picks.section?.[0];
  const sketch = first?.kind === "sketch" ? feature(first.id) : first && "sketch" in first ? feature(first.sketch) : undefined;
  if (sketch?.type !== "sketch" || !sketch.info.frame) return null;
  const stored = sketch.params as StoredSketch;
  const points = stored.entities.filter((entity) => entity.type === "point" && (!stored.csys || !isCsysEntity({ csys: stored.csys }, entity.id)));
  const centre: Vec2 = first?.kind === "region" ? first.point : points.length === 0 ? [0, 0] : [points.reduce((sum, each) => sum + (each.x ?? 0), 0) / points.length, points.reduce((sum, each) => sum + (each.y ?? 0), 0) / points.length];
  return { frame: sketch.info.frame, centre: toWorld(sketch.info.frame, centre) };
}

const FACE_HANDLE_FIELDS: Record<number, string> = { 31: "distance", 32: "angle" };
const HANDLE_FIELDS: Record<number, string> = { 1: "end", 2: "start", 11: "dx", 12: "dy", 13: "dz", 14: "rx", 15: "ry", 16: "rz", 21: "x", 22: "y", 23: "z", 41: "thickness" };
const WCS_ARROW = 11;
const WCS_BALL = 14;
const CSYS_ARROW = 21;
const isWcsArrow = (id: number): boolean => id >= WCS_ARROW && id < WCS_ARROW + 3;
const isWcsBall = (id: number): boolean => id >= WCS_BALL && id < WCS_BALL + 3;
const isCsysArrow = (id: number): boolean => id >= CSYS_ARROW && id < CSYS_ARROW + 3;
const WCS_ROTATION_FIELDS = ["rx", "ry", "rz"] as const;
const AXIS_LABELS = ["XC", "YC", "ZC"] as const;

/** Rib: an arrow across the section, or along the normal of its plane, as long as the thickness. */
function syncRibHandles(state: CommandState): void {
  const first = state.picks.section?.[0];
  const sketch = first?.kind === "sketch" ? feature(first.id) : first && "sketch" in first ? feature(first.sketch) : undefined;
  const thickness = valueOf(state, "thickness");
  const place = sketch?.type === "sketch" && sketch.info.frame ? ribHandle(state, sketch.params as StoredSketch, sketch.info.frame, thickness) : null;
  viewport?.setHandles(place ? [{ id: 41, origin: place.origin, direction: place.direction, length: place.length, label: handleLabel("Thickness", toUnits(thickness, fieldUnits(state, "thickness"))), unit: lengthLabel(fieldUnits(state, "thickness")), text: state.values.thickness ?? "" }] : []);
}

/** Where WCS Dynamics starts from: the WCS, or where the origin and axes picked in the dialog have put it. */
function wcsBase(state: CommandState): Frame {
  return state.values.base ? (JSON.parse(state.values.base) as Frame) : (store.get().document?.wcs ?? DATUM_FRAME);
}

/** Where the fields of WCS Dynamics put the WCS. */
function wcsDynamicFrame(state: CommandState): Frame {
  const value = (id: string): number => valueOf(state, id);
  return movedFrame(wcsBase(state), [value("dx"), value("dy"), value("dz")], [value("rx"), value("ry"), value("rz")]);
}

/**
 * WCS Dynamics with its fields folded into where it starts from, the fields back to zero. The turns
 * of the fields are about the axes the WCS had before them, so a handle that is to act on the axes as
 * drawn needs the turns it is not about folded first.
 */
function foldedWcs(state: CommandState, frame: Frame = wcsDynamicFrame(state)): CommandState | null {
  // A field in error counts as zero in the frame drawn: folding it would silently drop what was typed.
  if ([...WCS_ROTATION_FIELDS, "dx", "dy", "dz"].some((id) => "error" in readEntry(state.values[id] ?? "0", context().expressions, fieldUnits(state, id)))) {
    store.set({ status: "A distance or an angle is not valid: correct it before moving the handles" });
    return null;
  }
  return { ...state, values: { ...state.values, base: JSON.stringify(squaredAxes(frame)), dx: "0", dy: "0", dz: "0", rx: "0", ry: "0", rz: "0" }, error: "" };
}

/** WCS Dynamics: an arrow along each axis of the WCS, a ball between each two to turn it about the third, the triad where the fields would put it. */
function syncWcsHandles(state: CommandState): void {
  const moved = wcsDynamicFrame(state);
  viewport?.setWcs(moved, false);
  const reach = 70 * (viewport?.unitsPerPixel() ?? 1);
  const axes = [0, 1, 2] as const;
  const arrows = axes.map((k): DirectionArrow => ({ id: WCS_ARROW + k, origin: moved.origin, direction: axisOf(moved, k), length: reach }));
  const balls = axes.map((k): DirectionArrow => {
    const next = axisOf(moved, ((k + 1) % 3) as AxisIndex);
    const field = WCS_ROTATION_FIELDS[k];
    const angle = valueOf(state, field);
    // A box on each ball would cover the balls next to it: only a turned or a clicked one says its angle.
    const box = angle === 0 && state.values.ball !== String(k) ? {} : { label: handleLabel(`Angle ${AXIS_LABELS[k]}`, angle), unit: "°", text: state.values[field] ?? "0" };
    return { id: WCS_BALL + k, origin: moved.origin, direction: axisOf(moved, k), length: 45, radial: scaled(next, reach * 0.8), ...box };
  });
  viewport?.setHandles([...arrows, ...balls]);
}

/** An edge a direction can be read from: straight within what the mesh says, or a circle, which gives its axis. */
function directedEdge(id: number): boolean {
  const points = meshEdgePoints(id);
  if (!points || points.length < 2) return false;
  if (circleOf(points)) return true;
  const [start, end] = [points[0]!, points.at(-1)!];
  const chord: Vec3 = [end[0] - start[0], end[1] - start[1], end[2] - start[2]];
  const length = Math.hypot(...chord);
  return length > 1e-9 && points.every((at) => {
    const [u, v, w] = [at[0] - start[0], at[1] - start[1], at[2] - start[2]];
    return Math.hypot(v * chord[2] - w * chord[1], w * chord[0] - u * chord[2], u * chord[1] - v * chord[0]) / length < 1e-4 * length;
  });
}

/** A direction from the float32 mesh with the components that are noise around zero taken off, so that a base axis stays exact. */
function cleanedDirection(v: Vec3): Vec3 {
  const kept = v.map((c) => (Math.abs(c) < 1e-6 ? 0 : c)) as Vec3;
  return unitVector(kept);
}

/** A click while WCS Dynamics waits for an origin or an axis direction. */
function wcsDynamicsPick(state: CommandState, pick: Pick | null, pointer: PointerInfo): void {
  const picking = state.values.picking ?? "";
  const frame = wcsDynamicFrame(state);
  const cue = PICKING_CUES[picking] ?? "";
  // The WCS is not associative: geometry of a component is refused for the origin as for an axis.
  const own = pick && !componentPick(pick) ? pick : null;
  if (picking === "origin") {
    const snap = own || !pick ? sectionPoint(own, pointer) : null;
    if (!snap) return store.set({ status: cue });
    store.set({ snapHit: null });
    const next = foldedWcs(state, frameAt(frame, snap.at.map((value) => Math.round(value * 1e6) / 1e6 + 0) as Vec3));
    return next ? putCommand({ ...next, values: { ...next.values, picking: "" } }) : undefined;
  }
  const axis = Number(picking) as AxisIndex;
  const usable = own && (own.kind !== "edge" || directedEdge(own.id)) ? own : null;
  const found = usable ? sectionDirectionOf(usable, pointer) : null;
  const aligned = found ? alignedFrame(frame, axis, cleanedDirection(found.normal)) : null;
  if (!aligned) return store.set({ status: cue });
  const next = foldedWcs(state, aligned);
  if (next) putCommand({ ...next, values: { ...next.values, picking: "" } });
}

let freeHandles: (() => DirectionArrow[] | null) | null = null;
/** Handles of the graphics window when no dialog has any, such as those of a section of results. */
export function provideHandles(source: () => DirectionArrow[] | null): void {
  freeHandles = source;
}

/** The values of a dialog that have a meaning in the model have a handle each, and each vector it holds an arrow. */
export function syncHandles(): void {
  syncValueHandles();
  const state = store.get().assemblyDialog ? null : featureCommand();
  const vectors = state && viewport ? vectorArrows(state, viewport.handles()) : [];
  if (vectors.length > 0) viewport?.setHandles([...viewport.handles(), ...vectors]);
}

const VECTOR_ARROW = 71;
const VECTOR_ARROWS = 9;
const isVectorArrow = (id: number): boolean => id >= VECTOR_ARROW && id < VECTOR_ARROW + VECTOR_ARROWS;

/** The Specify Vector rows of a dialog in their order, which numbers their arrows. */
const vectorRows = (state: CommandState, rows = dialogRows(state)): string[] => rows.flatMap((row) => (row.row === "vector" ? [row.id] : [])).slice(0, VECTOR_ARROWS);

function dialogRows(state: CommandState): Row[] {
  const def = COMMANDS[state.kind];
  return def ? allRows(def, state, context()) : [];
}

/**
 * A conehead arrow for each Specify Vector of the dialog once it resolves: on the object it was inferred
 * from, else on the first face of the dialog, else where the engine puts the vector; along the vector
 * as Reverse Direction turns it. A handle of the dialog already standing there along it is that arrow.
 */
function vectorArrows(state: CommandState, shown: readonly DirectionArrow[]): DirectionArrow[] {
  const rows = dialogRows(state);
  const get = new Getter(state, context(), rows);
  const tolerance = 2 * (viewport?.unitsPerPixel() ?? 1);
  return vectorRows(state, rows).flatMap((id, k): DirectionArrow[] => {
    let reference: AxisRef | undefined;
    try {
      reference = get.axis(id);
    } catch {
      return [];
    }
    if (!reference) return [];
    // The engine answers for the vector as picked, so that Reverse Direction turns the arrow without asking again.
    const { reverse, ...plain } = reference as { reverse?: boolean };
    const fixed = Array.isArray(reference) ? (reference as unknown as Vec3) : null;
    const found = fixed ? null : engineAxisOf(plain as AxisRef);
    if (!fixed && !found) return [];
    const picked = (state.picks[id] ?? []).find((each) => "id" in each && (each.kind === "edge" || each.kind === "face"));
    const pickedId = picked && "id" in picked ? picked.id : null;
    const firstFace = Object.values(state.picks).flat().find((each) => "id" in each && each.kind === "face");
    const faceAt = (face: number | null) => (face === null ? undefined : viewport?.facePlace(face)?.centre);
    const place = picked?.kind === "edge" ? { edge: meshEdgePoints(pickedId!) ?? undefined, at: found?.point } : { at: picked?.kind === "face" ? faceAt(pickedId) : (faceAt(firstFace && "id" in firstFace ? firstFace.id : null) ?? found?.point) };
    const arrow = vectorPlacement(fixed ?? found!.direction, reverse === true, place);
    if (!arrow || drawnAlong(shown, arrow.origin, arrow.direction, tolerance)) return [];
    return [{ id: VECTOR_ARROW + k, origin: arrow.origin, direction: arrow.direction, length: 0 }];
  });
}

function syncValueHandles(): void {
  if (store.get().assemblyDialog) return syncAssemblyHandles();
  const state = featureCommand();
  const free = state ? null : freeHandles?.();
  if (free) return viewport?.setHandles(free);
  if (state?.kind === "wcsDynamics") return syncWcsHandles(state);
  if (state?.kind === "datumCsys" && state.values.type === "dynamic") {
    // Datum CSYS Dynamic: an arrow along each axis of the system where its fields put it.
    const value = (id: string): number => valueOf(state, id);
    const moved = movedFrame(DATUM_FRAME, [value("x"), value("y"), value("z")], [value("rx"), value("ry"), value("rz")]);
    const reach = 70 * (viewport?.unitsPerPixel() ?? 1);
    viewport?.setHandles(([[21, moved.x], [22, moved.y], [23, moved.normal]] as const).map(([id, direction]): DirectionArrow => ({ id, origin: moved.origin, direction, length: reach })));
    return;
  }
  if (state?.kind === "moveFace" || state?.kind === "offsetRegion" || state?.kind === "offsetFace") return syncFaceHandles(state);
  if (state?.kind === "moveObject") return syncObjectHandles(state);
  if (state && state.kind in MORE_HANDLE_FIELDS) return viewport?.setHandles(moreHandles(state));
  if (state?.kind === "revolve") return syncRevolveHandles(state);
  if (state?.kind === "rib") return syncRibHandles(state);
  const place = state?.kind === "extrude" ? sectionPlace(state) : null;
  if (!state || !place || (state.picks.direction ?? []).length > 0 || (state.values["direction.type"] ?? "inferred") !== "inferred") {
    viewport?.setHandles([]);
    return;
  }
  const turned = state.values["direction.reverse"] === "true" ? -1 : 1;
  const arrows: DirectionArrow[] = [];
  for (const [id, field] of [[1, "end"], [2, "start"]] as const) {
    const type = state.values[`${field}Type`];
    if (field === "start" && type !== "value") continue;
    const value = type === "value" || type === "symmetricValue" ? valueOf(state, field) : 0;
    const along = turned * arrowSense(value, field === "start");
    arrows.push({ id, origin: place.centre, direction: scaled(place.frame.normal, along), length: Math.abs(value), occluded: true, ...(type === "value" || type === "symmetricValue" ? { label: handleLabel(field === "end" ? "End" : "Start", toUnits(value, fieldUnits(state, field))), unit: lengthLabel(fieldUnits(state, field)), text: state.values[field] ?? "" } : {}) });
  }
  viewport?.setHandles(arrows);
}

/** The units a field of a dialog reads in: those of the work part for a length, none otherwise. */
function fieldUnits(state: CommandState, id: string): Units | undefined {
  const def = COMMANDS[state.kind];
  return def && isLengthField(id, allRows(def, state, context())) ? workUnits() : undefined;
}

/** What a field comes to, a length in millimetres. */
const valueOf = (state: CommandState, id: string): number => {
  const entry = readEntry(state.values[id] ?? "", context().expressions, fieldUnits(state, id));
  return "error" in entry ? 0 : entry.value;
};
const scaled = (v: Vec3, k: number): Vec3 => [v[0] * k, v[1] * k, v[2] * k];
const handleLabel = (name: string, value: number): string => `${name} ${Number(value.toFixed(3))}`;

/** The world line a vector field of a dialog stands for, when the part shown can say it. */
function vectorPlace(state: CommandState, id: string, wcsZByDefault = false): { origin: Vec3; direction: Vec3 } | null {
  const type = state.values[`${id}.type`] ?? "inferred";
  const frame = store.get().document?.wcs ?? DATUM_FRAME;
  let found: { origin: Vec3; direction: Vec3 } | null = null;
  if (type === "xc" || type === "yc" || type === "zc") found = { origin: frame.origin, direction: type === "xc" ? frame.x : type === "yc" ? frame.y : frame.normal };
  else if (type === "inferred") {
    const picked = state.picks[id]?.[0];
    const pick = picked && "id" in picked ? (picked as Pick) : undefined;
    if (pick?.kind === "face") {
      const face = viewport?.facePlace(pick.id);
      const along = engineAxis(picked!);
      found = face && along ? { origin: face.centre, direction: along.direction } : null;
    } else if (pick?.kind === "edge") {
      const along = engineAxis(picked!);
      const line = viewport?.linePlace(pick);
      found = along ? { origin: line?.origin ?? along.point, direction: along.direction } : null;
    } else if (pick) found = viewport?.linePlace(pick) ?? null;
    else if (wcsZByDefault && (state.picks[id] ?? []).length === 0) found = { origin: frame.origin, direction: frame.normal };
  }
  return found && { origin: found.origin, direction: scaled(found.direction, state.values[`${id}.reverse`] === "true" ? -1 : 1) };
}

/**
 * Move Face and Offset Region: an arrow on the first face, its tip where the face goes, and a sphere
 * on an arc about the axis of a motion that turns. Without a pivot point the axis runs through
 * where its vector was picked; with one, where the point is cannot be said here and the sphere is left out.
 */
function syncFaceHandles(state: CommandState): void {
  const offset = state.kind === "offsetRegion" || state.kind === "offsetFace";
  const first = state.picks[state.kind === "offsetFace" ? `faces.${activeSet(state)}` : "faces"]?.[0];
  const face = first && "id" in first && first.kind === "face" ? viewport?.facePlace(first.id) : null;
  if (!face) return viewport?.setHandles([]);
  const motion = state.values.motion ?? "distance";
  const line = offset ? { origin: face.centre, direction: scaled(face.normal, state.values.reverse === "true" ? -1 : 1) } : vectorPlace(state, motion === "distance" ? "direction" : "axis");
  if (!line || (motion !== "distance" && motion !== "distanceAngle" && motion !== "angle")) return viewport?.setHandles([]);
  const arrows: DirectionArrow[] = [];
  if (offset || motion !== "angle") {
    const field = handleField(state, 31)!;
    const value = valueOf(state, field);
    arrows.push({ id: 31, origin: face.centre, direction: scaled(line.direction, arrowSense(value)), length: Math.abs(value), occluded: true, label: handleLabel(state.kind === "offsetFace" ? "Offset" : "Distance", toUnits(value, fieldUnits(state, field))), unit: lengthLabel(fieldUnits(state, field)), text: state.values[field] ?? "" });
  }
  if (state.kind === "moveFace" && motion !== "distance" && (state.picks.axisPoint ?? []).length === 0) {
    const d = scaled(line.direction, 1 / Math.hypot(...line.direction));
    const relative: Vec3 = [face.centre[0] - line.origin[0], face.centre[1] - line.origin[1], face.centre[2] - line.origin[2]];
    const along = relative[0] * d[0] + relative[1] * d[1] + relative[2] * d[2];
    const foot: Vec3 = [line.origin[0] + along * d[0], line.origin[1] + along * d[1], line.origin[2] + along * d[2]];
    let radial: Vec3 = [relative[0] - along * d[0], relative[1] - along * d[1], relative[2] - along * d[2]];
    const reach = 60 * (viewport?.unitsPerPixel() ?? 1);
    if (Math.hypot(...radial) < reach) {
      const side: Vec3 = Math.abs(d[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
      const across: Vec3 = [d[1] * side[2] - d[2] * side[1], d[2] * side[0] - d[0] * side[2], d[0] * side[1] - d[1] * side[0]];
      radial = scaled(across, reach / Math.hypot(...across));
    }
    const value = valueOf(state, "angle");
    arrows.push({ id: 32, origin: foot, direction: d, length: value, radial, label: handleLabel("Angle", value), unit: "°", text: state.values.angle ?? "" });
  }
  viewport?.setHandles(arrows);
}

/** The body Move Object moves: the one picked, or the only one of the part. */
function movedBodyBox(state: CommandState): { min: Vec3; max: Vec3 } | null {
  const picked = state.picks.body?.[0];
  const bodies = store.get().names?.bodies ?? [];
  const name = picked?.kind === "body" ? picked.name : bodies.length === 1 ? bodies[0]!.name : undefined;
  return viewport?.facesBox(bodyFaces(name).map((face) => face.id)) ?? null;
}

/**
 * Move Object: an arrow standing on the body along the vector, its tip where that side of the body
 * goes, and for Angle a sphere on an arc about the axis through the middle of the body. An inferred
 * vector with nothing picked is ZC, as `moveObject` makes it. With a pivot point the sphere is left out.
 */
function syncObjectHandles(state: CommandState): void {
  const motion = state.values.motion ?? "distance";
  const box = motion === "distance" || motion === "angle" ? movedBodyBox(state) : null;
  const line = box && vectorPlace(state, motion === "distance" ? "direction" : "axis", true);
  if (!box || !line) return viewport?.setHandles([]);
  if (motion === "distance") {
    const value = valueOf(state, "distance");
    const origin = boxSupport(box, line.direction);
    return viewport?.setHandles([{ id: 31, origin, direction: scaled(line.direction, arrowSense(value)), length: Math.abs(value), occluded: true, label: handleLabel("Distance", toUnits(value, fieldUnits(state, "distance"))), unit: lengthLabel(fieldUnits(state, "distance")), text: state.values.distance ?? "" }]);
  }
  if ((state.picks.axisPoint ?? []).length > 0) return viewport?.setHandles([]);
  const d = scaled(line.direction, 1 / Math.hypot(...line.direction));
  const centre = [0, 1, 2].map((k) => (box.min[k]! + box.max[k]!) / 2) as Vec3;
  const relative: Vec3 = [centre[0] - line.origin[0], centre[1] - line.origin[1], centre[2] - line.origin[2]];
  const along = relative[0] * d[0] + relative[1] * d[1] + relative[2] * d[2];
  const foot: Vec3 = [line.origin[0] + along * d[0], line.origin[1] + along * d[1], line.origin[2] + along * d[2]];
  const radial: Vec3 = [relative[0] - along * d[0], relative[1] - along * d[1], relative[2] - along * d[2]];
  const offAxis = Math.hypot(...radial);
  // The sphere turns outside the body, on the side the body lies off the axis.
  const reach = Math.max(60 * (viewport?.unitsPerPixel() ?? 1), offAxis + Math.hypot(box.max[0] - box.min[0], box.max[1] - box.min[1], box.max[2] - box.min[2]) / 2);
  const across: Vec3 = Math.abs(d[0]) < 0.9 ? [0, -d[2], d[1]] : [d[2], 0, -d[0]];
  const side = offAxis > 1e-9 ? radial : across;
  const value = valueOf(state, "angle");
  viewport?.setHandles([{ id: 32, origin: foot, direction: d, length: value, radial: scaled(side, reach / Math.hypot(...side)), label: handleLabel("Angle", value), unit: "°", text: state.values.angle ?? "" }]);
}

const BLEND_RADIUS = 81;
const CHAMFER_DISTANCE = 82;
const CHAMFER_DISTANCE2 = 83;
const DRAFT_ANGLE = 84;
const SHELL_THICKNESS = 85;
const PLANE_DISTANCE = 86;
const HOLE_DIAMETER = 87;
const HOLE_DEPTH = 88;
const SHEET_OFFSET1 = 89;
const SHEET_OFFSET2 = 90;
const PATTERN_PITCH = [91, 93] as const;
const PATTERN_COUNT = [92, 94] as const;
const ANGLE_PITCH = 61;
const ANGLE_COUNT = 62;
const ANGLE_SPAN = 63;
const CBORE_DIAMETER = 64;
const CBORE_DEPTH = 65;
const CSINK_DIAMETER = 66;
const CSINK_ANGLE = 67;
const BLEND_CENTER = 68;
const RESIZE_RADIUS = 95;
const BLEND_RHO = 69;
/** The fields of the handles `moreHandles` draws, `#` standing for the active set. */
const MORE_HANDLE_FIELDS: Record<string, Record<number, string>> = {
  edgeBlend: { [BLEND_RADIUS]: "radius.#", [BLEND_CENTER]: "center.#", [BLEND_RHO]: "rho.#" },
  chamfer: { [CHAMFER_DISTANCE]: "distance.#", [CHAMFER_DISTANCE2]: "distance2.#" },
  draft: { [DRAFT_ANGLE]: "angle.#" },
  shell: { [SHELL_THICKNESS]: "thickness" },
  datumPlane: { [PLANE_DISTANCE]: "distance" },
  resizeBlend: { [RESIZE_RADIUS]: "radius" },
  hole: { [HOLE_DIAMETER]: "diameter", [HOLE_DEPTH]: "depth", [CBORE_DIAMETER]: "cboreDiameter", [CBORE_DEPTH]: "cboreDepth", [CSINK_DIAMETER]: "csinkDiameter", [CSINK_ANGLE]: "csinkAngle" },
  offsetSurface: { [SHEET_OFFSET1]: "distance" },
  thicken: { [SHEET_OFFSET1]: "offset1", [SHEET_OFFSET2]: "offset2" },
  pattern: { 91: "pitch1", 92: "count1", 93: "pitch2", 94: "count2", [ANGLE_PITCH]: "pitchA", [ANGLE_COUNT]: "countA", [ANGLE_SPAN]: "spanA" },
};
/** The change of a size per millimetre its arrow is dragged: a diameter grows twice as fast as its radial arrow. */
const SIZE_SCALES: Record<number, number> = { [BLEND_RADIUS]: 1, [RESIZE_RADIUS]: 1, [CHAMFER_DISTANCE]: 1, [CHAMFER_DISTANCE2]: 1, [SHELL_THICKNESS]: 1, [HOLE_DIAMETER]: 2, [HOLE_DEPTH]: 1, [BLEND_CENTER]: 1, [CBORE_DIAMETER]: 2, [CBORE_DEPTH]: 1, [CSINK_DIAMETER]: 2 };

const unitOr = (v: Vec3): Vec3 | null => {
  const length = Math.hypot(...v);
  return length < 1e-9 ? null : scaled(v, 1 / length);
};
const crossOf = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const firstFace = (picks: Picked[] | undefined): number | null => {
  const picked = picks?.[0];
  const first = picked?.kind === "rule" ? picked.seed : picked;
  return first && "id" in first && first.kind === "face" ? first.id : null;
};

/** The body a dialog works on: the one picked, or the only one of the part. */
function dialogBody(state: CommandState): string | undefined {
  const picked = state.picks.body?.[0];
  const bodies = store.get().names?.bodies ?? [];
  return picked?.kind === "body" ? picked.name : bodies.length === 1 ? bodies[0]!.name : undefined;
}

/** The middle of the first edge picked and the outward normals of its two faces there. */
function edgeCorner(picks: Picked[] | undefined): { at: Vec3; tangent: Vec3 | null; normals: [Vec3, Vec3] } | null {
  const picked = picks?.[0];
  // An edge picked under a rule of Selection Intent is held as the rule, its edge as the seed.
  const first = picked?.kind === "rule" ? picked.seed : picked;
  const names = store.get().names;
  if (!first || !("id" in first) || first.kind !== "edge" || !names) return null;
  const points = meshEdgePoints(first.id);
  const faces = rules.topology(names).faces.get(first.id) ?? [];
  if (!points || points.length < 2 || faces.length !== 2) return null;
  const at = polylineMiddle(points);
  const [a, b] = faces.map((face) => faceNormalAt(face, at));
  return a && b ? { at, tangent: polylineTangent(points), normals: [a.normal, b.normal] } : null;
}

/** A planar reference picked: its middle and its normal. */
function planarPlace(picked: Picked | undefined): { centre: Vec3; normal: Vec3 } | null {
  if (!picked) return null;
  if (picked.kind === "face") return viewport?.facePlace(picked.id) ?? null;
  if (picked.kind === "datumFeature") {
    const found = feature(picked.id);
    return found?.type === "datumPlane" && found.info.frame ? { centre: found.info.frame.origin, normal: found.info.frame.normal } : null;
  }
  if (picked.kind !== "datumPlane") return null;
  const normal = axisRef(context(), picked);
  return Array.isArray(normal) ? { centre: [0, 0, 0], normal: normal as Vec3 } : null;
}

/** Where the first hole goes: the first point picked, or the first point of the sketch picked. */
function holePoint(state: CommandState): Vec3 | null {
  let first = state.picks.points?.[0];
  if (first?.kind === "rule" && first.feature !== undefined) {
    const sketch = feature(first.feature);
    const point = sketch?.type === "sketch" ? rules.freePoints((sketch.params as StoredSketch).entities)[0] : undefined;
    first = point !== undefined ? { kind: "sketchPoint", sketch: first.feature, entity: point } : undefined;
  }
  if (!first) return null;
  let reference: unknown;
  try {
    reference = pointRef(context(), first);
  } catch {
    return null;
  }
  return engineAnswer(JSON.stringify(["point", reference]), (doc) => engine.evaluatePoint(doc, { reference }));
}

/**
 * Edge Blend, Resize Blend, Chamfer, Draft, Shell, Datum Plane At Distance, Hole, Offset Surface, Thicken and a
 * linear Pattern Feature: a handle per value with a meaning in the model, on the first object
 * picked of the active set.
 */
function moreHandles(state: CommandState): DirectionArrow[] {
  const k = activeSet(state);
  const field = (id: number): string => MORE_HANDLE_FIELDS[state.kind]![id]!.replace("#", String(k));
  const length = (id: number): number => valueOf(state, field(id));
  const box = (id: number, name: string): { label: string; unit: string; text: string } => ({ label: handleLabel(name, toUnits(length(id), fieldUnits(state, field(id)))), unit: lengthLabel(fieldUnits(state, field(id))), text: state.values[field(id)] ?? "" });
  const reach = 60 * (viewport?.unitsPerPixel() ?? 1);
  if (state.kind === "edgeBlend") {
    const corner = edgeCorner(state.picks[`edges.${k}`]);
    const into = corner && intoCorner(...corner.normals);
    if (!corner || !into) return [];
    if (state.values.shape !== "conic") return [{ id: BLEND_RADIUS, origin: corner.at, direction: into, length: length(BLEND_RADIUS), ...box(BLEND_RADIUS, `Radius ${k + 1}`) }];
    const method = state.values.conicMethod ?? "boundaryAndRho";
    const [first, second] = [alongFace(corner.normals[0], corner.normals[1]), alongFace(corner.normals[1], corner.normals[0])];
    const arrows: DirectionArrow[] = [];
    if (method !== "centerAndRho") arrows.push({ id: BLEND_RADIUS, origin: corner.at, direction: into, length: length(BLEND_RADIUS), ...box(BLEND_RADIUS, "Boundary Radius") });
    if (method !== "boundaryAndRho" && first) arrows.push({ id: BLEND_CENTER, origin: corner.at, direction: first, length: length(BLEND_CENTER), ...box(BLEND_CENTER, "Center Radius") });
    const radius = conicRadius(state, k);
    if (method !== "boundaryAndCenter" && second && radius > 0) arrows.push({ id: BLEND_RHO, origin: corner.at, direction: second, length: length(BLEND_RHO) * radius, label: handleLabel("Rho", length(BLEND_RHO)), text: state.values[field(BLEND_RHO)] ?? "" });
    return arrows;
  }
  if (state.kind === "chamfer") {
    const corner = edgeCorner(state.picks[`edges.${k}`]);
    if (!corner) return [];
    const type = state.values.crossSection ?? "symmetric";
    const [first, second] = [alongFace(corner.normals[0], corner.normals[1]), alongFace(corner.normals[1], corner.normals[0])];
    const arrows: DirectionArrow[] = [];
    if (first) arrows.push({ id: CHAMFER_DISTANCE, origin: corner.at, direction: first, length: length(CHAMFER_DISTANCE), ...box(CHAMFER_DISTANCE, type === "asymmetric" ? "Distance 1" : "Distance") });
    if (second && type === "asymmetric") arrows.push({ id: CHAMFER_DISTANCE2, origin: corner.at, direction: second, length: length(CHAMFER_DISTANCE2), ...box(CHAMFER_DISTANCE2, "Distance 2") });
    return arrows;
  }
  if (state.kind === "draft") {
    // The sphere turns from the draw direction about the line of the face square to it.
    // Edge type: about the stationary edge, on the side of the face that stands most across the draw direction.
    const edges = (state.values.type ?? "face") === "edges";
    const faceId = edges ? null : firstFace(state.picks[`faces.${k}`]);
    const corner = edges ? edgeCorner(state.picks[`edges.${k}`]) : null;
    const face = corner ? { centre: corner.at, normal: null } : faceId === null ? null : viewport?.facePlace(faceId);
    const stationary = planarPlace(state.picks.plane?.[0]);
    const turned = state.values["direction.reverse"] === "true" ? -1 : 1;
    const draw = vectorPlace(state, "direction")?.direction ?? (edges ? ([0, 0, turned] as Vec3) : stationary ? scaled(stationary.normal, turned) : null);
    const side = corner && draw ? (Math.abs(dotOf(corner.normals[0], draw)) <= Math.abs(dotOf(corner.normals[1], draw)) ? corner.normals[0] : corner.normals[1]) : null;
    const normal = side ?? face?.normal ?? null;
    const axis = normal && draw ? unitOr(crossOf(normal, draw)) : null;
    if (!face || !draw || !axis) return [];
    const angle = length(DRAFT_ANGLE);
    return [{ id: DRAFT_ANGLE, origin: face.centre, direction: axis, length: angle, radial: scaled(draw, reach / Math.hypot(...draw)), label: handleLabel(`Angle ${k + 1}`, angle), unit: "°", text: state.values[field(DRAFT_ANGLE)] ?? "" }];
  }
  if (state.kind === "shell") {
    const faceId = state.values.type === "shellAllFaces" ? (bodyFaces(dialogBody(state))[0]?.id ?? null) : firstFace(state.picks.faces);
    const face = faceId === null ? null : viewport?.facePlace(faceId);
    if (!face) return [];
    const outward = state.values.outward === "true" ? 1 : -1;
    return [{ id: SHELL_THICKNESS, origin: face.centre, direction: scaled(face.normal, outward), length: length(SHELL_THICKNESS), occluded: outward > 0, ...box(SHELL_THICKNESS, "Thickness") }];
  }
  if (state.kind === "resizeBlend") {
    const faceId = firstFace(state.picks.faces);
    const centre = faceId === null ? null : viewport?.facePlace(faceId)?.centre;
    const found = faceId !== null && centre ? faceNormalAt(faceId, centre) : null;
    if (!found) return [];
    return [{ id: RESIZE_RADIUS, origin: found.point, direction: scaled(found.normal, -1), length: Math.abs(length(RESIZE_RADIUS)), occluded: true, ...box(RESIZE_RADIUS, "Radius") }];
  }
  if (state.kind === "datumPlane") {
    const place = state.values.type === "atDistance" ? planarPlace(state.picks.plane?.[0]) : null;
    if (!place) return [];
    const value = length(PLANE_DISTANCE);
    return [{ id: PLANE_DISTANCE, origin: place.centre, direction: scaled(place.normal, arrowSense(value)), length: Math.abs(value), occluded: true, ...box(PLANE_DISTANCE, "Distance") }];
  }
  if (state.kind === "hole") {
    const at = holePoint(state);
    const byVector = state.values.direction === "vector";
    const surface = at && !byVector ? engineAnswer(JSON.stringify(["nearest", at]), (doc) => engine.evaluateNormal(doc, { at })) : null;
    const into = byVector ? vectorPlace(state, "vector")?.direction : surface && scaled(surface.normal, -1);
    const axis = into ? unitOr(into) : null;
    if (!at || !axis) return [];
    const arrows: DirectionArrow[] = [];
    if ((state.values.type ?? "general") === "general") arrows.push({ id: HOLE_DIAMETER, origin: at, direction: acrossOf(axis), length: length(HOLE_DIAMETER) / 2, ...box(HOLE_DIAMETER, "Diameter") });
    if (state.values.depthLimit === "value") arrows.push({ id: HOLE_DEPTH, origin: at, direction: axis, length: length(HOLE_DEPTH), ...box(HOLE_DEPTH, "Depth") });
    // The counterbore and the countersink stand square to the diameter arrow, so that they do not overlie it.
    const across = acrossOf(axis);
    const side = crossOf(axis, across);
    const form = state.values.form;
    if ((state.values.type ?? "general") === "general" && form === "counterbored") {
      const radius = length(CBORE_DIAMETER) / 2;
      arrows.push({ id: CBORE_DIAMETER, origin: at, direction: side, length: radius, ...box(CBORE_DIAMETER, "C-Bore Diameter") });
      arrows.push({ id: CBORE_DEPTH, origin: [at[0] + side[0] * radius, at[1] + side[1] * radius, at[2] + side[2] * radius], direction: axis, length: length(CBORE_DEPTH), ...box(CBORE_DEPTH, "C-Bore Depth") });
    }
    if ((state.values.type ?? "general") === "general" && form === "countersunk") {
      const radius = length(CSINK_DIAMETER) / 2;
      const rim: Vec3 = [at[0] + side[0] * radius, at[1] + side[1] * radius, at[2] + side[2] * radius];
      const angle = length(CSINK_ANGLE);
      arrows.push({ id: CSINK_DIAMETER, origin: at, direction: side, length: radius, ...box(CSINK_DIAMETER, "C-Sink Diameter") });
      // The sphere sweeps the half angle from the axis towards the axis of the hole, about the diameter direction.
      arrows.push({ id: CSINK_ANGLE, origin: rim, direction: across, length: angle / 2, radial: scaled(axis, reach), label: handleLabel("C-Sink Angle", angle), unit: "°", text: state.values.csinkAngle ?? "" });
    }
    return arrows;
  }
  if (state.kind === "offsetSurface" || state.kind === "thicken") {
    const faceId = state.kind === "offsetSurface" ? firstFace(state.picks.faces) : (bodyFaces(dialogBody(state))[0]?.id ?? null);
    const centre = faceId === null ? null : viewport?.facePlace(faceId)?.centre;
    const found = faceId !== null && centre ? faceNormalAt(faceId, centre) : null;
    if (!found) return [];
    const turned = state.values.reverse === "true" ? -1 : 1;
    const ids = state.kind === "offsetSurface" ? [SHEET_OFFSET1] : [SHEET_OFFSET1, SHEET_OFFSET2];
    return ids.map((id): DirectionArrow => ({ id, origin: found.point, direction: scaled(found.normal, turned * arrowSense(length(id))), length: Math.abs(length(id)), occluded: true, ...box(id, id === SHEET_OFFSET1 ? "Offset 1" : "Offset 2") }));
  }
  if (state.kind === "pattern" && state.values.layout === "circular") return circularPatternHandles(state, reach);
  if (state.kind !== "pattern" || (state.values.layout ?? "linear") !== "linear") return [];
  // Each direction spaced by Count and Pitch: the pitch on the last instance, the count one pitch past it.
  const reference = patternReference(state);
  const arrows: DirectionArrow[] = [];
  for (const [n, key] of [[0, "1"], [1, "2"]] as const) {
    if ((n === 1 && state.values.useDirection2 !== "true") || (state.values[`spacing${key}`] ?? "countAndPitch") !== "countAndPitch") continue;
    const along = directionOf(state, `direction${key}`);
    const [count, pitch] = [valueOf(state, `count${key}`), valueOf(state, `pitch${key}`)];
    if (!reference || !along || !(count >= 1) || !Number.isInteger(count)) continue;
    const d = scaled(along.direction, arrowSense(pitch) / Math.hypot(...along.direction));
    const last = scaled(d, Math.abs(pitch) * (count - 1));
    if (count >= 2) arrows.push({ id: PATTERN_PITCH[n], origin: reference, direction: d, length: Math.abs(pitch) * (count - 1), occluded: true, ...box(PATTERN_PITCH[n], "Pitch") });
    arrows.push({ id: PATTERN_COUNT[n], origin: [reference[0] + last[0], reference[1] + last[1], reference[2] + last[2]], direction: d, length: Math.abs(pitch), occluded: true, label: handleLabel("Count", count), text: state.values[`count${key}`] ?? "" });
  }
  return arrows;
}

const dotOf = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** What a conic blend's rho is a fraction of: its boundary radius, else its center radius. */
function conicRadius(state: CommandState, k: number): number {
  return valueOf(state, state.values.conicMethod === "centerAndRho" ? `center.${k}` : `radius.${k}`);
}

/**
 * Circular Pattern Feature: spheres on the arc about the axis through the first feature. By Count and
 * Pitch the pitch sits on the last instance and the count one pitch past it; the span sits at its angle.
 */
function circularPatternHandles(state: CommandState, reach: number): DirectionArrow[] {
  const axis = vectorPlace(state, "axis");
  const reference = patternReference(state);
  const arc = axis && reference ? arcAbout(axis.origin, axis.direction, reference, reach) : null;
  if (!arc) return [];
  const spacing = state.values.spacingA ?? "countAndSpan";
  const sphere = (id: number, angle: number, name: string): DirectionArrow => {
    const field = MORE_HANDLE_FIELDS.pattern![id]!;
    return { id, origin: arc.foot, direction: arc.axis, length: angle, radial: arc.radial, label: handleLabel(name, valueOf(state, field)), unit: "°", text: state.values[field] ?? "" };
  };
  const [count, pitch, span] = [valueOf(state, "countA"), valueOf(state, "pitchA"), valueOf(state, "spanA")];
  const arrows: DirectionArrow[] = [];
  if (spacing === "countAndPitch" && count >= 1 && Number.isInteger(count)) {
    if (count >= 2) arrows.push(sphere(ANGLE_PITCH, pitch * (count - 1), "Pitch"));
    arrows.push(sphere(ANGLE_COUNT, pitch * count, "Count"));
  }
  if (spacing === "pitchAndSpan") arrows.push(sphere(ANGLE_PITCH, pitch, "Pitch"));
  if (spacing !== "countAndPitch") arrows.push(sphere(ANGLE_SPAN, span, "Span"));
  return arrows;
}

/** The dialog field a handle stands for. */
function handleField(state: CommandState, id: number): string | undefined {
  const more = MORE_HANDLE_FIELDS[state.kind];
  if (more) return more[id]?.replace("#", String(activeSet(state)));
  if (state.kind === "offsetFace") return id === 31 ? `distance.${activeSet(state)}` : undefined;
  return state.kind === "moveFace" || state.kind === "offsetRegion" || state.kind === "moveObject" ? FACE_HANDLE_FIELDS[id] : HANDLE_FIELDS[id];
}

/** The Reverse Direction a double-click on a handle presses: the arrow turns round. */
function handleReverse(state: CommandState, id: number): string | undefined {
  if (isVectorArrow(id)) {
    const rows = dialogRows(state);
    const reverse = `${vectorRows(state, rows)[id - VECTOR_ARROW]}.reverse`;
    return rows.some((row) => row.row === "toggle" && row.id === reverse) ? reverse : undefined;
  }
  if (state.kind === "extrude") return id === 1 || id === 2 ? "direction.reverse" : undefined;
  if (state.kind === "offsetRegion" || state.kind === "offsetFace") return id === 31 ? "reverse" : undefined;
  if (state.kind === "offsetSurface" || state.kind === "thicken") return id === SHEET_OFFSET1 || id === SHEET_OFFSET2 ? "reverse" : undefined;
  if (state.kind === "shell") return id === SHELL_THICKNESS ? "outward" : undefined;
  if (state.kind === "hole") return id === HOLE_DEPTH && state.values.direction === "vector" ? "vector.reverse" : undefined;
  if (state.kind !== "moveFace" && state.kind !== "moveObject") return undefined;
  if (id === 32) return "axis.reverse";
  return id === 31 ? ((state.values.motion ?? "distance") === "distance" ? "direction.reverse" : "axis.reverse") : undefined;
}

/** Revolve: a sphere on the arc each limit angle sweeps, through the middle of the section. */
function syncRevolveHandles(state: CommandState): void {
  const place = sectionPlace(state);
  const axis = vectorPlace(state, "axis");
  if (!place || !axis) return viewport?.setHandles([]);
  const length = Math.hypot(...axis.direction);
  const d = scaled(axis.direction, 1 / length);
  const relative: Vec3 = [place.centre[0] - axis.origin[0], place.centre[1] - axis.origin[1], place.centre[2] - axis.origin[2]];
  const along = relative[0] * d[0] + relative[1] * d[1] + relative[2] * d[2];
  const radial: Vec3 = [relative[0] - along * d[0], relative[1] - along * d[1], relative[2] - along * d[2]];
  if (Math.hypot(...radial) < 1e-6) return viewport?.setHandles([]);
  const foot: Vec3 = [axis.origin[0] + along * d[0], axis.origin[1] + along * d[1], axis.origin[2] + along * d[2]];
  // The End sphere comes last, drawn over the Start one when a full turn puts them together.
  const arrows = ([[2, "start"], [1, "end"]] as const).filter(([, field]) => state.values[`${field}Type`] !== "untilSelected").map(([id, field]): DirectionArrow => {
    const value = valueOf(state, field);
    return { id, origin: foot, direction: d, length: value, radial, label: handleLabel(field === "end" ? "End" : "Start", value), unit: "°", text: state.values[field] ?? "" };
  });
  viewport?.setHandles(arrows);
}

/** A value typed in the on-screen box of a handle goes to the dialog field the handle stands for. */
export function handleValue(id: number, text: string): void {
  if (assemblyHandleValue(id, text)) return;
  const state = featureCommand();
  const field = state ? handleField(state, id) : undefined;
  if (!state || !field) return;
  if ((state.kind === "extrude" || state.kind === "revolve") && state.values[`${field}Type`] !== "value" && state.values[`${field}Type`] !== "symmetricValue") return;
  setValue(field, text);
}

/** A handle of the dialog is dragged: its value follows, on the whole millimetre or degree. */
export function arrowDrag(phase: "start" | "move" | "end", distance: number, id: number): void {
  // A drag taken while the engine works is left whole, its moves and its end too.
  if (phase === "start") dragHeld = heldWhileBusy();
  if (dragHeld) {
    if (phase === "end") dragHeld = false;
    return;
  }
  if (assemblyArrowDrag(phase, distance, id)) return;
  if (phase !== "move") handleDragging = phase === "start";
  const current = featureCommand();
  // A handle taken while a pick or a clicked ball's box is waiting leaves them: the next click is not theirs.
  const waiting = current?.kind === "wcsDynamics" && phase === "start" && (current.values.picking || current.values.ball);
  const state = waiting && current ? { ...current, values: { ...current.values, picking: "", ball: "" } } : current;
  if (waiting && state) putCommand(state);
  // The direction of an extrusion is inferred again once the drag is over; for any other dialog the
  // answer on its way is already for the last value.
  if (phase === "end" && infersDirection(state)) schedulePreview();
  const field = state ? handleField(state, id) : undefined;
  if (!state || !field) return;
  const units = fieldUnits(state, field);
  const entry = readEntry(state.values[field] ?? "", context().expressions, units);
  // A move that lands on the same increment asks the engine for nothing.
  const put = (value: string): void => {
    if (state.values[field] !== value) setValue(field, value);
  };
  if (state.kind === "wcsDynamics" && isWcsBall(id)) {
    if (phase === "start") {
      handleMoved = false;
      // Turning about one axis while the fields hold turns about the others would act on axes not drawn.
      const others = WCS_ROTATION_FIELDS.filter((other) => other !== field).some((other) => valueOf(state, other) !== 0);
      const started = others ? foldedWcs(state) : state;
      if (!started) return void (handleBase = NaN);
      if (others) putCommand(started);
      handleBase = valueOf(started, field);
      handleTurn = 0;
      return;
    }
    // A ball clicked without a drag says its angle in a box to type in.
    if (phase === "end" && !handleMoved) return putCommand({ ...state, values: { ...state.values, ball: String(id - WCS_BALL) } });
    if (phase !== "move" || Number.isNaN(handleBase)) return;
    handleMoved = true;
    const snap = readEntry(state.values.angleSnap ?? "0", context().expressions);
    const step = "error" in snap || !(snap.value > 0) ? 0 : snap.value;
    handleTurn = distance + 360 * Math.round((handleTurn - distance) / 360);
    return put(String(snapHandle(handleBase + handleTurn, step)));
  }
  if (state.kind === "wcsDynamics" && phase === "start" && WCS_ROTATION_FIELDS.some((other) => valueOf(state, other) !== 0)) {
    // The distances run along the axes before the turns: an arrow drawn on the turned WCS needs them folded.
    const folded = foldedWcs(state);
    if (folded) putCommand(folded);
    handleMoved = false;
    handleBase = folded ? 0 : NaN;
    return;
  }
  if (state.kind === "wcsDynamics" && phase === "end" && !handleMoved) {
    // An arrow clicked without a drag waits for the edge or the face its axis is to follow.
    return putCommand({ ...state, values: { ...state.values, picking: String(id - WCS_ARROW) } });
  }
  if (state.kind === "wcsDynamics" || state.kind === "datumCsys") {
    if (phase === "start") {
      handleBase = "error" in entry ? 0 : entry.value;
      handleMoved = false;
    }
    if (phase !== "move" || Number.isNaN(handleBase)) return;
    handleMoved = true;
    const snap = readEntry(state.values.snap ?? "0", context().expressions, fieldUnits(state, "snap"));
    const step = "error" in snap || !(snap.value > 0) ? 0 : snap.value;
    const snapped = snapHandle(handleBase + distance, step);
    return put(String(units ? snapHandle(toUnits(snapped, units), step > 0 ? 0 : lengthStep(units)) : snapped));
  }
  if ((state.kind === "extrude" || state.kind === "revolve") && state.values[`${field}Type`] !== "value" && state.values[`${field}Type`] !== "symmetricValue") return;
  if (phase === "start") {
    handleBase = "error" in entry ? 0 : entry.value;
    handleTurn = 0;
  }
  if (phase !== "move") return;
  if (id === BLEND_RHO) {
    const rho = draggedRho(handleBase, distance, conicRadius(state, activeSet(state)));
    return rho === null ? undefined : put(String(rho));
  }
  if (id === CSINK_ANGLE) {
    handleTurn = distance + 360 * Math.round((handleTurn - distance) / 360);
    const angle = draggedBoundedAngle(handleBase, handleTurn, 2, 180);
    return angle === null ? undefined : put(String(angle));
  }
  if (id === ANGLE_PITCH || id === ANGLE_COUNT || id === ANGLE_SPAN) {
    handleTurn = distance + 360 * Math.round((handleTurn - distance) / 360);
    const pitch = valueOf(state, "pitchA");
    if (id === ANGLE_COUNT) return put(String(draggedCount(handleBase, handleTurn * (pitch < 0 ? -1 : 1), pitch)));
    return put(String(id === ANGLE_SPAN ? snapHandle(handleBase + handleTurn) : draggedAnglePitch(handleBase, handleTurn, state.values.spacingA === "pitchAndSpan" ? 1 : valueOf(state, "countA"))));
  }
  const scale = SIZE_SCALES[id];
  if (scale !== undefined) {
    const value = draggedSize(handleBase, distance, units, scale);
    return value === null ? undefined : put(String(value));
  }
  const direction = id === PATTERN_PITCH[1] || id === PATTERN_COUNT[1] ? "2" : "1";
  if (state.kind === "pattern" && (id === PATTERN_PITCH[0] || id === PATTERN_PITCH[1])) return put(String(draggedPitch(handleBase, distance, valueOf(state, `count${direction}`), units)));
  if (state.kind === "pattern") return put(String(draggedCount(handleBase, distance, valueOf(state, `pitch${direction}`))));
  if (state.kind === "revolve" || field === "angle" || id === DRAFT_ANGLE) {
    // The pointer angle wraps at half a turn: the turn kept is the one nearest the last.
    handleTurn = distance + 360 * Math.round((handleTurn - distance) / 360);
    return put(String(snapHandle(handleBase + handleTurn)));
  }
  const value = units ? draggedLength(handleBase, distance, units, field === "start") : draggedDistance(handleBase, distance, field === "start");
  if (value !== 0 || field === "start" || state.kind === "moveFace" || state.kind === "moveObject" || state.kind === "datumPlane" || state.kind === "thicken") put(String(value));
}

/** The points, curves and datums of a preview, where the component is when it is made in a work part. */
async function previewWireframe(doc: number): Promise<WireframeMesh> {
  const work = workPart();
  const wire = await engine.tessellateWireframe(work?.doc ?? doc, LINEAR_DEFLECTION, "preview");
  return work ? placedWireframe(wire, work.matrix) : wire;
}

/** A preview asked for and not drawn yet is not drawn: what it was asked for has gone. */
function dropPreview(): void {
  clearTimeout(previewTimer);
  previewGeneration++;
  previews.cancel();
}

function clearPreview(): void {
  shownPrism = null;
  if (store.get().preview) store.set({ preview: null });
  viewport?.setPreview(null);
  if (store.get().wirePreview) {
    store.set({ wirePreview: null });
    syncDatums();
    syncWire();
  }
}

/**
 * Asks the engine where the points of a dialog are that no reference can say: each is previewed
 * as a point feature and read back from the points of the part with that preview.
 */
async function resolvePoints(doc: number, state: CommandState): Promise<CommandState> {
  const def = defOf(state);
  if (!def) return state;
  let next = state;
  for (const { id, params } of unresolvedPoints(def, state, context())) {
    await engine.previewFeature(doc, 0, "point", params as PointParams);
    // The point is previewed at the end of the history: what the part already has is told apart there.
    const work = workPart();
    const known = rolledBack ? (work ? placedWireframe(await engine.wireframe(work.doc), work.matrix) : await engine.wireframe(doc)) : store.get().wire;
    const found = previewedEntries(await previewWireframe(doc), known, null).points[0];
    if (!found) throw new EngineError("The point could not be computed");
    next = { ...next, values: { ...next.values, [`${id}.resolved`]: JSON.stringify(found.at), [`${id}.resolvedFor`]: JSON.stringify(params) } };
  }
  return next;
}

/** Shows what the dialog in progress would produce, shortly after its last change. */
function schedulePreview(): void {
  clearTimeout(previewTimer);
  const { doc } = store.get();
  syncHandles();
  syncMarkers();
  if (!featureCommand() || doc === null) {
    previewGeneration++;
    return clearPreview();
  }
  // While a handle is dragged the preview follows at once where it can be stretched, and the engine
  // is asked for the latest value whenever it is free: a debounce would wait for the pointer to
  // stop, and the answer on its way is still drawn, stretched to the handle.
  if (handleDragging) {
    followHandle();
    previews.request();
    return;
  }
  previewGeneration++;
  shownPrism = null;
  previewTimer = setTimeout(() => previews.request(), PREVIEW_DELAY_MS);
}

/** The extrusion a dialog describes, when the tool body it shows is a prism that can be stretched in place. */
function dialogPrism(state: CommandState | null): Prism | null {
  if (!state) return null;
  const sketches = new Set((state.picks.section ?? []).map((pick) => (pick.kind === "sketch" ? pick.id : "sketch" in pick ? pick.sketch : undefined)));
  const oneSketch = sketches.size === 1 && !sketches.has(undefined);
  return prismOf({
    kind: state.kind,
    values: state.values,
    directionPicked: (state.picks.direction ?? []).length > 0,
    inWorkPart: Boolean(workPart()),
    place: oneSketch ? sectionPlace(state) : null,
    read: (field) => valueOf(state, field),
  });
}

function followHandle(): void {
  const latest = shownPrism && dialogPrism(featureCommand());
  const mesh = latest && stretchPrism(shownPrism!.mesh, shownPrism!.prism, latest);
  if (mesh) viewport?.setPreview(mesh, true);
}

async function runPreview(): Promise<void> {
  const generation = previewGeneration;
  const { doc } = store.get();
  if (doc === null) return;
  let current = featureCommand();
  if (!current) return;
  const def = COMMANDS[current.kind]!;
  try {
    // The direction was inferred before the drag began; asking again would replay the part twice at every step.
    const inferred = handleDragging ? current : await recognisedRadius(doc, await inferDirection(current));
    if (generation !== previewGeneration) return;
    if (inferred !== current) {
      store.set({ command: inferred });
      current = inferred;
      syncHandles();
    }
    const resolved = await resolvePoints(doc, current);
    if (generation !== previewGeneration) return;
    if (resolved !== current) {
      store.set({ command: resolved });
      current = resolved;
    }
    const described = describe(def, current, context());
    if (!("type" in described)) {
      if (current.values.failed) store.set({ command: { ...current, values: { ...current.values, failed: "" } } });
      return clearPreview();
    }
    const sent = dialogPrism(current);
    // The engine links geometry of another component only when the feature is made, and refuses it for a preview.
    if (linksAnotherComponent(described.params)) {
      clearPreview();
      store.set({ status: "No preview: geometry of another component is linked into the work part on OK" });
      return;
    }
    const { tools, failed } = await engine.previewFeatureTools(doc, current.editing ?? 0, described.type, described.params);
    if (generation !== previewGeneration) return;
    // The copies a pattern or a mirror leaves out, for its dialog to say; kept with the values, as resolved points are.
    const failedText = failed.length > 0 ? JSON.stringify(failed) : "";
    if ((current.values.failed ?? "") !== failedText) {
      current = { ...current, values: { ...current.values, failed: failedText } };
      store.set({ command: current });
    }
    if (def.wireframe) {
      // A point, a curve or a datum is shown as it will be, in the colour of a preview.
      const wirePreview = current.values.preview === "true" ? previewedEntries(await previewWireframe(doc), store.get().wire, current.editing) : null;
      if (generation !== previewGeneration) return;
      store.set({ wirePreview });
      viewport?.setPreview(null);
      syncDatums();
      syncWire();
      return;
    }
    if (current.values.preview !== "true") return clearPreview();
    // The tool body, translucent over the part as it is; the result itself on Show Result, and
    // for the features that have no tool, such as a blend. A synchronous edit has no tool either, but
    // its result would read as already done: it is drawn as a tool, translucent over the part.
    const synchronous = SYNCHRONOUS.has(current.kind) && current.values.showResult !== "true";
    const asTool = (tools > 0 && current.values.showResult !== "true") || synchronous;
    // A feature of a component that is the work part is previewed in that part, where the component is.
    const work = workPart();
    const previewed = await engine.tessellate(work?.doc ?? doc, LINEAR_DEFLECTION, asTool && !synchronous ? "tool" : "preview");
    const mesh = work ? placedMesh(previewed, work.matrix) : previewed;
    if (generation !== previewGeneration) return;
    store.set({ preview: mesh });
    const stretchable = asTool && !synchronous && sent !== null;
    shownPrism = stretchable ? { mesh, prism: sent } : null;
    const shown = store.get().mesh;
    viewport?.setPreview(stretchable ? answerToDraw(mesh, sent, dialogPrism(featureCommand())) : mesh, asTool, synchronous && !work && shown ? changedFaces(shown, mesh) : undefined);
  } catch (error) {
    if (generation !== previewGeneration) return;
    clearPreview();
    const latest = featureCommand();
    if (latest) refuseInDialog(latest.values.failed ? { ...latest, values: { ...latest.values, failed: "" } } : latest, error);
  }
}

/** `name=formula` typed in a field creates or changes that expression, and the field refers to it. */
async function nameEntries(doc: number, state: CommandState): Promise<CommandState> {
  const values = { ...state.values };
  let changed = false;
  for (const [id, text] of Object.entries(values)) {
    const entry = namedEntry(text);
    if (!entry || !/[A-Za-z0-9]/.test(id) || id.endsWith("Type") || id.endsWith(".type")) continue;
    // The expression holds what the field would: a length typed in the part's units, in millimetres or wrapped.
    const units = fieldUnits(state, id);
    const read = units ? readEntry(entry.formula, context().expressions, units) : null;
    const formula = read && !("error" in read) ? String(read.stored) : entry.formula;
    const exists = store.get().document?.expressions.some((expression) => expression.name === entry.name);
    if (exists) await engine.updateExpression(doc, entry.name, formula);
    else await engine.addExpression(doc, entry.name, formula, units ? "length" : "none");
    if (exists) recorder.record("setExpression", entry.name, formula);
    else recorder.record("addExpression", entry.name, formula, units ? "length" : "none");
    values[id] = entry.name;
    changed = true;
  }
  if (!changed) return state;
  store.set({ document: await engine.documentState(doc) });
  return { ...state, values };
}

type SimulationHandler = (edit: SimulationEdit) => Promise<string>;
let simulationHandler: SimulationHandler | null = null;
let simulationLabel = "";

/** What OK does in a dialog of the Simulation application: the study is changed, and the status says how. */
export function handleSimulationEdits(handler: SimulationHandler): void {
  simulationHandler = handler;
}

let simulationBodyMenu: (bodies: readonly string[]) => MenuItem[] = () => [];

/** What the view's menu on bodies adds while a study is shown. */
export function provideSimulationBodyMenu(menu: (bodies: readonly string[]) => MenuItem[]): void {
  simulationBodyMenu = menu;
}

/** Opens the dialog of a command filled from parameters that are not those of a feature: a study's mesh settings, a constraint or a load. */
export function startLoadedCommand(kind: string, params: object): void {
  const refusal = startRefusal();
  if (refusal) return store.set({ status: refusal });
  const def = COMMANDS[kind];
  if (!def) return;
  void (async () => {
    await cancelCommand();
    appliedCommand = null;
    const state = loadState(def, { id: 0, type: kind, params, info: {} } as unknown as Feature, context());
    setCommand({ ...state, editing: null });
  })();
}

/** OK or Apply: adds or updates the feature. A refusal stays in the dialog. */
export function confirmCommand(keepOpen = false): Promise<void> {
  // A second middle click arriving while the first is being carried out must not create a second feature.
  if (store.get().busy) return Promise.resolve();
  // The Point dialog of a step is part of the feature: its point is taken in first, or the feature waits.
  const open = store.get().pointDialog;
  if (open !== null && embeddingOf(open) !== null) {
    closePointDialog();
    if (store.get().pointDialog !== null) return Promise.resolve();
  }
  const initial = store.get().command;
  if (initial?.kind === "createSketch") {
    const sketchCommand = initial as SketchCommand;
    if (!sketchCommand.plane || !sketchCommand.frame || !pickedPlane) return Promise.resolve(store.set({ status: "Select a planar face or a datum plane first" }));
    return enterSketch(null, pickedPlane, sketchCommand.origin);
  }
  return run(async () => {
    const { doc } = store.get();
    let state = featureCommand();
    if (doc === null || !state) return;
    const def = COMMANDS[state.kind]!;
    dropPreview();
    let created: string;
    let createdName: string | undefined;
    let made: number[] = [];
    try {
      state = await nameEntries(doc, state);
      state = await inferDirection(state);
      state = await resolvePoints(doc, state);
      const described = describe(def, state, context());
      if ("wcs" in described) {
        await engine.setWcs(doc, described.wcs);
        created = "wcs";
      } else if ("csysDisplay" in described) {
        const { feature: system, display } = described.csysDisplay;
        await engine.setCsysDisplay(doc, system, { ...display, color: display.color ? [display.color[0], display.color[1], display.color[2]] : null });
        created = "csysDisplay";
      } else if ("simulation" in described) {
        if (!simulationHandler) return;
        simulationLabel = await simulationHandler(described.simulation);
        created = "simulation";
      } else if (!("type" in described)) {
        store.set({ command: { ...state, error: "error" in described ? described.error : described.missing } });
        return;
      } else {
      created = (described.type as string) === "waveLink" && (described.params as { promote?: boolean }).promote ? "promoteBody" : described.type;
      if (described.type === "hole") createdName = holeName(described.params as { type?: string; form?: string });
      const edited = feature(state.editing);
      const kept = edited ? Object.fromEntries(Object.entries(edited.params as Record<string, unknown>).filter(([key]) => key === "name" || key === "comment")) : {};
      if (state.editing === null && described.each) {
        try {
          for (const params of described.each) made.push(await engine.addFeature(doc, described.type, params));
        } catch (error) {
          // All or none: the features made before the one refused go too.
          for (const id of [...made].reverse()) await engine.removeFeature(doc, id);
          made = [];
          throw error;
        }
        for (const params of described.each) recorder.record("addFeature", described.type, params);
      } else if (state.editing === null) {
        await engine.addFeature(doc, described.type, described.params);
        recorder.record("addFeature", described.type, described.params);
      } else {
        const params = { ...kept, ...described.params } as ExtendedFeatureParams[ExtendedFeatureType];
        await engine.updateFeature(doc, state.editing, params);
        recorder.record("editFeature", state.editing, params);
      }
      }
    } catch (error) {
      if (!(error instanceof EngineError)) throw error;
      refuseInDialog(state, error);
      return;
    }
    const { kind } = state;
    remembered = { ...remembered, [valuesKey(kind)]: Object.fromEntries(Object.entries(state.values).filter(([key]) => !NOT_REMEMBERED.includes(key) && !def.transient?.includes(key) && !/\.(\d+|resolved|resolvedFor|frame)$/.test(key) && !key.startsWith("radius."))) };
    // A dialog of sets opens again with the values its first set had.
    if (state.values.sets !== undefined) for (const [key, text] of Object.entries(state.values)) if (/^[A-Za-z0-9]+\.0$/.test(key)) remembered[valuesKey(kind)]![key] = text;
    recordValues(valuesKey(kind), Object.fromEntries(Object.entries(state.values).filter(([key]) => !NOT_REMEMBERED.includes(key) && !def.transient?.includes(key) && !/\.(resolved|resolvedFor|frame)$/.test(key))), (text) => !("error" in readEntry(text, context().expressions, workUnits())));
    const hadSolid = store.get().document?.hasSolid;
    const label = created === "simulation" ? simulationLabel : created === "wcs" ? "WCS moved" : created === "csysDisplay" ? "CSYS display changed" : state.editing === null ? `${createdName ?? FEATURE_LABELS[created] ?? created} created` : `${featureLabel(state.editing)} updated`;
    rolledBack = false;
    nested = null;
    store.set({ command: null, pointDialog: null });
    viewport?.setHandles([]);
    viewport?.setMarkers([]);
    if (created === "simulation") await refreshDocument();
    else await refresh();
    store.set({ status: created === "wcs" ? wcsStatus() : state.editing === null ? label : afterUpdate(label) });
    if (created === "sew") showCorners(state.editing ?? features().at(-1)?.id);
    if (created === "pattern" || created === "mirrorFeature") showFailedCopies(state.editing ?? features().at(-1)?.id);
    if (created === "offsetSurface") showSkippedFaces(made.length > 0 ? made : [state.editing ?? features().at(-1)?.id]);
    if (created === "moveFace" || created === "offsetRegion" || created === "linearDimension") showDroppedBlends(state.editing ?? features().at(-1)?.id);
    if (created === "moveFace") showAddedFaces(state.editing ?? features().at(-1)?.id);
    // The first solid of a part may be far larger than the sketch it grew from.
    if (!hadSolid && store.get().document?.hasSolid) fitView();
    if (keepOpen && state.editing === null) {
      // Apply: the dialog stays for another feature, with the values just used and nothing selected.
      store.set({ selection: [] });
      // Once this confirmation is over: a command does not start while another is being carried out.
      setTimeout(() => startCommand(kind, true), 0);
    }
  }, confirmLabel(initial?.kind));
}

/**
 * Closes the dialog without a feature, and with it the sketches made from it by Sketch Section,
 * whatever closes it. `keepParent`: the dialog a Sketch Section was started from stays suspended,
 * with its sketches and the part rolled back as it shows it, for the Create Sketch dialog and the
 * sketch to return to.
 */
export async function cancelCommand(keepParent = false): Promise<void> {
  dropPreview();
  const made = keepParent ? null : nested;
  if (!keepParent) {
    suspended = null;
    nested = null;
  }
  if (made) await engine.revert(made.doc, made.mark).catch(() => {});
  const { command, doc } = store.get();
  if (command) {
    pickedPlane = null;
    store.set({ command: null, preview: null, wirePreview: null, pointDialog: null });
    viewport?.setPreview(null);
    viewport?.setHandles([]);
    viewport?.setMarkers([]);
    if (doc !== null && command.kind !== "createSketch") await engine.clearPreview(doc).catch(() => {});
  }
  const keptRolledBack = keepParent && sketchBefore() !== undefined;
  if ((rolledBack && !keptRolledBack) || made) {
    rolledBack = keptRolledBack;
    await refresh();
  }
  if (made) store.set({ status: made.sketches.length === 1 ? "The sketch made from the dialog was removed" : "The sketches made from the dialog were removed" });
  if (command || made) syncAll();
}

/**
 * Cancel, Escape or the close box of a dialog. The Create Sketch dialog of a Sketch Section returns
 * to the dialog it was started from, intact; any other dialog also takes away the sketches made
 * from it by Sketch Section.
 */
export async function cancelDialog(): Promise<void> {
  const { command } = store.get();
  if (command?.kind === "createSketch" && suspended) {
    await cancelCommand(true);
    return resumeParent(null);
  }
  return cancelCommand();
}

/** Cancel in the right-click and radial menus: the Point, Plane or Vector dialog open over the dialog first, as Escape. */
function cancelFromMenu(): void {
  if (store.get().pointDialog !== null) cancelPointDialog();
  else void cancelDialog();
}

/** Back to the dialog a Sketch Section was started from, as it was left, with the sketch made as its section if one was. */
async function resumeParent(created: number | null): Promise<void> {
  const parent = suspended;
  suspended = null;
  const def = defOf(parent);
  if (!parent || !def) return;
  if (parent.editing !== null) await run(() => rollBackBefore(parent.editing!));
  setCommand(parent);
  if (created === null || !feature(created)) return;
  const target: Target = { kind: "feature", id: created };
  for (const row of stepsForAction(def, parent, context(), "sketchSection")) {
    const picked = interpret(target, row, parent, null);
    if (picked.length === 0) continue;
    addPicks(row.id, picked.slice(0, 1), false, true);
    return;
  }
}

/** The Position of a hole: a planar face or a datum plane picked starts its internal sketch there. */
function sketchesPoints(state: CommandState, row: ReturnType<typeof activeStep>): boolean {
  return state.kind === "hole" && row?.row === "step" && row.id === "points" && !workPart();
}

/** The sketch of the points of a hole on the face or plane picked, a first point where it was clicked. */
function sketchPointsOn(state: CommandState, pick: Pick, pointer: PointerInfo | null): boolean {
  const { doc, mesh } = store.get();
  if (doc === null || (pick.kind !== "face" && pick.kind !== "datum") || (pick.kind === "face" && (!mesh || !planarFace(mesh, pick.id)))) return false;
  const plane = planeOf(pick);
  if (!plane) return false;
  suspended = state;
  void resolvePlaced(doc, plane, sketchBefore()).then(
    ({ frame }) => {
      const at = pointer ? (viewport?.screenToPlane(frame, pointer.x, pointer.y) ?? null) : null;
      return enterSketch(null, plane, inferOrigin(pick, frame, at), undefined, at ? toWorld(frame, at) : undefined);
    },
    (error: unknown) => {
      suspended = null;
      store.set({ status: message(error) });
    },
  );
  return true;
}

/**
 * With Infer Curves, a face picked for an empty section that Sketch Section fills starts that sketch
 * on the face. A section already given leaves the face to the step still waiting for one, the object
 * of an Until Selected limit.
 */
function sketchesOnFace(state: CommandState, row: ReturnType<typeof activeStep>, rule: string): boolean {
  const def = defOf(state);
  if (!def || row?.row !== "step" || row.intent !== "curve" || rule !== "infer" || (state.picks[row.id] ?? []).length > 0) return false;
  const offered = def.blocks(state, context()).some((block) => block.rows.some((each) => each.row === "action" && each.id === "sketchSection"));
  return offered && stepsForAction(def, state, context(), "sketchSection")[0]?.id === row.id;
}

/** Shows the part as it was before a feature, for the dialog that edits it. */
async function rollBackBefore(id: number): Promise<void> {
  const { doc } = store.get();
  if (doc === null) return;
  // With a component as the work part the feature is one of its part: that part is rolled back, where the component is.
  const work = workPart();
  const part = work?.doc ?? doc;
  const [mesh, names, wire] = await Promise.all([engine.tessellateBefore(part, id, LINEAR_DEFLECTION).catch(() => null), engine.entityNames(part, id).catch(() => null), engine.tessellateWireframe(part, LINEAR_DEFLECTION, { before: id }).then((rolled) => (work ? placedWireframe(rolled, work.matrix) : rolled)).catch(() => store.get().wire)]);
  const shown = mesh && mesh.indices.length > 0 ? mesh : null;
  rolledBack = true;
  if (work) {
    store.set({ wire, selection: [], hover: null });
    showWorkPartBefore(shown, shown ? names : null);
  } else {
    store.set({ mesh: shown, names: shown ? names : null, wire, selection: [], hover: null });
    viewport?.setMesh(shown);
  }
  syncBodies();
}

/**
 * Double-click on a feature and Edit with Rollback reopen the dialog that made it on the part as it was
 * before it; Edit Parameters (`rollback` false) reopens it over the part as it is.
 */
export function editFeature(id: number, rollback = true): void {
  const edited = feature(id);
  if (!edited) return;
  const refusal = startRefusal();
  if (refusal) return store.set({ status: refusal });
  if (edited.type === "sketch") return void cancelCommand().then(() => enterSketch(edited.id));
  if (isCentroidPoint(edited)) return startMeasure("body", null, { id, bodies: keysOfMeasured(edited.params as Parameters<typeof keysOfMeasured>[0]) });
  const def = commandFor(edited);
  if (!def) return store.set({ status: `${featureLabel(id)} has no parameters to edit` });
  void run(async () => {
    await cancelCommand();
    if (store.get().doc === null) return;
    if (rollback) await rollBackBefore(id);
    const state = loadState(def, edited, context());
    setCommand({ ...state, values: { ...state.values, "direction.chosen": "true" } });
    if (def.assemblyLevel) leaveExplodedView(def.title);
  });
}

/** Whether Edit Parameters can be offered for a feature. */
export const hasDialog = (edited: Feature): boolean => edited.type === "sketch" || isCentroidPoint(edited) || commandFor(edited) !== undefined;

/** Delete: at once when nothing depends on the features, after a question naming what does otherwise. */
export function requestDelete(ids: number[]): void {
  if (refusedWhileConsulting() || editor || store.get().busy || ids.length === 0) return;
  void run(async () => {
    const { doc } = store.get();
    if (doc === null) return;
    const found = new Set<number>();
    for (const id of ids) for (const dependent of await engine.featureDependents(doc, id)) if (!ids.includes(dependent)) found.add(dependent);
    const dependents = features().filter((candidate) => found.has(candidate.id));
    // The expressions of the sketches deleted go with them: refused while an expression that stays uses one.
    const going = new Set([...ids, ...found]);
    const blocked = (store.get().document?.expressions ?? []).filter((expression) => expression.owner !== undefined && going.has(expression.owner)).flatMap((expression) => {
      const users = expression.usedBy.expressions.filter((user) => {
        const owner = store.get().document?.expressions.find((other) => other.name === user)?.owner;
        return owner === undefined || !going.has(owner);
      });
      return users.length > 0 ? [`${expression.name} of ${featureLabel(expression.owner!)}, used by ${users.map((user) => `expression ${user}`).join(", ")}`] : [];
    });
    if (blocked.length > 0) return store.set({ alert: `Cannot delete: ${blocked.join("; ")}. Change or delete what uses ${blocked.length === 1 ? "it" : "them"} first.` });
    const proceed = () =>
      void run(async () => {
        await cancelCommand();
        // Dependents go first: the engine keeps a feature whose parent is gone, marked as failed.
        // The engine removes the assembly cuts that use a promoted body with it, in the same step of undo.
        const promoting = features().some((candidate) => ids.includes(candidate.id) && isPromotion(candidate));
        const takenAlong = (candidate: Feature) => promoting && found.has(candidate.id) && (candidate.type as string) === "assemblyCut";
        const order = features().filter((candidate) => (found.has(candidate.id) || ids.includes(candidate.id)) && !takenAlong(candidate)).map((candidate) => candidate.id).reverse();
        // DCS (0) is no feature of the history: it goes last, after what uses it.
        if (ids.includes(ABSOLUTE_CSYS)) order.push(ABSOLUTE_CSYS);
        // One Delete, one step of undo, whatever the number of features it takes.
        const mark = await engine.steps(doc);
        try {
          for (const id of order) await engine.removeFeature(doc, id);
          if (order.length > 1) await engine.joinSteps(doc, mark);
        } catch (error) {
          await engine.revert(doc, mark);
          throw error;
        }
        store.set({ selection: [] });
        await refresh();
        const deleted = found.size + ids.length;
        store.set({ status: afterUpdate(`${deleted} feature${deleted === 1 ? "" : "s"} deleted`) });
      });
    if (dependents.length === 0) return proceed();
    store.set({
      confirm: {
        title: "Delete",
        message: `${ids.map((id) => featureLabel(id)).join(", ")} ${ids.length === 1 ? "is" : "are"} used by the features below. They will be deleted too.`,
        lines: dependents.map((dependent) => featureLabel(dependent)),
        accept: "Delete All",
        action: proceed,
      },
    });
  });
}

/** Moves a feature in the history. What the engine refuses is said in its words, with the names of the features. */
export function reorderFeature(id: number, where: { before: number } | { after: number }): Promise<void> {
  if (editor || store.get().busy || refusedWhileConsulting()) return Promise.resolve();
  return run(async () => {
    const { doc } = store.get();
    if (doc === null) return;
    await cancelCommand();
    const other = "before" in where ? where.before : where.after;
    try {
      await engine.reorderFeature(doc, id, where);
    } catch (error) {
      if (!(error instanceof EngineError)) throw error;
      // A status line, not an alert left standing through the next actions.
      store.set({ status: `${featureLabel(id)} cannot be moved ${"before" in where ? "before" : "after"} ${featureLabel(other)}. ${message(error)}` });
      return;
    }
    await refresh();
    store.set({ status: `${featureLabel(id)} moved ${"before" in where ? "before" : "after"} ${featureLabel(other)}` });
  });
}

/** Make Current Feature: the part is rolled back to just after a feature, and new features are inserted there. */
export function makeCurrent(id: number): Promise<void> {
  if (editor || store.get().busy) return Promise.resolve();
  return run(async () => {
    const { doc } = store.get();
    if (doc === null) return;
    await cancelCommand();
    const last = features().at(-1)?.id;
    await engine.makeCurrentFeature(doc, id === last ? 0 : id);
    await refresh();
    store.set({ status: id === last || id === 0 ? "The last feature is current: the whole history is replayed" : `${featureLabel(id)} is the current feature: the features after it are inactive` });
  });
}

/** Feature Replay: the current feature moved one step back or forward, or to either end. */
export function replay(step: "first" | "back" | "forward" | "last"): void {
  const all = features();
  if (all.length === 0) return;
  const current = store.get().document?.current ?? 0;
  const index = current === 0 ? all.length - 1 : all.findIndex((candidate) => candidate.id === current);
  const next = step === "first" ? 0 : step === "last" ? all.length - 1 : Math.min(all.length - 1, Math.max(0, index + (step === "back" ? -1 : 1)));
  if (next !== index) void makeCurrent(all[next]!.id);
}

/** A value of the Details panel was typed: the parameter it names takes it, by its path in the parameters. */
export function setFeatureValue(id: number, key: string, text: string): Promise<void> {
  return run(async () => {
    const { doc } = store.get();
    const found = feature(id);
    if (doc === null || !found) return;
    const entry = readEntry(text, context().expressions);
    if ("error" in entry) return store.set({ alert: `${parameterLabel(key)}: ${entry.error}` });
    const params = structuredClone(found.params) as Record<string, unknown>;
    const path = key.split(".");
    if (path[0] === "constraint") {
      const constraint = (params.constraints as { id: number; value?: unknown }[] | undefined)?.find((candidate) => candidate.id === Number(path[1]));
      if (constraint) constraint.value = entry.stored;
    } else {
      let holder = params as Record<string, unknown> | unknown[];
      for (const [depth, part] of path.entries()) {
        const slot = Array.isArray(holder) ? Number(part) : part;
        const inside = (holder as Record<string | number, unknown>)[slot];
        if (depth === path.length - 1) (holder as Record<string | number, unknown>)[slot] = inside !== null && typeof inside === "object" && "value" in inside ? { ...inside, value: entry.stored } : entry.stored;
        else if (inside !== null && typeof inside === "object") holder = inside as Record<string, unknown> | unknown[];
        else {
          const made: Record<string, unknown> | unknown[] = /^\d+$/.test(path[depth + 1] ?? "") ? [0, 0, 0] : {};
          (holder as Record<string | number, unknown>)[slot] = made;
          holder = made;
        }
      }
    }
    await cancelCommand();
    try {
      await engine.updateFeature(doc, id, params as unknown as ExtendedFeatureParams[ExtendedFeatureType]);
    } catch (error) {
      if (!(error instanceof EngineError)) throw error;
      store.set({ alert: `${featureLabel(id)} cannot be built with this value. ${message(error)}` });
      return;
    }
    await refresh();
    store.set({ status: afterUpdate(`${featureLabel(id)} updated`) });
  });
}

// --- expressions --------------------------------------------------------------------

/** One change to the table of expressions. Returns what the engine refused, in its words, or nothing. */
export async function changeExpression(change: { add: string; formula: string; unit: "length" | "angle" | "none"; type?: ExpressionType } | { update: string; formula: string; unit?: "length" | "angle" | "none" } | { rename: string; to: string } | { remove: string }): Promise<string> {
  const { doc } = store.get();
  if (doc === null) return "No part is open";
  // The sketch being edited keeps its formulas until Finish: renaming or removing what they use would break them there.
  const touched = "rename" in change ? change.rename : "remove" in change ? change.remove : null;
  if (touched !== null && editor) {
    const users = editor.sketchUsersOf(touched);
    if (users.length > 0) return `${touched} is used by ${users.join(", ")} of the sketch being edited: finish the sketch first`;
  }
  store.set({ busy: true, busyLabel: "Updating the part" });
  let warning = "";
  try {
    if ("add" in change) await engine.addExpression(doc, change.add.trim(), change.formula, change.unit, change.type);
    else if ("update" in change) await engine.updateExpression(doc, change.update, change.formula, change.unit);
    else if ("rename" in change) warning = (await engine.renameExpression(doc, change.rename, change.to.trim())).warning ?? "";
    else await engine.removeExpression(doc, change.remove);
    if ("add" in change) recorder.record("addExpression", change.add.trim(), change.formula, change.unit, ...(change.type && change.type !== "number" ? [change.type] : []));
    else if ("update" in change) recorder.record("setExpression", change.update, change.formula, change.unit);
    else if ("rename" in change) recorder.record("renameExpression", change.rename, change.to.trim());
    else recorder.record("removeExpression", change.remove);
    await refresh();
    if (warning) store.set({ alert: warning });
    return "";
  } catch (error) {
    if (!(error instanceof EngineError)) throw error;
    return message(error);
  } finally {
    store.set({ busy: false });
  }
}

/**
 * Another part of the session as Create Interpart Expression reads it: the name its formulas would write, the engine's
 * name of the document (empty for a part never saved nor named), and its expressions.
 */
export async function interpartSource(doc: number): Promise<{ partName: string; expressions: Expression[] }> {
  try {
    const partName = ((await engine.documentState(doc)) as PartDocumentState).part?.name ?? "";
    return { partName, expressions: (await engine.expressions(doc)).filter((expression) => !expression.type) };
  } catch (error) {
    if (!(error instanceof EngineError)) throw error;
    return { partName: "", expressions: [] };
  }
}

/** Why a part cannot be named in a formula `"part"::name`, or "" when it can. */
export function interpartPartRefusal(partName: string, shown: string): string {
  if (!partName) return `Part ${shown} has no name a formula can use yet: save it first`;
  if (partName.includes('"')) return `Part name ${partName} holds a double quote, which a formula cannot write: rename the part`;
  return "";
}

/** An expression of the displayed part that reads `expression` of part `source`: `"part"::name`. */
export async function createInterpartExpression(source: { doc: number; name: string }, expression: Expression, name: string): Promise<string> {
  const { partName } = await interpartSource(source.doc);
  const refusal = interpartPartRefusal(partName, source.name);
  if (refusal) return refusal;
  // Wrapped as a length typed in the part is, so that the table shows it as written; a length read keeps its value.
  const formula = `"${partName}"::${expression.name}`;
  return changeExpression({ add: name, formula: expression.unit === "length" ? storedFormula(formula, partUnits()) : formula, unit: expression.unit });
}

// --- analysis -----------------------------------------------------------------------

const mm = (value: number, digits = 4): string => String(Number(value.toFixed(digits)));
/** Coordinates or lengths in millimetres, in the units of the displayed part with their unit. */
const lengths = (values: readonly number[], digits = 4): string => `${values.map((value) => mm(toUnits(value, partUnits()), digits)).join(", ")} ${lengthLabel(partUnits())}`;
/** The units the displayed part shows lengths in. */
const partUnits = (): Units => store.get().document?.units ?? "mm";
type MeasureRefOf = Parameters<typeof engine.measureArea>[1];

/** What is written after the density Measure Body used, by where it comes from. */
const DENSITY_SOURCES: Record<string, string> = { material: "", body: " (set on the body)", given: "", default: " (default)" };

/** What an item of the List of Measure highlights: an object, the members of a set, the faces of a body. */
function measuredPicks(item: MeasureItem): Pick[] {
  if (isMeasuredSet(item)) return item.members.flatMap(measuredPicks);
  if (isMeasuredBody(item)) return bodyFaces(item.name);
  return isPickItem(item) ? [item] : [];
}

/** What Measure keeps from one use to the next in a session, as a dialog keeps its settings. */
const measureSettings: { method: MeasureMethod; underlying: boolean; associative: boolean; fixed: boolean; annotation: boolean; filters: Record<MeasureFilter, boolean> } = {
  method: "free",
  annotation: false,
  underlying: false,
  associative: false,
  fixed: false,
  filters: { distance: true, edge: true, angle: true, face: true, body: true },
};

/** Measure: objects, points and sets measured as the method says, or a body. */
export function startMeasure(kind: "objects" | "body" = "objects", body: string | null = null, editing: { id: number; bodies: string[] } | null = null): void {
  if (editor || store.get().busy) return;
  void cancelCommand().then(() => {
    const only = store.get().names?.bodies.length === 1 ? store.get().names!.bodies[0]!.name : null;
    const { method, underlying, filters, fixed, annotation } = measureSettings;
    const associative = editing ? true : measureSettings.associative;
    const first = kind === "body" ? (body ?? only) : null;
    const bodies = editing ? editing.bodies : first === null ? [] : [first];
    store.set({ rotationPicking: false, measure: { kind, what: "object", objects: [], method, openSet: false, underlying, along: "none", alongObject: null, filters: { ...filters }, bodies, implicitBody: body === null && !editing ? first : null, associative, fixed, annotation: annotation && !editing, editing: editing?.id ?? null, material: "", results: [], at: null, note: "", error: "", pending: true }, selection: [], shortcutAt: null, menu: null });
    syncPoints();
    syncHighlights();
    void remeasure();
  });
}

export function closeMeasure(): void {
  store.set({ measure: null });
  viewport?.setAnnotation(null);
  showAxisCue(null);
  syncPoints();
  syncHighlights();
}

export function setMeasure(patch: Partial<NonNullable<ReturnType<typeof store.get>["measure"]>>): void {
  const measure = store.get().measure;
  if (!measure) return;
  store.set({ measure: { ...measure, ...patch, ...(patch.bodies ? { implicitBody: null } : {}) } });
  syncHighlights();
  void remeasure();
}

/** Measure What: what the next click takes; the List keeps what it holds, and a set taken next is a new one. */
export function setMeasureWhat(what: MeasureWhat): void {
  if (store.get().measure?.what !== what) setMeasure({ what, openSet: false });
}

/** Measurement Method: Free keeps the last two items of the List. */
export function setMeasureMethod(method: MeasureMethod): void {
  const measure = store.get().measure;
  if (!measure || measure.method === method) return;
  measureSettings.method = method;
  setMeasure({ method, objects: method === "free" ? measure.objects.slice(-2) : measure.objects });
}

export function setMeasureUnderlying(underlying: boolean): void {
  measureSettings.underlying = underlying;
  setMeasure({ underlying });
}

export function toggleMeasureFilter(filter: MeasureFilter): void {
  const measure = store.get().measure;
  if (!measure) return;
  measureSettings.filters = { ...measure.filters, [filter]: !measure.filters[filter] };
  setMeasure({ filters: measureSettings.filters });
}

export function setMeasureFixed(fixed: boolean): void {
  measureSettings.fixed = fixed;
  const measure = store.get().measure;
  if (measure) store.set({ measure: { ...measure, fixed } });
}

export function setMeasureAnnotation(annotation: boolean): void {
  measureSettings.annotation = annotation;
  const measure = store.get().measure;
  if (measure) store.set({ measure: { ...measure, annotation } });
}

export function setMeasureAssociative(associative: boolean): void {
  measureSettings.associative = associative;
  const measure = store.get().measure;
  if (measure) store.set({ measure: { ...measure, associative } });
}

/** A click in empty space: the List, the projection vector taken and the bodies are emptied, as a selection is. */
export function clearMeasureSelection(): void {
  const measure = store.get().measure;
  if (!measure || (measure.objects.length === 0 && !measure.alongObject && measure.bodies.length === 0)) return;
  setMeasure({ objects: [], openSet: false, alongObject: null, along: measure.along === "object" ? "none" : measure.along, bodies: [], ...(measure.what === "vector" ? { what: "object" as const } : {}) });
}

/** Removes an item of the List, or the projection vector when `index` is null. */
export function removeMeasureItem(index: number | null): void {
  const measure = store.get().measure;
  if (!measure) return;
  if (index === null) return setMeasure({ alongObject: null, along: measure.along === "object" ? "none" : measure.along });
  setMeasure({ objects: measure.objects.filter((_, k) => k !== index), openSet: measure.openSet && index !== measure.objects.length - 1 });
}

/** Moves an item of the List one place up: the order decides the pairs, the chain and the reference object. */
export function moveMeasureItem(index: number): void {
  const measure = store.get().measure;
  if (!measure || index <= 0 || index >= measure.objects.length) return;
  setMeasure({ objects: movedUp(measure.objects, index) });
}

/** Measure Body: a body is added, or removed when it is taken already or `remove` (Shift) says so. */
function measureBodyTake(name: string, remove: boolean): void {
  const measure = store.get().measure;
  if (!measure || measure.kind !== "body") return;
  setMeasure({ bodies: takeBody(measure.bodies, name, remove, measure.implicitBody) });
}

export function removeMeasureBody(name: string): void {
  measureBodyTake(name, true);
}

/** Create Expression on a row of the Results: `p<n>` takes the value, measured again with the part when Associative is on. */
export async function createMeasuredExpression(result: MeasuredResult): Promise<void> {
  const { doc, measure } = store.get();
  if (doc === null || !measure || !result.measure) return;
  store.set({ busy: true, busyLabel: "Updating the part" });
  try {
    const name = await engine.measureExpression(doc, { unit: result.measure.unit, measure: { terms: result.measure.terms, ...(measure.associative && measure.fixed ? { fixed: true } : {}) }, associative: measure.associative, ...(result.measure.type ? { type: result.measure.type } : {}) });
    await refresh();
    store.set({ status: `${name} = ${result.value}` });
  } catch (failure) {
    if (!(failure instanceof EngineError)) throw failure;
    store.set({ status: message(failure) });
  } finally {
    store.set({ busy: false });
  }
}

/** Measure Body: a point at the center of mass, the part's centroid point when Associative takes its own bodies, else a plain point. */
export async function createMeasuredCentroid(): Promise<void> {
  const { doc, measure } = store.get();
  if (doc === null || measure?.kind !== "body" || !measure.at || measure.pending || measure.bodies.length === 0) return;
  const own = !measure.bodies.some((key) => componentBodyOfKey(key));
  const params = (!measure.associative ? { at: measure.at, relativeTo: "absolute" } : own ? { type: "centroid", targets: measure.bodies } : { type: "centroid", ...bodiesToMeasure(measure.bodies), at: measure.at }) as PointParams;
  store.set({ busy: true, busyLabel: "Updating the part" });
  try {
    if (measure.editing !== null) {
      await engine.updateFeature(doc, measure.editing, params);
      recorder.record("editFeature", measure.editing, params);
    }
    const id = measure.editing ?? (await engine.addFeature(doc, "point", params));
    if (measure.editing === null) recorder.record("addFeature", "point", params);
    await refresh();
    if (measure.editing !== null) closeMeasure();
    store.set({ status: featureLabel(id) });
  } catch (failure) {
    if (!(failure instanceof EngineError)) throw failure;
    store.set({ status: message(failure) });
  } finally {
    store.set({ busy: false });
  }
}

/** Measure Body: how a body held is listed, of the part or of a component. */
export function measureBodyLabel(key: string): string {
  const found = componentBodyOfKey(key);
  return found ? measuredComponentBodyLabel(found.path, found.body) : bodyLabel(key);
}

function measuredBodyFaces(key: string): Pick[] {
  const found = componentBodyOfKey(key);
  return found ? componentBodyFaces(found.path, found.body) : bodyFaces(key);
}

/** The center of mass in absolute coordinates, and in the WCS when it is moved. */
function centroidRows(centre: Vec3, measure?: MeasuredResult["measure"]): MeasuredResult[] {
  const wcs = store.get().document?.wcs;
  return [{ label: "Centroid (Absolute)", value: lengths(centre), ...(measure ? { measure } : {}) }, ...(wcs && !isAbsolute(wcs) ? [{ label: "Centroid (WCS)", value: lengths(inWcs(centre, wcs)) }] : [])];
}

/**
 * The type of the projection vector. Inferred Vector and Two Points take their objects with the
 * next clicks; a type whose objects are missing measures as None until they are taken.
 */
export function setMeasureAlong(along: MeasureAlong): void {
  const measure = store.get().measure;
  if (!measure) return;
  const what = along === "object" ? "vector" : along === "twoPoints" ? "vectorPoints" : measure.what === "vector" || measure.what === "vectorPoints" ? "object" : measure.what;
  setMeasure({ along, what, openSet: false, ...(along === "twoPoints" ? { alongPoints: [] } : {}) });
}

/** I, J and K of a projection vector By Coefficients, in the WCS. */
export function setMeasureComponents(components: [string, string, string]): void {
  setMeasure({ alongComponents: components });
}

/** The projection vector as the engine takes it, absolute; null while its type misses what it is made from. */
export function measureAlong(measure: Measure, frame: Frame | null): Vec3 | AnyMeasureRef | null {
  if (measure.along === "none") return null;
  if (measure.along === "object") return measure.alongObject?.ref ?? null;
  if (measure.along === "twoPoints") {
    const [from, to] = measure.alongPoints ?? [];
    return from && to ? sub3(to, from) : null;
  }
  if (measure.along === "coefficients") {
    const values = (measure.alongComponents ?? ["0", "0", "1"]).map(Number);
    if (values.some((value) => !Number.isFinite(value)) || Math.hypot(...values) < 1e-12) return null;
    const [i, j, k] = values as Vec3;
    const axes = frame ?? { origin: [0, 0, 0], x: [1, 0, 0], y: [0, 1, 0], normal: [0, 0, 1] };
    return [0, 1, 2].map((axis) => axes.x[axis]! * i + axes.y[axis]! * j + axes.normal[axis]! * k) as Vec3;
  }
  return wcsAxis(measure.along, frame);
}

/** Closes the set the List ends with: the next member starts another. */
export function newMeasureSet(): void {
  setMeasure({ openSet: false });
}

/** An item clicked while Measure takes objects or points: into the open set with a set type, else into the List. */
function measureTake(item: SetMember | MeasuredAxis): void {
  const measure = store.get().measure;
  if (!measure || measure.kind !== "objects") return;
  const sets = measure.what === "objectSet" || measure.what === "pointSet";
  if (sets && !isMeasuredAxis(item)) return setMeasure({ objects: withSetMember(measure.objects, item, measure.what === "pointSet", measure.openSet, measure.method), openSet: true });
  setMeasure({ objects: withMeasured(measure.objects, item, measure.method) });
}

/** A click while Measure takes points: the snap point under the cursor, else the point on the face there. */
function measurePoint(pick: Pick | null, pointer: PointerInfo): void {
  const measure = store.get().measure;
  if (!measure || !viewport) return;
  const snapped = store.get().pointSnap.enabled ? locationSnap(pick, pointer) : null;
  const surface = snapped ? null : viewport.surfacePointAt(pointer.x, pointer.y);
  const found = snapped ? snapped.point : surface ? { at: surface.at, label: "Point on Face" } : null;
  if (!found) return store.set({ status: "No point here: click a snap point or a face" });
  if (measure.what === "vectorPoints") {
    const points = [...(measure.alongPoints ?? []).slice(-1), found.at];
    if (points.length === 2 && Math.hypot(...sub3(points[1]!, points[0]!)) < 1e-9) return store.set({ status: "The two points are the same" });
    return setMeasure(points.length === 2 ? { alongPoints: points, along: "twoPoints", what: "object" } : { alongPoints: points });
  }
  measureTake({ kind: "location", at: found.at, label: `${found.label} (${coordinates(found.at, partUnits())})` });
}

/**
 * An object picked while Measure is open. With Measure What Vector it gives the projection vector;
 * with the Type Filter on Solid Body a face of the part stands for its body.
 */
function measurePick(pick: Pick, remove = false): void {
  const measure = store.get().measure;
  if (!measure) return;
  if (measure.kind === "body") {
    const body = pick.kind !== "face" ? undefined : ownerOf(pick) === null ? bodyOfEntity(context(), "face", pick.id) : (measuredComponentBody(pick.id) ?? undefined);
    if (body) measureBodyTake(body, remove);
    return;
  }
  if (pick.kind !== "face" && pick.kind !== "edge" && pick.kind !== "vertex" && pick.kind !== "datum" && pick.kind !== "axis") return;
  if (measure.what === "vector") {
    if (pick.kind === "vertex") return store.set({ status: "A point gives no direction: select an edge, a face or a datum" });
    return setMeasure({ alongObject: { ref: measureRefOf(pick), label: describeTarget(pick) }, along: "object" });
  }
  const body = store.get().typeFilter === "body" && pick.kind === "face" && pick.id < WIRE_EDGE && ownerOf(pick) === null ? bodyOfEntity(context(), "face", pick.id) : undefined;
  measureTake(body ? { kind: "body", name: body, label: bodyLabel(body) } : pick);
}

/** The axis the object under the cursor offers while Measure takes objects, and whether a click there takes it. */
let axisShown: { axis: MeasuredAxis; taken: boolean } | null = null;
let axisHovered: Pick | null = null;
const axisAsked = new WeakMap<object, Map<string, Promise<MeasuredAxis | null>>>();

function showAxisCue(shown: typeof axisShown): void {
  if (axisShown?.axis === shown?.axis && axisShown?.taken === shown?.taken) return;
  const wasTaken = axisShown?.taken ?? false;
  axisShown = shown;
  viewport?.setAxisCue(shown ? { span: shown.axis.span, centre: shown.axis.point, taken: shown.taken } : null);
  if (shown?.taken) store.set({ status: shown.axis.label });
  else if (wasTaken) store.set({ status: describeTarget(store.get().hover) });
}

/** The axis of a face or a circular edge of the part, asked once for each object of the mesh shown. */
function axisOfPick(pick: Pick): Promise<MeasuredAxis | null> {
  const { doc, mesh } = store.get();
  if (doc === null || !mesh) return Promise.resolve(null);
  const asked = axisAsked.get(mesh) ?? new Map<string, Promise<MeasuredAxis | null>>();
  axisAsked.set(mesh, asked);
  const key = `${pick.kind}:${pick.id}`;
  const known = asked.get(key);
  if (known) return known;
  const found = engine.measureAxis(doc, measureRefOf(pick)).then(
    (geometry): MeasuredAxis | null => {
      const vertices = verticesOf(mesh, pick);
      const name = describeTarget(pick);
      if (!("direction" in geometry)) return { kind: "inferredAxis", of: pick, label: `Center of ${name}`, point: geometry.centre, span: null };
      if (pick.kind === "edge" && liesOn(vertices, geometry.point, geometry.direction)) return null;
      return { kind: "inferredAxis", of: pick, label: `Axis of ${name}`, point: geometry.point, direction: geometry.direction, span: axisSpan(vertices, geometry.point, geometry.direction) };
    },
    () => null,
  );
  asked.set(key, found);
  return found;
}

/** A face or an edge of the part itself, while Measure takes objects one by one. */
const offersAxis = (pick: Pick | null): pick is Pick => {
  const measure = store.get().measure;
  return !!pick && measure?.kind === "objects" && measure.what === "object" && ((pick.kind === "face" && pick.id < WIRE_EDGE) || (pick.kind === "edge" && pick.id < WIRE_EDGE)) && assemblyRefOf(pick) === null;
};

const axisTaken = (pick: Pick, pointer: PointerInfo | undefined): boolean =>
  !!pointer && !!viewport && axisShown !== null && offersAxis(pick) && axisShown.axis.of.kind === pick.kind && axisShown.axis.of.id === pick.id && nearAxis(axisShown.axis, [pointer.x, pointer.y], (at) => projectPoint(at));

/** Over a face of revolution or a circular edge, Measure shows its axis dashed; near the dashes, a click takes the axis. */
function measureAxisHover(pick: Pick | null, pointer: PointerInfo | undefined): void {
  axisHovered = offersAxis(pick) ? pick : null;
  if (!axisHovered) return showAxisCue(null);
  if (axisShown && axisShown.axis.of.kind === axisHovered.kind && axisShown.axis.of.id === axisHovered.id) return showAxisCue({ axis: axisShown.axis, taken: axisTaken(axisHovered, pointer) });
  const asked = axisHovered;
  void axisOfPick(asked).then((axis) => {
    if (axisHovered !== asked) return;
    if (!axis) return showAxisCue(null);
    showAxisCue({ axis, taken: false });
    if (axisTaken(asked, pointer)) showAxisCue({ axis, taken: true });
  });
}

function measureAxisPick(axis: MeasuredAxis): void {
  measureTake(axis);
}

/** What the engine measures for an object of the graphics window. */
function measureRefOf(pick: Pick): AnyMeasureRef {
  // Geometry of a component is measured by its id in the assembly, in the coordinates of the assembly.
  const across = assemblyRefOf(pick);
  if (across) return across as AnyMeasureRef;
  const { wire } = store.get();
  // Edges and vertices of curves go by the id the engine gives them, far above those of a body.
  if (pick.kind === "edge" && pick.id >= WIRE_EDGE && wire) return { type: "edge", id: pick.id - WIRE_EDGE + wire.firstEdge };
  if (pick.kind === "vertex" && pick.id >= EXTRA_POINT) {
    const held = pointTable.get(pick.id);
    if (held?.kind === "wireVertex") return { type: "vertex", curve: held.curve, name: held.name };
    if (held && "id" in held) return { type: "feature", id: held.id };
    return { type: "point", at: pointPlaces.get(pick.id)?.at ?? [0, 0, 0] };
  }
  if (pick.kind === "datum" || pick.kind === "axis") {
    const held = pick.id >= FIRST_DATUM_OBJECT ? absolutePieceOf(datumTable.get(pick.id)) : undefined;
    if (held?.kind === "datumPlane" || held?.kind === "datumAxis") return { type: "datum", name: held.name };
    if (held?.kind === "datumFeature") return { type: "feature", id: held.id, ...(held.plane ? { plane: held.plane } : {}), ...(held.axis ? { axis: held.axis } : {}) } as AnyMeasureRef;
    return { type: "datum", name: pick.kind === "datum" ? DATUM_NAMES[pick.id - 1]! : AXIS_NAMES[pick.id - 1]! };
  }
  return { type: pick.kind, id: pick.id } as AnyMeasureRef;
}

let measureRequest = 0;

const sub3 = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot3 = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** An axis of the WCS, as the projection vector of Measure. */
function wcsAxis(choice: AxisChoice, frame: Frame | null): Vec3 {
  if (!frame) return axisVector(choice);
  const axis = choice.endsWith("X") ? frame.x : choice.endsWith("Y") ? frame.y : frame.normal;
  const sign = choice.startsWith("-") ? -1 : 1;
  return axis.map((value) => value * sign) as Vec3;
}

/** Line segments of an arrow from `from` along the unit `direction`, `size` long, its head a quarter of the shaft's width either way. */
export function vectorArrow(from: Vec3, direction: Vec3, size: number): number[] {
  const tip = from.map((value, axis) => value + direction[axis]! * size) as Vec3;
  const across = Math.abs(direction[0]) < 0.9 ? ([1, 0, 0] as Vec3) : ([0, 1, 0] as Vec3);
  const side = sub3(across, direction.map((value) => value * dot3(across, direction)) as Vec3);
  const span = Math.hypot(...side) || 1;
  const head = size * 0.15;
  const barb = (sign: number) => tip.map((value, axis) => value - direction[axis]! * head + (side[axis]! / span) * head * 0.5 * sign);
  return [...from, ...tip, ...tip, ...barb(1), ...tip, ...barb(-1)];
}

/** A measure the engine refuses for this object is left out. */
async function attemptMeasure<T>(ask: () => Promise<T>): Promise<T | null> {
  try {
    return await ask();
  } catch (failure) {
    if (!(failure instanceof EngineError)) throw failure;
    return null;
  }
}

type Measured = MeasuredResult["measure"];
type AddResult = (kind: MeasureFilter | null, label: string, value: string, measure?: Measured) => void;
type Term = NonNullable<Measured>["terms"][number];

/** What an expression of a result measures again; none on an assembly, whose geometry is not the work part's. */
function measured(unit: ExpressionUnit, terms: Term[]): Measured {
  return store.get().assembly || terms.length === 0 ? undefined : { unit, terms };
}

/** A point expression measured: the coordinates the one term gives. */
function measuredPoint(terms: Term[]): Measured {
  const made = measured("length", terms);
  return made && { ...made, type: "point" };
}

/** The volume, area and mass terms of one body or of several measured as one. */
function bodyTerms(names: readonly string[], key: "/volume" | "/area" | "/mass" | "/centroid"): Term[] {
  return [{ what: "body", params: names.length === 1 ? { body: names[0] } : { bodies: [...names] }, key }];
}

/** The measures of one item of the List alone; a set gives its totals. */
async function ownMeasures(doc: number, item: MeasureItem, add: AddResult): Promise<{ at: Vec3 | null; points: number[]; lines: number[] }> {
  const units = partUnits();
  if (isMeasuredPoint(item)) {
    const found = pointMeasures(item.at, undefined, units);
    for (const result of found.results) add(null, result.label, result.value);
    return { at: found.at, points: found.points, lines: [] };
  }
  if (isMeasuredAxis(item)) {
    add(null, item.direction ? "Point on Axis" : "Center", lengths(item.point));
    if (item.direction) add(null, "Axis Direction", item.direction.map((value) => mm(value)).join(", "));
    return { at: item.point, points: [...item.point], lines: [] };
  }
  if (isMeasuredBody(item)) {
    const found = await engine.measureBody(doc, { body: item.name });
    add("body", "Volume", formatLength(found.volume, units, 3), measured("none", bodyTerms([item.name], "/volume")));
    add("body", "Surface Area", formatLength(found.area, units, 2), measured("none", bodyTerms([item.name], "/area")));
    add("body", "Mass", `${mm(found.mass, 6)} kg`, measured("none", bodyTerms([item.name], "/mass")));
    add("body", "Centroid", lengths(found.centroid));
    return { at: found.centroid, points: [...found.centroid], lines: [] };
  }
  if (isMeasuredSet(item)) return setMeasures(doc, item.members, add);
  const ref = measureRefOf(item);
  const where = await attemptMeasure(() => engine.measureDistance(doc, ref, { type: "point", at: [0, 0, 0] }));
  if (item.kind === "vertex" && where) add(null, "Point", lengths(where.pointA));
  if (item.kind === "edge") {
    const length = await attemptMeasure(() => engine.measureLength(doc, ref));
    if (length !== null) add("edge", "Length", formatLength(length, units), measured("length", [{ what: "length", params: { entity: ref }, key: "/length" }]));
  }
  if (item.kind === "face") {
    const area = await attemptMeasure(() => engine.measureArea(doc, ref as MeasureRefOf));
    if (area !== null) add("face", "Area", formatLength(area, units, 2), measured("none", [{ what: "area", params: { entity: ref }, key: "/area" }]));
  }
  if (item.kind === "edge" || item.kind === "face") {
    const round = await attemptMeasure(() => engine.measureRadius(doc, ref));
    const kind = item.kind === "edge" ? "edge" : "face";
    if (round) {
      add(kind, "Radius", formatLength(round.radius, units), measured("length", [{ what: "radius", params: { entity: ref }, key: "/radius" }]));
      add(kind, "Diameter", formatLength(round.diameter, units), measured("length", [{ what: "radius", params: { entity: ref }, key: "/diameter" }]));
    }
  }
  return { at: where?.pointA ?? null, points: [], lines: [] };
}

/** The totals of a set: the lengths of its edges, the areas of its faces, the volumes and masses of its bodies. */
async function setMeasures(doc: number, members: readonly SetMember[], add: AddResult): Promise<{ at: Vec3 | null; points: number[]; lines: number[] }> {
  const units = partUnits();
  const located = members.filter(isMeasuredPoint);
  const picks = members.filter((member): member is Pick => !isMeasuredPoint(member) && !isMeasuredBody(member));
  const bodies = members.filter(isMeasuredBody);
  add(null, located.length === members.length ? "Points" : "Objects", String(members.length));
  let length = 0;
  let area = 0;
  const lines: number[] = [];
  for (const pick of picks) {
    if (pick.kind === "edge") length += (await attemptMeasure(() => engine.measureLength(doc, measureRefOf(pick)))) ?? 0;
    if (pick.kind === "face") area += (await attemptMeasure(() => engine.measureArea(doc, measureRefOf(pick) as MeasureRefOf))) ?? 0;
  }
  const each = (kind: "edge" | "face", what: "length" | "area"): Term[] => picks.filter((pick) => pick.kind === kind).map((pick) => ({ what, params: { entity: measureRefOf(pick) }, key: `/${what}` }));
  if (picks.some((pick) => pick.kind === "edge")) add("edge", "Total Length", formatLength(length, units), measured("length", each("edge", "length")));
  if (picks.some((pick) => pick.kind === "face")) add("face", "Total Area", formatLength(area, units, 2), measured("none", each("face", "area")));
  let at: Vec3 | null = null;
  if (bodies.length > 0) {
    const found = await Promise.all(bodies.map((body) => engine.measureBody(doc, { body: body.name })));
    const mass = found.reduce((sum, each) => sum + each.mass, 0);
    const volume = found.reduce((sum, each) => sum + each.volume, 0);
    const names = bodies.map((body) => body.name);
    add("body", "Total Volume", formatLength(volume, units, 3), measured("none", bodyTerms(names, "/volume")));
    add("body", "Total Surface Area", formatLength(found.reduce((sum, each) => sum + each.area, 0), units, 2), measured("none", bodyTerms(names, "/area")));
    const assumed = found.filter((each) => each.densitySource === "default").length;
    add("body", "Total Mass", `${mm(mass, 6)} kg`, measured("none", bodyTerms(names, "/mass")));
    if (assumed > 0) add("body", "Default Density", `${assumed} of ${found.length} bodies`);
    const weighted = (weight: (each: BodyMeasure) => number, total: number) =>
      [0, 1, 2].map((axis) => found.reduce((sum, each) => sum + each.centroid[axis]! * weight(each), 0) / total) as Vec3;
    if (volume > 0) add("body", "Centroid", lengths(weighted((each) => each.volume, volume)));
    if (mass > 0) {
      at = weighted((each) => each.mass, mass);
      add("body", "Center of Mass", lengths(at));
    }
  }
  if (located.length > 0) {
    for (let k = 1; k < located.length; k++) lines.push(...located[k - 1]!.at, ...located[k]!.at);
    at ??= located[0]!.at;
  }
  return { at, points: located.flatMap((point) => [...point.at]), lines };
}

/**
 * Asks the engine every measure that makes sense for what is selected; one that does not apply is left out.
 * `refresh`: the same selection after a change of the part, whose measures stay shown until the new ones come.
 */
async function remeasure(refresh = false): Promise<void> {
  const { doc, measure } = store.get();
  if (doc === null || !measure) return;
  // Only the answer to the latest request is shown: an older one may come after it.
  const request = ++measureRequest;
  // A new selection hides what was measured before until the answer: an old mass beside a new material reads as final.
  if (!keepsShown(measure, refresh) && !measure.pending) store.set({ measure: { ...measure, pending: true } });
  const results: MeasuredResult[] = [];
  let at: Vec3 | null = null;
  let note = "";
  let error = "";
  let material = "";
  const lines: number[] = [];
  const points: number[] = [];
  let leader: NonNullable<Measure["drawn"]>["leader"];
  const ref = measureRefOf;
  try {
    if (measure.kind === "body") {
      if (measure.bodies.length === 0) note = "Select a body";
      else if (measure.bodies.length > 1 || measure.bodies.some((key) => componentBodyOfKey(key))) {
        const asked = bodiesToMeasure(measure.bodies);
        const found = await engine.measureBody(doc, asked);
        const assumed = (found.each ?? []).filter((each) => each.densitySource === "default").length;
        // Bodies of components are measured again by the engine as their parts change and they move.
        const expression = (key: "/volume" | "/area" | "/mass") => ({ measure: "bodies" in asked ? measured("none", bodyTerms(measure.bodies, key)) : { unit: "none" as const, terms: [{ what: "body" as const, params: asked, key }] } });
        const centre = found.centerOfMass ?? found.centroid;
        results.push(
          { label: "Bodies", value: String(measure.bodies.length) },
          { label: "Volume", value: formatLength(found.volume, partUnits(), 3), ...expression("/volume") },
          { label: "Surface Area", value: formatLength(found.area, partUnits(), 2), ...expression("/area") },
          { label: "Mass", value: `${mm(found.mass, 6)} kg`, ...expression("/mass") },
          ...(assumed === 0 ? [] : [{ label: "Default Density", value: `${assumed} of ${measure.bodies.length} bodies` }]),
          ...centroidRows(centre),
          { label: "Principal Moments of Inertia", value: found.principalMoments.map((value) => formatLength(value, partUnits(), 2).split(" ")[0]).join(", ") + ` kg·${partUnits() === "in" ? "in" : "mm"}²` },
          ...found.principalAxes.map((axis, k) => ({ label: `Principal Axis ${k + 1}`, value: axis.map((value) => mm(value)).join(", ") })),
          { label: "Radii of Gyration", value: lengths(found.radiiOfGyration) },
        );
        at = centre;
        points.push(...centre);
      } else {
        const body = measure.bodies[0]!;
        const found = await engine.measureBody(doc, { body });
        material = found.material ? `${found.material}${found.materialSource === "part" ? " (part default)" : ""}` : "";
        const open = found.kind === "facet" && !found.closed;
        results.push(
          { label: "Volume", value: open ? "None: the mesh is not closed" : `${formatLength(found.volume, partUnits(), 3)}`, ...(open ? {} : { measure: measured("none", bodyTerms([body], "/volume")) }) },
          { label: "Surface Area", value: `${formatLength(found.area, partUnits(), 2)}`, measure: measured("none", bodyTerms([body], "/area")) },
          ...(found.box ? [{ label: "Bounding Box", value: `${lengths(found.box[0])} to ${lengths(found.box[1])}` }] : []),
          { label: "Mass", value: `${mm(found.mass, 6)} kg`, ...(open ? {} : { measure: measured("none", bodyTerms([body], "/mass")) }) },
          ...centroidRows(found.centroid, open ? undefined : measuredPoint(bodyTerms([body], "/centroid"))),
          { label: "Principal Moments of Inertia", value: found.principalMoments.map((value) => formatLength(value, partUnits(), 2).split(" ")[0]).join(", ") + ` kg·${partUnits() === "in" ? "in" : "mm"}²` },
          ...found.principalAxes.map((axis, k) => ({ label: `Principal Axis ${k + 1}`, value: axis.map((value) => mm(value)).join(", ") })),
          { label: "Radii of Gyration", value: lengths(found.radiiOfGyration) },
          { label: "Body Type", value: found.kind === "facet" ? `Facet: ${found.triangles ?? 0} triangles, ${found.closed ? "closed" : "not closed: no volume"}` : found.kind === "sheet" ? "Sheet: no volume, the area is measured" : "Solid" },
          { label: "Material", value: material || "None" },
          { label: "Density", value: `${mm(found.density * 1e9, 2)} kg/m³${DENSITY_SOURCES[found.densitySource] ?? ""}` },
        );
        at = found.centroid;
        points.push(...found.centroid);
      }
    } else if (measure.objects.length === 0) note = "Select one object or point for its own measures, or two for what lies between them";
    else {
      const frame = store.get().document?.wcs ?? null;
      const shown = (kind: MeasureFilter | null) => kind === null || measure.filters[kind];
      const add: AddResult = (kind, label, value, spec) => {
        if (shown(kind)) results.push({ label, value, ...(spec ? { measure: spec } : {}) });
      };
      const refsOf = (each: MeasureItem): AnyMeasureRef[] => {
        if (isMeasuredPoint(each)) return [{ type: "point", at: each.at }];
        if (isMeasuredAxis(each)) return [{ type: "axis", of: ref(each.of) }];
        if (isMeasuredBody(each)) {
          const range = bodyRange(each.name);
          return range ? Array.from({ length: range.faceCount }, (_, k) => ({ type: "face", id: range.firstFace + k }) as AnyMeasureRef) : [];
        }
        if (isMeasuredSet(each)) return each.members.flatMap(refsOf);
        return [ref(each)];
      };
      const along = measureAlong(measure, frame) ?? undefined;
      if (measure.along === "twoPoints") for (const each of measure.alongPoints ?? []) points.push(...each);
      for (const each of measure.objects) if (isMeasuredAxis(each) && each.span) lines.push(...each.span[0], ...each.span[1]);
      const pairs = measuredPairs(measure.objects.length, measure.method);
      const notes: string[] = [];
      if (pairs.length === 0) {
        const own = await ownMeasures(doc, measure.objects[0]!, add);
        at = own.at;
        points.push(...own.points);
        lines.push(...own.lines);
      }
      for (const [i, j] of pairs) {
        const first = measure.objects[i]!;
        const second = measure.objects[j]!;
        const prefix = pairs.length > 1 ? `${i + 1}-${j + 1} ` : "";
        if (isMeasuredPoint(first) && isMeasuredPoint(second) && !along) {
          const found = pointMeasures(first.at, second.at, partUnits(), frame);
          for (const result of found.results) add("distance", prefix + result.label, result.value);
          lines.push(...found.lines);
          points.push(...found.points);
          at ??= found.at;
          continue;
        }
        const [a, b] = [refsOf(first), refsOf(second)];
        if (a.length === 0 || b.length === 0) continue;
        const sides = { a: a.length === 1 ? a[0]! : a, b: b.length === 1 ? b[0]! : b };
        const options = { underlying: measure.underlying, ...(along ? { along } : {}) };
        const between = await attemptMeasure(() => engine.measureBetween(doc, sides.a, sides.b, options));
        if (!between) continue;
        const { minimum } = between;
        const of = (unit: ExpressionUnit, key: string) => measured(unit, [{ what: "between", params: { ...sides, ...options }, key }]);
        add("distance", `${prefix}Minimum Distance`, formatLength(minimum.distance, partUnits()), of("length", "/minimum/distance"));
        add("distance", `${prefix}Delta X, Y, Z`, lengths(inFrame(minimum.pointB.map((value, axis) => value - minimum.pointA[axis]!) as Vec3, frame)));
        if (between.maximum) add("distance", `${prefix}Maximum Distance`, formatLength(between.maximum.distance, partUnits()), of("length", "/maximum/distance"));
        if (between.projected) add("distance", `${prefix}Projected Distance`, formatLength(between.projected.distance, partUnits()), of("length", "/projected/distance"));
        if (between.projected && pairs.length === 1) add("distance", "Projection Vector", inFrame(between.projected.direction, frame).map((value) => mm(value)).join(", "));
        if (between.centre) add("distance", `${prefix}Center Distance`, formatLength(between.centre.distance, partUnits()), of("length", "/centre/distance"));
        if (between.angle) {
          add("angle", `${prefix}Angle`, `${mm(between.angle.inner)} deg`, of("angle", "/angle/inner"));
          if (between.angle.outer !== undefined) add("angle", `${prefix}Outer Angle`, `${mm(between.angle.outer)} deg`, of("angle", "/angle/outer"));
        }
        for (const missing of between.notes ?? []) notes.push(`${prefix}${missing}`);
        if (shown("distance")) {
          lines.push(...minimum.pointA, ...minimum.pointB);
          points.push(...minimum.pointA, ...minimum.pointB);
          const projected = between.projected;
          if (projected && projected.distance > 1e-9) {
            // The leader of a projected distance: along the vector from the first side, then square to it to the second.
            const foot = projected.pointA.map((value, axis) => value + projected.direction[axis]! * projected.distance * Math.sign(dot3(sub3(projected.pointB, projected.pointA), projected.direction))) as Vec3;
            lines.push(...projected.pointA, ...foot, ...foot, ...projected.pointB);
            points.push(...projected.pointA, ...projected.pointB);
          }
          if (projected && pairs.length === 1) lines.push(...vectorArrow(projected.pointA, projected.direction, Math.max(projected.distance, 10)));
        }
        if (!at) leader = { what: "between", params: { ...sides, ...options }, a: "/minimum/pointA", b: "/minimum/pointB" };
        at ??= minimum.pointA.map((value, axis) => (value + minimum.pointB[axis]!) / 2) as Vec3;
      }
      note = notes.join(". ");
      if (results.length === 0) note = Object.values(measure.filters).some((on) => !on) ? "Nothing to show: the Results Filter hides what applies here" : "Nothing can be measured on this selection";
    }
  } catch (failure) {
    error = message(failure);
  }
  const latest = store.get().measure;
  if (!latest || request !== measureRequest) return;
  // The leader moves the label to the middle of its line: kept only when that line is the first drawn.
  const leads = leader !== undefined && lines.length >= 6 && at !== null && [0, 1, 2].every((k) => Math.abs((lines[k]! + lines[k + 3]!) / 2 - at![k]!) < 1e-9);
  store.set({ measure: { ...latest, results, at, note, error, material, pending: false, drawn: { lines: [...lines], ...(leads ? { leader } : {}) } } });
  viewport?.setAnnotation(lines.length + points.length > 0 ? { lines: new Float32Array(lines), points: new Float32Array(points) } : null);
  noteLoadStates(doc);
}

/** A measure builds the lightweight parts it reads, without changing them: the Load State column is read again. */
function noteLoadStates(doc: number): void {
  const before = store.get().assembly?.parts ?? [];
  if (!before.some((part) => part.loadState === "lightweight")) return;
  void engine.assemblyState(doc).then(
    (state) => {
      if (store.get().doc !== doc || !state.parts.some((part) => part.loadState !== before.find((each) => each.doc === part.doc)?.loadState)) return;
      return loadAssembly(doc, state);
    },
    () => {},
  );
}

/** Where a point of the model appears in the graphics window, for what is written beside it. */
/** Where a point of the model is on screen: in the Work View, or in `scene`, another view of the layout. */
export const projectPoint = (at: Vec3, scene: ViewportScene | null = viewport): Vec2 | null => scene?.project(at) ?? null;

/** A persistent name in words: what made the object and which part of it. */
function readableName(name: string): string {
  return name
    .replace(/[a-z]+:(\d+)([:#][^|()[\];]*)?/gi, (_, id: string, rest: string | undefined) => `${feature(Number(id)) ? featureLabel(Number(id)) : `feature ${id}`}${rest ? ` ${rest.slice(1).replace(/:/g, " ")}` : ""}`)
    .replace(/^edge\((.*)\)(\[.*)?$/, "between $1")
    .replace(/^vertex\((.*)\)$/, "where $1 meet")
    .replace(/\|/g, " and ");
}

/** Information (Ctrl+I): what the object is, which feature owns it, and its persistent name in words. */
export function showInformation(target: Target | undefined = store.get().selection.at(-1)): void {
  const { names, document } = store.get();
  if (!target) return store.set({ status: "Select an object first, then Information" });
  const lines: string[] = [];
  let title = describeTarget(target);
  if (target.kind === "feature") {
    const found = feature(target.id);
    if (!found) return;
    title = featureLabel(found);
    lines.push(`Type: ${FEATURE_LABELS[found.type]}`, `Timestamp: ${features().indexOf(found) + 1}`, `Status: ${found.suppressed ? "Suppressed" : found.inactive ? "Inactive (after the current feature)" : found.error ? `Failed: ${friendly(found.error)}` : "Up to date"}`);
    // The engine does not say which parameters are lengths: in a part in inches they are said in millimetres.
    if (partUnits() === "in" && Object.keys(found.info.values ?? {}).length > 0) lines.push("Parameters in millimeters and degrees:");
    for (const [key, value] of Object.entries(found.info.values ?? {})) lines.push(`${parameterLabel(key)}: ${mm(value)}`);
    lines.push(`Parents: ${found.dependsOn.map((id) => featureLabel(id)).join(", ") || "none"}`);
    lines.push(`Children: ${features().filter((other) => other.dependsOn.includes(found.id)).map((other) => featureLabel(other)).join(", ") || "none"}`);
    const frame = (found.info as { frame?: Frame }).frame;
    const list = (values: Vec3) => values.map((value) => mm(value, 3)).join(", ");
    if (frame) lines.push(`Origin: ${lengths(frame.origin, 3)}`, `X axis: ${list(frame.x)}`, `Normal: ${list(frame.normal)}`);
    for (const body of found.info.bodies ?? []) lines.push(`Creates: ${bodyLabel(body)}`);
    if (found.info.target ?? found.info.body) lines.push(`Works on: ${bodyLabel((found.info.target ?? found.info.body)!)}`);
  } else if (target.kind === "body") {
    const body = document?.bodies[target.id - 1];
    if (!body) return;
    lines.push("Type: Solid Body", `Created by: ${featureLabel(body.feature)}`, `Volume: ${formatLength(body.stats.volume, partUnits(), 3)}`, `Surface Area: ${formatLength(body.stats.area, partUnits(), 2)}`, `Faces: ${body.stats.faces}`, `Edges: ${body.stats.edges}`, `Vertices: ${body.stats.vertices}`, `Valid: ${body.stats.valid ? "yes" : "no"}`);
  } else if (target.kind === "face" || target.kind === "edge" || target.kind === "vertex") {
    const name = (target.kind === "face" ? names?.faces : target.kind === "edge" ? names?.edges : names?.vertices)?.[target.id - 1] ?? "";
    const owner = ownerOf3d(target);
    const body = bodyOfEntity(context(), target.kind, target.id);
    lines.push(`Type: ${target.kind === "face" ? "Face" : target.kind === "edge" ? "Edge" : "Vertex"}`, `Owning feature: ${owner !== null && feature(owner) ? featureLabel(owner) : "none"}`);
    if (body !== undefined) lines.push(`Body: ${bodyLabel(body)}`);
    lines.push(`Identified as: ${readableName(name)}`, `Persistent name: ${name}`);
  } else lines.push(`Type: ${target.kind === "datum" ? "Datum Plane" : target.kind === "axis" ? "Datum Axis" : "Sketch"}`);
  store.set({ information: { title, lines }, panel: "information" });
}

/** The parameter a key of `info.values` names, in words where it has them. */
export function parameterLabel(key: string): string {
  const words: Record<string, string> = { start: "Start Limit", end: "End Limit", "draft.angle": "Draft Angle", "offset.start": "Offset Start", "offset.end": "Offset End", dx: "Length (XC)", dy: "Width (YC)", dz: "Height (ZC)", cboreDiameter: "C-Bore Diameter", cboreDepth: "C-Bore Depth", csinkDiameter: "C-Sink Diameter", csinkAngle: "C-Sink Angle" };
  if (words[key]) return words[key];
  const set = /^sets\.(\d+)\.radius$/.exec(key);
  if (set) return `Radius ${Number(set[1]) + 1}`;
  const constraint = /^constraint\.(\d+)$/.exec(key);
  if (constraint) return `Dimension ${constraint[1]}`;
  return key
    .replace(/\.(\d+)$/, (_, index: string) => ` ${"XYZ"[Number(index)] ?? index}`)
    .replace(/\./g, " ")
    .replace(/([a-z])([A-Z0-9])/g, "$1 $2")
    .replace(/^./, (first) => first.toUpperCase());
}

export function toggleSuppressed(id: number): Promise<void> {
  const target = feature(id);
  return target ? suppressFeatures([id], !target.suppressed) : Promise.resolve();
}

/** The features failing now, those suppressed or rolled back aside. */
const failingCount = (): number => features().filter((each) => each.error !== "" && !each.suppressed && !each.inactive).length;

/** A status line after an update, saying how many features it left failing. */
function afterUpdate(text: string): string {
  const failing = failingCount();
  return failing === 0 ? text : `${text}, ${failing} feature${failing === 1 ? "" : "s"} failed`;
}

/**
 * Suppress takes with the features given every feature that depends on them; Unsuppress brings back
 * the suppressed features they depend on and the suppressed features that depend on them. One step
 * of undo either way: a child left active under a suppressed parent could only fail.
 */
async function suppressFeatures(ids: readonly number[], suppressed: boolean): Promise<void> {
  if (editor || store.get().busy || refusedWhileConsulting() || ids.length === 0) return;
  return run(async () => {
    const { doc } = store.get();
    if (doc === null) return;
    // An open dialog holds entities of the solid as it is now: it does not survive the change.
    await cancelCommand();
    const taken = new Set(ids);
    for (const id of ids) for (const dependent of await engine.featureDependents(doc, id)) taken.add(dependent);
    if (!suppressed) {
      for (const candidate of features()) {
        if (candidate.suppressed && !taken.has(candidate.id) && (await engine.featureDependents(doc, candidate.id)).some((dependent) => ids.includes(dependent))) taken.add(candidate.id);
      }
    }
    // Children first when suppressing, parents first when unsuppressing: no step meets a child without its parent.
    const changing = features().filter((candidate) => taken.has(candidate.id) && !!candidate.suppressed !== suppressed).map((candidate) => candidate.id);
    if (suppressed) changing.reverse();
    if (changing.length === 0) return;
    const mark = await engine.steps(doc);
    try {
      for (const id of changing) await engine.suppressFeature(doc, id, suppressed);
      if (changing.length > 1) await engine.joinSteps(doc, mark);
    } catch (error) {
      await engine.revert(doc, mark);
      throw error;
    }
    await refresh();
    const named = ids.filter((id) => changing.includes(id)).map((id) => featureLabel(id)).join(", ");
    const others = changing.filter((id) => !ids.includes(id)).length;
    const what = named === "" ? `${others} feature${others === 1 ? "" : "s"}` : others === 0 ? named : `${named} and ${others} related feature${others === 1 ? "" : "s"}`;
    store.set({ status: afterUpdate(`${what} ${suppressed ? "suppressed" : "unsuppressed"}`) });
  });
}

/** One instance of a pattern suppressed or restored from the navigator, as its instance point does in the dialog. */
export function suppressPatternInstance(id: number, index: [number, number], suppress: boolean): Promise<void> {
  if (editor || store.get().busy || refusedWhileConsulting()) return Promise.resolve();
  return run(async () => {
    const { doc } = store.get();
    const target = feature(id);
    if (doc === null || !target) return;
    await cancelCommand();
    const params = target.params as ExtendedFeatureParams["pattern"];
    const kept = (params.suppressed ?? []).filter(([i, j]) => i !== index[0] || j !== index[1]);
    const suppressed = suppress ? [...kept, index] : kept;
    const next: Record<string, unknown> = { ...params, suppressed };
    if (suppressed.length === 0) delete next.suppressed;
    await engine.updateFeature(doc, id, next as ExtendedFeatureParams["pattern"]);
    await refresh();
    store.set({ status: suppress ? `${featureLabel(id)}: instance (${index[0]}, ${index[1]}) suppressed` : `${featureLabel(id)}: instance (${index[0]}, ${index[1]}) unsuppressed` });
  });
}

/** Break Link: the linked geometry stays as it is and no longer follows its source. */
export function breakLink(id: number): Promise<void> {
  if (editor || store.get().busy) return Promise.resolve();
  return run(async () => {
    const { doc } = store.get();
    if (doc === null || !feature(id)) return;
    await cancelCommand();
    await engine.updateFeature(doc, id, { associative: false } as unknown as ExtendedFeatureParams[ExtendedFeatureType]);
    await refresh();
    store.set({ status: `${featureLabel(id)}: link broken, it no longer follows its source` });
  });
}

/** A component of the Assembly Navigator taken by the active step of a feature command, when it takes whole components. */
export function takeComponentForCommand(path: readonly number[], toggle = false): boolean {
  const state = featureCommand();
  const row = activeStep(state);
  if (!state || !row?.accepts.includes("componentBody")) return false;
  const hasBodies = componentBodyFaces(path).length > 0;
  const refusal = defOf(state)?.assemblyLevel ? (workPart() ? "cannot be taken: make the assembly the work part again" : hasBodies ? null : "has no bodies of its own: select a component under it") : wholeComponentRefusal(path, workPart(), store.get().assembly?.occurrences ?? [], hasBodies);
  if (refusal) {
    store.set({ status: `${componentPathLabel(path)} ${refusal}` });
    return true;
  }
  const pick = wholeComponent(path, componentPathLabel(path));
  addPicks(row.id, [pick], toggle && (state.picks[row.id] ?? []).some((held) => samePicked(held, pick)));
  return true;
}

export function renameFeature(id: number, name: string): Promise<void> {
  store.set({ renaming: null });
  if (refusedWhileConsulting()) return Promise.resolve();
  const target = feature(id);
  const trimmed = name.trim();
  if (!target || trimmed === givenName(target)) return Promise.resolve();
  return run(async () => {
    const { doc } = store.get();
    if (doc === null) return;
    await engine.renameFeature(doc, id, trimmed);
    await refresh();
  });
}

export const startRenaming = (id: number) => store.set({ renaming: id });

/** The groups of features of the part. */
export const featureGroups = () => store.get().document?.groups ?? [];

/** The group that holds a feature, or a group, directly. */
export const groupHolding = (member: { feature: number } | { group: number }): FeatureGroup | undefined =>
  featureGroups().find((group) => ("feature" in member ? group.features.includes(member.feature) : (group.groups ?? []).includes(member.group)));

/**
 * Feature Group: the selected features, and groups, under one node of the Part Navigator. When all of
 * them are in one group, the new group is made inside it; otherwise it takes those in no group.
 */
export function groupFeatures(ids: number[], groups: number[] = []): Promise<void> {
  const { doc } = store.get();
  const holders = new Set([...ids.map((id) => groupHolding({ feature: id })?.id ?? 0), ...groups.map((id) => groupHolding({ group: id })?.id ?? 0)]);
  const parent = holders.size === 1 ? [...holders][0] : 0;
  const free = parent !== 0 ? ids : ids.filter((id) => !groupHolding({ feature: id }));
  const freeGroups = parent !== 0 ? groups : groups.filter((id) => !groupHolding({ group: id }));
  if (doc === null || free.length + freeGroups.length === 0) return Promise.resolve(store.set({ status: "The features selected are already in a group" }));
  const used = new Set(featureGroups().map((group) => group.name));
  let n = featureGroups().length + 1;
  while (used.has(`Feature Group ${n}`)) n++;
  return run(async () => {
    await engine.addGroup(doc, `Feature Group ${n}`, free, { ...(freeGroups.length > 0 ? { groups: freeGroups } : {}), ...(parent !== 0 ? { parent } : {}) });
    await refresh();
    store.set({ status: `Feature Group ${n} created` });
  });
}

export function renameGroup(id: number, name: string): Promise<void> {
  store.set({ renamingGroup: null });
  const { doc } = store.get();
  const group = featureGroups().find((candidate) => candidate.id === id);
  if (doc === null || !group || name.trim() === "" || name.trim() === group.name) return Promise.resolve();
  return run(async () => {
    await engine.updateGroup(doc, id, { name: name.trim() });
    await refresh();
  });
}

export function ungroup(id: number): Promise<void> {
  const { doc } = store.get();
  if (doc === null) return Promise.resolve();
  return run(async () => {
    await engine.removeGroup(doc, id);
    await refresh();
  });
}

/** The features a group holds, at any depth, in history order. */
function groupMembers(id: number, seen = new Set<number>()): number[] {
  const group = featureGroups().find((candidate) => candidate.id === id);
  if (!group || seen.has(id)) return [];
  seen.add(id);
  const held = new Set([...group.features, ...(group.groups ?? []).flatMap((inner) => groupMembers(inner, seen))]);
  return features().filter((candidate) => held.has(candidate.id)).map((candidate) => candidate.id);
}

/** The menu of a group acts on its features as the menu of a feature does on a selection of them. */
export function groupMenu(id: number, x: number, y: number): void {
  const members = groupMembers(id);
  const allSuppressed = members.length > 0 && members.every((each) => feature(each)?.suppressed);
  const hideable = members.filter((each) => featureHiddenNow(each) !== null);
  const allHidden = hideable.length > 0 && hideable.every((each) => featureHiddenNow(each));
  const current = store.get().document?.current ?? 0;
  const last = features().at(-1)?.id;
  const lastMember = members.at(-1) ?? 0;
  store.set({
    menu: {
      x,
      y,
      items: [
        ...(members.length > 0
          ? [
              { label: allSuppressed ? "Unsuppress" : "Suppress", action: () => void suppressFeatures(members, !allSuppressed) },
              ...(hideable.length > 0 ? [{ label: allHidden ? "Show" : "Hide", action: () => { for (const each of hideable) if (featureHiddenNow(each) === allHidden) setFeatureHidden(each, !allHidden); } }] : []),
              { label: "Make Current Feature", disabled: (current === 0 ? last : current) === lastMember, action: () => void makeCurrent(lastMember) },
              separator,
            ]
          : []),
        { label: "Rename", action: () => store.set({ renamingGroup: id }) },
        { label: "Feature Group", action: () => void groupFeatures([], [id]) },
        { label: "Ungroup", action: () => void ungroup(id) },
        ...(members.length > 0 ? [{ label: "Delete", action: () => requestDelete(members) }] : []),
      ],
    },
  });
}

/** Whether a feature's object is hidden; null when it has nothing that can be hidden on its own. */
function featureHidden(found: Feature): boolean | null {
  const { bodyDisplay } = store.get();
  if (found.type === "sketch") return !sketchShown(found);
  if (isWireType(typeOf(found)) || typeOf(found) === "rasterImage") return storedVisibility()[found.id] === false;
  const bodies = (store.get().names?.bodies ?? []).filter((body) => body.feature === found.id);
  return bodies.length > 0 ? bodies.every((body) => bodyDisplay[body.name]?.hidden) : null;
}

const featureHiddenNow = (id: number): boolean | null => {
  const found = feature(id);
  return found ? featureHidden(found) : null;
};

function setFeatureHidden(id: number, hidden: boolean): void {
  const found = feature(id);
  if (!found) return;
  if (found.type === "sketch") return setSketchVisible(id, !hidden);
  if (isWireType(typeOf(found)) || typeOf(found) === "rasterImage") return setDatumHidden(`f${id}`, hidden);
  for (const body of store.get().names?.bodies ?? []) if (body.feature === id) setBodyDisplay(body.name, { hidden });
}

function setDatumHidden(key: string, hidden: boolean): void {
  const stored = storedPartOf(key);
  if (stored) return setStoredPartHidden(stored.feature, stored.part, hidden);
  const id = /^f(\d+)$/.exec(key);
  if (id) setFeaturesVisible({ [Number(id[1])]: hidden ? false : null });
}

/** Hides or shows one axis or plane of a coordinate system: the part keeps it, saved with the file and undone like any change. */
function setStoredPartHidden(feature: number, part: string, hidden: boolean): void {
  const { doc, document } = store.get();
  if (doc === null) return;
  const kept = (document?.csysDisplay?.[String(feature)]?.hidden ?? []).filter((each) => each !== part);
  const list = hidden ? [...kept, part] : kept;
  void run(async () => {
    await engine.setCsysDisplay(doc, feature, { hidden: list.length > 0 ? list : null });
    const selection = store.get().selection;
    await refresh();
    store.set({ selection });
    syncDatums();
    syncHighlights();
  });
}

/** Hide and Show of one datum plane of the datum coordinate system, from the Part Navigator. */
export function toggleDatumPlane(name: string): void {
  const work = workAbsoluteHidden();
  if (work) return setWorkAbsoluteHidden(name, !work.includes(name));
  setDatumHidden(name, !hiddenObjects().includes(name));
}

/** Hide and Show of one axis ("X", "Y" or "Z") of the datum coordinate system, from the Part Navigator. */
export function toggleDatumAxis(letter: AxisName): void {
  const key = `axis:${letter}`;
  const work = workAbsoluteHidden();
  if (work) return setWorkAbsoluteHidden(key, !work.includes(key));
  setDatumHidden(key, !hiddenObjects().includes(key));
}

export { workAbsoluteHidden };

/** The key of a single axis or plane of a datum coordinate system picked: of the work part's, of the absolute one or of a feature's. */
function systemPartKey(target: Target): { work: boolean; key: string } | null {
  if (target.kind !== "axis" && target.kind !== "datum") return null;
  const pick = target as Pick;
  const own = ownAbsoluteOf(pick);
  if (own && (own.kind === "datumAxis" || own.kind === "datumPlane")) return { work: true, key: own.kind === "datumAxis" ? `axis:${own.name}` : own.name };
  if (target.id <= 3) return { work: false, key: target.kind === "axis" ? `axis:${AXIS_NAMES[target.id - 1]}` : DATUM_NAMES[target.id - 1]! };
  const object = absolutePieceOf(datumTable.get(target.id));
  if (object?.kind === "datumPlane" || object?.kind === "datumAxis") return { work: false, key: object.kind === "datumAxis" ? `axis:${object.name}` : object.name };
  if (object?.kind !== "datumFeature") return null;
  const part = object.axis ?? object.plane;
  return part ? { work: false, key: `f${object.id}:${part}` } : null;
}

/** A plane of the work part's absolute system, drawn where the component is: "XY", "XZ" or "YZ". */
function ownAbsolutePlane(target: Target): string | null {
  if (target.kind !== "datum") return null;
  const own = ownAbsoluteOf(target as Pick);
  return own?.kind === "datumPlane" ? own.name : null;
}

/** Edit Object Display, and Hide: how a body is shown. */
/** How a body is shown, from the attributes the document holds for it: colours there are 0 to 1, here 0 to 255. */
export function displayFromDocument(document: ReturnType<typeof store.get>["document"]): Record<string, BodyDisplay> {
  return Object.fromEntries(
    (document?.bodies ?? []).map((body): [string, BodyDisplay] => {
      const attributes = body.attributes ?? {};
      return [body.name, { hidden: attributes.visible === false, ...(attributes.color ? { colour: attributes.color.map((value) => Math.round(value * 255)) as [number, number, number] } : {}), ...(attributes.translucency ? { translucency: attributes.translucency } : {}), ...(body.kind === "sheet" ? { sheet: true } : {}), ...(attributes.layer !== undefined ? { layer: attributes.layer } : {}), ...(body.visual ? { visual: body.visual } : {}) }];
    }),
  );
}

/** The line style of a body's edges, and of those with one of their own, by edge id. */
function edgeLooks(name: string): { edges?: LineStyle; edgeStyles?: ReadonlyMap<number, LineStyle> } {
  const attributes = store.get().document?.bodies.find((body) => body.name === name)?.attributes;
  if (!attributes) return {};
  const own = attributes.edgeDisplay ?? {};
  const styles = new Map<number, LineStyle>();
  if (Object.keys(own).length > 0)
    (store.get().names?.edges ?? []).forEach((edge, index) => {
      const settings = own[edge];
      if (settings) styles.set(index + 1, shownFrom({ font: attributes.font, width: attributes.width, ...settings }));
    });
  const whole = shownFrom({ font: attributes.font, width: attributes.width });
  return { ...(Object.keys(whole).length > 0 ? { edges: whole } : {}), ...(styles.size > 0 ? { edgeStyles: styles } : {}) };
}

/** An object Edit Object Display works on, with how it is shown now. */
export interface DisplayTarget {
  object: DisplayObject | { component: number; path: number[] } | { componentFace: string; path: number[] };
  label: string;
  shown: ShownDisplay;
  /** Listed and left as it is: why the dialog does not change it. */
  refused?: "geometry";
}

/** The objects of Edit Object Display in what is selected: bodies, faces, edges, sketches, datums, curves, points, components. */
export function displayTargets(selection: readonly Target[] = store.get().selection): DisplayTarget[] {
  const { document, names, assembly } = store.get();
  const out = new Map<string, DisplayTarget>();
  const ofBody = (name: string) => {
    const body = document?.bodies.find((each) => each.name === name);
    const attributes = body?.attributes ?? {};
    out.set(`b${name}`, { object: { body: name }, label: bodyLabel(name), shown: shownFrom(attributes, body?.layer ?? attributes.layer) });
  };
  const ofFeature = (id: number) => {
    if (id === ABSOLUTE_CSYS) {
      if (document?.absoluteCsys !== false) out.set("f0", { object: { feature: id }, label: featureLabel(id), shown: shownFrom(document?.objectDisplay?.[id]) });
      return;
    }
    const found = feature(id);
    if (!found) return;
    if (found.type === "sketch" || isWireType(typeOf(found))) out.set(`f${id}`, { object: { feature: id }, label: featureLabel(id), shown: shownFrom(document?.objectDisplay?.[id], found.layer) });
    else for (const body of (names?.bodies ?? []).filter((each) => each.feature === id || found.info.target === each.name || found.info.body === each.name)) ofBody(body.name);
  };
  const ofEntity = (kind: "face" | "edge", id: number) => {
    const occurrence = assembly ? occurrenceOf(assembly.occurrences, kind, id) : null;
    if (occurrence) {
      const found = componentAt(assembly?.components ?? [], occurrence.path);
      const title = found ? found.name || found.partName : `Component ${occurrence.path.join("/")}`;
      // A face of a component takes a colour of that occurrence, kept in the displayed assembly; its edges are lines of its part.
      const face = kind === "face" ? partEntityNames(occurrence.doc)?.faces[id - occurrence.faceBase - 1] : undefined;
      if (face) out.set(`cf${occurrence.path.join("/")}:${face}`, { object: { componentFace: face, path: [...occurrence.path] }, label: `Face of ${title}`, shown: shownFrom(occurrenceFaceDisplay(assembly?.components ?? [], occurrence.path)[face]) });
      else out.set(`g${occurrence.path.join("/")}`, { object: { component: occurrence.path[0]!, path: [...occurrence.path] }, label: `${title}: its edges are set in its part`, shown: {}, refused: "geometry" });
      return;
    }
    const name = (kind === "face" ? names?.faces : names?.edges)?.[id - 1];
    const body = bodyOfEntity(context(), kind, id);
    if (!name || !body) return;
    const attributes = document?.bodies.find((each) => each.name === body)?.attributes ?? {};
    const own = (kind === "face" ? attributes.faceDisplay : attributes.edgeDisplay)?.[name];
    out.set(`${kind}${name}`, { object: kind === "face" ? { face: name } : { edge: name }, label: `${kind === "face" ? "Face" : "Edge"} of ${bodyLabel(body)}`, shown: shownFrom(own) });
  };
  for (const target of selection) {
    if (target.kind === "body") ofBody(bodyAt(target.id) ?? "");
    else if (target.kind === "feature") ofFeature(target.id);
    else if (target.kind === "face") ofEntity("face", target.id);
    else if (target.kind === "edge" && target.id < WIRE_EDGE) ofEntity("edge", target.id);
    else if (target.kind === "component") {
      const found = componentAt(assembly?.components ?? [], target.path);
      if (!found) continue;
      // At any depth the displayed assembly keeps the override of that very occurrence, its subassembly and part untouched.
      const own = target.path.length > 1 ? (found.occurrenceDisplay ?? {}) : found;
      out.set(`c${target.path.join("/")}`, { object: { component: found.id, path: [...target.path] }, label: found.name || found.partName, shown: shownFrom({ color: own.color, translucency: own.translucency, font: own.font, width: own.width }) });
    } else {
      // An axis or a plane of a coordinate system is an object of its own.
      const picked = (target.kind === "datum" || target.kind === "axis") && target.id >= FIRST_DATUM_OBJECT ? datumTable.get(target.id) : undefined;
      const part = picked?.kind === "datumFeature" ? (picked.plane ?? picked.axis) : undefined;
      const label = csysPieceLabel(picked);
      if (picked?.kind === "datumFeature" && part && label) {
        out.set(`f${picked.id}:${part}`, { object: { feature: picked.id, part }, label, shown: shownFrom(document?.objectDisplay?.[picked.id]?.parts?.[part]) });
        continue;
      }
      const owner = ownerOf3d(target);
      if (owner !== null) ofFeature(owner);
    }
  }
  out.delete("b");
  return [...out.values()];
}

/**
 * Edit Object Display: one step of undo for the part's objects, one for the components, whose display override
 * in the assembly it is. `release` lets the selection go, so that the objects show their new display rather
 * than the highlight; otherwise what is selected still designates the same objects.
 */
export function setObjectsDisplay(targets: readonly DisplayTarget[], change: DisplayChange, release = false): Promise<void> {
  const { doc } = store.get();
  const taken = targets.filter((target) => !target.refused);
  if (doc === null || taken.length === 0 || Object.keys(change).length === 0) return Promise.resolve();
  const objects = taken.flatMap((target) => ("component" in target.object || "componentFace" in target.object ? [] : [target.object]));
  const paths = taken.flatMap((target) => ("component" in target.object ? [target.object.path] : []));
  const faces = new Map<string, { path: number[]; faces: string[] }>();
  for (const target of taken) {
    if (!("componentFace" in target.object)) continue;
    const key = target.object.path.join("/");
    const held = faces.get(key) ?? faces.set(key, { path: target.object.path, faces: [] }).get(key)!;
    held.faces.push(target.object.componentFace);
  }
  // Let go at once, not after the engine answers: an object selected meanwhile must not be released with them.
  if (release) {
    store.set({ selection: [], shortcutAt: null });
    syncHighlights();
  }
  return run(async () => {
    if (objects.length > 0) await engine.setObjectDisplay(doc, objects, change);
    const override: DisplayChange = {};
    for (const key of ["color", "translucency", "font", "width"] as const) if (key in change) Object.assign(override, { [key]: change[key] ?? null });
    const shaded: DisplayChange = {};
    for (const key of ["color", "translucency"] as const) if (key in change) Object.assign(shaded, { [key]: change[key] ?? null });
    const entries = [...paths.map((path) => ({ path, ...override })), ...(Object.keys(shaded).length > 0 ? [...faces.values()].map((each) => ({ ...each, ...shaded })) : [])];
    if (entries.length > 0 && Object.keys(override).length > 0) await engine.setOccurrencesDisplay(doc, entries);
    const selection = store.get().selection;
    displayPreview = null;
    await refresh();
    if (!release) store.set({ selection });
    syncHighlights();
  });
}

/** Inherit: the objects `held` take every display setting of `source`, and are selected again. */
export async function inheritDisplay(held: Target[], source: Target): Promise<void> {
  const from = displayTargets([source]).find((target) => !target.refused);
  replaceSelection(held);
  if (!from) return store.set({ status: "Nothing to inherit from: select a body, a face, an edge, a sketch, a datum, a curve or a point" });
  await setObjectsDisplay(displayTargets(held), inheritedChange(from.shown));
  store.set({ status: `Display inherited from ${from.label}` });
}

/** The Layer of Edit Object Display: bodies keep it as an attribute, features move to it. */
export function setObjectsLayer(targets: readonly DisplayTarget[], layer: number): Promise<void> {
  const { doc } = store.get();
  const bodies = targets.flatMap((target) => ("body" in target.object ? [target.object.body] : []));
  const features = targets.flatMap((target) => ("feature" in target.object ? [target.object.feature] : []));
  if (doc === null || bodies.length + features.length === 0) return Promise.resolve();
  return run(async () => {
    await engine.moveToLayer(doc, layer, { bodies, features });
    const selection = store.get().selection;
    await refresh();
    store.set({ selection });
    syncHighlights();
  });
}

/** Changes how bodies are shown: kept in the document as their attributes, saved with the part and undone like any change. */
export function setBodiesDisplay(changes: [string, BodyDisplay][]): Promise<void> {
  const { doc } = store.get();
  if (doc === null || changes.length === 0) return Promise.resolve();
  // Shown at once, then kept by the engine.
  store.set({ bodyDisplay: { ...store.get().bodyDisplay, ...Object.fromEntries(changes.map(([name, patch]) => [name, { ...store.get().bodyDisplay[name], ...patch }])) } });
  syncBodies();
  drawComponents();
  return run(async () => {
    for (const [name, patch] of changes) {
      const attributes: BodyAttributeChanges = {};
      if ("hidden" in patch) attributes.visible = patch.hidden ? false : null;
      if ("colour" in patch) attributes.color = patch.colour ? (patch.colour.map((value) => value / 255) as Vec3) : null;
      if ("translucency" in patch) attributes.translucency = patch.translucency ? patch.translucency : null;
      if ("layer" in patch) attributes.layer = patch.layer ?? null;
      await engine.setBodyAttributes(doc, name, attributes);
    }
    // Attributes change no geometry: what is selected still designates the same objects.
    const selection = store.get().selection;
    await refresh();
    store.set({ selection });
    syncHighlights();
  });
}

export function setBodyDisplay(name: string, patch: BodyDisplay): void {
  void setBodiesDisplay([[name, patch]]);
}

function bodiesOfFeature(id: number): string[] {
  const found = feature(id);
  return found ? featureBodyNames(found, store.get().names?.bodies ?? []) : [];
}

/** The bodies Edit Object Display works on: those selected, by themselves or through a feature. */
export function selectedBodies(): string[] {
  const { selection } = store.get();
  return [...new Set(selection.flatMap((target) => (target.kind === "body" ? [bodyAt(target.id) ?? ""] : target.kind === "feature" ? bodiesOfFeature(target.id) : target.kind === "face" ? [bodyOfEntity(context(), "face", target.id) ?? ""] : [])))].filter((name) => name !== "");
}

/**
 * The bodies Select Body(s) of Assign Materials takes: `own` those of the part it models in (the
 * work part, or the part displayed alone), `parts` those of other component parts, each assigned
 * in its own part document.
 */
export function selectedMaterialBodies(): { own: string[]; parts: { doc: number; label: string; bodies: string[] }[] } {
  const work = workPart();
  const across = selectedComponentBodies();
  const inWork = across.filter((part) => part.doc === work?.doc).flatMap((part) => part.bodies);
  const assembly = store.get().assembly;
  const partNameOf = (doc: number) => {
    const occurrence = assembly?.occurrences.find((each) => each.doc === doc);
    return (occurrence && componentAt(assembly?.components ?? [], occurrence.path)?.partName) || `Part ${doc}`;
  };
  // With a component as the work part, the Part Navigator lists its features: one selected there stands for the bodies it made.
  const features = new Set(store.get().selection.flatMap((target) => (target.kind === "feature" ? [target.id] : [])));
  const ofFeatures = work ? (workPartNames()?.bodies ?? []).filter((body) => features.has(body.feature)).map((body) => body.name) : [];
  return {
    own: [...new Set([...(work ? ofFeatures : selectedBodies()), ...inWork])],
    parts: across.filter((part) => part.doc !== work?.doc).map((part) => ({ ...part, label: partNameOf(part.doc) })),
  };
}

/** Ctrl+B: hides what is selected: bodies, sketches, datum planes. */
/** When the selection holds only components nested in subassemblies, what the status line says: they are edited in their parent assembly. */
function nestedOnly(selection: readonly Target[]): string | null {
  const paths = selection.flatMap((target) => (target.kind === "component" && target.path.length > 1 ? [target.path] : []));
  if (paths.length === 0 || paths.length < selection.length) return null;
  const what = paths.length === 1 ? componentPathLabel(paths[0]!) : `These ${paths.length} components`;
  return `${what}: edited in ${paths.length === 1 ? componentPathLabel(paths[0]!.slice(0, -1)) : "their parent assemblies"}; open that assembly to change it`;
}

/** Copy (Ctrl+C) of bodies of the displayed part: the selected ones by default. Nothing changes, so there is no step of undo. */
export function copyBodies(names: readonly string[] = copiedBodyNames(store.get().selection, bodyAt, bodiesOfFeature)): void {
  const { doc, openParts } = store.get();
  if (doc === null || names.length === 0) return store.set({ menu: null, status: "Select the bodies to copy" });
  void run(async () => {
    const clipboard = await engine.copyBodies(doc, [...names]);
    holdBodies(clipboard, openParts.find((each) => each.doc === doc)?.name ?? "the part");
    store.set({ menu: null, status: copiedBodiesStatus(clipboard.bodies.length) });
  });
}

/** Paste (Ctrl+V) of copied bodies: a body feature without parameters for each, in the work part, as one step of undo. */
export function pasteBodies(): void {
  const held = heldBodies();
  if (!held) return store.set({ menu: null, status: "Nothing is copied: Copy bodies first" });
  const refusal = bodyPasteRefusal(Boolean((store.get().document as { drawing?: unknown } | null)?.drawing));
  if (refusal) return store.set({ menu: null, status: refusal });
  const into = workPartLabel() ?? store.get().openParts.find((each) => each.doc === store.get().doc)?.name ?? "the part";
  void runPositioning(async () => {
    const { doc } = store.get();
    if (doc === null) return null;
    await cancelCommand();
    const pasted = await engine.pasteBodies(doc, held.clipboard);
    await refresh();
    store.set({ menu: null, selection: [], status: pastedBodiesStatus(held.clipboard.bodies.length, held.from, into) });
    return pasted.doc ?? doc;
  });
}

function pasteBodiesMenu(): MenuItem[] {
  const held = heldBodies();
  if (!held || !pastesBodies(clipboardHeld() !== null) || editor !== null) return [];
  return [{ label: "Paste", shortcut: "Ctrl+V", action: pasteBodies }, separator];
}

export function hideSelection(): void {
  if (editor) return editor.hideSelection();
  const { selection } = store.get();
  // As the reference does, Hide with nothing selected asks for the objects first.
  if (selection.length === 0) return void import("./classSelection").then((classes) => (classes.openClassSelection(undefined, { label: "Hide", run: hideSelection }), store.set({ status: "Select the objects to hide" })));
  showComponents(selection.flatMap((target) => (target.kind === "component" ? [target.path] : [])), false);
  hideSelectedComponentBodies();
  for (const target of selection) {
    if (target.kind === "component") continue;
    if (target.kind === "body") setBodyDisplay(bodyAt(target.id) ?? "", { hidden: true });
    else if (target.kind === "feature") {
      const found = feature(target.id);
      if (found && featureHidden(found) !== null) setFeatureHidden(target.id, true);
      else for (const name of selectedBodies()) setBodyDisplay(name, { hidden: true });
    } else if (systemPartKey(target)) {
      const part = systemPartKey(target)!;
      if (part.work) setWorkAbsoluteHidden(part.key, true);
      else setDatumHidden(part.key, true);
    }
    else if (target.kind === "datum" || target.kind === "axis" || target.kind === "edge" || target.kind === "vertex") {
      const owner = ownerOf3d(target);
      if (owner !== null && isWireType(typeOf(feature(owner)))) setDatumHidden(`f${owner}`, true);
    }
    else if (target.kind === "sketch") setSketchVisible(target.id, false);
  }
  select(null);
  store.set({ status: "Hidden. Ctrl+Shift+U shows everything again" });
}

/** Ctrl+Shift+U: Show All. */
export function showAll(): void {
  showAllComponents();
  void setBodiesDisplay(Object.entries(store.get().bodyDisplay).flatMap(([name, shown]): [string, BodyDisplay][] => (shown.hidden ? [[name, { hidden: false }]] : [])));
  const { doc: shownDoc, document: shownDocument } = store.get();
  if (shownDoc !== null && storedHiddenParts().length > 0) {
    void run(async () => {
      for (const id of Object.keys(shownDocument?.csysDisplay ?? {})) if (shownDocument?.csysDisplay?.[id]?.hidden) await engine.setCsysDisplay(shownDoc, Number(id), { hidden: null });
      await refresh();
    });
  }
  setFeaturesVisible(Object.fromEntries(features().flatMap((found): [number, boolean | null][] => (found.type === "sketch" ? [[found.id, true]] : storedVisibility()[found.id] === false ? [[found.id, null]] : []))));
  store.set({ hiddenWorkDatums: {}, datumsVisible: true, hiddenComponentTypes: [] });
  viewport?.setDatumsVisible(true);
  syncBodies();
  syncAll();
  store.set({ status: "Everything is shown" });
}

/** The objects of a type of Show and Hide; the absolute datum coordinate system counts as one more coordinate system. */
function objectsOfType(type: ShowHideType): { bodies: string[]; features: Feature[] } {
  if (type === "solidBody" || type === "sheetBody") return { bodies: (store.get().document?.bodies ?? []).filter((body) => (body.kind === "sheet") === (type === "sheetBody")).map((body) => body.name), features: [] };
  return { bodies: [], features: features().filter((found) => !found.suppressed && !found.inactive && featureShowHideType(typeOf(found)) === type) };
}

/** How many objects a row of Show and Hide holds, and how many of them are hidden. */
export function showHideCount(type: ShowHideType | "all"): { total: number; hidden: number } {
  const { bodyDisplay, datumsVisible } = store.get();
  let [total, hidden] = [0, 0];
  for (const each of type === "all" ? SHOW_HIDE_TYPES : [type]) {
    const objects = objectsOfType(each);
    total += objects.bodies.length + objects.features.length + (each === "csys" ? 1 : 0);
    hidden += objects.bodies.filter((name) => bodyDisplay[name]?.hidden).length + objects.features.filter((found) => featureHidden(found)).length + (each === "csys" && !datumsVisible ? 1 : 0);
  }
  return { total, hidden };
}

/** Show and Hide (Ctrl+W): shows or hides every object of a type, whatever its layer. */
export function setTypeHidden(type: ShowHideType | "all", hidden: boolean): void {
  const visibility: Record<number, boolean | null> = {};
  const bodies: [string, BodyDisplay][] = [];
  for (const each of type === "all" ? SHOW_HIDE_TYPES : [type]) {
    const objects = objectsOfType(each);
    for (const name of objects.bodies) if (!!store.get().bodyDisplay[name]?.hidden !== hidden) bodies.push([name, { hidden }]);
    for (const found of objects.features) {
      visibility[found.id] = found.type === "sketch" ? !hidden : hidden ? false : null;
    }
    if (each === "csys") {
      store.set({ datumsVisible: !hidden });
      viewport?.setDatumsVisible(!hidden);
    }
  }
  const datumTypes = new Set<string>(type === "all" ? ["csys", "datumPlane", "datumAxis"] : [type]);
  const hiddenComponentTypes = [...store.get().hiddenComponentTypes.filter((each) => !datumTypes.has(each)), ...(hidden ? [...datumTypes].filter((each) => ["csys", "datumPlane", "datumAxis"].includes(each)) : [])];
  setFeaturesVisible(visibility);
  store.set({ hiddenComponentTypes });
  void setBodiesDisplay(bodies);
  syncAll();
}

/** A change of the layers of the part: one step of undo, which keeps what is selected. */
function layerChange(change: (doc: number) => Promise<void>): Promise<void> {
  const { doc } = store.get();
  if (doc === null) return Promise.resolve();
  return run(async () => {
    await change(doc);
    const selection = store.get().selection;
    await refresh();
    store.set({ selection });
    syncHighlights();
  });
}

export const setWorkLayer = (layer: number) => layerChange((doc) => engine.setWorkLayer(doc, layer));
export const setLayerStatus = (layers: number[], status: LayerStatus) => layerChange((doc) => engine.setLayerStatus(doc, layers, status));
export const setLayerDefaults = (defaults: Partial<LayerDefaults>) => layerChange((doc) => engine.setLayerDefaults(doc, defaults));

/** What Move to Layer moves: the features selected, and the bodies selected on their own. */
export function layerObjects(): { features: number[]; bodies: string[] } {
  const { selection } = store.get();
  return {
    features: [...new Set(selection.flatMap((target) => (target.kind === "feature" ? [target.id] : [])))],
    bodies: [...new Set(selection.flatMap((target) => (target.kind === "body" ? [bodyAt(target.id) ?? ""] : target.kind === "face" ? [bodyOfEntity(context(), "face", target.id) ?? ""] : [])))].filter((name) => name !== ""),
  };
}

export async function moveToLayer(layer: number): Promise<boolean> {
  const { features: moved, bodies } = layerObjects();
  if (moved.length + bodies.length === 0) {
    store.set({ status: "Select the features or bodies to move first" });
    return false;
  }
  await layerChange((doc) => engine.moveToLayer(doc, layer, { ...(moved.length > 0 ? { features: moved } : {}), ...(bodies.length > 0 ? { bodies } : {}) }));
  if (store.get().alert) return false;
  store.set({ status: `Moved to layer ${layer}` });
  return true;
}

/** Ctrl+Shift+B: Invert Shown and Hidden, for the bodies, the sketches and the datum planes. */
export function invertShown(): void {
  const { bodyDisplay, names, doc, document } = store.get();
  void setBodiesDisplay((names?.bodies ?? []).map((body): [string, BodyDisplay] => [body.name, { hidden: !bodyDisplay[body.name]?.hidden }]));
  const visibility = storedVisibility();
  setFeaturesVisible(Object.fromEntries(features().flatMap((found): [number, boolean | null][] =>
    found.type === "sketch" ? [[found.id, !sketchShown(found)]] : isWireType(typeOf(found)) ? [[found.id, visibility[found.id] === false ? null : false]] : [],
  )));
  if (doc !== null && document?.absoluteCsys !== false) {
    const kept = document?.csysDisplay?.["0"]?.hidden ?? [];
    const hidden = [...kept.filter((part) => part.length === 1), ...DATUM_NAMES.filter((name) => !kept.includes(name))];
    void run(async () => {
      await engine.setCsysDisplay(doc, 0, { hidden: hidden.length > 0 ? hidden : null });
      await refresh();
    });
  }
  syncBodies();
  syncAll();
  store.set({ status: "Shown and hidden objects were swapped" });
}

function saveView(): void {
  const { renderStyle: style, perspective, background, studioScene: studio } = store.get();
  saveViewSettings({ style, perspective, background, studio });
}

/**
 * A ray traced image or movie asked for out of Studio enters it for the rendering, as Ray Traced
 * Studio does, and goes back to the style it left afterwards, the status of the rendering kept.
 */
export async function inStudio<T>(traced: boolean, work: () => Promise<T>): Promise<T> {
  const before = store.get().renderStyle;
  if (!traced || before === "studio") return work();
  setRenderStyle("studio");
  try {
    return await work();
  } finally {
    const { status } = store.get();
    setRenderStyle(before);
    store.set({ status });
  }
}

/** The style Studio was entered from, which Studio pressed again goes back to. */
let styleBeforeStudio: RenderStyle = "shadedEdges";

export function setRenderStyle(renderStyle: RenderStyle): void {
  const before = store.get().renderStyle;
  if (renderStyle === "studio" && before !== "studio") styleBeforeStudio = before;
  if (renderStyle !== "studio") store.set({ rayTraced: false });
  store.set({ renderStyle, status: `Rendering style: ${RENDER_STYLES.find(({ style }) => style === renderStyle)?.label ?? renderStyle}` });
  viewport?.setRenderStyle(renderStyle);
  saveView();
}

/** Studio on the Render tab: a toggle, as a pressed ribbon button reads. */
export function toggleStudio(): void {
  if (store.get().rayTraced) return toggleRayTraced(false);
  setRenderStyle(store.get().renderStyle === "studio" ? styleBeforeStudio : "studio");
}

/** The samples of Ray Traced Studio on the status line, unless something else has been said since. */
export function rayTraceProgress(status: string): void {
  const { rayTraced, status: shown } = store.get();
  if (rayTraced && shown.startsWith("Ray Traced Studio: ")) store.set({ status });
}

/** Ray Traced Studio on the Render tab: Studio's scene path traced in the graphics window; pressed again, back to Studio. */
export function toggleRayTraced(on = !store.get().rayTraced): void {
  if (on) {
    const problem = viewport ? viewport.rayTraceProblem() : "There is no graphics window to render";
    if (problem) return void store.set({ alert: problem });
    if (store.get().renderStyle !== "studio") setRenderStyle("studio");
  }
  store.set({ rayTraced: on, status: on ? rayTraceStatus(store.get().rayTraceSettings, 0) : "Rendering style: Studio" });
  viewport?.setRayTraced(on);
}

export function togglePerspective(on = !store.get().perspective): void {
  store.set({ perspective: on, status: on ? "Perspective projection" : "Parallel projection" });
  viewport?.setPerspective(on);
  saveView();
}

export function setBackground(patch: Partial<BackgroundSettings>): void {
  const background = { ...store.get().background, ...patch };
  store.set({ background });
  viewport?.setBackgroundSettings(background);
  saveView();
}

/** The user lights of the part shown in the window while Lights is open, before they are kept. */
export const previewLights = (lights: SceneLight[]): void => viewport?.setSceneLights(lights);

/** The lights kept with the part shown again, those being edited dropped. */
export const showKeptLights = (): void => viewport?.setSceneLights(readLights(store.get().document?.lights));

/** How far from the view centre a new light stands: the size of what is drawn. */
export const lightSpan = (): number => viewport?.sceneSpan() ?? 100;

/** Keeps the user lights with the part; false when the engine refused them, the status saying why. */
export async function saveLights(lights: SceneLight[]): Promise<boolean> {
  const { doc } = store.get();
  if (doc === null) return false;
  try {
    await engine.setLights(doc, lights);
    await refresh();
    return true;
  } catch (error) {
    store.set({ status: error instanceof Error ? error.message : String(error) });
    return false;
  }
}

let shownLights: unknown[] | undefined;
store.subscribe(() => {
  const lights = store.get().document?.lights;
  if (lights === shownLights) return;
  shownLights = lights;
  viewport?.setSceneLights(readLights(lights));
});

let shownFloor: unknown;
let shownFloorMesh: unknown;
store.subscribe(() => {
  const { document, mesh } = store.get();
  if (document?.floor === shownFloor && mesh === shownFloorMesh) return;
  const changed = document?.floor !== shownFloor;
  shownFloor = document?.floor;
  shownFloorMesh = mesh;
  const floor = readFloor(shownFloor);
  if (changed || !floor.ref) viewport?.setFloor(floor);
  if (floor.ref) void followFloor(floor);
});

let floorAsked = 0;
let floorLost = "";
/** A floor laid on a face or a datum plane follows it at each change of the part, its numbers kept for when it is gone. */
async function followFloor(floor: FloorSettings): Promise<void> {
  const asked = ++floorAsked;
  const { doc } = store.get();
  if (doc === null || !floor.ref) return;
  try {
    const { frame } = await engine.resolvePlane(doc, floor.ref);
    if (asked !== floorAsked) return;
    floorLost = "";
    viewport?.setFloor({ ...floor, ...floorOnPlane(frame, floor.ref.type === "face") });
  } catch {
    if (asked !== floorAsked) return;
    viewport?.setFloor(floor);
    const lost = JSON.stringify(floor.ref);
    if (floorLost !== lost) store.set({ status: "The face of the floor is gone: the floor stays where it was" });
    floorLost = lost;
  }
}

// Two changes made before the engine answers the first: the second builds on the first, not on the part's floor.
let floorAsking: FloorSettings | null = null;

/** The floor of the part changed and kept with it, one step of undo. */
export async function setFloor(patch: Partial<FloorSettings>): Promise<boolean> {
  const floor = patchFloor(floorAsking ?? readFloor(store.get().document?.floor), patch);
  if (!floor) return false;
  floorAsking = floor;
  try {
    return await changeViews((doc) => engine.setFloor(doc, floor), store.get().status, {});
  } finally {
    if (floorAsking === floor) floorAsking = null;
  }
}

export function pickForTurntable(on: boolean): void {
  store.set({ turntablePicking: on });
}

export function setTurntableVector(vector: Vec3 | null): void {
  store.set({ turntableVector: vector });
}

/** A face gives its normal, an edge its direction, a circle its axis. */
function turntablePick(pick: Pick | null, pointer: PointerInfo): void {
  const found = pick && !componentPick(pick) ? sectionDirectionOf(pick, pointer) : null;
  if (!found) return store.set({ status: "Select a face, an edge or a circle" });
  store.set({ turntablePicking: false, turntableVector: found.normal, status: "" });
}

/** Select Face or Plane, or Specify Vector, of the floor: the next click in the graphics window answers it. */
export function pickForFloor(what: "face" | "vector" | null): void {
  store.set({ floorPicking: store.get().floorPicking === what ? null : what });
  syncHighlights();
}

/** Whether a pick goes to the floor of Ray Traced Studio Preferences, from the graphics window, the Part Navigator or QuickPick. */
export const floorPicking = (): boolean => store.get().floorPicking !== null && store.get().panel === "scenes";

/** A planar face or a datum plane lays the floor in its plane; a face, an edge or a circle gives the floor's up. */
async function floorPick(pick: Pick | null, pointer: PointerInfo | null): Promise<void> {
  const what = store.get().floorPicking;
  const doc = store.get().doc;
  if (!what || doc === null) return;
  const inComponent = pick !== null && componentPick(pick) !== undefined;
  if (inComponent && what === "vector") return store.set({ status: "Select a face, a plane or an edge of the displayed part" });
  if (what === "vector") {
    const found = floorStepTakes(what, pick) && pointer ? sectionDirectionOf(pick, pointer) : null;
    if (!found) return store.set({ status: "Select a face, an edge or a circle" });
    pickForFloor(null);
    await setFloor({ plane: "vector", normal: found.normal, offset: null });
    return;
  }
  if (inComponent) {
    const frame = floorStepTakes(what, pick) ? await componentPlaneFrame(doc, pick).catch(() => null) : null;
    if (!frame || !pick) return store.set({ status: "Select a planar face or a datum plane" });
    pickForFloor(null);
    await setFloor({ ...floorOnPlane(frame, pick.kind === "face"), ref: null });
    return;
  }
  const plane = floorStepTakes(what, pick) ? planeOf(pick) : null;
  if (!plane || !pick) return store.set({ status: "Select a planar face or a datum plane" });
  let placed: { plane: PlaneRef; frame: Frame };
  try {
    placed = await resolvePlaced(doc, plane);
  } catch {
    return store.set({ status: "Select a planar face or a datum plane" });
  }
  pickForFloor(null);
  // Within a work part the frame is placed in the assembly, which the part's own reference does not give again;
  // a face known by its id alone has no name that survives a change of the part.
  const named = !workPart() && !(placed.plane.type === "face" && !("name" in placed.plane));
  await setFloor({ ...floorOnPlane(placed.frame, pick.kind === "face"), ref: named ? placed.plane : null });
}

/** A planar face or a datum plane of a component, in the axes of the displayed assembly. */
async function componentPlaneFrame(doc: number, pick: Pick): Promise<Frame | null> {
  const occurrences = store.get().assembly?.occurrences ?? [];
  const across = componentDatumOf(pick)?.ref as { occurrence?: number[]; ref?: PlaneRef } | undefined;
  const path = across?.occurrence;
  const occurrence = across ? occurrences.find((each) => path !== undefined && path.length > 0 && samePath(each.path, path)) : pick.kind === "face" ? occurrenceOf(occurrences, "face", pick.id) : null;
  const ref: PlaneRef | undefined = across ? across.ref : occurrence ? { type: "face", id: pick.id - occurrence.faceBase } : undefined;
  if (!ref) return null;
  if (!occurrence) return path?.length === 0 ? (await engine.resolvePlane(doc, ref)).frame : null;
  return placedFrame((await engine.resolvePlane(occurrence.doc, ref)).frame, occurrence.matrix);
}

/** A scene of the palette: its environment, background, intensity and shadow replace those of Studio. */
export function applyScene(name: string): void {
  const preset = SCENES.find((each) => each.name === name);
  if (preset) setStudioScene(preset.scene);
}

/**
 * The scene last chosen in this browser: the scene of a part saved without one, which so opens as it
 * did when the scene was a preference of the viewer.
 */
let viewerScene: StudioScene = store.get().studioScene;
let shownSceneOf: { doc: number | null; scene: unknown } = { doc: null, scene: undefined };
// The scene changed and not yet kept by the engine: while it is, the part's own scene is not shown
// over it, and changes made meanwhile are sent once, the last of them, when the engine answers.
let scenePending: StudioScene | null = null;
let sceneSending = false;

function followPartScene(): void {
  const { doc, document } = store.get();
  if (scenePending || !document || (doc === shownSceneOf.doc && document.scene === shownSceneOf.scene)) return;
  shownSceneOf = { doc, scene: document.scene };
  const studioScene = document.scene ? readStudioScene(document.scene) : viewerScene;
  if (JSON.stringify(studioScene) === JSON.stringify(store.get().studioScene)) return;
  store.set({ studioScene });
  viewport?.setStudioScene(studioScene);
}
store.subscribe(followPartScene);

async function sendScene(): Promise<void> {
  if (sceneSending) return;
  sceneSending = true;
  try {
    while (scenePending && store.get().doc !== null) {
      const scene = scenePending;
      await changeViews((doc) => engine.setScene(doc, scene), store.get().status, {});
      if (scenePending === scene) scenePending = null;
    }
  } finally {
    sceneSending = false;
    scenePending = null;
    followPartScene();
  }
}

/** The scene of the Studio style, kept with the part, one step of undo; also the browser's scene for parts without one. */
export function setStudioScene(patch: Partial<StudioScene>): void {
  const studioScene = { ...store.get().studioScene, ...patch };
  store.set({ studioScene });
  viewport?.setStudioScene(studioScene);
  viewerScene = studioScene;
  saveView();
  if (store.get().doc === null) return;
  scenePending = studioScene;
  void sendScene();
}

export const toggleBackgroundDialog = (open = !store.get().backgroundOpen) => store.set({ backgroundOpen: open });

/** View > Restore: the view before the last view operation. */
export function restoreView(): void {
  if (!viewport?.restorePrevious()) store.set({ status: "No earlier view to restore" });
}

// --- named views ---------------------------------------------------------------------------

// Where earlier versions kept the named views and the layouts of every part, by part identity, before the engine saved them with the part.
const BROWSER_VIEWS_KEY = "monge3d.namedViews";
const BROWSER_LAYOUTS_KEY = "monge3d.layouts";

/** The views saved with the displayed part, which an assembly is as much as a part: never those of the work part. */
export const namedViews = (): NamedView[] => store.get().namedViews;

/** Gives the engine, once, what this browser kept under `key` for the part shown after a reload; `adopt` tells whether it sent anything. */
async function adoptBrowserStore(key: string, adopt: (doc: number, part: Partial<PartDocumentState>, kept: unknown) => Promise<boolean>): Promise<void> {
  const { doc } = store.get();
  let saved: Record<string, unknown> | null = null;
  try {
    saved = JSON.parse(localStorage.getItem(key) ?? "null") as Record<string, unknown> | null;
  } catch {
    // Without storage, or with what is not JSON, there is nothing to adopt.
  }
  if (doc === null || !saved || typeof saved !== "object") return;
  const part = (await engine.documentState(doc)) as Partial<PartDocumentState>;
  const id = part.part?.id ?? "";
  if (await adopt(doc, part, saved[id])) await refresh();
  const rest = Object.fromEntries(Object.entries(saved).filter(([each]) => each !== id));
  try {
    if (Object.keys(rest).length > 0) localStorage.setItem(key, JSON.stringify(rest));
    else localStorage.removeItem(key);
  } catch {
    // As above.
  }
}

/** The named views and layouts this browser kept for the part shown after a reload, unless the part has its own. */
async function adoptBrowserStores(): Promise<void> {
  await adoptBrowserStore(BROWSER_VIEWS_KEY, async (doc, part, kept) => {
    const views = readNamedViews(kept);
    if (views.length === 0 || (part.namedViews ?? []).length > 0) return false;
    for (const view of views) await engine.saveView(doc, view);
    return true;
  });
  await adoptBrowserStore(BROWSER_LAYOUTS_KEY, async (doc, part, kept) => {
    const layouts = readSavedLayouts(kept);
    if (layouts.length === 0 || (part.layouts ?? []).length > 0) return false;
    // One the engine refuses is left behind rather than the others or the start of the session.
    for (const layout of layouts) await engine.saveLayout(doc, storedLayout(layout)).catch(() => undefined);
    return true;
  });
}

/** A change of the views or layouts of the displayed part, which changes no geometry: what is selected stays selected. */
export async function changeViews(change: (doc: number) => Promise<void>, status: string, closing: Partial<AppState> = { savingView: null }): Promise<boolean> {
  const { doc } = store.get();
  if (doc === null) return false;
  let done = false;
  await run(async () => {
    await change(doc);
    const selection = store.get().selection;
    await refresh();
    store.set({ ...closing, selection, status });
    done = true;
  });
  return done;
}

export const openSaveView = (open = store.get().savingView === null) => store.set({ savingView: open ? `View ${namedViews().length + 1}` : null });

/** Save View As, or Replace View when the name is taken: the Work View under a name, saved with the part. */
export async function saveNamedView(name: string): Promise<boolean> {
  const clean = name.trim();
  if (!clean) return store.set({ status: "Type a name for the view" }), false;
  if (reservedName(clean, STANDARD_VIEWS.map((each) => each.label))) return store.set({ status: `${clean} is a standard view and cannot be replaced` }), false;
  const view = viewport?.saveView();
  if (!view) return false;
  const replacing = namedViews().some((each) => each.name.toLowerCase() === clean.toLowerCase());
  const { x, y, z, w } = view.orientation;
  const saved: NamedView = { name: clean, orientation: [x, y, z, w], centre: view.centre.toArray() as Vec3, half: view.half };
  return changeViews((doc) => engine.saveView(doc, saved), replacing ? `View ${clean} replaced` : `View saved as ${clean}`);
}

/** Looks at the flat pattern whose model view is `name`, FLAT-PATTERN#n, square to its upward face. */
export function applyFlatPatternView(name: string): boolean {
  const pattern = flatPatterns(store.get().document?.features ?? []).find((each) => each.view === name);
  if (!pattern || !viewport) return false;
  viewport.lookAt(pattern.frame);
  store.set({ status: `View ${name}` });
  return true;
}

/** Orient View to a named view: the Work View takes its orientation, centre and scale. */
export function applyNamedView(name: string): void {
  const view = namedViews().find((each) => each.name === name);
  if (!view || !viewport) return;
  const current = viewport.saveView();
  viewport.restoreView({ orientation: current.orientation.clone().set(...view.orientation), centre: current.centre.clone().set(...view.centre), half: view.half });
  store.set({ status: `View ${name}` });
}

export function deleteNamedView(name: string): Promise<boolean> {
  return changeViews((doc) => engine.deleteView(doc, name), `View ${name} deleted`);
}

// --- face analysis and clip section -----------------------------------------------------------

function applyAnalysis(scene: ViewportScene): void {
  const { faceAnalysis, clipSection, sectionClipped, document: state } = store.get();
  const frame = state?.wcs ?? DATUM_FRAME;
  if (faceAnalysis) scene.setFaceAnalysis({ direction: frame.normal, limit: faceAnalysis.limit });
  scene.setClipSection(clipSection && sectionClipped ? clipSection : null);
}

/** Face Analysis: the faces coloured by their draft against ZC of the WCS, as Draft Analysis shows it. */
export function toggleFaceAnalysis(on = store.get().faceAnalysis === null, limit = store.get().faceAnalysis?.limit ?? 3): void {
  store.set({ faceAnalysis: on ? { limit } : null, status: on ? `Face Analysis: draft against ZC, green over ${limit} degrees, red under -${limit}, yellow between` : "Face Analysis off" });
  const frame = store.get().document?.wcs ?? DATUM_FRAME;
  viewport?.setFaceAnalysis(on ? { direction: frame.normal, limit } : null);
}

// --- view sections ---------------------------------------------------------------------------

/** Sections node: the view sections saved with the part. */
export const savedSections = (): ViewSection[] => store.get().sections;

const nextSectionName = () => {
  const taken = new Set(savedSections().map((each) => each.name.toLowerCase()));
  let n = 1;
  while (taken.has(`section ${n}`)) n++;
  return `Section ${n}`;
};

/** Shows the work section in the work view, or the part whole while it is unclipped. */
export function showSection(): void {
  const { clipSection, sectionClipped } = store.get();
  viewport?.setClipSection(sectionClipped ? clipSection : null);
}

/** The work section becomes `section`, clipped; null unclips it and keeps it, as Clip Section does. */
export function setClipSection(section: ViewSection | null): void {
  store.set(section ? { clipSection: section, sectionClipped: true } : { sectionClipped: false });
  showSection();
}

/** Clip Section on the View tab: clips the work section, made across the middle of the part if there is none, or unclips it. */
export function toggleClipSection(): void {
  const { clipSection, sectionClipped } = store.get();
  if (sectionClipped) return setClipSection(null);
  setClipSection(clipSection ?? defaultSection(nextSectionName(), viewport?.modelBounds() ?? null));
}

/** Edit Section (Ctrl+H): the dialog on the work section, made across the middle of the part along ZC if there is none, clipped. */
export function toggleSection(open = !store.get().sectionOpen): void {
  if (!open) return closeSection(true);
  if (store.get().sectionOpen) return;
  const { clipSection, sectionClipped } = store.get();
  sectionOnOpen = { clipSection, sectionClipped };
  store.set({ sectionOpen: true, sectionPicking: null, rotationPicking: false, snapHit: null });
  setClipSection(clipSection ?? defaultSection(nextSectionName(), viewport?.modelBounds() ?? null));
}

/** The work section as View Section found it, or as its last Apply left it: Cancel goes back to it. */
let sectionOnOpen: { clipSection: ViewSection | null; sectionClipped: boolean } | null = null;

/** OK keeps the section as edited; Cancel and Escape give back the one the dialog was opened on, unclipped if there was none. */
export function closeSection(keep: boolean): void {
  const before = sectionOnOpen;
  sectionOnOpen = null;
  store.set({ sectionOpen: false, sectionPicking: null, rotationPicking: false, snapHit: null });
  if (keep || !before) return;
  store.set({ clipSection: before.clipSection, sectionClipped: before.sectionClipped && before.clipSection !== null });
  showSection();
}

/** Apply: the section as it is becomes the one Cancel goes back to. */
export function applySection(): void {
  const { clipSection, sectionClipped } = store.get();
  if (store.get().sectionOpen) sectionOnOpen = { clipSection, sectionClipped };
}

/** A change of the work section from Edit Section, shown at once. */
export function updateSection(patch: Partial<ViewSection>): void {
  const current = store.get().clipSection;
  if (current) setClipSection({ ...current, ...patch });
}

/** The axes of the reference of the X, Y and Z buttons: the absolute CSYS, the WCS or the screen. */
function orientationFrame(): Frame {
  const { sectionOrientation, displayedWcs } = store.get();
  if (sectionOrientation === "wcs") return displayedWcs ?? DATUM_FRAME;
  if (sectionOrientation === "screen" && viewport) {
    const { x: qx, y: qy, z: qz, w: qw } = viewport.saveView().orientation;
    // The columns of the rotation matrix of the camera's quaternion: its axes in the world.
    const columns: Vec3[] = [
      [1 - 2 * (qy * qy + qz * qz), 2 * (qx * qy + qz * qw), 2 * (qx * qz - qy * qw)],
      [2 * (qx * qy - qz * qw), 1 - 2 * (qx * qx + qz * qz), 2 * (qy * qz + qx * qw)],
      [2 * (qx * qz + qy * qw), 2 * (qy * qz - qx * qw), 1 - 2 * (qx * qx + qy * qy)],
    ];
    const axis = (k: 0 | 1 | 2) => columns[k]!.map((value) => Math.round(value * 1e9) / 1e9 + 0) as Vec3;
    const box = viewport.modelBounds();
    const middle = (box ? [0, 1, 2].map((k) => (box.min[k]! + box.max[k]!) / 2) : [0, 0, 0]) as Vec3;
    return { origin: middle, x: axis(0), y: axis(1), normal: axis(2) };
  }
  return DATUM_FRAME;
}

/**
 * The slab and the box of a section new to its direction, at the model's extents along it
 * starts them; `keepX` is a direction the X axis should follow when it can.
 */
function fitted(section: ViewSection, keepX?: Vec3): ViewSection {
  const z = unitVector(section.normal);
  const xAxis = squareAxis(z, keepX ?? section.xAxis);
  if (section.type === "one") return { ...section, normal: z, xAxis };
  const extents = defaultSection(section.name, viewport?.modelBounds() ?? null, z, xAxis);
  // The far side of the model along the normal, measured from the section's origin.
  const middle = (extents.origin[0] - section.origin[0]) * z[0] + (extents.origin[1] - section.origin[1]) * z[1] + (extents.origin[2] - section.origin[2]) * z[2];
  return { ...section, normal: z, xAxis, offset: Math.round((middle + extents.thickness / 2) * 100) / 100 + 0, thickness: extents.thickness, size: section.type === "box" ? extents.size : section.size };
}

/**
 * Set plane to X, Y or Z: a plane whose normal is that axis of the reference, through its origin
 * (the middle of the model for the screen); the section type and display are kept.
 */
export function setSectionPlane(axis: "x" | "y" | "z"): void {
  const current = store.get().clipSection;
  if (!current) return;
  const frame = orientationFrame();
  const [normal, xAxis] = axis === "x" ? [frame.x, frame.y] : axis === "y" ? [frame.y, frame.normal] : [frame.normal, frame.x];
  setClipSection(fitted({ ...current, origin: frame.origin, normal, xAxis, offset: 0 }));
}

/** Alternate Plane: the next of the X, Y and Z planes of the section's own axes. */
export function alternateSectionPlane(): void {
  const current = store.get().clipSection;
  if (!current) return;
  const { x, y, z, at } = sectionFrame(current);
  setClipSection(fitted({ ...current, origin: current.type === "box" ? current.origin : at, offset: 0, normal: x, xAxis: y }, z));
}

/** Reverse Direction: the planes turn over in place, the other side is cut away. */
export function reverseSection(): void {
  const current = store.get().clipSection;
  if (!current) return;
  // The slab and the box stay where they are: their active plane moves to the other face.
  const offset = -current.offset + (current.type === "one" ? 0 : current.thickness);
  setClipSection({ ...current, normal: current.normal.map((value) => -value + 0) as Vec3, offset: offset + 0 });
}

/** Type: One Plane, Two Parallel Planes or Box; the planes added start at the model's extents. */
export function setSectionType(type: SectionType): void {
  const current = store.get().clipSection;
  if (!current || current.type === type) return;
  if (type === "one") {
    // One plane again goes through the middle of the model, where the slab's planes may both be far from it.
    const middle = defaultSection(current.name, viewport?.modelBounds() ?? null).origin;
    const z = unitVector(current.normal);
    const offset = (middle[0] - current.origin[0]) * z[0] + (middle[1] - current.origin[1]) * z[1] + (middle[2] - current.origin[2]) * z[2];
    return setClipSection({ ...current, type, offset: Math.round(offset * 100) / 100 + 0 });
  }
  const origin = type === "box" ? defaultSection(current.name, viewport?.modelBounds() ?? null).origin : current.origin;
  setClipSection(fitted({ ...current, type, origin }));
}

/** Orient View to Plane: the section plane parallel to the screen, its normal towards the viewer. */
export function orientViewToSection(): void {
  const current = store.get().clipSection;
  if (!current || !viewport) return;
  const { x, y, z, at } = sectionFrame(current);
  viewport.lookAt({ origin: at, x, y, normal: z }, false);
}

/** Set Rotation Reference: the next click in the graphics window picks a snap point, about which the view then turns until cleared. */
export function setRotationReference(): void {
  if (editor) return store.set({ status: "Finish or exit the sketch before setting the rotation reference" });
  store.set({ rotationPicking: true, snapHit: null, status: "Select the rotation reference: a vertex, the centre of a circle, a point on an edge or a face" });
}

export function clearRotationReference(): void {
  viewport?.setRotationReference(null);
  store.set({ rotationPicking: false, snapHit: null, status: "Rotation reference cleared" });
}

/** The reference belongs to the part shown: displaying another part, or none, drops it and any pick in progress. */
export function dropRotationReference(): void {
  viewport?.setRotationReference(null);
  if (store.get().rotationPicking) store.set({ rotationPicking: false, snapHit: null });
}

function rotationReferencePick(pick: Pick | null, pointer: PointerInfo): void {
  const snap = sectionPoint(pick, pointer);
  if (!snap || !viewport) return store.set({ status: "Select a point: a vertex, the centre of a circle, a point on an edge or a face" });
  viewport.setRotationReference(snap.at);
  store.set({ rotationPicking: false, snapHit: null, status: `Rotation reference at ${snap.at.map((value) => Math.round(value * 100) / 100 + 0).join(", ")}` });
}

/** Specify Origin and Specify Vector of Edit Section: the next click in the graphics window answers it. */
export function pickForSection(what: "origin" | "direction" | null): void {
  store.set({ sectionPicking: store.get().sectionPicking === what ? null : what, snapHit: null });
}

/**
 * The point Specify Origin takes: the snap point under the cursor among the Snap Point types on, or,
 * with snapping off, Alt held or nothing in reach, the model point under the cursor, so that hover and click agree.
 */
function sectionPoint(pick: Pick | null, pointer: PointerInfo): SnapCandidate<Picked> | null {
  const snapped = pointer.alt || !store.get().pointSnap.enabled ? null : sectionSnap(pick, pointer);
  if (snapped || !viewport) return snapped;
  const at = viewport.modelPointAt(pointer.x, pointer.y);
  return at ? { type: "onFace", at, screen: viewport.project(at), payload: fixedPoint(at) } : null;
}

/** The snap point under the cursor, among the Snap Point types on, as coordinates. */
function sectionSnap(pick: Pick | null, pointer: PointerInfo): SnapCandidate<Picked> | null {
  const found = locationSnap(pick, pointer);
  return found ? { type: found.type, at: found.point.at, screen: found.screen, payload: fixedPoint(found.point.at) } : null;
}

/** The plane a face, an edge or a circle gives: its normal or its direction, and a point it passes through. */
function sectionDirectionOf(pick: Pick, pointer: PointerInfo): { normal: Vec3; at: Vec3 | null } | null {
  const mesh = store.get().mesh;
  if (pick.kind === "edge") {
    const points = meshEdgePoints(pick.id);
    if (!points || points.length < 2) return null;
    const circle = circleOf(points);
    if (circle) return { normal: circle.normal, at: circle.centre };
    const [start, end] = [points[0]!, points.at(-1)!];
    const along: Vec3 = [end[0] - start[0], end[1] - start[1], end[2] - start[2]];
    return Math.hypot(...along) > 1e-9 ? { normal: unitVector(along), at: null } : null;
  }
  if (pick.kind !== "face" || !mesh) return null;
  const clicked = viewport?.modelPointAt(pointer.x, pointer.y) ?? null;
  const sum: Vec3 = [0, 0, 0];
  let area = 0;
  let nearest: { normal: Vec3; distance: number } | null = null;
  const corner = (index: number): Vec3 => [mesh.positions[index * 3]!, mesh.positions[index * 3 + 1]!, mesh.positions[index * 3 + 2]!];
  for (let k = 0; k < mesh.faceRanges.length; k += 3) {
    if (mesh.faceRanges[k] !== pick.id) continue;
    const [first, count] = [mesh.faceRanges[k + 1]!, mesh.faceRanges[k + 2]!];
    for (let t = first; t + 2 < first + count; t += 3) {
      const [a, b, c] = [corner(mesh.indices[t]!), corner(mesh.indices[t + 1]!), corner(mesh.indices[t + 2]!)];
      const u: Vec3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
      const v: Vec3 = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
      const n: Vec3 = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
      const size = Math.hypot(...n);
      if (size === 0) continue;
      sum[0] += n[0];
      sum[1] += n[1];
      sum[2] += n[2];
      area += size;
      if (clicked) {
        const distance = Math.hypot((a[0] + b[0] + c[0]) / 3 - clicked[0], (a[1] + b[1] + c[1]) / 3 - clicked[1], (a[2] + b[2] + c[2]) / 3 - clicked[2]);
        if (!nearest || distance < nearest.distance) nearest = { normal: unitVector(n), distance };
      }
    }
  }
  if (area === 0) return null;
  // A planar face gives its normal; a curved one the normal where it was clicked.
  const planar = Math.hypot(...sum) / area > 0.9999;
  return { normal: planar || !nearest ? unitVector(sum) : nearest.normal, at: clicked };
}

/**
 * What a section plane of results is laid on: a datum plane or a planar face gives its plane,
 * an edge or a datum axis a plane square to its direction through the point it gives.
 * Null for anything else, a face that is not planar and the geometry of components included.
 */
export async function sectionReferenceOf(pick: Pick, what: "plane" | "axis"): Promise<{ origin: Vec3; normal: Vec3 } | null> {
  const doc = store.get().doc;
  if (doc === null || componentPick(pick)) return null;
  try {
    if (what === "plane") {
      if (pick.kind !== "datum" && pick.kind !== "face") return null;
      const ref = planeOf(pick);
      if (!ref) return null;
      const { frame } = await resolvePlaced(doc, ref);
      return { origin: frame.origin, normal: frame.normal };
    }
    if (pick.kind !== "edge" && pick.kind !== "axis") return null;
    const found = await engine.measureAxis(doc, measureRefOf(pick));
    return "direction" in found ? { origin: found.point, normal: found.direction } : null;
  } catch (failure) {
    if (!(failure instanceof EngineError)) throw failure;
    return null;
  }
}

/** A click while Edit Section waits for an origin or a vector: the work section takes it. */
function sectionPick(pick: Pick | null, pointer: PointerInfo): void {
  const { sectionPicking: what, clipSection: current } = store.get();
  if (!current || !what) return;
  const exact = (point: Vec3) => point.map((value) => Math.round(value * 1e6) / 1e6 + 0) as Vec3;
  if (what === "origin") {
    const snap = sectionPoint(pick, pointer);
    if (!snap) return store.set({ status: "Select a point: a vertex, the centre of a circle, a point on an edge or a face" });
    store.set({ sectionPicking: null, snapHit: null, status: `Section through ${exact(snap.at).map((value) => Math.round(value * 100) / 100).join(", ")}` });
    return setClipSection(fitted({ ...current, origin: exact(snap.at), offset: 0 }));
  }
  if (pick && componentPick(pick)) return store.set({ status: "Select a face or an edge of the displayed part: those of components do not give a section plane" });
  const found = pick ? sectionDirectionOf(pick, pointer) : null;
  if (!found) return store.set({ status: "Select a face, an edge or a circle: its normal, direction or axis becomes the normal of the section" });
  store.set({ sectionPicking: null, snapHit: null, status: "Section normal set from the object selected" });
  setClipSection(fitted({ ...current, normal: found.normal, origin: found.at ? exact(found.at) : sectionFrame(current).at, offset: 0 }));
}

/** Saves the work section under a name with the part, one step of undo. */
export async function saveSection(name: string): Promise<boolean> {
  const current = store.get().clipSection;
  const clean = name.trim();
  if (!current) return false;
  if (!clean) return store.set({ status: "Type a name for the section" }), false;
  const replacing = savedSections().some((each) => each.name.toLowerCase() === clean.toLowerCase());
  const section = { ...current, name: clean };
  const done = await changeViews((doc) => engine.saveSection(doc, section), replacing ? `Section ${clean} replaced` : `Section saved as ${clean}`, {});
  if (done) store.set({ clipSection: savedSections().find((each) => each.name.toLowerCase() === clean.toLowerCase()) ?? section });
  return done;
}

/** Make Work Section and Clip: a saved section becomes the work section, clipped. */
export function applySavedSection(name: string): void {
  const saved = savedSections().find((each) => each.name === name);
  if (!saved) return;
  setClipSection(saved);
  store.set({ status: `Section ${name} clipped` });
}

/** Whether the work section is the saved section of that name. */
export function isWorkSection(name: string): boolean {
  const { clipSection } = store.get();
  const saved = savedSections().find((each) => each.name === name);
  return Boolean(clipSection && saved && clipSection.name === saved.name && sameSection(clipSection, saved));
}

export function deleteSection(name: string): Promise<boolean> {
  return changeViews((doc) => engine.deleteSection(doc, name), `Section ${name} deleted`, {});
}

export async function renameSection(name: string, to: string): Promise<boolean> {
  const clean = to.trim();
  if (!clean || clean === name) return false;
  const done = await changeViews((doc) => engine.renameSection(doc, name, clean), `Section ${name} renamed ${clean}`, {});
  const current = store.get().clipSection;
  if (done && current?.name === name) store.set({ clipSection: { ...current, name: clean } });
  return done;
}

/** Edit from the Sections node: the saved section becomes the work section, clipped, in Edit Section. */
export function editSavedSection(name: string): void {
  applySavedSection(name);
  if (!store.get().sectionOpen) toggleSection(true);
}

/** The extent of the model along the normal of the work section, from its origin, for the offset slider. */
export function sectionRange(): { low: number; high: number } {
  const current = store.get().clipSection;
  const box = viewport?.modelBounds();
  if (!current || !box) return { low: -100, high: 100 };
  const z = unitVector(current.normal);
  let [low, high] = [Infinity, -Infinity];
  for (const corner of [0, 1, 2, 3, 4, 5, 6, 7]) {
    const p: Vec3 = [corner & 1 ? box.max[0] : box.min[0], corner & 2 ? box.max[1] : box.min[1], corner & 4 ? box.max[2] : box.min[2]];
    const along = (p[0] - current.origin[0]) * z[0] + (p[1] - current.origin[1]) * z[1] + (p[2] - current.origin[2]) * z[2];
    [low, high] = [Math.min(low, along), Math.max(high, along)];
  }
  return { low: Math.floor(low * 100) / 100, high: Math.ceil(high * 100) / 100 };
}

/** View > Set to WCS: looks down ZC with XC to the right, keeping the zoom. */
export function viewToWcs(): void {
  viewport?.lookAt(store.get().document?.wcs ?? DATUM_FRAME, false);
}

/** Selection Scope, on the Top Border Bar while the displayed part holds components. */
export function setSelectionScope(selectionScope: ReturnType<typeof store.get>["selectionScope"]): void {
  store.set({ selectionScope, hover: null, selection: [] });
  syncHighlights();
}

export function setTypeFilter(typeFilter: ReturnType<typeof store.get>["typeFilter"]): void {
  store.set({ typeFilter, typeFilters: null, hover: null });
  syncHighlights();
}

/** Multiple Types: the types ticked, in the order of the list; one alone is the plain filter. */
export function setTypeFilters(ticked: readonly TypeFilter[]): void {
  store.set({ ...chosenFilters(ticked), hover: null });
  syncHighlights();
}

/** The Type Filter chosen before a dialog's step declared its own types, given back when no step declares any. */
let filterBeforeStep: { typeFilter: TypeFilter; typeFilters: TypeFilter[] | null } | null = null;

/** The selection settings of the part displayed, taken as it is left; the step's own filter list is dropped with it. */
export function leavePartSelection(): PartSelection {
  const held = partSelection(store.get(), filterBeforeStep);
  filterBeforeStep = null;
  store.set({ stepFilters: null });
  return held;
}

/**
 * A dialog's selection step says which types it takes: the Type Filter lists only those, in that
 * order, and starts on one of them (`stepFilterChoice`). null when no step of the dialog selects.
 */
export function declareStepFilters(filters: readonly TypeFilter[] | null, preferred?: TypeFilter): void {
  const { stepFilters, typeFilter, typeFilters } = store.get();
  if (filters === null) {
    if (stepFilters === null) return;
    store.set({ stepFilters: null, ...(filterBeforeStep ?? { typeFilter: "none", typeFilters: null }), hover: null });
    filterBeforeStep = null;
  } else {
    if (stepFilters !== null && stepFilters.join() === filters.join()) return;
    if (stepFilters === null) filterBeforeStep = { typeFilter, typeFilters };
    store.set({ stepFilters: [...filters], typeFilter: stepFilterChoice(typeFilter, filters, preferred), typeFilters: null, hover: null });
  }
  syncHighlights();
}

export const SELECTION_PRIORITIES: [SelectionPriority, string, string][] = [["feature", "Feature", "F"], ["face", "Face", "G"], ["body", "Body", "B"], ["edge", "Edge", "E"]];

export function setSelectionPriority(selectionPriority: SelectionPriority): void {
  store.set({ selectionPriority, hover: null, status: `Top Selection Priority: ${SELECTION_PRIORITIES.find(([value]) => value === selectionPriority)![1]}` });
  syncHighlights();
}

/** The rules chosen on the Top Border Bar in each command. */
const rulesChosen: Record<string, Partial<ReturnType<typeof store.get>["intent"]>> = {};

export function setIntent(patch: Partial<ReturnType<typeof store.get>["intent"]>): void {
  regionOpen = null;
  const kind = featureCommand()?.kind;
  if (kind) rulesChosen[kind] = { ...rulesChosen[kind], ...patch };
  store.set({ intent: { ...store.get().intent, ...patch } });
  syncPoints();
  syncHighlights();
}

/** The selection intent rule the step in progress goes by, if it has one. */
export function activeIntent(): RuleKind | null {
  const row = activeStep();
  return row?.row === "step" ? (row.intent ?? null) : null;
}

export function openPanel(panel: NonNullable<ReturnType<typeof store.get>["panel"]>): void {
  if (editor) return;
  const { consultation } = store.get();
  if (consultation && !READ_ONLY_PANELS.has(panel)) return store.set({ status: consultationReason(consultation), menu: null });
  store.set({ panel, menu: null });
}
export const closePanel = () => store.set({ panel: null, newExpressionType: null });

/** Move to Layer from a shortcut menu: on the object under the pointer when it is not among those selected. */
export function openMoveToLayer(target?: Target): void {
  if (target && !store.get().selection.some((other) => sameTarget(other, target))) store.set({ selection: [target] });
  syncHighlights();
  openPanel("moveToLayer");
}
let tabBeforeFile: ReturnType<typeof store.get>["tab"] = "home";
export const setTab = (tab: ReturnType<typeof store.get>["tab"]) => {
  if (tab === "file" && store.get().tab !== "file") tabBeforeFile = store.get().tab;
  store.set({ tab });
};
/** The File tab works as File menu: once a command is chosen in it, the tab it was opened from shows again. */
export const leaveFileTab = () => store.get().tab === "file" && store.set({ tab: tabBeforeFile });
export const toggleTimestampOrder = () => store.set({ timestampOrder: !store.get().timestampOrder });


// --- sketch environment -----------------------------------------------------------

function sketchStatus(session: SketchSession): string {
  if (session.message) return session.message;
  const only = session.selection.length === 1 ? session.selection[0] : undefined;
  const pointed = session.hover?.kind === "entity" ? session.hover : only;
  const hovered = pointed?.kind === "entity" ? entityOf(session.data, pointed.id) : undefined;
  const status = constraintStatus(session);
  const hoveredItem = session.hover?.kind === "constraint" ? session.hover : null;
  if (hoveredItem) return `${describeSketchItem(session.data, hoveredItem)}  |  ${status}`;
  if (!session.hover && session.selection.length > 1) return `${session.selection.length} objects selected  |  ${status}`;
  if (!hovered) return status;
  const freedom = isCsysEntity(session.data, hovered.id) ? null : freedomText(session.data, session, hovered.id);
  return `${describeEntity(session.data, hovered)}${freedom ? `: ${freedom}` : ""}  |  ${status}`;
}

/** `firstPoint`, where a face was clicked in space: a point dropped there, and the Point tool started. */
function enterSketch(featureId: number | null, plane?: PlaneRef, origin?: Vec2, resumed?: StoredSketch, firstPoint?: Vec3): Promise<void> {
  return run(async () => {
    const { doc } = store.get();
    if (doc === null) return;
    const existing = feature(featureId);
    const stored = resumed ?? (existing?.type === "sketch" ? (existing.params as StoredSketch) : undefined);
    // The plane of an existing sketch is looked up on the solid as it was before that sketch: a
    // later feature may have cut or consumed the face it was drawn on.
    const resolved = await resolvePlaced(doc, stored?.plane ?? plane!, existing ? existing.id : sketchBefore());
    await cancelCommand(true);
    store.set({ command: null, selection: [], hover: null, preview: null, menu: null, quickPick: null, shortcutAt: null });
    viewport?.setPreview(null);
    viewport?.setHandles([]);
    // The model is shown as it was before the sketch: what the sketch was drawn on, without what came after.
    if (existing) {
      const before = await engine.tessellateBefore(doc, existing.id, LINEAR_DEFLECTION).catch(() => null);
      sketchMesh = before && before.indices.length > 0 ? before : null;
      viewport?.setMesh(sketchMesh);
      sketchRolledBack = true;
    }
    viewport?.setDatumLabels(false);
    viewBeforeSketch ??= viewport?.saveView() ?? null;
    savedSketchData = null;
    sketchResumed = resumed !== undefined;
    // Snap Point reaches the ends and the middles of the edges of the model, projected on the sketch plane.
    const shown = existing ? await engine.tessellateBefore(doc, existing.id, LINEAR_DEFLECTION).catch(() => null) : store.get().mesh;
    const modelSnaps: { type: "end" | "mid"; at: Vec2 }[] = [];
    for (let i = 0; shown && i < shown.edgeRanges.length && i < 3 * 4000; i += 3) {
      const polyline = shown.edgePositions.subarray(shown.edgeRanges[i + 1]! * 3, (shown.edgeRanges[i + 1]! + shown.edgeRanges[i + 2]!) * 3);
      if (polyline.length < 6) continue;
      const last = polyline.length - 3;
      modelSnaps.push({ type: "end", at: toPlane(resolved.frame, [polyline[0]!, polyline[1]!, polyline[2]!]) }, { type: "end", at: toPlane(resolved.frame, [polyline[last]!, polyline[last + 1]!, polyline[last + 2]!]) }, { type: "mid", at: toPlane(resolved.frame, middleOf(polyline)) });
    }
    editor = new SketchEditor(
      {
        solve: (sketch, drag) => engine.solveSketch(sketch, drag, doc, featureId ? { feature: featureId } : {}),
        solveFound: (sketch) => engine.solveSketch(sketch, undefined, doc, featureId ? { feature: featureId } : {}),
        lengthUnits: () => partUnits(),
        modelPoints: () => modelSnaps,
        evaluate: (formula: string, local = {}) => readEntry(formula, { ...partValues(featureId), ...local }),
        expressionNames: () => partExpressions(featureId).map((expression) => expression.name),
        expressionFormulas: () => Object.fromEntries(partExpressions(featureId).map((expression) => [expression.name, expression.formula])),
        expressionUsers: (name: string) => {
          const used = store.get().document?.expressions.find((expression) => expression.name === name)?.usedBy;
          return used ? [...used.expressions.map((other) => `expression ${other}`), ...used.features.filter((id) => id !== featureId).map((id) => featureLabel(id))] : [];
        },
        unitsPerPixel: () => viewport?.unitsPerPixel() ?? 1,
        screenOf: (at) => sketchToScreen(at),
        fit: () => requestAnimationFrame(() => requestAnimationFrame(fitView)),
        changed(session) {
          // A solve answered once the sketch is held: shown when its window is returned to.
          if (heldSketch) return;
          store.set({ sketch: session, status: sketchStatus(session) });
          viewport?.setSketchProbe(session.hover?.kind === "entity" ? `entity:${session.hover.id}` : "");
          drawSketch();
          const drawn = (entity: { id: number }) => !isCsysEntity(session.data, entity.id);
          viewport?.setFocus(new Float32Array([...worldSegments(session.frame, session.data.entities, drawn, session.data.constraints), ...worldPoints(session.frame, session.data.entities, drawn)]));
          if (session.data !== savedSketchData) {
            // A reload of the page comes back to the sketch as it was being edited.
            savedSketchData = session.data;
            localStorage.setItem(SKETCH_KEY, JSON.stringify({ version: 2, featureId: session.featureId, plane: session.plane, sketch: editor?.stored() }));
          }
        },
      },
      { featureId, plane: resolved.plane, frame: resolved.frame, stored: stored && { ...stored, entities: withSolvedPositions(stored.entities, solvedEntitiesOf(existing)) }, origin, lost: lostProjectionsOf(existing) },
    );
    editor.setSettings(sketchSnaps(store.get().pointSnap));
    if (firstPoint) {
      const [x, y] = toPlane(resolved.frame, firstPoint);
      editor.adopt([{ id: 0, type: "point", x, y }]);
      editor.setTool("point");
    }
    const session = editor.current;
    store.set({ sketch: session, status: sketchStatus(session) });
    viewport?.setPointerMode("sketch");
    viewport?.setBackground("plain");
    const drawn = (entity: { id: number }) => !isCsysEntity(session.data, entity.id);
    const content = worldSegments(resolved.frame, session.data.entities, drawn, session.data.constraints);
    viewport?.setFocus(content.length > 0 ? content : null);
    syncSketches();
    syncHighlights();
    drawSketch();
    viewport?.lookAt(resolved.frame);
  });
}

/** After a reload of the page: returns to the sketch that was being edited. */
async function resumeSketch(): Promise<void> {
  const saved = localStorage.getItem(SKETCH_KEY);
  if (!saved) return;
  try {
    const { version, featureId, plane, sketch } = JSON.parse(saved) as { version?: number; featureId: number | null; plane: PlaneRef; sketch: Omit<StoredSketch, "plane"> };
    if (featureId !== null && feature(featureId)?.type !== "sketch") throw new Error("the sketch is gone");
    // A draft kept before dimensions were expressions only once named: every dimension carried a name.
    const migrated = version === 2 ? sketch : migrateDraft(sketch, partExpressions(featureId).map((expression) => expression.name));
    await enterSketch(featureId, plane, undefined, { ...migrated, plane });
  } catch {
    localStorage.removeItem(SKETCH_KEY);
  }
}

/**
 * A sketch edited elsewhere than in the 3D view, on a sheet of a drawing: where a point of its
 * graphics window falls in the sketch and back, what follows its zoom and pan, and how it is kept.
 */
export interface SketchSurface {
  toSketch(x: number, y: number): Vec2 | null;
  toScreen(at: Vec2): Vec2 | null;
  unitsPerPixel(): number;
  onChange(listener: () => void): () => void;
  /** Stores the sketch as Finish leaves it, `empty` when nothing is drawn; false keeps it open. */
  keep(sketch: Omit<StoredSketch, "plane">, empty: boolean): Promise<boolean>;
}

/** The surface of the sketch being edited, null for one in the 3D view or for none. */
export const sketchSurface = (): SketchSurface | null => (editor ? surface : null);

// A surface sketch lies in the plane of its sheet: its coordinates are those of the sheet or the view.
const FLAT_FRAME: Frame = { origin: [0, 0, 0], x: [1, 0, 0], y: [0, 1, 0], normal: [0, 0, 1] };
const FLAT_PLANE: PlaneRef = { type: "datum", name: "XY" };

/** Opens the sketch environment, its ribbon and dialogs, on a surface other than the 3D view. */
export function enterSurfaceSketch(on: SketchSurface, host: { [K in "solve" | "solveFound" | "modelPoints"]: EditorHost[K] }, stored: Omit<StoredSketch, "plane"> | undefined): void {
  if (editor) return;
  surface = on;
  editor = new SketchEditor(
    { ...host, unitsPerPixel: () => on.unitsPerPixel(), changed: (session) => {
        store.set({ sketch: session, status: sketchStatus(session) });
        viewport?.setSketchProbe(session.hover?.kind === "entity" ? `entity:${session.hover.id}` : "");
      } },
    { featureId: null, plane: FLAT_PLANE, frame: FLAT_FRAME, stored: stored && { ...stored, plane: FLAT_PLANE } },
  );
  editor.setSettings(sketchSnaps(store.get().pointSnap));
  const session = editor.current;
  store.set({ sketch: session, status: sketchStatus(session), selection: [], hover: null, menu: null, quickPick: null, shortcutAt: null });
}

/** Adds curves made outside the sketch to the one on a surface, such as edges of a view it refers to; the id given to the last, or null. */
export const adoptSketchEntities = (entities: SketchEntity[]): number | null => (editor && surface ? editor.adopt(entities) : null);

/** The object of the sketch under a point of the graphics window, if any. */
export function sketchItemUnder(x: number, y: number): SketchItem | null {
  const at = screenToSketch(x, y);
  return at && editor ? editor.itemAt(at) : null;
}

function leaveSketch(animated = true): void {
  if (!editor) return;
  endDimensionAnimation();
  editor = null;
  if (surface) {
    surface = null;
    clearTimeout(quickPickTimer);
    armedPress = null;
    store.set({ sketch: null, menu: null, shortcutAt: null, relationsOpen: false, finderOpen: false, sketchParametersOpen: false, animateDimension: null, quickPick: null });
    return;
  }
  localStorage.removeItem(SKETCH_KEY);
  clearTimeout(quickPickTimer);
  armedPress = null;
  store.set({ sketch: null, menu: null, shortcutAt: null, relationsOpen: false, finderOpen: false, sketchParametersOpen: false, animateDimension: null, quickPick: null });
  viewport?.setSketchDrawing(null);
  viewport?.setFocus(null);
  viewport?.setPointerMode("model");
  viewport?.setBackground("graduated");
  viewport?.setDatumLabels(true);
  if (sketchRolledBack) viewport?.setMesh(store.get().mesh);
  sketchRolledBack = false;
  sketchMesh = null;
  if (viewBeforeSketch) viewport?.restoreView(viewBeforeSketch, animated);
  viewBeforeSketch = null;
}

export function finishSketch(): Promise<void> {
  if (store.get().busy) return Promise.resolve();
  if (surface) {
    const on = surface;
    return run(async () => {
      if (!editor || surface !== on) return;
      const kept = await on.keep(editor.stored(), editor.empty);
      if (kept && surface === on) leaveSketch();
    });
  }
  return run(async () => {
    const { doc } = store.get();
    if (!editor || doc === null) return;
    const session = editor.current;
    const existing = feature(session.featureId);
    const params = { ...(existing?.type === "sketch" ? existing.params : {}), plane: session.plane, ...editor.stored() } as FeatureParams["sketch"];
    let created: number | null = null;
    // A sketch reopened and finished untouched makes no step of undo.
    const untouched = !session.canUndo && !sketchResumed;
    if (session.featureId !== null) {
      if (!untouched) {
        await engine.updateFeature(doc, session.featureId, params);
        recorder.record("editFeature", session.featureId, params);
      }
    } else if (!editor.empty && suspended) {
      const mark = nested?.doc === doc ? nested.mark : await engine.steps(doc);
      created = await engine.addFeature(doc, "sketch", { ...params, internal: true }, nestedPlace(features(), sketchBefore()));
      nested = { doc, mark, sketches: [...(nested?.doc === doc ? nested.sketches : []), created] };
    } else if (!editor.empty) created = await engine.addFeature(doc, "sketch", params);
    if (created !== null) recorder.record("addFeature", "sketch", suspended ? { ...params, internal: true } : params);
    const first = !store.get().document?.hasSolid && !features().some((candidate) => candidate.type === "sketch");
    const kept = !editor.empty || session.featureId !== null;
    leaveSketch(!first);
    await refresh();
    store.set({ status: kept ? "Sketch finished" : "The empty sketch was not kept" });
    // The first sketch of a part is seen at a slant once left, as it is about to be given depth.
    if (first) {
      viewport?.setStandardView("trimetric");
      viewport?.fit();
    }
    // Sketch Section: back to the dialog the sketch was started from, with the sketch as its section.
    // Once this run is over: the dialog may have to roll the part back, which is a run of its own.
    if (suspended) setTimeout(() => void resumeParent(created), 0);
  });
}

/** Leaves the sketch without keeping what was done in it. */
export function cancelSketch(): void {
  if (surface) {
    const left = () => {
      leaveSketch();
      store.set({ status: "Sketch left without keeping its changes" });
    };
    if (!editor?.current.canUndo) return left();
    return store.set({ confirm: { title: "Exit Sketch", message: "The changes made to this sketch since it was opened will be lost.", lines: [], accept: "Discard the Changes", action: left } });
  }
  const proceed = () => {
    leaveSketch();
    store.set({ status: "Sketch left without keeping its changes" });
    syncSketches();
    syncHighlights();
    if (suspended) void resumeParent(null);
  };
  if (!editor?.current.canUndo && !sketchResumed) return proceed();
  store.set({ confirm: { title: "Exit Sketch", message: "The changes made to this sketch since it was opened will be lost.", lines: [], accept: "Discard the Changes", action: proceed } });
}

let sketchPressed = false;
/** A press while QuickPick is armed: released without moving it opens the Pick List, moved it reaches the editor as a drag. */
let armedPress: PointerInfo | null = null;
/** The symbols and dimensions under the cursor when QuickPick was armed. */
let armedOverlay: readonly PickCandidate[] = [];
/** The last hover came from an element drawn over the sketch: the canvas's pointermove precedes that element's mouseleave. */
let overlayHovered = false;
const SKETCH_DRAG_PX = 4;

function disarmSketchQuickPick(): void {
  clearTimeout(quickPickTimer);
  if (!store.get().quickPick) return;
  store.set({ quickPick: null });
  viewport?.setCursor("");
}

/** Opens the armed Pick List, listed again: a command, an undo or a solve may have changed what lies there since it was armed. */
function openSketchQuickPick(): boolean {
  const { quickPick } = store.get();
  if (!quickPick?.sketch || quickPick.open || !editor) return false;
  const at = screenToSketch(quickPick.x, quickPick.y);
  const listed = at ? editor.pickList(at, armedOverlay) : [];
  if (listed.length < 2) {
    disarmSketchQuickPick();
    return false;
  }
  clearTimeout(quickPickTimer);
  store.set({ quickPick: { ...quickPick, sketch: listed, open: true } });
  return true;
}

function closeSketchQuickPick(): void {
  if (!store.get().quickPick?.open) return;
  closePopups();
  editor?.hover(null);
}

/** Arms QuickPick when the cursor rests on several objects of the sketch; `overlay` holds the symbols and dimensions drawn under it. */
function sketchDwell(pointer: PointerInfo, overlay: readonly PickCandidate[]): void {
  const { quickPick } = store.get();
  if (quickPick?.open) return;
  if (quickPick && Math.hypot(pointer.x - quickPick.x, pointer.y - quickPick.y) > 6) disarmSketchQuickPick();
  clearTimeout(quickPickTimer);
  if (sketchPressed) return;
  quickPickTimer = setTimeout(() => {
    const at = screenToSketch(pointer.x, pointer.y);
    const listed = at && editor ? editor.pickList(at, overlay) : [];
    if (listed.length < 2) return;
    armedOverlay = overlay;
    store.set({ quickPick: { x: pointer.x, y: pointer.y, candidates: [], sketch: listed, open: false } });
    viewport?.setCursor(QUICKPICK_CURSOR);
  }, QUICKPICK_DELAY_MS);
}

/** The cursor over a symbol, a dimension text or a handle drawn over the sketch: preselects what a click there would take. */
export function sketchOverlayHover(pointer: PointerInfo | null, overlay: readonly PickCandidate[]): void {
  if (!editor || store.get().quickPick?.open) return;
  if (!pointer && !overlayHovered) return;
  overlayHovered = pointer !== null;
  const at = pointer && screenToSketch(pointer.x, pointer.y);
  const winner = at ? editor.pickAmong(at, overlay) : null;
  editor.hover(winner && winner.kind !== "found" ? winner : null);
  if (pointer) return sketchDwell(pointer, overlay);
  disarmSketchQuickPick();
}

/** What a press on a symbol, a dimension text or a handle aims at, the objects of the sketch around it weighed in. */
export function sketchOverlayWinner(pointer: PointerInfo, overlay: readonly PickCandidate[]): PickItem | null {
  const at = screenToSketch(pointer.x, pointer.y);
  return at && editor ? editor.pickAmong(at, overlay, pointer.shift) : null;
}

/**
 * A click on a symbol, a dimension text or a handle. An object of the sketch it designates is
 * selected here; a symbol or a dimension is returned for the element to act upon.
 */
export function sketchOverlayClick(pointer: PointerInfo, overlay: readonly PickCandidate[]): PickItem | null {
  if (!editor || openSketchQuickPick()) return null;
  closeSketchQuickPick();
  // A click is not a rest: the list arms again only after the cursor moves and rests.
  clearTimeout(quickPickTimer);
  const winner = sketchOverlayWinner(pointer, overlay);
  if (winner?.kind !== "entity") return winner;
  editor.select(winner, pointer.shift);
  store.set({ menu: null, shortcutAt: pointer.shift || editor.current.tool !== "select" ? null : { x: pointer.x, y: pointer.y } });
  return null;
}

/** A row chosen in the Pick List of a sketch: taken as the click it stands for. */
export function sketchQuickPickChoose(item: SketchItem): void {
  const quickPick = store.get().quickPick;
  store.set({ quickPick: null });
  viewport?.setCursor("");
  const at = quickPick && screenToSketch(quickPick.x, quickPick.y);
  if (!at || !editor) return;
  editor.hover(null);
  editor.choose(item, at);
  if (editor.current.tool === "select" && item.kind === "entity" && quickPick) store.set({ shortcutAt: { x: quickPick.x, y: quickPick.y } });
}

export const describeSketchPick = (item: SketchItem): string => {
  const session = store.get().sketch;
  return session ? describeSketchItem(session.data, item) : "";
};

function lostProjectionsOf(sketch: Feature | undefined): number[] | undefined {
  return (sketch?.info as { lostProjections?: number[] } | undefined)?.lostProjections;
}

/** The entities a sketch feature was last solved to by an update of the part, when it projects curves. */
function solvedEntitiesOf(sketch: Feature | undefined): SketchEntity[] | undefined {
  return (sketch?.info as { solvedEntities?: SketchEntity[] } | undefined)?.solvedEntities;
}

/** What Project Curve takes among the objects under the cursor: an edge before a face. */
function projectedObjectOf(picks: readonly Pick[], editing: number | null): Record<string, unknown> | null {
  for (const pick of picks) {
    if (pick.kind === "edge" && pick.id < WIRE_EDGE) return { type: "edge", id: pick.id };
    if (pick.kind === "curve") {
      const curve = curveTable[pick.id - 1];
      if (curve && curve.sketch !== editing) return { type: "sketch", sketch: curve.sketch, entity: curve.entity };
    }
    if ((pick.kind === "datum" || pick.kind === "axis") && pick.id >= FIRST_DATUM_OBJECT) {
      const object = datumTable.get(pick.id);
      if (object?.kind === "datumFeature" && feature(object.id)?.type === "datumAxis") return { type: "feature", id: object.id };
    }
  }
  const face = picks.find((pick) => pick.kind === "face");
  return face ? { type: "face", id: face.id } : null;
}

/** Project Curve: the object under the cursor in the graphics window, projected on the sketch plane. */
async function projectAt(pointer: PointerInfo): Promise<void> {
  const session = store.get().sketch;
  const { doc } = store.get();
  if (!session || !editor || doc === null || !viewport) return;
  if (workPart() || surface) return editor.tell("Project Curve projects the objects of a part opened on its own");
  const object = projectedObjectOf(viewport.candidatesAt(pointer.x, pointer.y), session.featureId);
  if (!object) return editor.tell("Select an edge or a face of the model, a curve of another sketch or a datum axis");
  const found = await engine.projectOnSketch(doc, session.plane as SketchPlaneRef, [object], session.featureId ?? sketchBefore());
  const made = projectedEntities(found.curves, editor.current.options.projectAssociative, editor.current.data.entities);
  const curves = made.filter((entity) => entity.type !== "point").length;
  const refused = found.refused[0]?.message;
  if (curves > 0) editor.adopt(made);
  if (curves === 0) return editor.tell(refused ? `Not projected: ${refused}` : "Already projected");
  editor.tell(`${curves === 1 ? "1 curve" : `${curves} curves`} projected${refused ? `; ${found.refused.length} not: ${refused}` : ""}`);
}

/** What Intersection Point takes under the cursor, an edge or a curve of another sketch; Intersection Curve, a face. */
function intersectedObjectOf(picks: readonly Pick[], editing: number | null, kind: "point" | "curve"): Record<string, unknown> | null {
  if (kind === "curve") {
    const face = picks.find((pick) => pick.kind === "face");
    return face ? { type: "face", id: face.id } : null;
  }
  for (const pick of picks) {
    if (pick.kind === "edge" && pick.id < WIRE_EDGE) return { type: "edge", id: pick.id };
    if (pick.kind === "curve") {
      const curve = curveTable[pick.id - 1];
      if (curve && curve.sketch !== editing) return { type: "sketch", sketch: curve.sketch, entity: curve.entity };
    }
  }
  return null;
}

/** Intersection Point and Intersection Curve: where the object under the cursor meets the sketch plane. */
async function intersectAt(pointer: PointerInfo, kind: "point" | "curve"): Promise<void> {
  const session = store.get().sketch;
  const { doc } = store.get();
  if (!session || !editor || doc === null || !viewport) return;
  const command = kind === "point" ? "Intersection Point" : "Intersection Curve";
  if (workPart() || surface) return editor.tell(`${command} takes the objects of a part opened on its own`);
  const object = intersectedObjectOf(viewport.candidatesAt(pointer.x, pointer.y), session.featureId, kind);
  if (!object) return editor.tell(kind === "point" ? "Select an edge of the model or a curve of another sketch" : "Select a face of the model");
  const found = await engine.projectOnSketch(doc, session.plane as SketchPlaneRef, [object], session.featureId ?? sketchBefore(), true);
  const made = projectedEntities(found.curves, editor.current.options.projectAssociative, editor.current.data.entities);
  const shown = kind === "point" ? made.filter((entity) => entity.projected !== undefined).length : made.filter((entity) => entity.type !== "point").length;
  const refused = found.refused[0]?.message;
  if (shown > 0) editor.adopt(made);
  if (shown === 0) return editor.tell(refused ? `Not made: ${refused}` : "Already made");
  const noun = kind === "point" ? (shown === 1 ? "point" : "points") : shown === 1 ? "curve" : "curves";
  editor.tell(`${shown} intersection ${noun} made${refused ? `; ${found.refused.length} not: ${refused}` : ""}`);
}

export function sketchPointer(type: "move" | "down" | "up" | "double", pointer: PointerInfo): void {
  const session = store.get().sketch;
  const at = session && (surface ? surface.toSketch(pointer.x, pointer.y) : viewport?.screenToPlane(session.frame, pointer.x, pointer.y));
  if (!at || !editor) return;
  if (type === "down") {
    closeSketchQuickPick();
    sketchPressed = true;
    clearTimeout(quickPickTimer);
    if (store.get().quickPick?.sketch) return void (armedPress = pointer);
  }
  if (type === "move" && armedPress) {
    if (Math.hypot(pointer.x - armedPress.x, pointer.y - armedPress.y) < SKETCH_DRAG_PX) return;
    const press = armedPress;
    armedPress = null;
    disarmSketchQuickPick();
    sketchPointer("down", press);
  }
  if (type === "up") {
    sketchPressed = false;
    if (armedPress) {
      const press = armedPress;
      armedPress = null;
      if (openSketchQuickPick()) return;
      sketchPointer("down", press);
      sketchPressed = false;
    }
  }
  if (type === "move") {
    if (store.get().quickPick?.open) return;
    if (!sketchPressed) overlayHovered = false;
    sketchDwell(pointer, []);
  }
  if (type === "down" && (store.get().menu || store.get().shortcutAt)) store.set({ menu: null, shortcutAt: null });
  const { tool } = editor.current;
  if (tool === "project" || tool === "intersectPoint" || tool === "intersectCurve") {
    if (type === "down") void run(() => (tool === "project" ? projectAt(pointer) : intersectAt(pointer, tool === "intersectPoint" ? "point" : "curve")));
    return;
  }
  editor.pointer(type, at, pointer);
  if (type === "up" && editor.current.tool === "select") {
    const picked = editor.current.selection.some((item) => item.kind === "entity");
    store.set({ shortcutAt: picked && !pointer.shift ? { x: pointer.x, y: pointer.y } : null });
  }
}

export const sketchTool = (tool: ToolId, options?: Partial<ToolOptions>) => {
  store.set({ shortcutAt: null, menu: null });
  editor?.setTool(tool, options);
};
export const sketchOptions = (patch: Partial<ToolOptions>) => editor?.setOptions(patch);
export const sketchActivateStep = (index: number) => editor?.activateStep(index);
export const sketchTypeFilter = (filter: SketchFilter) => editor?.setTypeFilter(filter);
export function sketchSettings(patch: Partial<SketchSettings>): void {
  editor?.setSettings(patch);
  const { pointSnap } = store.get();
  if (patch.snapEnabled !== undefined || patch.snaps) store.set({ pointSnap: { enabled: patch.snapEnabled ?? pointSnap.enabled, types: { ...pointSnap.types, ...patch.snaps } } });
}

const sketchSnaps = (settings: SnapSettings): Partial<SketchSettings> =>({ snapEnabled: settings.enabled, snaps: Object.fromEntries(SNAP_TYPES.map((type) => [type, settings.types[type]])) as SketchSettings["snaps"] });

/** Changes the Snap Point options, those of the sketch with them. */
export function setPointSnap(patch: Partial<SnapSettings>): void {
  const { pointSnap } = store.get();
  const next = { ...pointSnap, ...patch, types: { ...pointSnap.types, ...patch.types } };
  store.set({ pointSnap: next, snapHit: null });
  editor?.setSettings(sketchSnaps(next));
}

/** Clear Snap Point: every type off, to turn on only the one wanted. */
export const clearPointSnap = () => setPointSnap({ types: Object.fromEntries(Object.keys(store.get().pointSnap.types).map((type) => [type, false])) as SnapSettings["types"] });
export const sketchConstrain = (kind: ConstraintKind) => editor?.constrain(kind);
export const sketchConstrainByKey = (kinds: readonly ConstraintKind[]) => {
  store.set({ shortcutAt: null, menu: null });
  editor?.constrainByKey(kinds);
};
export const sketchDelete = () => editor?.deleteSelection();
export const sketchToggleReference = () => editor?.toggleReference();
export const sketchAlternateSolution = () => editor?.alternateSolution();
export const sketchApplyTool = (close: boolean) => editor?.applyTool(close);
export const sketchSelect = (item: SketchItem, remove: boolean) => editor?.select(item, remove);
export const sketchHover = (item: SketchItem | null) => editor?.hover(item);
export const sketchRelax = (key: string) => (editor?.current.ignoring ? editor.ignore(key) : editor?.relax(key));
export const sketchToggleIgnoring = () => editor?.toggleIgnoring();

/** Mechanism Mode: turning it on asks whether the relations found now are stored. */
export function sketchToggleMechanism(): void {
  if (!editor || editor.current.animating) return;
  if (editor.current.data.mechanism) return editor.setMechanism(false);
  store.set({
    confirm: {
      title: "Mechanism Mode",
      message: "Do you want to infer persistent relations from the current state of the sketch?",
      lines: [],
      accept: "Yes",
      action: () => editor?.setMechanism(true, true),
      other: { label: "No", action: () => editor?.setMechanism(true) },
    },
  });
}

let animationTimer: ReturnType<typeof setInterval> | undefined;
/** Milliseconds between two steps of Animate Dimension. */
const ANIMATION_STEP_MS = 250;

export const sketchAnimatable = () => editor?.animatable() ?? [];

/** Opens Animate Dimension on the dimension selected, or the first one. */
export function sketchAnimateDimension(): void {
  if (!editor || editor.current.animating) return;
  const dimensions = editor.animatable();
  const picked = editor.current.selection.find((item) => item.kind === "constraint" && dimensions.some((dimension) => dimension.id === item.id));
  const dimension = dimensions.find((candidate) => candidate.id === picked?.id) ?? dimensions[0];
  if (!dimension) return store.set({ status: "No dimension to animate" });
  store.set({ animateDimension: { ...animationLimits(dimension.id), steps: "10", display: true, playing: null } });
}

/** Limits offered for a dimension: half and one and a half times its value. */
function animationLimits(id: number): { dimension: number; lower: string; upper: string } {
  const dimension = editor?.animatable().find((candidate) => candidate.id === id);
  const value = typeof dimension?.value === "number" ? dimension.value : 0;
  const shown = (of: number) => String(Math.round((dimension && isAngular(dimension.type) ? of : toUnits(of, context().units)) * 1e6) / 1e6);
  return { dimension: id, lower: shown(value / 2), upper: shown(value * 1.5) };
}

export function sketchAnimationOptions(patch: Partial<Omit<NonNullable<AppState["animateDimension"]>, "playing">>): void {
  const dialog = store.get().animateDimension;
  if (!dialog || dialog.playing) return;
  store.set({ animateDimension: { ...dialog, ...(patch.dimension !== undefined && patch.dimension !== dialog.dimension ? animationLimits(patch.dimension) : {}), ...patch } });
}

/** OK or Apply: plays the dimension between its limits until Stop; `keep` leaves the dialog open after. */
export async function sketchPlayAnimation(keep: boolean): Promise<void> {
  const dialog = store.get().animateDimension;
  const dimension = editor?.animatable().find((candidate) => candidate.id === dialog?.dimension);
  if (!editor || !dialog || dialog.playing || !dimension) return;
  const angular = isAngular(dimension.type);
  const value = (text: string) => (angular ? parseNumber(text) : fromUnits(parseNumber(text), context().units));
  const lower = value(dialog.lower);
  const upper = value(dialog.upper);
  const steps = Math.round(parseNumber(dialog.steps));
  if (![lower, upper, steps].every(Number.isFinite) || steps < 1 || (!angular && Math.min(lower, upper) <= 0)) return store.set({ status: "Limits or steps not valid" });
  const values = animationValues(lower, upper, steps);
  const shown = editor;
  const frames = await shown.animationFrames(dimension.id, values);
  if (editor !== shown || !store.get().animateDimension) return;
  const reached = frames.flatMap((frame, step) => (frame ? [{ frame, value: values[step]! }] : []));
  if (reached.length === 0) return store.set({ status: "The sketch takes none of these values" });
  let tick = 0;
  const show = () => {
    const at = animationFrameAt(tick++, reached.length);
    shown.showAnimation(reached[at]!.frame, dimension.id, reached[at]!.value, dialog.display);
    const current = store.get().animateDimension;
    if (current) store.set({ animateDimension: { ...current, playing: { step: at, steps: reached.length - 1, keep } } });
  };
  show();
  animationTimer = setInterval(show, ANIMATION_STEP_MS);
  if (reached.length < frames.length) store.set({ status: `${frames.length - reached.length} of ${frames.length} steps not reached` });
}

/** Stop: the sketch is shown as it was, and the dialog closes unless it was played by Apply. */
export function sketchStopAnimation(): void {
  const keep = store.get().animateDimension?.playing?.keep ?? false;
  endDimensionAnimation();
  const dialog = store.get().animateDimension;
  store.set({ animateDimension: keep && dialog ? { ...dialog, playing: null } : null });
}

function endDimensionAnimation(): void {
  clearInterval(animationTimer);
  animationTimer = undefined;
  editor?.stopAnimation();
}
export const sketchRelaxConstraint = (id: number) => editor?.relaxConstraint(id);
export const sketchSelectOnly = (item: SketchItem) => {
  if (!editor) return;
  for (const other of editor.current.selection) editor.select(other, true);
  editor.select(item, false);
};
export const sketchEditDimension = (id: number | null) => editor?.editDimension(id);
/** A reference dimension double-clicked: it has no value of its own to type, which the status line says. */
export const sketchEditReference = () => editor?.tell("A reference dimension follows the geometry: Convert to Driving in its right-click menu lets you type its value");
export const sketchSetDimension = (id: number, text: string) => editor?.setDimensionValue(id, text);
export const sketchMoveLabel = (id: number, at: Vec2) => editor?.moveLabel(id, at);
export const sketchAcceptProposal = () => void editor?.acceptProposal();
export const sketchDragDimension = (id: number, value: number) => editor?.dragDimension(id, value);
export const sketchEndDimensionDrag = () => editor?.endDimensionDrag();
export const sketchRemoveConstraints = (ids: number[]) => {
  if (!editor) return;
  for (const item of editor.current.selection) editor.select(item, true);
  for (const id of ids) editor.select({ kind: "constraint", id }, false);
  editor.deleteSelection();
};

/** Where a position of the viewport falls in the sketch being edited. */
export function screenToSketch(x: number, y: number): Vec2 | null {
  const session = store.get().sketch;
  if (session && surface) return surface.toSketch(x, y);
  return (session && viewport?.screenToPlane(session.frame, x, y)) ?? null;
}

/** Where a position of the sketch being edited appears in the viewport. */
export function sketchToScreen(at: Vec2, scene: ViewportScene | null = viewport): Vec2 | null {
  const session = store.get().sketch;
  if (session && surface && scene === viewport) return surface.toScreen(at);
  return session && scene ? scene.planeToScreen(session.frame, at) : null;
}

// --- keyboard ---------------------------------------------------------------------


/** Shortcuts follow the usual ones where there is one. Returns whether the key was used. */
export function key(event: KeyboardEvent): boolean {
  // By tag, not `instanceof`: a field of a dialog moved to a window of its own belongs to another realm.
  const tag = (event.target as Element | null)?.tagName;
  const typing = tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";
  const control = event.ctrlKey || event.metaKey;
  const letter = event.key.toLowerCase();
  const state = store.get();
  if (event.key === "Escape" && stopPossible()) {
    stopWork();
    return true;
  }
  if (event.key === "Escape" && spaceMoveOn() && !state.menu) {
    setSpaceMove(false);
    return true;
  }
  if (event.key === "Escape" && state.assemblyDialog && !state.menu) {
    closeAssemblyDialog();
    return true;
  }
  if (event.key === "Escape") {
    if (state.menu || state.quickPick?.open) closePopups();
    else if (state.rotationPicking) store.set({ rotationPicking: false, snapHit: null, status: "" });
    else if (state.sectionOpen && state.sectionPicking) store.set({ sectionPicking: null, snapHit: null });
    else if (state.floorPicking) pickForFloor(null);
    else if (state.turntablePicking) store.set({ turntablePicking: false });
    else if (state.radial) store.set({ radial: null });
    else if (state.pointDialog !== null) cancelPointDialog();
    else if (state.confirm) store.set({ confirm: null });
    else if (state.alert) store.set({ alert: null });
    else if (state.renaming !== null || state.renamingGroup !== null) store.set({ renaming: null, renamingGroup: null });
    else if (state.panel) store.set({ panel: null });
    else if (state.measure) closeMeasure();
    else if (state.sectionOpen) closeSection(false);
    else if (state.preferencesOpen) store.set({ preferencesOpen: false });
    else if (state.viewMode) setViewMode(null);
    else if (pmiState().dialog || pmiState().annotation) closePmiDialog();
    else if (state.rotationLock) lockRotation(null);
    else if (editor) {
      store.set({ shortcutAt: null });
      editor.escape();
    } else if (state.command) void cancelDialog();
    else select(null);
    return true;
  }
  if (event.key === "F1") return openHelp(), true;
  if (typing || state.confirm || state.alert) return false;
  if (!viewKey(event) && heldWhileBusy()) return true;
  if (state.consultation && !readOnlyKey({ key: event.key, ctrl: control, shift: event.shiftKey, alt: event.altKey })) return store.set({ status: consultationReason(state.consultation) }), true;
  if (control && letter === "o" && !event.shiftKey && !event.altKey && !editor) return chooseFileToOpen(), true;
  // Without a part only New and Open have a shortcut.
  if (state.doc === null) return control && letter === "n" && !event.shiftKey && !event.altKey ? (openNewFile(), true) : false;
  if (control && event.key === "Tab") return cyclePart(event.shiftKey ? -1 : 1), true;
  // F2: rename the feature selected's Part Navigator.
  if (event.key === "F2" && !control && !editor && state.selection.length === 1 && state.selection[0]!.kind === "feature") return store.set({ renaming: state.selection[0]!.id }), true;
  if (control && event.altKey) {
    const views: Record<string, StandardView> = { t: "top", f: "front", r: "right", l: "left" };
    if (views[letter]) return setView(views[letter]), true;
    return false;
  }
  if (control && event.shiftKey) {
    if (letter === "u" && !editor) return showAll(), true;
    if (letter === "b" && !editor) return invertShown(), true;
    if (letter === "a" && !editor) return openPanel("saveAs"), true;
    if (letter === "m" && !editor) return startMeasure(), true;
    if (letter === "d" && !editor) return void import("../drawing/drawing").then((drawing) => drawing.startDrafting()), true;
    return false;
  }
  if (control && event.key === "F2") return setRotationReference(), true;
  if (control) {
    if (letter === "e" && !editor) return openPanel("expressions"), true;
    if (letter === "w" && !editor) return openPanel("showHide"), true;
    if (letter === "l" && !editor) return openPanel("layerSettings"), true;
    if (letter === "i" && !editor) return showInformation(), true;
    if (letter === "j" && !editor) return openPanel("objectDisplay"), true;
    if (letter === "n") return openNewFile(), true;
    if (letter === "m" && !editor) return void import("../drawing/drawing").then((drawing) => drawing.startModeling()), true;
    if (letter === "z") return void undo(), true;
    if (letter === "y") return void redo(), true;
    if (letter === "f") return fitView(), true;
    // As the ribbon button: no section of a part without a solid, which nothing would then clip.
    if (letter === "h" && !editor) return state.sectionOpen || state.document?.hasSolid ? toggleSection() : store.set({ status: "Needs a solid body" }), true;
    if (letter === "s") return void savePart(), true;
    if (letter === "q" && editor) return void finishSketch(), true;
    if (letter === "a" && editor) return editor.selectAll(), true;
    if (letter === "a" && !state.command && !state.measure && !state.assemblyDialog && !(state.document as { drawing?: unknown } | null)?.drawing) return void import("./classSelection").then((classes) => classes.selectAll()), true;
    if (letter === "d") return deleteSelected(), true;
    if (letter === "b" && !editor) return hideSelection(), true;
    // Copy and Paste of the curves of the sketch; a text selected on the page keeps its Ctrl+C.
    if (editor && letter === "c" && (window.getSelection()?.isCollapsed ?? true)) return editor.copySelection(), true;
    if (editor && letter === "v") return editor.paste(), true;
    // Cut, Copy and Paste of components; elsewhere the keys keep what the page gives them.
    const components = topComponentIds(state.selection).length > 0;
    const clipboardCommand = clipboardKey(letter, {
      busy: Boolean(editor || state.command || state.assemblyDialog || state.measure),
      drawing: Boolean((state.document as { drawing?: unknown } | null)?.drawing),
      components,
      bodies: copiedBodyNames(state.selection, bodyAt, bodiesOfFeature).length > 0,
      held: clipboardHeld() !== null || heldBodies() !== null,
      textSelected: !(window.getSelection()?.isCollapsed ?? true),
    });
    if (clipboardCommand === "copy") return components ? copyComponents() : copyBodies(), true;
    if (clipboardCommand === "cut") return cutComponents(), true;
    if (clipboardCommand === "paste") return pastesBodies(clipboardHeld() !== null) ? pasteBodies() : pasteComponents(), true;
    return false;
  }
  if (event.shiftKey && !editor && !event.altKey) {
    const priority = SELECTION_PRIORITIES.find(([, , key]) => key.toLowerCase() === letter);
    if (priority) return setSelectionPriority(priority[0]), true;
  }
  if (event.key === "Delete") return deleteSelected(), true;
  if (event.key === "F8") return event.shiftKey ? orientToSketch() : snapView(), true;
  if (event.key === "F7") return toggleRotateMode(), true;
  if (event.key === "F6") return toggleViewMode("zoomRectangle"), true;
  if (event.key === "F4" && !editor) return repeatCommand(), true;
  if (letter === "w" && !editor && !state.command && !event.altKey) return toggleWcs(), true;
  if (event.key === "Home") return setView("trimetric"), true;
  if (event.key === "End") return setView("isometric"), true;
  if (editor) {
    if (editor.key(event.key)) return true;
    if (event.key === "Enter" && editor.current.tool !== "select") return false;
    if (event.altKey) return false;
    const action = sketchKeyAction(event);
    if (!action) return false;
    if (editor.dragging) return true;
    if ("tool" in action) return sketchTool(action.tool, action.tool === "dimension" ? { dimensionCommand: "rapid" } : undefined), true;
    return sketchConstrainByKey(action.constraint), true;
  }
  if (letter === "x" && !state.command) return startCommand("extrude"), true;
  return false;
}

function deleteSelected(): void {
  if (refusedWhileConsulting()) return;
  if (editor) return editor.deleteSelection();
  if (store.get().command || store.get().measure) return;
  if (deleteSelectedPmi()) return;
  const nested = nestedOnly(store.get().selection);
  if (nested) return store.set({ status: nested });
  const components = topComponentIds(store.get().selection);
  for (const id of components) removeComponent(id);
  const ids = store.get().selection.flatMap((target) => (target.kind === "feature" ? [target.id] : []));
  if (components.length > 0 && ids.length === 0) return;
  if (ids.length === 0) {
    const bodies = store.get().selection.some((target) => target.kind === "body");
    return store.set({ status: bodies ? "A body made by features is removed by Delete Body, or with the features that made it" : "Select the features to delete first" });
  }
  requestDelete(ids);
}

export const toggleRelations = () => store.set({ relationsOpen: !store.get().relationsOpen });

// --- help ---------------------------------------------------------------------------

/** F1: the help page of the dialog, the command under the pointer or the sketch, in the help panel. */
export function openHelp(): void {
  openContextHelp();
}

export const closeHelp = () => store.set({ help: null });

export const openAbout = () => store.set({ aboutOpen: true, menu: null });
export const closeAbout = () => store.set({ aboutOpen: false });

// --- work coordinate system -----------------------------------------------------------

/** Format > WCS > Display (W): shows or hides the XC, YC, ZC triad. */
export function toggleWcs(): void {
  store.set({ wcsVisible: !store.get().wcsVisible, status: store.get().wcsVisible ? "WCS hidden" : "WCS displayed" });
  syncDatums();
}

/** Format > WCS > Set WCS to Absolute. */
export function wcsToAbsolute(): Promise<void> {
  return run(async () => {
    const { doc } = store.get();
    if (doc === null) return;
    await cancelCommand();
    await engine.setWcs(doc, { absolute: true });
    await refresh();
    store.set({ status: wcsStatus() });
  });
}

/** Where the WCS is, for the Status line. */
/** Check Tangency of a sew: its edges where faces meet at a corner, selected and counted on the status line. */
function showCorners(id: number | undefined): void {
  const corners = features().find((found) => found.id === id)?.info.notTangent;
  if (!corners) return;
  const edges = store.get().names?.edges ?? [];
  const selection = corners.flatMap((name) => (edges.indexOf(name) >= 0 ? [{ kind: "edge" as const, id: edges.indexOf(name) + 1 }] : []));
  store.set({ selection, status: corners.length === 0 ? "Sew: the sewn faces are tangent" : `Sew: ${corners.length} sewn edge${corners.length === 1 ? "" : "s"} not tangent, selected` });
}

/** A pattern or a mirror made without the copies it could not apply: how many, and how to remove them, on the status line. */
function showFailedCopies(id: number | undefined): void {
  const failed = features().find((found) => found.id === id)?.info.failed ?? [];
  if (failed.length === 0 || id === undefined) return;
  const how = feature(id)?.type === "pattern" ? "edit it and click their instance points to suppress them" : "edit it and remove their features";
  store.set({ status: failed.length === 1 ? `${featureLabel(id)}: 1 copy left out, cannot be built: ${how}` : `${featureLabel(id)}: ${failed.length} copies left out, cannot be built: ${how}` });
}

/** A partial Offset Surface: the faces it left out, selected, counted and why, on the status line. */
function showSkippedFaces(ids: (number | undefined)[]): void {
  const skipped = ids.flatMap((id) => features().find((found) => found.id === id)?.info.skippedFaces ?? []);
  if (skipped.length === 0) return;
  const faces = store.get().names?.faces ?? [];
  const selection = skipped.flatMap(({ face }) => (faces.indexOf(face) >= 0 ? [{ kind: "face" as const, id: faces.indexOf(face) + 1 }] : []));
  // Each reason in the language shown: the status line translates the sentence, and a list of several is no sentence it knows.
  const reasons = [...new Set(skipped.map(({ reason }) => tm(reason)))].join("; ");
  store.set({ selection, status: skipped.length === 1 ? `Offset Surface: 1 face not offset, selected: ${reasons}` : `Offset Surface: ${skipped.length} faces not offset, selected: ${reasons}` });
}

/** A move of faces that made a blend's edge vanish removed the blend with it, or swallowed other faces: said on the status line. */
function showDroppedBlends(id: number | undefined): void {
  const info = features().find((found) => found.id === id)?.info;
  const dropped = info?.droppedBlends ?? [];
  const absorbed = info?.absorbedFaces ?? [];
  if (dropped.length > 0) {
    const owners = [...new Set(dropped.flatMap((name) => /^[A-Za-z]+:(\d+)/.exec(name)?.[1] ?? []))].map(Number);
    const labels = owners.length > 0 ? owners.map((owner) => featureLabel(owner)) : ["A blend"];
    store.set({ status: `${labels.join(", ")} removed: ${labels.length === 1 ? "its edge" : "their edges"} vanished` });
  } else if (absorbed.length > 0) {
    store.set({ status: absorbed.length === 1 ? `${absorbed.length} face absorbed` : `${absorbed.length} faces absorbed` });
  }
}

/** A Move Face that took the rest of the feature with the faces given: those faces selected and counted. */
function showAddedFaces(id: number | undefined): void {
  const added = features().find((found) => found.id === id)?.info.addedFaces;
  if (!added || added.length === 0) return;
  const faces = store.get().names?.faces ?? [];
  const selection = added.flatMap((name) => (faces.indexOf(name) >= 0 ? [{ kind: "face" as const, id: faces.indexOf(name) + 1 }] : []));
  store.set({ selection, status: added.length === 1 ? "Move Face: 1 face of the feature added" : `Move Face: ${added.length} faces of the feature added` });
}

function wcsStatus(): string {
  const frame = store.get().document?.wcs ?? DATUM_FRAME;
  const list = (values: Vec3) => values.map((value) => mm(value, 3)).join(", ");
  return `WCS origin (${lengths(frame.origin, 3)}), XC (${list(frame.x)}), ZC (${list(frame.normal)})`;
}

// --- Point dialog ----------------------------------------------------------------

/**
 * The Point, Plane and Vector dialogs open over one another as a stack, each in place of the one it
 * was opened from, which keeps its state; `pointDialog` names the top one, by the bare id of its row
 * for a Point dialog, `plane:` or `vector:` before it otherwise, and each entry holds the dialog as
 * that one found it, which its Cancel puts back.
 */
let constructorsOpened: { dialog: string; state: CommandState }[] = [];
/** The row whose dialog is on top, "" while the feature dialog is. */
export const constructorScope = (): string => store.get().pointDialog?.replace(/^(plane|vector):/, "") ?? "";
function openConstructorDialog(dialog: string, found = featureCommand()): void {
  if (found) constructorsOpened = [...constructorsOpened.filter((entry) => entry.dialog !== dialog), { dialog, state: found }];
  store.set({ pointDialog: dialog });
  const state = featureCommand();
  if (state) putCommand(state);
}
export const openPointDialog = (id: string) => openConstructorDialog(id);
/** The Point dialog of a step that takes points: a new point, or the embedded one held at `index` to edit. */
export function openEmbeddedPoint(stepId: string, index: number | null = null): void {
  const state = featureCommand();
  if (!state) return;
  openConstructorDialog(embedRowOf(stepId));
  putCommand(openEmbedding(state, stepId, index, context()));
}
export const openConstructor = (kind: "plane" | "vector", id: string) => openConstructorDialog(`${kind}:${id}`);
/** The type list of a Specify row: a type its row cannot be given by alone opens the dialog of that row on it. */
export function setSpecifyType(kind: "point" | "plane" | "vector", id: string, value: string): void {
  const before = featureCommand();
  setValue(`${id}.type`, value);
  const after = featureCommand();
  const row = after ? commandRows(after).find((candidate) => "id" in candidate && candidate.id === id) : undefined;
  if (before && after && row && summarized(row, after)) openConstructorDialog(kind === "point" ? id : `${kind}:${id}`, before);
}
/** Whether a row and the objects it builds hold all they need, for the count its step shows. */
export function constructorDone(command: CommandState, id: string): boolean {
  const def = defOf(command);
  return def ? rowDone(def, command, context(), id) : false;
}
/** Cancel of a Point, Plane or Vector dialog: the dialog it was opened from as it was, and that one open again. */
export function cancelPointDialog(): void {
  const open = store.get().pointDialog;
  const at = constructorsOpened.findIndex((entry) => entry.dialog === open);
  const found = constructorsOpened[at];
  const state = featureCommand();
  if (found && state && found.state.kind === state.kind) {
    constructorsOpened = constructorsOpened.slice(0, at);
    putCommand(found.state);
  }
  closePointDialog();
}
/** OK of a Point, Plane or Vector dialog: the dialog under it comes back, holding the object made. */
export function closePointDialog(): void {
  const open = store.get().pointDialog;
  const embedding = open ? embeddingOf(open) : null;
  let state = featureCommand();
  const def = defOf(state);
  // After a Cancel the dialog is back as it was before, without the point being built.
  if (embedding !== null && state && def && state.values[`${embedding}.embedding`]) {
    const closed = closeEmbedding(def, state, embedding, context());
    if ("refused" in closed) return putCommand({ ...state, error: closed.refused });
    state = closed;
  }
  constructorsOpened = constructorsOpened.filter((entry) => entry.dialog !== open);
  const id = constructorScope();
  const cut = id.lastIndexOf(NESTED);
  const parent = cut > 0 && state ? commandRows(state).find((row) => "id" in row && row.id === id.slice(0, cut)) : undefined;
  store.set({ pointDialog: parent?.row === "plane" || parent?.row === "vector" ? `${parent.row}:${parent.id}` : parent?.row === "point" ? parent.id : null });
  if (state) putCommand(state);
}

// --- radial menus -------------------------------------------------------------------

/**
 * What the right button held down offers: on an object, its commands; in a dialog, its buttons;
 * elsewhere view radial, the rendering styles and Fit. Eight places, clockwise from the top.
 */
function radialMenu(pick: Pick | null): { title: string; items: (RadialItem | null)[] } {
  const { command, measure, renderStyle } = store.get();
  const style = (chosen: RenderStyle): RadialItem => ({ label: RENDER_STYLES.find(({ style: entry }) => entry === chosen)!.label, action: () => setRenderStyle(chosen), disabled: renderStyle === chosen });
  // The four straight directions keep the places the blind flicks were learnt on; positions are not verified. Face Analysis, absent, would take the last place.
  const view: (RadialItem | null)[] = [{ label: "Fit", action: fitView }, style("studio"), style("shadedEdges"), style("staticWireframe"), style("shaded"), style("hiddenWireframe"), style("wireframe"), null];
  if (editor || measure) return { title: "View", items: view };
  if (command) {
    const { complete } = commandState(command);
    return { title: commandTitle(command), items: [{ label: "OK", action: () => void confirmCommand(), disabled: !complete }, null, { label: "Apply", action: () => void confirmCommand(true), disabled: !complete || command.kind === "createSketch" || (command as CommandState).editing !== null }, null, { label: "Cancel", action: cancelFromMenu }, null, { label: "Fit", action: fitView }, null] };
  }
  const target = targetOf(pick);
  const id = target?.kind === "feature" ? target.id : target ? ownerOf3d(target) : null;
  const found = feature(id);
  if (!target || !found) return { title: "View", items: view };
  const hidden = featureHidden(found);
  return {
    title: featureLabel(found),
    items: [
      { label: found.type === "sketch" ? "Edit Sketch" : "Edit Parameters", action: () => editFeature(found.id), disabled: !hasDialog(found) },
      null,
      { label: hidden ? "Show" : "Hide", action: () => setFeatureHidden(found.id, !hidden), disabled: hidden === null },
      { label: "Information", action: () => showInformation({ kind: "feature", id: found.id }) },
      { label: "Delete", action: () => requestDelete([found.id]) },
      null,
      { label: found.suppressed ? "Unsuppress" : "Suppress", action: () => void toggleSuppressed(found.id) },
      null,
    ],
  };
}

/** Copy Value of a result of Measure: on the clipboard, to paste in a dimension of the sketch or any field. */
export function copyMeasuredValue(result: { label: string; value: string }): void {
  const text = copiedValue(result.value);
  const copied = () => store.set({ status: `${result.label} ${text} copied: paste it in a dimension or a field` });
  const refused = () => store.set({ status: "The clipboard refused the value: select it in the Results and copy it" });
  if (!navigator.clipboard) return refused();
  void navigator.clipboard.writeText(text).then(copied, refused);
}

/** A radial menu with what would change a model greyed while another window's sketch waits. */
function consulted<M extends { items: ({ label: string; disabled?: boolean } | null)[] }>(menu: M): M {
  const { consultation } = store.get();
  if (!consultation) return menu;
  return { ...menu, items: menu.items.map((item) => (item && refusedInConsultation(item.label, consultation) ? { ...item, disabled: true } : item)) };
}

/** The right button held in the graphics window, or flicked: Radial menus and their blind gesture. */
export function radial(event: RadialEvent, pointer: PointerInfo): void {
  const open = store.get().radial;
  if (event.phase === "open") {
    closePopups();
    const menu = consulted(radialMenu(event.pick));
    const target = store.get().command || store.get().measure || editor ? null : targetOf(event.pick);
    if (target && !store.get().selection.some((other) => sameTarget(other, target))) select(target, false, true);
    store.set({ radial: { x: pointer.x, y: pointer.y, ...menu, active: null }, shortcutAt: null });
  } else if (event.phase === "move") {
    const active = radialSector(event.dx, event.dy);
    if (open && open.active !== active) store.set({ radial: { ...open, active } });
  } else if (event.phase === "cancel") store.set({ radial: null });
  else {
    const items = event.phase === "flick" ? consulted(radialMenu(event.pick)).items : (open?.items ?? []);
    const sector = radialSector(event.dx, event.dy);
    const item = sector === null ? null : items[sector];
    store.set({ radial: null });
    if (!item) return void (event.phase === "flick" && store.set({ status: "No command in that direction" }));
    if (item.disabled) return store.set({ status: `${item.label} is not available here` });
    item.action();
  }
}

/** An engine message in the user's words. */
export const readable = (text: string): string => friendly(text);
