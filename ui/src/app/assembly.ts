// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { Vector3 } from "three";
import { heldFileOf, loadOptions } from "./loadOptions";
import { consultationReason } from "./consultation";
import type { Context } from "../commands/model";
import { linksAtAssembly } from "../commands/assemblyFeatures";
import { noteComponentsCopied } from "./bodyClipboard";
import type { ComponentClipboard } from "../engine/client";
import type { AssemblyComponent, ClearanceException, ComponentFreedom, InterpartLink, AssemblyRef, AssemblyState, ConstraintOutcome, EntityNames, Frame, Mesh, MoveOutcome, PartLook, Vec2, Vec3, WorkPart } from "../engine/types";
import { facePatches, placedPatches, type FacePatch } from "./simulationModel";
import { draggedDistance, snapHandle } from "../viewport/handles";
import type { Pick } from "../viewport/picking";
import type { BodyLook } from "../viewport/visualMaterials";
import { ABSOLUTE_CSYS_DISPLAY, CSYS_DISPLAY, FIRST_COMPONENT_DATUM, type ComponentInstance, type CsysDisplay, type PointerInfo, type DatumObject, type DatumSystem, type ViewportScene } from "../viewport/ViewportScene";
import { takeDecodedFacets } from "./facets";
import { componentRepresentation, factsOfParts, loadStateTargets } from "./navigatorColumns";
import { componentSetItems, loadPartSets, shownMesh } from "./arrangements";
import { pathKey, promotedBodyMoves, type PromotedMove } from "./explosionModel";
import { animationOverride } from "./animationFrame";
import { explodedMatrix, explodedViewOf, leaveExplodedView, openEditExplosion, shownExplosion, unexplodeComponents } from "./explosions";
import { MOVE_ANGLE_HANDLE, MOVE_DISTANCE_HANDLE, motionHandles, reversedAxis, activeWorkPart, brokenFormula, componentsHeld, constraintsToShow, withException, type ClearanceSet, type LinkBrowserDialog, type ShowHideConstraintsDialog, isOpening, openingBatches, inWorkFrame, locationFrame, NO_TURN, placedAxes, placedMatrix, type NewComponentDialog, type SnappedPoint, backgroundAssemblyCommands, addCount, meshExtent, placedChoices, scatteredOrigins, UndoTrail, linkCopies, locateEntity, withoutBodies, withPartCounts, componentAt, insideWorkPart, canonicalRef, closedEdgeOfFace, componentDatumsOf, constraintObjectPicks, constraintInputOf, constraintSteps, furtherBonds, moveOptionsOf, nextMoveStep, type CsysChoice, constraintStatusLabel, constraintTitle, datumChoices, DYNAMIC_HANDLE, dynamicHandles, editDialogOf, highlightsOf, loadedParts, motionOf, objectCount, occurrenceOf, originOf, placementOf, refOf, takesComponents, withComponent, withObject, withoutActive, type AddComponentDialog, type ComponentDatum, type PartDatums, type AssemblyPickRef, type ClearanceDialog, type ConstraintObject, type ConstraintsDialog, type InterferenceDialog, type LinkFeature, type MoveComponentDialog, type PartChoice, type ReferenceChoice, type ReplaceComponentDialog, type MakeUniqueDialog, type MirrorAssemblyDialog, mirrorProblem, mirrorRows, planarFace, replacedComponents, uniqueRows, uniqueNameProblem } from "./assemblyModel";
import { activeNeedsCamera, closePart, componentWindowItems, displayPart, noteFramedWhileOpening } from "./partWindows";
import { choosePatternReference, closeStalePatternEdit, designatePatternObject, editComponentPattern, openPatternComponent, patternDialog, patternLabel, patternsOf, componentPatternApply } from "./componentPatterns";
import { selectionWithGroup } from "./navigatorTree";
import { pickRow } from "./rangeSelect";
import { clipboardLabel, clipboardTargets, copiedStatus, pastedStatus, pasteOutcome, pasteRefusal } from "./componentClipboard";
import { componentMenuItems, showAllChanges, type ComponentMenuContext } from "./componentMenuModel";
import { actedOn, constraintsHiddenAfter } from "./menuTargets";
import { defaultCarry, mirrorBrought, patternsHolding } from "./componentPatternModel";
import { componentPropertiesApply, openComponentProperties, syncComponentProperties } from "./componentProperties";
import { componentLooks, displayOverrideOf, occurrenceFaceDisplay } from "./componentPropertiesModel";
import { constraintSymbols, convertChoices, freedomMarks, freedomStatus, meshBox, placePoint, type ConstraintSymbol, type ConvertChoice, type FreedomMarks } from "./constraintSymbols";
import { missingParts } from "./partFiles";
import { undrawnStatus } from "./undrawnFaces";
import { offerFamilyMember, offerSiblings } from "./partFamilies";
import { openEditReusable, reusableTarget } from "./reuseLibrary";
import { boxEdges, openElsewhere, placeholderBoxes } from "./partFilesModel";
import { openPartUses } from "./saveParts";
import { cancelCommand, replaceSelection, locationSnap, objectPointSnap, download, drawnBody, engine, featureLabel, fitView, JOIN_FADE, ownerOfName, COMPONENT_TOLERANCE, LINEAR_DEFLECTION, refresh, run, showDocument, sketchInProgress, stepPicksComponentGeometry, syncHighlights, takeComponentForCommand } from "./controller";
import { assemblyCandidates, geometryInComponentLabel, nestedComponentLabel, samePath, type ComponentHit } from "./quickPickModel";
import { POINT_SNAP_LABELS, type PointSnapType } from "./snapPoints";
import { edgePolyline, placedPolyline, type EdgePolyline } from "./edgePolylines";
import { constraintPointRef, constraintPointStep, inPart } from "./pointSteps";
import type { ShortcutAction, ShortcutComponent } from "./shortcutBar";
import { store, type MenuItem, type Target, type TypeFilter } from "./store";
import { filtersOf, firstAccepted, uniqueBy } from "./typeFilters";
import { bodyRowLabel } from "./bodyList";
import { movedBy } from "./spaceMoveModel";
import { checkedDrag, dragCollision, dynamicDragged, motionBetween } from "./moveDragModel";
import { ComponentDrag, dragMotion, movedComponentAt, movedComponentPath, moveLevel, turnsOnly } from "./componentDragModel";
import { bodyOfComponentFace, componentBodies, componentBodyFacesOf, pickedComponentPath, type PartBodies } from "./assemblySelection";
import { componentBodyKey } from "./measureItems";

const IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
/** The key the solids kept by an interference analysis are drawn under, no document having it. */
const COMMON = -1;
/** The solids two components have in common, from the last interference or clearance analysis shown. */
let common: Mesh | null = null;

let viewport: ViewportScene | null = null;
/** The mesh of each part shown, by its document, and the revision it was made from. */
const meshes = new Map<number, { revision: number; mesh: Mesh | null }>();
/** Names the interface knows a part by when the engine has none: the file it was saved to. */
const labels = new Map<number, string>();
/** The components Add Component is about to place, drawn translucent where they would go. */
let placing: { doc: number; offset: Vec3 }[] = [];
let dragStart: { component: number[]; handle: number[] | null } | null = null;
let motionBase = 0;
let motionTurn = 0;
/** True while a solve is being shown: components that moved glide to their new place instead of jumping. */
let glide = false;

export async function gliding(action: () => Promise<void>): Promise<void> {
  glide = true;
  try {
    await action();
  } finally {
    glide = false;
  }
}

/** A Fit asked while changes of placement are in flight is done again once they are drawn. */
let refitWanted = false;
export const refitAfterPlacement = (): void => void (refitWanted = true);

/** Undo and Redo in chronological order across the work part and the displayed assembly; its steps in flight are the changes of placement. */
export const workTrail = new UndoTrail();
export const placementPending = (): boolean => workTrail.pending;
let seenWork: { doc: number; revision: number } | null = null;
let replaying = false;
export const replayingHistory = (on: boolean): void => void (replaying = on);

/**
 * Called once the assembly is read again: a new revision of the work part's part, not made by Undo,
 * Redo or a change of placement (which moves what its links copied), is a step of the work part.
 */
export function noteWorkRevision(): void {
  const work = workPart();
  const revision = work ? store.get().assembly?.parts.find((part) => part.doc === work.doc)?.revision : undefined;
  if (!work || revision === undefined) {
    seenWork = null;
    workTrail.clear();
    return;
  }
  if (seenWork?.doc === work.doc && seenWork.revision !== revision && !replaying && !workTrail.pending) workTrail.record(work.doc);
  seenWork = { doc: work.doc, revision };
}

/** `action` returns the document that took the step, null when it took none, or nothing for the displayed assembly. */
export function runPositioning(action: () => Promise<number | null | void>): Promise<void> {
  workTrail.begin();
  const displayed = store.get().doc;
  return run(async () => {
    const stepped = await action();
    const doc = stepped === undefined ? displayed : stepped;
    if (workPart() && doc !== null) workTrail.record(doc);
  }).finally(() => {
    workTrail.end();
    if (!workTrail.pending && refitWanted) {
      refitWanted = false;
      fitView();
    }
  });
}

/** The component the displayed assembly models in, or null while it is the assembly itself. */
export const workPart = () => activeWorkPart(store.get().assembly as (AssemblyState & { workPart?: WorkPart }) | null);
/** The units of the part a dialog models in: the work part's, else the displayed part's. */
export function workUnits(): "mm" | "in" {
  const work = workPart();
  const found = work ? componentAt(store.get().assembly?.components ?? [], work.occurrence) : undefined;
  return found?.units ?? store.get().document?.units ?? "mm";
}
export const workPartLabel = (): string | null => {
  const work = workPart();
  if (!work) return null;
  const found = componentAt(store.get().assembly?.components ?? [], work.occurrence);
  return found ? found.name || found.partName : `Component ${work.occurrence.join("/")}`;
};

/** With a component as the work part, where the references of a feature command find what is picked. */
export function assemblyContext(atAssembly = false): Context["inAssembly"] {
  // A feature of the assembly itself (a promoted body, an assembly cut) reads components while the assembly is the work part.
  const work = workPart() ?? (atAssembly && (store.get().assembly?.components.length ?? 0) > 0 ? { occurrence: [] as number[] } : null);
  const occurrences = store.get().assembly?.occurrences;
  if (!work || !occurrences) return undefined;
  return {
    work: work.occurrence,
    locate: (kind, id) => {
      const at = locateEntity(occurrences, kind, id);
      const names = at ? partNames.get(at.doc) : undefined;
      return at && names ? { path: at.path, local: at.local, names, matrix: at.matrix } : null;
    },
  };
}

/** The faces in the assembly of a body of the part a component shows, or of all its bodies. */
export function componentBodyFaces(path: readonly number[], body?: string): Pick[] {
  const occurrence = store.get().assembly?.occurrences.find((each) => samePath(each.path, path));
  const names = occurrence ? partNames.get(occurrence.doc) : undefined;
  if (!occurrence || !names) return [];
  return names.bodies
    .filter((range) => body === undefined || range.name === body)
    .flatMap((range) => Array.from({ length: range.faceCount }, (_, k): Pick => ({ kind: "face", id: occurrence.faceBase + range.firstFace + k })));
}

/** The mesh and names of the part a component shows, and where the component places it. */
export function componentMeshOf(path: readonly number[]): { mesh: Mesh; names: EntityNames; matrix: readonly number[]; faceBase: number } | null {
  const occurrence = store.get().assembly?.occurrences.find((each) => samePath(each.path, path));
  const names = occurrence ? partNames.get(occurrence.doc) : undefined;
  const mesh = occurrence ? meshes.get(occurrence.doc)?.mesh : undefined;
  return occurrence && names && mesh ? { mesh, names, matrix: occurrence.matrix, faceBase: occurrence.faceBase } : null;
}

/** Up to `count` places on faces of the part a component shows, by their names in the part, placed in the assembly; `body` limits them to one body. */
export function componentFacePatches(path: readonly number[], body: string | undefined, faces: readonly string[], count?: number): FacePatch[] {
  const occurrence = store.get().assembly?.occurrences.find((each) => samePath(each.path, path));
  const names = occurrence ? partNames.get(occurrence.doc) : undefined;
  const mesh = occurrence ? meshes.get(occurrence.doc)?.mesh : undefined;
  if (!occurrence || !names || !mesh) return [];
  const range = body === undefined ? undefined : names.bodies.find((each) => each.name === body);
  const ids = names.faces.flatMap((name, k) => (faces.includes(name) && (!range || (k + 1 >= range.firstFace && k + 1 < range.firstFace + range.faceCount)) ? [k + 1] : []));
  return placedPatches(facePatches(mesh, ids, count), occurrence.matrix);
}

/** The diagonal of the box around the components drawn, in the assembly. */
export function componentsDiagonal(): number {
  const lo: Vec3 = [Infinity, Infinity, Infinity];
  const hi: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (const occurrence of store.get().assembly?.occurrences ?? []) {
    const extent = meshExtent(meshes.get(occurrence.doc)?.mesh);
    if (!extent || occurrence.path.length === 0) continue;
    for (const corner of [0, 1, 2, 3, 4, 5, 6, 7]) {
      const local: Vec3 = [corner & 1 ? extent.hi[0] : extent.lo[0], corner & 2 ? extent.hi[1] : extent.lo[1], corner & 4 ? extent.hi[2] : extent.lo[2]];
      const [placed] = placedPatches([{ centre: local, normal: [0, 0, 1] }], occurrence.matrix);
      for (let a = 0; a < 3; a++) [lo[a], hi[a]] = [Math.min(lo[a]!, placed!.centre[a]!), Math.max(hi[a]!, placed!.centre[a]!)];
    }
  }
  return lo[0] === Infinity ? 0 : Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]);
}

/** Read again only when the assembly state is replaced, which every refresh does after the features of its parts are read. */
let elsewhereHeld: { assembly: unknown; value: Context["elsewhere"] } | null = null;

/** With a component as the work part, the sketches and point features the other components show, which a link may copy. */
export function elsewhere(): Context["elsewhere"] {
  const assembly = store.get().assembly;
  if (elsewhereHeld?.assembly === assembly) return elsewhereHeld.value;
  // With the displayed assembly as the work part, every component is elsewhere.
  const work = workPart() ?? ((assembly?.components.length ?? 0) > 0 ? { occurrence: [] as number[], doc: store.get().doc } : null);
  const occurrences = assembly?.occurrences;
  let value: Context["elsewhere"];
  if (work && occurrences) {
    const of = (type: string, word: string) =>
      occurrences.flatMap((occurrence) => {
        if (occurrence.path.length === 0 || (work.occurrence.length > 0 && insideWorkPart(occurrence.path, work.occurrence)) || occurrence.doc === work.doc || !occurrence.visible) return [];
        const shown = occurrence.features ?? null;
        return (partFeatures.get(occurrence.doc) ?? [])
          .filter((feature) => feature.type === type && !feature.suppressed && (shown === null || shown.includes(feature.id)))
          .map((feature) => ({ occurrence: [...occurrence.path], id: feature.id, label: `${(feature as { name?: string }).name || `${word} (${feature.id})`} of ${componentPathLabel(occurrence.path)}` }));
      });
    value = { sketches: of("sketch", "Sketch"), points: of("point", "Point"), label: componentPathLabel };
  }
  elsewhereHeld = { assembly, value };
  return value;
}

/** Make Work Part: the component at `path`, or the displayed assembly with an empty path. */
export function makeWorkPart(path: number[]): void {
  const { doc } = store.get();
  if (doc === null) return;
  const current = workPart()?.occurrence ?? [];
  if (current.length === path.length && current.every((id, index) => path[index] === id)) return;
  if (path.length > 0) leaveExplodedView("Make Work Part");
  void run(async () => {
    await cancelCommand();
    const dirty = store.get().dirty;
    await engine.setWorkPart(doc, path);
    workTrail.clear();
    seenWork = null;
    // Cleared before the refresh, which draws the components once with it.
    store.set({ selection: [] });
    await refresh({ workPartOnly: true });
    const label = workPartLabel();
    store.set({ dirty, menu: null, status: label ? `${label} is the work part` : "The assembly is the work part" });
  });
}

/** Make Work Part asked by a journal, inside a run that refreshes the window once it ends: what the command resets, without its status. */
export async function setWorkPartFromJournal(doc: number, path: number[]): Promise<void> {
  if (path.length > 0) leaveExplodedView("Make Work Part");
  await engine.setWorkPart(doc, path);
  workTrail.clear();
  seenWork = null;
  store.set({ selection: [] });
}

/** The snap found by the last hover, which a click at the same pixel takes without casting again. */
let lastSnap: { x: number; y: number; point: SnappedPoint } | null = null;
let detachView: (() => void) | null = null;

export function attachAssemblyViewport(scene: ViewportScene | null): void {
  detachView?.();
  viewport = scene;
  // The snap kept for a click is that of a pixel: another view puts another point under it.
  const detachSnap = scene?.onViewChange(() => void (lastSnap = null));
  const detachMotion = scene?.onMotionEnd(drawComponents);
  detachView = scene ? () => { detachSnap?.(); detachMotion?.(); } : null;
  drawComponents();
}

export function rememberLabel(doc: number | null, label: string): void {
  if (doc !== null) labels.set(doc, label);
}

/** Documents replaced by a file opened keep their ids: what was made from them before is dropped. */
export function forgetReplacedParts(docs: readonly number[]): void {
  for (const doc of docs) {
    meshes.delete(doc);
    partDatums.delete(doc);
  }
}

async function ensureMesh(doc: number, revision: number, bodies: number): Promise<void> {
  const held = meshes.get(doc);
  if (held && held.revision === revision) return;
  meshes.set(doc, { revision, mesh: bodies > 0 ? (await engine.tessellateParts([doc], COMPONENT_TOLERANCE))[0]! : null });
}

/**
 * Parts per meshing request: the engine answers nothing else while it meshes, and holds every mesh
 * of a request at once, so a large assembly goes in several short requests.
 */
const MESH_BATCH = 16;

/**
 * An assembly being opened, drawn part by part as their meshes come: its occurrences whose part has a mesh are
 * drawn, the others wait. Null outside an opening, and for a reading that meshes at most one part, as after an edit.
 */
let opening: AssemblyState | null = null;

/** True when the parts were drawn as an assembly being opened, as their meshes came. */
async function meshParts(parts: readonly { doc: number; part: string; revision: number; bodies: number; loadState?: "lightweight" | "exact" }[], shown?: AssemblyState): Promise<boolean> {
  const stale = parts.filter((part) => meshes.get(part.doc)?.revision !== part.revision);
  for (const part of stale) if (part.bodies === 0) meshes.set(part.doc, { revision: part.revision, mesh: null });
  // The facets the saved picture decoded are the mesh the engine would send: it is what they were made of.
  for (const part of stale) {
    const mesh = takeDecodedFacets(part.part);
    if (mesh && part.bodies > 0 && part.loadState === "lightweight") meshes.set(part.doc, { revision: part.revision, mesh });
  }
  const meshed = stale.filter((part) => part.bodies > 0 && meshes.get(part.doc)?.revision !== part.revision);
  if (shown === undefined || !isOpening(meshed, meshes)) {
    for (let first = 0; first < meshed.length; first += MESH_BATCH) {
      const batch = meshed.slice(first, first + MESH_BATCH);
      const made = await engine.tessellateParts(batch.map((part) => part.doc), COMPONENT_TOLERANCE);
      batch.forEach((part, k) => meshes.set(part.doc, { revision: part.revision, mesh: made[k]! }));
    }
    noteUndrawn(meshed);
    return false;
  }
  opening = shown;
  let framed = false;
  let first = 0;
  try {
    for (const size of openingBatches(meshed.length, 1, MESH_BATCH)) {
      store.set({ pageProgress: { stage: "drawing", done: first, total: meshed.length } });
      const batch = meshed.slice(first, first + size);
      const made = await engine.tessellateParts(batch.map((part) => part.doc), COMPONENT_TOLERANCE);
      batch.forEach((part, k) => meshes.set(part.doc, { revision: part.revision, mesh: made[k]! }));
      first += size;
      drawComponents();
      if (!framed && viewport && activeNeedsCamera()) {
        viewport.setStandardView("trimetric", false);
        viewport.fit(false);
        noteFramedWhileOpening();
        framed = true;
      }
    }
  } finally {
    opening = null;
    store.set({ pageProgress: null });
  }
  noteUndrawn(meshed);
  return true;
}

const detailsHeld = (part: { doc: number; revision: number; loadState?: "lightweight" | "exact" }): boolean =>
  part.loadState === "lightweight" ? lightweightAt.get(part.doc) === part.revision && partDatums.get(part.doc)?.revision === -1 && partNames.has(part.doc) : partDatums.get(part.doc)?.revision === part.revision;

/** Parts whose details are asked together: the engine answers one request at a time, and the next is already waiting. */
const DETAILS_IN_FLIGHT = 4;
/** While the parts are read, the components are drawn again this often, so that their colours come as they are read. */
const DETAILS_REDRAW_MS = 1000;

/**
 * The datums, names and looks of the parts of an assembly being opened, counted in the progress shown.
 * The engine's last report is of the meshing and these requests never replace it: without a count of
 * their own the busy panel says the meshing goes on, with nothing moving, until the last part is read.
 */
async function readOpenedParts<P extends { doc: number }>(parts: readonly P[], shown: AssemblyState, read: (part: P) => Promise<unknown>): Promise<void> {
  if (parts.length === 0) return;
  opening = shown;
  let done = 0;
  let next = 0;
  let drawnAt = performance.now();
  store.set({ pageProgress: { stage: "details", done, total: parts.length } });
  const worker = async (): Promise<void> => {
    while (next < parts.length) {
      await read(parts[next++]!);
      done++;
      store.set({ pageProgress: { stage: "details", done, total: parts.length } });
      if (performance.now() - drawnAt >= DETAILS_REDRAW_MS) {
        drawnAt = performance.now();
        drawComponents();
      }
    }
  };
  try {
    await Promise.all(Array.from({ length: Math.min(DETAILS_IN_FLIGHT, parts.length) }, worker));
    drawComponents();
  } finally {
    opening = null;
    store.set({ pageProgress: null });
  }
}

function noteUndrawn(parts: readonly { doc: number }[]): void {
  const status = undrawnStatus(parts.map((part) => meshes.get(part.doc)?.mesh));
  if (status) store.set({ status });
}

/** The datums of each part shown, in the part's coordinates, and how its coordinate systems are drawn. */
const partDatums = new Map<number, PartDatums & { revision: number }>();
/** The datums of the components drawn now, by the id their picks report. */
let componentDatums = new Map<number, ComponentDatum>();
/** The persistent names of the faces, edges and vertices of each part shown, which stored constraints refer to. */
const partNames = new Map<number, EntityNames>();
export const partEntityNames = (doc: number): EntityNames | undefined => partNames.get(doc);
/** The features of each part shown, read for the bodies its links copy (`linkCopies`). */
const partFeatures = new Map<number, readonly LinkFeature[]>();
/**
 * How each part's bodies and faces are drawn, read with its state; a lightweight part's are read from its
 * facets (`doc.looks`), which builds nothing.
 */
const partLooks = new Map<number, readonly BodyLook[]>();

/** By part, then by the first face of a body: the name its file gave it. */
const partBodyTitles = new Map<number, Map<number, string>>();

/** By part, the first faces of the bodies hidden in the part itself: hidden in every assembly that uses it. */
const partHiddenBodies = new Map<number, ReadonlySet<number>>();

function keepBodyTitles(doc: number, bodies: readonly { firstFace: number; attributes?: { name?: string; visible?: boolean } }[]): void {
  partHiddenBodies.set(doc, new Set(bodies.filter((body) => body.attributes?.visible === false).map((body) => body.firstFace)));
  partBodyTitles.set(doc, new Map(bodies.flatMap((body) => (body.attributes?.name ? [[body.firstFace, body.attributes.name] as const] : []))));
  store.set({ componentBodiesRead: store.get().componentBodiesRead + 1 });
}

const lookOf = ({ firstFace, faceCount, visual, attributes }: PartLook): BodyLook => ({ firstFace, faceCount, ...(visual ? { visual } : {}), ...(attributes.color ? { colour: attributes.color } : {}), ...(attributes.translucency ? { translucency: attributes.translucency } : {}) });

/** The revision of each lightweight part whose names were read from its facets. */
const lightweightAt = new Map<number, number>();

async function lightweightNames(doc: number, revision: number): Promise<void> {
  if (lightweightAt.get(doc) === revision && partDatums.get(doc)?.revision === -1 && partNames.has(doc)) return;
  // Revision -1: once exact, the datums are read.
  partDatums.set(doc, { revision: -1, wire: { planes: [], axes: [], systems: [] }, csys: {} });
  partFeatures.delete(doc);
  const [names, looks] = await Promise.all([engine.entityNames(doc), engine.partLooks(doc)]);
  partLooks.set(doc, looks.map(lookOf));
  partNames.set(doc, names);
  keepBodyTitles(doc, looks);
  lightweightAt.set(doc, revision);
}

async function ensureDatums(doc: number, revision: number): Promise<void> {
  if (partDatums.get(doc)?.revision === revision) return;
  // A component's datums, features and looks need no measure: an imported part would integrate each of its bodies.
  const [wire, state] = await Promise.all([engine.wireframe(doc), engine.partDocumentState(doc, false)]);
  const csys: Record<number, CsysDisplay> = {};
  for (const [id, settings] of Object.entries(state.csysDisplay ?? {})) {
    const base = Number(id) === 0 ? ABSOLUTE_CSYS_DISPLAY : CSYS_DISPLAY;
    csys[Number(id)] = { size: settings.size ?? base.size, width: settings.width ?? base.width, color: settings.color ?? null };
  }
  partDatums.set(doc, { revision, wire, csys, ...(state.absoluteCsys === false ? { absoluteCsys: false } : {}) });
  partFeatures.set(doc, state.features);
  partLooks.set(doc, state.bodies.map(({ firstFace, faceCount, visual, attributes }) => lookOf({ firstFace, faceCount, attributes: attributes ?? {}, ...(visual ? { visual } : {}) })));
  partNames.set(doc, await engine.entityNames(doc));
  keepBodyTitles(doc, state.bodies);
}

/**
 * The datums of the components of an assembly not displayed, drawn in its window beside the displayed
 * part: placed as `drawComponents` places those of the displayed assembly, which has the work part.
 */
export async function placedComponentDatums(assembly: { parts: AssemblyState["parts"]; occurrences: AssemblyState["occurrences"] }, doc: number, revisionOf: (part: { doc: number; revision: number }) => number): Promise<{ objects: DatumObject[]; systems: DatumSystem[] }> {
  for (const part of assembly.parts) if (part.doc !== doc) await ensureDatums(part.doc, revisionOf(part)).catch(() => partDatums.delete(part.doc));
  const { objects, systems } = componentDatumsOf(assembly.occurrences, partDatums, { firstId: FIRST_COMPONENT_DATUM, hidden: new Set(store.get().hiddenComponentTypes), label: (id) => assembly.occurrences.find((each) => each.path.length === 1 && each.path[0] === id)?.part ?? `Component ${id}`, csys: CSYS_DISPLAY, absolute: ABSOLUTE_CSYS_DISPLAY });
  return { objects, systems };
}

/**
 * Edit with Rollback in a work part: the work part drawn, picked and named as it was before the edited
 * feature. The revisions held are forgotten, so that the next reading of the assembly draws it as it is.
 */
export function showWorkPartBefore(mesh: Mesh | null, names: EntityNames | null): void {
  const work = workPart();
  const assembly = store.get().assembly;
  if (!work || !assembly) return;
  meshes.set(work.doc, { revision: -1, mesh });
  const datums = partDatums.get(work.doc);
  if (datums) datums.revision = -1;
  const rolled = names ?? { faces: [], edges: [], vertices: [], bodies: [] };
  partNames.set(work.doc, rolled);
  const occurrences = withPartCounts(assembly.occurrences, work.doc, { faces: rolled.faces.length, edges: rolled.edges.length, vertices: rolled.vertices.length });
  store.set({ assembly: { ...assembly, occurrences } });
  drawComponents();
}

/** What of the work part's absolute Datum Coordinate System is hidden ("csys", "XY", "XZ", "YZ"), or null while the assembly is its own work part. */
export function workAbsoluteHidden(): string[] | null {
  const work = workPart();
  return work ? (store.get().hiddenWorkDatums[work.doc] ?? []) : null;
}

/** Hides or shows, while a component is the work part, its absolute Datum Coordinate System ("csys") or one of its planes, drawn where the component is. */
export function setWorkAbsoluteHidden(key: string, hidden: boolean): void {
  const work = workPart();
  if (!work) return;
  const all = store.get().hiddenWorkDatums;
  const without = (all[work.doc] ?? []).filter((each) => each !== key);
  store.set({ hiddenWorkDatums: { ...all, [work.doc]: hidden ? [...without, key] : without } });
  drawComponents();
}

/** The faces, edges, vertices and bodies of the work part, as its features name them. */
export const workPartNames = (): EntityNames | null => {
  const work = workPart();
  return work ? (partNames.get(work.doc) ?? null) : null;
};

/** A datum of a component, drawn in the graphics window, that a pick designates. */
export const componentDatumOf = (pick: Pick | null): ComponentDatum | undefined => ((pick?.kind === "datum" || pick?.kind === "axis") && pick.id >= FIRST_COMPONENT_DATUM ? componentDatums.get(pick.id) : undefined);

/** For the scenarios: the occurrences the last drawing of the components drew, and those it had to draw. */
export const componentsDrawn = { drawn: 0, occurrences: 0 };

/** For the bench: what the last `loadAssembly` spent in each step, in milliseconds of the page clock, engine replies included. */
export const assemblyLoadTimes = { meshes: 0, datums: 0, sets: 0, exploded: 0 };

/** Reads the components of the displayed part and meshes each part whose revision changed. */
export async function loadAssembly(doc: number, state: AssemblyState | undefined, revisit = false): Promise<void> {
  const shown = state && state.components.length > 0 ? state : null;
  Object.assign(assemblyLoadTimes, { meshes: 0, datums: 0, sets: 0, exploded: 0 });
  let at = performance.now();
  const lap = (step: keyof typeof assemblyLoadTimes): void => {
    const now = performance.now();
    assemblyLoadTimes[step] = now - at;
    at = now;
  };
  if (shown) {
    const parts = shown.parts.filter((part) => part.doc !== doc);
    const opened = await meshParts(parts, shown);
    lap("meshes");
    // A lightweight part has no datums to draw: reading them would build it. Its names come from its facets.
    const read = (part: (typeof parts)[number]): Promise<unknown> =>
      part.loadState === "lightweight" ? lightweightNames(part.doc, part.revision).catch(() => partNames.delete(part.doc)) : ensureDatums(part.doc, part.revision).catch(() => partDatums.delete(part.doc));
    if (opened) await readOpenedParts(parts.filter((part) => !detailsHeld(part)), shown, read);
    else for (const part of parts) await read(part);
    lap("datums");
  }
  await loadPartSets(shown, revisit);
  lap("sets");
  const explodedView = await explodedViewOf(doc, shown);
  lap("exploded");
  store.set({ assembly: shown, explodedView, ...(shown ? { assemblies: true } : {}) });
  closeStaleExplosionEdit();
  closeStalePatternEdit();
  syncComponentProperties();
}

const component = (id: number): AssemblyComponent | undefined => store.get().assembly?.components.find((each) => each.id === id);
export const componentLabel = (id: number): string => component(id)?.name || component(id)?.partName || `Component ${id}`;
const nameAt = (path: readonly number[]): string => {
  const found = componentAt(store.get().assembly?.components ?? [], path);
  return found?.name || found?.partName || `Component ${path.at(-1) ?? ""}`;
};
/** A component of any level, with its parent when it is nested: "Bracket (component of Sub-assembly A)". */
export const componentPathLabel = (path: readonly number[]): string => nestedComponentLabel(path, nameAt);
/** The top-level components of a selection: a nested component is selected for itself, never for its top-level ancestor of the same id. */
export const topComponentIds = (selection: readonly Target[]): number[] => selection.flatMap((target) => (target.kind === "component" && target.path.length === 1 ? [target.id] : []));
const holds = (target: Target | null, path: readonly number[]): boolean => target?.kind === "component" && target.path.every((id, index) => path[index] === id);
const moveDialog = (): MoveComponentDialog | null => (store.get().assemblyDialog?.kind === "moveComponent" ? (store.get().assemblyDialog as MoveComponentDialog) : null);
const addDialog = (): AddComponentDialog | null => (store.get().assemblyDialog?.kind === "addComponent" ? (store.get().assemblyDialog as AddComponentDialog) : null);
const interferenceDialog = (): InterferenceDialog | null => (store.get().assemblyDialog?.kind === "interference" ? (store.get().assemblyDialog as InterferenceDialog) : null);
const clearanceDialog = (): ClearanceDialog | null => (store.get().assemblyDialog?.kind === "clearance" ? (store.get().assemblyDialog as ClearanceDialog) : null);
const replaceDialog = (): ReplaceComponentDialog | null => (store.get().assemblyDialog?.kind === "replaceComponent" ? (store.get().assemblyDialog as ReplaceComponentDialog) : null);
const uniqueDialog = (): MakeUniqueDialog | null => (store.get().assemblyDialog?.kind === "makeUnique" ? (store.get().assemblyDialog as MakeUniqueDialog) : null);
const mirrorDialog = (): MirrorAssemblyDialog | null => (store.get().assemblyDialog?.kind === "mirrorAssembly" ? (store.get().assemblyDialog as MirrorAssemblyDialog) : null);
const constraintsDialog = (): ConstraintsDialog | null => (store.get().assemblyDialog?.kind === "constraints" ? (store.get().assemblyDialog as ConstraintsDialog) : null);

let commandSelected: readonly Pick[] = [];
let commandPreselected: readonly Pick[] | null = null;

/**
 * What the step of a command in progress has picked and what it would take under the cursor, drawn on the components.
 * `preselected` null leaves the face or edge under the cursor as the preselection.
 */
export function setCommandHighlights(selected: readonly Pick[], preselected: readonly Pick[] | null): void {
  commandSelected = selected;
  commandPreselected = preselected;
}

/** Every occurrence drawn from the mesh of its part, coloured by what is selected and preselected. */
export function drawComponents(): void {
  if (!viewport) return;
  const { hover, selection, measure, joinSides } = store.get();
  const assembly = opening ?? store.get().assembly;
  const move = moveDialog();
  const interference = interferenceDialog();
  const parts = new Map<number, Mesh>();
  for (const [doc, held] of meshes) if (held.mesh) parts.set(doc, held.mesh);
  for (const [doc, mesh] of animationOverride.meshes ?? []) parts.set(doc, mesh);
  const compared = interference && !interference.result ? [interference.first, interference.second] : [];
  const held = constraintsDialog();
  const constrained = held && takesComponents(held.type) ? [held.first, held.second, ...(held.more ?? [])].flatMap((object) => (object && "occurrence" in object.ref && object.ref.occurrence[0] !== undefined ? [object.ref.occurrence[0]] : [])) : [];
  const seed = patternDialog()?.seed ?? null;
  const mirror = mirrorDialog();
  const replacing = [...(replaceDialog()?.components ?? []), ...(uniqueDialog()?.components ?? []), ...(seed === null ? [] : [seed]), ...(mirror?.components ?? [])];
  // What Move Component and the drags act on is the component directly under the moving level that holds the occurrence.
  const level = movingLevel();
  const moverOf = (path: readonly number[]): number => movedComponentPath(path, level)?.at(-1) ?? -1;
  const chosen = (path: readonly number[], id: number) => selection.some((target) => holds(target, path)) || (move?.components.includes(moverOf(path)) ?? false) || replacing.includes(id) || compared.includes(id) || constrained.includes(id) || ofConstraint.components.includes(id);
  const constrain = constraintsDialog();
  const objects = constrain ? [constrain.first, constrain.second, constrain.first2, constrain.second2, constrain.axis].flatMap((object) => (object?.pick ? [object.pick] : [])) : mirror ? (mirror.plane?.kind === "face" ? [{ kind: "face", id: mirror.plane.id }] : []) : null;
  const ofConstraint = !objects && !move && !measure ? selectedConstraintObjects() : { picks: [], components: [] };
  const picked = measure ? measure.objects.filter((item): item is Pick => item.kind !== "location" && item.kind !== "inferredAxis") : (objects ?? [...asBodies(selection.filter((target): target is Pick => target.kind === "face" || target.kind === "edge")), ...ofConstraint.picks, ...commandSelected]);
  const under = commandPreselected ?? (hover?.kind === "face" || hover?.kind === "edge" ? asBodies([hover]) : []);
  // While the solid in common is shown, what surrounds it is seen through.
  const through = common !== null && (interference?.result ?? clearanceDialog()?.result) ? true : undefined;
  const work = store.get().preferences.emphasizeWorkPart ? (workPart()?.occurrence ?? null) : null;
  const drawnAt = new Map<string, number[]>();
  const drawnInstances = new Map<string, ComponentInstance>();
  const constraintDragged = new Map([...(dragShown ?? [])].flatMap(([id, matrix]) => {
    const found = movedComponent(id);
    return found ? [[id, motionBetween(found.matrix, matrix)] as const] : [];
  }));
  const firstMoved = move?.dragged ? movedComponent(move.components[0] ?? -1) : undefined;
  const dragMotion = move?.dragged && firstMoved ? motionBetween(movedMatrix(move, firstMoved), move.dragged) : null;
  // Highlight Collisions: what the last Apply or drag ran into is drawn as preselected.
  const stateOf = (path: readonly number[], top: number) => (chosen(path, top) ? "selected" : holds(hover, path) || (move?.collided?.includes(moverOf(path)) ?? false) ? "preselected" : "normal");
  const instances: ComponentInstance[] = (assembly?.occurrences ?? []).flatMap((occurrence): ComponentInstance[] => {
    const top = occurrence.path[0];
    if (top === undefined) return [];
    const base = explodedMatrix(occurrence.path) ?? occurrence.matrix;
    const mover = moverOf(occurrence.path);
    // Every occurrence under every component of the move goes with the drag, not the first component alone.
    const dragged = dragMotion && move?.components.includes(mover) ? movedBy(dragMotion, base) : base;
    const placed = animationOverride.matrices?.get(pathKey(occurrence.path)) ?? dragged;
    const effect = animationOverride.moves?.get(top);
    const at = effect ? movedBy(effect, placed) : placed;
    const spaced = spaceMotion?.ids.includes(mover) ? movedBy(spaceMotion.motion, at) : at;
    const matrix = constraintDragged.has(mover) ? movedBy(constraintDragged.get(mover)!, spaced) : spaced;
    drawnAt.set(pathKey(occurrence.path), matrix);
    if (!occurrence.visible || (opening && !parts.has(occurrence.doc))) return [];
    const state = stateOf(occurrence.path, top);
    const joined = joinSides?.components.find((each) => samePath(each.path, occurrence.path));
    const highlights: Map<string, "selected" | "preselected" | "source" | "target"> = new Map(highlightsOf(occurrence, picked, under));
    for (const face of joined?.target ?? []) highlights.set(`f:${face}`, "target");
    for (const face of joined?.source ?? []) highlights.set(`f:${face}`, "source");
    const count = (parts.get(occurrence.doc)?.bodyRanges.length ?? 0) / 4;
    const copies = [...linkCopies(occurrence, assembly?.occurrences ?? [], partFeatures.get(occurrence.doc) ?? [], partNames.get(occurrence.doc)?.bodies ?? []), ...hiddenBodyIndices(occurrence)].filter((index) => index < count);
    const { visualMaterial, ...shownOverride } = displayOverrideOf(assembly?.components ?? [], occurrence.path);
    const display = joinSides && !joined ? { ...shownOverride, translucency: Math.max(shownOverride.translucency ?? 0, JOIN_FADE) } : shownOverride;
    const ownLook = visualMaterial && parts.has(occurrence.doc) ? componentLooks(parts.get(occurrence.doc)!.faceRanges, visualMaterial) : null;
    const looks = ownLook ?? partLooks.get(occurrence.doc);
    const faceDisplay = faceDisplayOf(assembly?.components ?? [], occurrence.path, partNames.get(occurrence.doc)?.faces ?? []);
    const instance: ComponentInstance = { doc: shownMesh(withoutBodies(occurrence, count, copies), parts), matrix, faceBase: occurrence.faceBase, edgeBase: occurrence.edgeBase, state, translucent: through, ...display, ...(animationOverride.translucency?.has(top) ? { translucency: animationOverride.translucency.get(top)! } : {}), ...(animationOverride.colour?.has(top) ? { colour: animationOverride.colour.get(top)! } : {}), ...(looks ? { looks } : {}), ...(ownLook ? { lookKey: JSON.stringify(visualMaterial) } : {}), ...(faceDisplay ? { faceDisplay } : {}), ...(work && !insideWorkPart(occurrence.path, work) ? { dimmed: true } : {}), ...(highlights.size > 0 ? { highlights } : {}) };
    drawnInstances.set(pathKey(occurrence.path), instance);
    return [instance];
  });
  Object.assign(componentsDrawn, { drawn: instances.length, occurrences: (assembly?.occurrences ?? []).filter((each) => each.visible && each.path.length > 0).length });
  instances.push(...promotedInstances(parts, drawnAt, drawnInstances, stateOf, work));
  const add = addDialog();
  if (add) {
    const anchor = anchorOf(add);
    const axes = axesOf(add, anchor);
    placing.forEach((each, index) => instances.push({ doc: each.doc, matrix: placedMatrix(anchor.at, axes, each.offset), faceBase: 0, edgeBase: 0, state: "normal", translucent: true, placing: index }));
  }
  if (through && common) {
    parts.set(COMMON, common);
    instances.push({ doc: COMMON, matrix: IDENTITY, faceBase: 0, edgeBase: 0, state: "normal", interference: true });
  }
  viewport.setComponents(parts, instances, glide);
  viewport.setPlaceholderBoxes(placeholderBoxes(assembly?.components ?? [], new Set(missingParts().map((each) => each.part))).map(boxEdges));
  const datums = componentDatumsOf(drawnOccurrences(assembly?.occurrences ?? []), partDatums, { firstId: FIRST_COMPONENT_DATUM, hidden: new Set(store.get().hiddenComponentTypes), label: componentLabel, csys: CSYS_DISPLAY, absolute: ABSOLUTE_CSYS_DISPLAY, work: workPart()?.occurrence ?? null, entirePart: store.get().preferences.displayAsEntirePart, workHidden: new Set(workAbsoluteHidden() ?? []) });
  componentDatums = datums.table;
  viewport.setComponentDatums(datums.objects, datums.systems);
  for (const listener of drawnListeners) listener();
}

/** The faces of an occurrence's part given a colour or a translucency there, by face id of the part. */
function faceDisplayOf(components: readonly AssemblyComponent[], path: readonly number[], names: readonly string[]): ComponentInstance["faceDisplay"] {
  const own = occurrenceFaceDisplay(components, path);
  if (Object.keys(own).length === 0) return undefined;
  const faces = new Map<number, { colour?: Vec3; translucency?: number }>();
  names.forEach((name, index) => {
    const shown = own[name];
    if (shown) faces.set(index + 1, { ...(shown.color ? { colour: shown.color } : {}), ...(shown.translucency ? { translucency: shown.translucency } : {}) });
  });
  return faces.size > 0 ? { faces, key: JSON.stringify([...faces]) } : undefined;
}

/** The promoted bodies drawn moved last time: one whose component glides home stays an instance until it is there. */
let movedLastTime: ReadonlySet<number> = new Set();
/** The document and bodies `movedLastTime` is about: a body index means nothing once either changes. */
let movedLastFor = "";

/**
 * The bodies a promotion made, drawn where their components are drawn rather than with the assembly's
 * own bodies, in the state of their components and carried by their glides. Their faces and edges are
 * highlighted by the scene of the assembly, moved as they are.
 */
function promotedInstances(parts: Map<number, Mesh>, drawnAt: ReadonlyMap<string, number[]>, drawnInstances: ReadonlyMap<string, ComponentInstance>, stateOf: (path: readonly number[], top: number) => ComponentInstance["state"], work: readonly number[] | null): ComponentInstance[] {
  const { mesh, names, document, assembly, doc } = store.get();
  const bodiesKey = `${doc}:${names?.bodies.map((body) => body.name).join("\n")}`;
  if (bodiesKey !== movedLastFor) movedLastTime = new Set();
  movedLastFor = bodiesKey;
  const keep = glide || viewport?.componentsGliding() ? movedLastTime : new Set<number>();
  const moves = mesh && names && assembly && doc !== null ? promotedBodyMoves(names.bodies, document?.features ?? [], assembly.occurrences, drawnAt, keep) : new Map<number, PromotedMove>();
  movedLastTime = new Set(moves.keys());
  const instances: ComponentInstance[] = [];
  const moved = new Map<number, number[]>();
  for (const [index, { path, matrix }] of moves) {
    const display = drawnBody(names!.bodies[index]!.name);
    moved.set(index, matrix);
    if (display.hidden) continue;
    parts.set(doc!, mesh!);
    const carrier = drawnInstances.get(pathKey(path));
    const instance: ComponentInstance = { doc: shownMesh({ doc: doc!, bodies: [index] }, parts), matrix, faceBase: 0, edgeBase: 0, state: stateOf(path, path[0]!), body: index, ...(carrier ? { carrier } : {}) };
    if (display.colour) instance.colour = display.colour;
    if (display.translucency) instance.translucency = display.translucency;
    if (display.unpickable) instance.unpickable = true;
    if (work && !insideWorkPart(path, work)) instance.dimmed = true;
    instances.push(instance);
  }
  // An animation playing in a part draws the bodies its effects move where they are carried.
  if (!assembly && mesh && names && doc !== null) {
    for (const [index, matrix] of animationOverride.bodyMoves ?? []) {
      const body = names.bodies[index];
      if (!body) continue;
      moved.set(index, matrix);
      const display = viewport?.bodyDisplayOf(index) ?? drawnBody(body.name);
      if (display.hidden) continue;
      if (!parts.has(doc)) parts.set(doc, mesh);
      instances.push({ doc: shownMesh({ doc, bodies: [index] }, parts), matrix, faceBase: 0, edgeBase: 0, state: "normal", body: index, ...(display.colour ? { colour: display.colour } : {}), ...(display.translucency ? { translucency: display.translucency } : {}) });
    }
  }
  viewport?.setMovedBodies(moved);
  return instances;
}

const drawnListeners = new Set<() => void>();
/** What is written over the components (constraint symbols, degrees of freedom) follows each drawing of them. */
export function onComponentsDrawn(listener: () => void): () => void {
  drawnListeners.add(listener);
  return () => void drawnListeners.delete(listener);
}

/** The occurrences with the matrices the explosion shown draws them with. */
const drawnOccurrences = (occurrences: AssemblyState["occurrences"]): AssemblyState["occurrences"] => (store.get().explodedView ? occurrences.map((each) => ({ ...each, matrix: explodedMatrix(each.path) ?? each.matrix })) : occurrences);

/** Constraint symbols: one for each constraint not hidden, while the Constraints folder displays them. */
export function constraintSymbolsNow(): ConstraintSymbol[] {
  const { assembly, constraintsInGraphics, hiddenConstraints } = store.get();
  if (!assembly || !constraintsInGraphics) return [];
  return constraintSymbols(assembly.constraints, drawnOccurrences(assembly.occurrences).filter((occurrence) => occurrence.visible), (doc) => partNames.get(doc), (doc) => meshes.get(doc)?.mesh ?? undefined, new Set(hiddenConstraints));
}

/** The arrows and arcs of Show Degrees of Freedom, about the middle of each component they are shown for. */
export function freedomMarksNow(): FreedomMarks[] {
  const { assembly, freedomsShown } = store.get();
  if (!assembly) return [];
  return freedomsShown.flatMap((id) => {
    const found = assembly.components.find((each) => each.id === id);
    const occurrence = assembly.occurrences.find((each) => each.path.length === 1 && each.path[0] === id);
    if (!found?.dof || !occurrence) return [];
    const mesh = meshes.get(occurrence.doc)?.mesh;
    const box = mesh ? meshBox(mesh) : null;
    return [freedomMarks(found.dof, placePoint(explodedMatrix(occurrence.path) ?? occurrence.matrix, box?.centre ?? [0, 0, 0]), Math.max(box?.radius ?? 10, 1) * 1.2)];
  });
}

/** Show Degrees of Freedom; shown again for the same components, it is cleared, as a refresh clears arrows. */
export function showFreedoms(ids: number[]): void {
  const shown = store.get().freedomsShown;
  const same = ids.length > 0 && ids.length === shown.length && ids.every((id) => shown.includes(id));
  const components = ids.flatMap((id) => {
    const found = component(id);
    return found ? [found] : [];
  });
  store.set({ freedomsShown: same ? [] : ids, menu: null, status: same ? "Degrees of freedom cleared" : components.length === 0 ? "Select a component to show its degrees of freedom" : components.map(freedomStatus).join("; ") });
  drawComponents();
}

export function setConstraintShown(id: number, shown: boolean): void {
  setConstraintsShown([id], shown);
}

export function setConstraintsShown(ids: readonly number[], shown: boolean): void {
  store.set({ hiddenConstraints: constraintsHiddenAfter(store.get().hiddenConstraints, ids, shown), menu: null, status: `${ids.length === 1 ? constraintLabel(ids[0]!) : `${ids.length} constraints`} ${shown ? "shown" : "hidden"} in the graphics window` });
  drawComponents();
}

export function setConstraintsInGraphics(on: boolean): void {
  store.set({ constraintsInGraphics: on, menu: null, status: on ? "Constraints displayed in the graphics window" : "Constraints hidden in the graphics window" });
  drawComponents();
}

/** The datums of components that the open assembly dialog holds, highlighted as what it picked. */
export function assemblyDatumPicks(): Pick[] {
  const constrain = constraintsDialog();
  const move = moveDialog();
  const mirror = mirrorDialog();
  const refs = (constrain ? [constrain.first?.ref, constrain.second?.ref, constrain.first2?.ref, constrain.second2?.ref, constrain.axis?.ref] : move ? [move.vectorRef?.ref, move.toVectorRef?.ref] : mirror ? [mirror.plane?.ref] : []).flatMap((ref) => (ref ? [canonicalRef(ref)] : []));
  const held: Pick[] = [];
  for (const [id, datum] of componentDatums) if (refs.includes(canonicalRef(datum.ref))) held.push({ kind: datum.kind, id });
  if (!constrain && !move && !mirror) held.push(...selectedConstraintObjects().picks.filter((pick) => pick.kind === "datum" || pick.kind === "axis"));
  return held;
}

/** The objects of the constraint selected in the Assembly Navigator, as the graphics window shows them. */
function selectedConstraintObjects(): ReturnType<typeof constraintObjectPicks> {
  const { selectedConstraint, selectedConstraints, assembly } = store.get();
  const found = selectedConstraint === null || !assembly ? [] : assembly.constraints.filter((each) => selectedConstraints.includes(each.id));
  const objects = found.map((each) => constraintObjectPicks(each, assembly!.occurrences, (doc) => partNames.get(doc), componentDatums));
  return { picks: objects.flatMap((each) => each.picks), components: objects.flatMap((each) => each.components) };
}

/** A click on a constraint of the Constraints folder: it is selected and its objects are highlighted. */
export function selectConstraint(id: number): void {
  store.set({ selectedConstraint: id, selectedConstraints: [id], selection: [], status: constraintLabel(id) });
  syncHighlights();
}

/** The constraints of a range of rows, or one row toggled: the last of them is the one `selectedConstraint` names. */
export function selectConstraints(wanted: readonly number[], mode: "replace" | "toggle" | "add"): void {
  const { selectedConstraint, selectedConstraints } = store.get();
  const ids = [...new Set(wanted)];
  const held = selectedConstraint === null ? [] : selectedConstraints;
  const next = mode === "replace" ? [...ids] : mode === "add" ? [...held.filter((id) => !ids.includes(id)), ...ids] : ids.every((id) => held.includes(id)) ? held.filter((id) => !ids.includes(id)) : [...held, ...ids.filter((id) => !held.includes(id))];
  if (next.length === 0) return void store.set({ selectedConstraint: null, selectedConstraints: [], status: "" });
  const last = next[next.length - 1]!;
  store.set({ selectedConstraint: last, selectedConstraints: next, selection: [], status: next.length === 1 ? constraintLabel(last) : `${next.length} constraints selected` });
  syncHighlights();
}

/** A click on a constraint row among the constraint rows shown: a constraint listed under two components has a row under each. */
export function clickConstraintRow(rows: readonly { key: string; id: number }[], key: string, keys: { shift: boolean; toggle: boolean }): void {
  const pick = pickRow("constraint", rows.map((row) => row.key), key, keys);
  selectConstraints(pick.keys.flatMap((each) => rows.filter((row) => row.key === each).map((row) => row.id)), pick.mode);
}

const geometryOf = (pick: Pick | null) =>
  store.get().assembly && pick && (pick.kind === "face" || pick.kind === "edge" || pick.kind === "vertex") ? occurrenceOf(store.get().assembly!.occurrences, pick.kind, pick.id) : null;

/** The component of the displayed assembly a pick falls in, whatever the filters say. */
export const ownerOf = (pick: Pick | null): number | null => geometryOf(pick)?.path[0] ?? null;

/**
 * What a pick in a component designates. The Component filter, and no filter outside of Measure,
 * take the whole component, as Top Selection Priority does; the Face and Edge filters, and
 * Measure, take the face or the edge of the occurrence, by its id in the assembly. `undefined`
 * leaves the pick to the displayed part itself; null refuses it.
 */
export function componentPick(pick: Pick | null, filter?: TypeFilter): Target | null | undefined {
  if (filter === undefined) return firstAccepted(filtersOf(store.get()), (each) => componentPick(pick, each));
  const typeFilter = filter;
  const { selectionScope, measure } = store.get();
  if (!pick || pick.kind === "handle") return undefined;
  if (componentDatumOf(pick)) return typeFilter === "component" || selectionScope === "workPart" ? null : pick;
  const found = geometryOf(pick);
  if (!found) return typeFilter === "component" ? null : undefined;
  // Without a work part other than the displayed assembly, its components are all under it.
  const work = workPart();
  if (selectionScope === "workPart" && work && !insideWorkPart(found.path, work.occurrence)) return null;
  // The displayed assembly as the work part: its components are objects of it, their faces and edges are not.
  const ownOnly = selectionScope === "workPart" && !work;
  const constrain = constraintsDialog();
  // A command that models in a component takes the faces, edges and vertices of every component, as design in context.
  const command = store.get().command;
  const modelling = command !== null && (work !== null || linksAtAssembly(command.kind));
  if (command !== null && stepPicksComponentGeometry()) return pick;
  const geometry = measure || modelling || (constrain !== null && !takesComponents(constrain.type));
  // Under the Solid Body filter a face stands for its body: kept as the face, `selectedComponentBodies` reads the body from it.
  if (typeFilter === "body" && !geometry) return pick.kind === "face" && !ownOnly ? pick : null;
  if (typeFilter === "component" || !(geometry || typeFilter === "face" || typeFilter === "edge")) {
    const moving = moveDialog()?.step === "components" ? movedComponentPath(found.path, movingLevel()) : undefined;
    if (moving === null) return null;
    const path = moving ?? pickedComponentPath(found.path, selectionScope, work?.occurrence ?? null);
    return { kind: "component", id: path.at(-1)!, path };
  }
  return ownOnly ? null : pick;
}

const bodiesOfPart = (doc: number) => partNames.get(doc)?.bodies;

/** The bodies of component parts the selection designates, by part: a face under the Solid Body filter stands for its body, a component for all the bodies under it. */
export function selectedComponentBodies(): PartBodies[] {
  const { assembly, selection } = store.get();
  return assembly ? componentBodies(selection, assembly.occurrences, bodiesOfPart) : [];
}

/** The faces of component parts the selection holds, by part, named as each part names them. */
export function selectedComponentFaces(): { doc: number; faces: string[] }[] {
  const { assembly, selection } = store.get();
  const found = new Map<number, Set<string>>();
  for (const target of selection) {
    if (target.kind !== "face" || !assembly) continue;
    const occurrence = occurrenceOf(assembly.occurrences, "face", target.id);
    const name = occurrence ? partNames.get(occurrence.doc)?.faces[target.id - occurrence.faceBase - 1] : undefined;
    if (!occurrence || !name) continue;
    if (!found.has(occurrence.doc)) found.set(occurrence.doc, new Set());
    found.get(occurrence.doc)!.add(name);
  }
  return [...found].map(([doc, faces]) => ({ doc, faces: [...faces] }));
}

/** Under the Solid Body filter, a face of a component highlighted as its whole body. */
function asBodies(picks: readonly Pick[]): Pick[] {
  const occurrences = store.get().assembly?.occurrences;
  if (store.get().typeFilter !== "body" || !occurrences) return [...picks];
  return picks.flatMap((pick): Pick[] => {
    const faces = pick.kind === "face" ? componentBodyFacesOf(occurrences, pick.id, bodiesOfPart) : [];
    return faces.length > 0 ? faces.map((id): Pick => ({ kind: "face", id })) : [pick];
  });
}

/** For automation: the component a pick falls in and the entity's id inside its part, as `name:face:3`; empty outside components. */
export function componentProbe(pick: Pick | null): string {
  const found = geometryOf(pick);
  if (!found || !pick) return "";
  const base = pick.kind === "face" ? found.faceBase : pick.kind === "edge" ? found.edgeBase : found.vertexBase;
  return `${componentLabel(found.path[0]!)}:${pick.kind}:${pick.id - base}`;
}

/** A face or an edge of a component in words, named with its owner as QuickPick does; null for anything else. */
export function geometryLabel(pick: Pick): string | null {
  const datum = componentDatumOf(pick);
  if (datum) return datum.label;
  const found = geometryOf(pick);
  if (!found) return null;
  const kind = pick.kind as "face" | "edge" | "vertex";
  const names = partNames.get(found.doc);
  const local = pick.id - (kind === "face" ? found.faceBase : kind === "edge" ? found.edgeBase : found.vertexBase) - 1;
  const owner = ownerOfName((kind === "face" ? names?.faces : kind === "edge" ? names?.edges : names?.vertices)?.[local]);
  const made = owner === null ? undefined : partFeatures.get(found.doc)?.find((each) => each.id === owner);
  return geometryInComponentLabel(kind, made ? featureLabel(made as Parameters<typeof featureLabel>[0]) : null, componentPathLabel(found.path));
}

/**
 * The kinds of component geometry each Type Filter lets a click take as itself; every filter but
 * Face, Edge and Solid Body makes a click on a component's face or edge take the component (`componentPick`).
 * No Selection Filter is left out: its list holds all of them.
 */
const FILTERED_KINDS: Record<Exclude<TypeFilter, "none">, readonly string[]> = {
  face: ["face"],
  edge: ["edge"],
  point: [],
  datum: ["datum", "axis"],
  datumPlane: ["datum"],
  datumAxis: ["axis"],
  csys: [],
  feature: [],
  body: ["face"],
  curve: [],
  sketch: [],
  component: [],
};

/**
 * QuickPick in an assembly: what lies under the cursor in the components, as the active step,
 * the Type Filter and the Selection Scope let it be picked. Picks outside the components are left to
 * the caller.
 */
export function quickPickInComponents(picks: readonly Pick[], filter?: TypeFilter): Target[] {
  const filters = filtersOf(store.get());
  if (filter === undefined && filters.length > 1) return uniqueBy(filters.flatMap((each) => quickPickInComponents(picks, each)), (a, b) => JSON.stringify(a) === JSON.stringify(b));
  const typeFilter = filter ?? filters[0]!;
  const { assembly, selectionScope, command, measure, assemblyDialog } = store.get();
  if (!assembly) return [];
  const hits: ComponentHit[] = picks.flatMap((pick): ComponentHit[] => {
    const datum = componentDatumOf(pick);
    const path = datum ? [datum.component] : geometryOf(pick)?.path;
    return path ? [{ target: pick, path }] : [];
  });
  const work = workPart()?.occurrence ?? [];
  const point = (target: Target) => target.kind === "face" || target.kind === "edge" || target.kind === "vertex" || componentDatumOf(target as Pick) !== undefined;
  const taken = (target: Target) => point(target) && componentPick(target as Pick, typeFilter) === target;
  if (assemblyDialog) {
    const constrain = constraintsDialog();
    const move = moveDialog();
    const patterning = patternDialog();
    const mirror = mirrorDialog();
    const components = interferenceDialog() !== null || move?.step === "components" || patterning?.step === "component" || mirror?.step === "components" || (constrain !== null && takesComponents(constrain.type));
    const geometry = !components && (constrain !== null || move !== null || patterning !== null || mirror !== null || addDialog()?.location === "snap");
    return assemblyCandidates(hits, { components: components ? "top" : null, geometry: (target) => geometry && point(target), work, scope: selectionScope });
  }
  if (measure || command) return assemblyCandidates(hits, { components: null, geometry: taken, work, scope: selectionScope });
  if (typeFilter === "none") return assemblyCandidates(hits, { components: "all", geometry: (target) => point(target) && componentPick(target as Pick, typeFilter) !== null, work, scope: selectionScope });
  const kinds = FILTERED_KINDS[typeFilter];
  return assemblyCandidates(hits, {
    components: typeFilter === "face" || typeFilter === "edge" || typeFilter === "body" ? null : "all",
    geometry: (target) => kinds.includes(target.kind) && taken(target),
    work,
    scope: selectionScope,
  });
}

/** Whether the active step of an assembly dialog takes a face, an edge or a vertex of the displayed part itself (`pickRef`). */
export function dialogTakesOwnGeometry(pick: Pick): boolean {
  if (pick.kind !== "face" && pick.kind !== "edge" && pick.kind !== "vertex") return false;
  const move = moveDialog();
  return (move !== null && move.step !== "components") || addDialog()?.location === "snap";
}

/** A pick of the graphics window as a reference of the assembly, when it falls in a component. */
export function assemblyRefOf(pick: Pick): AssemblyRef | null {
  const datum = componentDatumOf(pick);
  if (datum) return datum.ref;
  return ownerOf(pick) === null ? null : { type: pick.kind as "face" | "edge" | "vertex", assemblyId: pick.id };
}

function pickRef(pick: Pick): AssemblyPickRef | null {
  const datum = componentDatumOf(pick);
  if (datum) return { kind: "reference", id: 0, label: datum.label, ref: datum.ref };
  if (pick.kind !== "face" && pick.kind !== "edge" && pick.kind !== "vertex") return null;
  const kind = pick.kind === "face" ? "Face" : pick.kind === "edge" ? "Edge" : "Vertex";
  const owner = ownerOf(pick);
  return { kind: pick.kind, id: pick.id, label: owner !== null ? `${kind} of ${componentLabel(owner)}` : kind };
}

/**
 * A component designated while an assembly dialog is open, from the graphics window or the
 * Assembly Navigator: the one place where a whole component fills the active step.
 */
function designateComponent(id: number): boolean {
  const dialog = store.get().assemblyDialog;
  if (!dialog) return false;
  // The replacement part may be designated by a component that shows it.
  if (dialog.kind === "replaceComponent" && dialog.step === "part") {
    const shown = component(id);
    if (dialog.components.some((each) => each === id || (shown !== undefined && component(each)?.part === shown.part))) store.set({ assemblyDialog: { ...dialog, error: `${componentLabel(id)} shows the part of the components to replace: designate a component of another part` } });
    else if (!shown?.loaded) store.set({ assemblyDialog: { ...dialog, error: `The part of ${componentLabel(id)} is not loaded` } });
    else store.set({ assemblyDialog: { ...dialog, part: { doc: shown.doc, name: shown.partName || shown.name }, error: "" } });
    return true;
  }
  const next = withComponent(dialog, id, componentLabel);
  if (next === null) return false;
  if (typeof next === "string") store.set({ assemblyDialog: { ...dialog, error: next } });
  else {
    if (next.kind === "interference") common = null;
    store.set({ assemblyDialog: next });
    if (next.kind === "mirrorAssembly") requestMirrorSetup();
  }
  drawComponents();
  syncAssemblyHandles();
  return true;
}

/** An object chosen for the active step of Move Component: the vector, the axis point, or a point of Point to Point. */
function designateMoveObject(move: MoveComponentDialog, object: AssemblyPickRef): void {
  if (move.step === "components") return;
  const key = move.step === "vector" ? "vectorRef" : move.step === "toVector" ? "toVectorRef" : move.step;
  store.set({ assemblyDialog: { ...move, [key]: object, step: nextMoveStep(move), error: "" } });
  syncHighlights();
  syncAssemblyHandles();
}

/** A click in the graphics window while an assembly dialog is open. */
export function assemblyClick(pick: Pick | null, at: Vec3 | null = null, pointer: PointerInfo | null = null): void {
  const dialog = store.get().assemblyDialog;
  const adding = addDialog();
  if (adding) {
    if (adding.location !== "snap" || adding.parts.length === 0) return;
    const point = pointer ? snapAtClick(pick, pointer) : null;
    if (point) {
      store.set({ assemblyDialog: { ...adding, point, following: false, error: "" }, snapHit: null });
      placePreview();
    }
    return;
  }
  if (dialog?.kind === "newComponent") {
    const body = pick && !workPart() ? ownBodyOf(pick) : null;
    if (body) updateNewComponent({ bodies: dialog.bodies.includes(body) ? dialog.bodies.filter((each) => each !== body) : [...dialog.bodies, body] });
    return;
  }
  const emptied = !pick && dialog ? withoutActive(dialog) : null;
  if (emptied) {
    if (emptied.kind === "interference") common = null;
    store.set({ assemblyDialog: emptied });
    drawComponents();
    return syncHighlights();
  }
  const constrain = constraintsDialog();
  if (constrain) return constraintClick(constrain, pick, at, pointer);
  const mirror = mirrorDialog();
  if (mirror) return mirrorClick(mirror, pick);
  const move = moveDialog();
  const patterning = patternDialog();
  if (patterning && patterning.step !== "component") {
    const object = pick ? pickRef(pick) : null;
    if (object) designatePatternObject(object);
    return;
  }
  if (move?.step === "components") {
    const found = geometryOf(pick);
    const path = found ? movedComponentPath(found.path, movingLevel()) : null;
    if (path) designateMovedComponent(move, path);
    return;
  }
  if (interferenceDialog() || clearanceDialog() || showHideDialog() || replaceDialog() || uniqueDialog() || patterning) {
    const owner = ownerOf(pick);
    if (owner !== null) designateComponent(owner);
    return;
  }
  if (!move) return;
  const pointStep = move.step !== "vector" && move.step !== "toVector";
  const snapping = pointStep && pointer !== null && !pointer.alt && store.get().pointSnap.enabled;
  const snapped = snapping ? locationSnap(pick, pointer) : null;
  const location = (at: Vec3, label: string): AssemblyPickRef => ({ kind: "location", id: 0, label: `${label} (${at.map((value) => Math.round(value * 100) / 100 + 0).join(", ")})`, at });
  if (snapped) return designateMoveObject(move, location(snapped.point.at, snapped.point.label));
  // The engine resolves a reference where the component is, not where the explosion draws it: in an explosion a point step takes coordinates only.
  if (pointStep && move.explosion !== undefined) {
    const surface = pointer && viewport ? viewport.surfacePointAt(pointer.x, pointer.y) : null;
    if (surface) return designateMoveObject(move, location(surface.at, "Point on Face"));
    if (pick) store.set({ assemblyDialog: { ...move, error: "In an explosion a point is taken where it is drawn: click a snap point or a face" } });
    return;
  }
  // With snapping on a point step takes a snap point, a vertex or a datum: an edge or a face whose snap types are off gives no point.
  const point = pick && (!snapping || pick.kind === "vertex" || componentDatumOf(pick)) ? pickRef(pick) : null;
  if (point) designateMoveObject(move, point);
  else if (pick && snapping) store.set({ assemblyDialog: { ...move, error: "No snap point here: turn on a Snap Point type or hold Alt" } });
}

/** The datums of the assembly and of its components, which the graphics window does not draw for components. */
export async function referenceChoices(): Promise<ReferenceChoice[]> {
  const { assembly, document } = store.get();
  const own = datumChoices(document?.features ?? [], null, featureLabel);
  const listed: ReferenceChoice[] = [];
  for (const each of assembly?.components ?? []) {
    if (!each.loaded || each.suppressed) continue;
    // A reference set that leaves the datums out makes them out of reach: Model holds the bodies only.
    const occurrence = assembly?.occurrences.find((found) => found.path.length === 1 && found.path[0] === each.id);
    const shown = occurrence?.referenceSet === "entire" ? null : (occurrence?.features ?? []);
    if (shown !== null && shown.length === 0) continue;
    const all = await engine.partDocumentState(each.doc).then((state) => state.features, () => []);
    const features = shown === null ? all : all.filter((feature) => shown.includes(feature.id));
    const name = (feature: { id: number; type: string }) => (feature.type === "datumCsys" ? `DCS (${feature.id})` : `${feature.type === "datumPlane" ? "Datum Plane" : "Datum Axis"} (${feature.id})`);
    listed.push(...datumChoices(features, { occurrence: [each.id], label: componentLabel(each.id) }, name, shown === null));
  }
  return [...own, ...listed];
}

/** The coordinate systems CSYS to CSYS goes from or to: those of the assembly, then of each component, its absolute one first. */
export async function csysChoices(): Promise<CsysChoice[]> {
  const { assembly, document } = store.get();
  const own: CsysChoice[] = [{ label: "Absolute CSYS of the assembly", ref: { type: "datum", name: "X" } }, ...(document?.features ?? []).filter((feature) => feature.type === "datumCsys" && !feature.suppressed).map((feature) => ({ label: featureLabel(feature), ref: { type: "feature" as const, id: feature.id } }))];
  const listed: CsysChoice[] = [];
  for (const each of assembly?.components ?? []) {
    if (!each.loaded || each.suppressed) continue;
    const label = componentLabel(each.id);
    listed.push({ label: `Absolute CSYS of ${label}`, ref: { occurrence: [each.id] } });
    const occurrence = assembly?.occurrences.find((found) => found.path.length === 1 && found.path[0] === each.id);
    const shown = occurrence?.referenceSet === "entire" ? null : (occurrence?.features ?? []);
    const features = await engine.partDocumentState(each.doc).then((state) => state.features, () => []);
    for (const feature of features) {
      if (feature.type !== "datumCsys" || feature.suppressed || (shown !== null && !shown.includes(feature.id))) continue;
      listed.push({ label: `DCS (${feature.id}) of ${label}`, ref: { occurrence: [each.id], ref: { type: "feature", id: feature.id } } });
    }
  }
  return [...own, ...listed];
}

/** A datum chosen from the list of a dialog: it fills the active step that takes a plane, an axis or a direction. */
export function chooseReference(choice: ReferenceChoice): void {
  const mirror = mirrorDialog();
  if (mirror) {
    if (choice.kind !== "plane") return store.set({ assemblyDialog: { ...mirror, error: "Components are mirrored in a plane: choose a datum plane" } });
    return setMirrorPlane(mirror, { kind: "reference", id: 0, label: choice.label, ref: choice.ref });
  }
  const constrain = constraintsDialog();
  if (constrain) {
    if (takesComponents(constrain.type)) return store.set({ assemblyDialog: { ...constrain, error: "Select a component: this type of constraint holds whole components" } });
    store.set({ assemblyDialog: withObject(constrain, { ref: choice.ref, label: choice.label }) });
    return syncHighlights();
  }
  if (patternDialog()) return choosePatternReference(choice);
  const move = moveDialog();
  if (!move) return;
  if (move.step !== "vector" && move.step !== "toVector") return store.set({ assemblyDialog: { ...move, error: "A datum gives the vector of the motion: activate Specify Vector" } });
  designateMoveObject(move, { kind: "reference", id: 0, label: choice.label, ref: choice.ref });
}

// --- documents ---------------------------------------------------------------------

/** File > New, Assembly template: an empty part that will hold components, the parts of the session staying open. */
export function newAssembly(chosen?: string, units: "mm" | "in" = "mm"): void {
  void run(async () => {
    const count = 1 + [...labels.values()].filter((label) => label.startsWith("assembly")).length;
    const name = chosen ?? `assembly${count}`;
    const { doc } = await engine.createPart(name, units);
    store.set({ assemblies: true, navigatorTab: "assembly", displayStack: [] });
    await showDocument(doc, name);
    store.set({ tab: "assemblies", status: `New assembly ${name}: add components to it` });
    await openAddComponent();
  });
}

/** Make Displayed Part: the part of the component is shown alone, to be modelled. */
export function makeDisplayed(path: readonly number[]): void {
  const found = componentAtPath(path);
  const { doc } = store.get();
  if (!found?.loaded || doc === null) return;
  void run(async () => {
    store.set({ displayStack: [...store.get().displayStack, doc], navigatorTab: "part" });
    await showDocument(found.doc, found.partName || found.name);
  });
}

/** Display Parent: back to the assembly that was displayed before. */
export const displayParent = (): void => displayParentAt(0);

/** Display Parent > in a context menu: back to the assembly displayed before, or `depth` levels further up. */
export function displayParentAt(depth: number): void {
  const stack = store.get().displayStack;
  const parent = stack.at(-1 - depth);
  if (parent === undefined) return;
  void run(async () => {
    store.set({ displayStack: stack.slice(0, -1 - depth) });
    await showDocument(parent, labels.get(parent) ?? "assembly1");
    // After the switch, which gives the window back the navigator it was left with: the Part Navigator of the part displayed.
    store.set({ navigatorTab: "assembly" });
  });
}

// --- the Assembly Navigator --------------------------------------------------------

/** `status` may be worked out by the action, once it has run. */
function change(action: (doc: number) => Promise<unknown>, status: string | (() => string)): void {
  void runPositioning(() =>
    gliding(async () => {
      const { doc } = store.get();
      if (doc === null) return;
      await action(doc);
      await refresh();
      store.set({ status: typeof status === "string" ? status : status() });
    }),
  );
}

/** Hide or Show the components at these paths, at any depth, as one step. */
export function showComponents(paths: readonly (readonly number[])[], visible: boolean): void {
  const changes = paths.map((path) => ({ path: [...path], visible }));
  const name = paths.length === 1 ? componentPathLabel(paths[0]!) : `${paths.length} components`;
  if (changes.length > 0) change((doc) => engine.showOccurrences(doc, changes), `${name} ${visible ? "shown" : "hidden"}`);
}

/** Show All for components: every hidden one, at any depth, one request and one step. */
export function showAllComponents(): void {
  const changes = showAllChanges(store.get().assembly?.components ?? []);
  if (changes.length > 0) change((doc) => engine.showOccurrences(doc, changes), "Everything is shown");
}

export const setComponentVisible = (id: number, visible: boolean) => change((doc) => engine.updateComponent(doc, id, { visible }), `${componentLabel(id)} ${visible ? "shown" : "hidden"}`);
export const setComponentSuppressed = (id: number, suppressed: boolean) => change((doc) => engine.updateComponent(doc, id, { suppressed }), `${componentLabel(id)} ${suppressed ? "suppressed" : "unsuppressed"}`);
/** Suppress or Unsuppress from the ribbon: the selected components of the displayed assembly, as one step. */
export function suppressSelected(suppressed: boolean): void {
  const selection = store.get().selection.filter((target) => target.kind === "component");
  const ids = topComponentIds(selection);
  if (ids.length === 0 || ids.length !== selection.length) {
    store.set({ menu: null, status: `${suppressed ? "Suppress" : "Unsuppress"} acts on components of the displayed assembly: select them at its first level, or display their own assembly` });
    return;
  }
  change((doc) => engine.updateComponents(doc, ids, { suppressed }), `${ids.length === 1 ? componentLabel(ids[0]!) : `${ids.length} components`} ${suppressed ? "suppressed" : "unsuppressed"}`);
}

/** What Show Exact and Show Lightweight of the Assemblies tab act on: the parts of the components selected, at any depth. */
export function selectedLoadTargets(): ReturnType<typeof loadStateTargets> {
  const { selection, assembly } = store.get();
  const found = selection.flatMap((target) => {
    const each = target.kind === "component" ? componentAt(assembly?.components ?? [], target.path) : undefined;
    return each ? [each] : [];
  });
  return loadStateTargets(found, factsOfParts(assembly?.parts ?? []));
}

export function setSelectedLoadState(state: "exact" | "lightweight"): void {
  const { docs } = selectedLoadTargets();
  if (docs.length === 0) return;
  const count = store.get().selection.filter((target) => target.kind === "component").length;
  change(async () => {
    const { refused } = await engine.setLoadState(docs, state);
    if (refused.length > 0) store.set({ alert: refused.map((each) => each.message).join("\n") });
  }, `${count === 1 ? "1 component" : `${count} components`} shown ${state}`);
}

export function setComponentsSuppressed(ids: number[], suppressed: boolean): void {
  change((doc) => engine.updateComponents(doc, ids, { suppressed }), `${ids.length} components ${suppressed ? "suppressed" : "unsuppressed"}`);
}

export const renameComponent = (id: number, name: string) => change((doc) => engine.updateComponent(doc, id, { name }), `Component renamed ${name}`);
export function removeComponent(id: number): void {
  const label = componentLabel(id);
  change(async (doc) => {
    await engine.removeComponent(doc, id);
    store.set({ selection: store.get().selection.filter((target) => !(target.kind === "component" && target.path[0] === id)) });
  }, `${label} removed; its part stays open`);
}

export function removeComponents(ids: number[]): void {
  change(async (doc) => {
    for (const id of ids) await engine.removeComponent(doc, id);
    store.set({ selection: store.get().selection.filter((target) => !(target.kind === "component" && ids.includes(target.path[0]!))) });
  }, `${ids.length} components removed; their parts stay open`);
}

// The session's clipboard of components: kept across displayed parts, so that a paste may go into another assembly.
let clipboard: ComponentClipboard | null = null;

export const clipboardHeld = (): string | null => (clipboard ? clipboardLabel(clipboard) : null);

/** Copy (Ctrl+C) of first-level components: the selected ones by default. Nothing changes, so there is no step of undo. */
export function copyComponents(ids: readonly number[] = clipboardTargets(store.get().selection)): void {
  if (ids.length === 0) return store.set({ menu: null, status: "Copy takes components of the displayed assembly: select them at its first level" });
  void run(async () => {
    const { doc } = store.get();
    if (doc === null) return;
    clipboard = await engine.copyComponents(doc, [...ids]);
    noteComponentsCopied();
    store.set({ menu: null, status: copiedStatus(clipboard, null) });
  });
}

/** Cut (Ctrl+X): Copy, then Delete with what Delete takes along, as one step of undo. */
export function cutComponents(ids: readonly number[] = clipboardTargets(store.get().selection)): void {
  if (ids.length === 0) return store.set({ menu: null, status: "Cut takes components of the displayed assembly: select them at its first level" });
  let status = "";
  change(async (doc) => {
    const cut = await engine.cutComponents(doc, [...ids]);
    clipboard = cut.clipboard;
    noteComponentsCopied();
    status = copiedStatus(cut.clipboard, { constraints: cut.constraints.length, components: cut.components.length });
    store.set({ selection: store.get().selection.filter((target) => !(target.kind === "component" && cut.components.includes(target.path[0]!))) });
  }, () => status);
}

/** Paste (Ctrl+V): the clipboard into the work part, where its components stood, as one step of undo of the work part; what was pasted is selected. */
export function pasteComponents(): void {
  const held = clipboard;
  if (!held) return store.set({ menu: null, status: "Nothing is copied: Copy or Cut components first" });
  const { document: shown, assembly, assemblies } = store.get();
  const refusal = pasteRefusal({ drawing: Boolean((shown as { drawing?: unknown } | null)?.drawing), components: assembly !== null, assemblies });
  if (refusal) return store.set({ menu: null, status: refusal });
  const work = workPart();
  const into = work ? workPartLabel() : null;
  // The step goes to the work part when the engine pasted there: Undo must take it back from that document.
  void runPositioning(async () => {
    let stepped: number | null = null;
    await gliding(async () => {
      const { doc } = store.get();
      if (doc === null) return;
      const pasted = await engine.pasteComponents(doc, held);
      const outcome = pasteOutcome(doc, pasted, work ? work.occurrence : null);
      stepped = outcome.stepped;
      await refresh();
      store.set({ menu: null, selection: outcome.selection, status: pastedStatus(clipboardLabel(held), into, pasted) });
    });
    return stepped;
  });
}

const componentAtPath = (path: readonly number[]) => componentAt(store.get().assembly?.components ?? [], path);
const partLabel = (found: AssemblyComponent) => found.partName || found.name || `Component ${found.id}`;

function pathsOfPart(components: readonly AssemblyComponent[], doc: number): number[][] {
  return components.flatMap((each) => (each.doc === doc ? [each.path] : pathsOfPart(each.children, doc)));
}

async function afterPartClosed(doc: number, name: string, closed: readonly number[][]): Promise<void> {
  const { dirty, freedomsShown, selectedConstraint, assembly } = store.get();
  const working = workPart() !== null;
  const under = (path: readonly number[] | undefined) => path !== undefined && closed.some((each) => each.every((id, index) => path[index] === id));
  const constraint = assembly?.constraints.find((each) => each.id === selectedConstraint);
  closeAssemblyDialog();
  await closePart(doc, false);
  await refresh();
  if (working && workPart() === null) {
    workTrail.clear();
    seenWork = null;
  }
  store.set({
    dirty,
    menu: null,
    selection: [],
    freedomsShown: freedomsShown.filter((id) => !under([id])),
    selectedConstraint: constraint && (under(constraint.a.occurrence) || under(constraint.b?.occurrence)) ? null : store.get().selectedConstraint,
    status: closed.length === 1 ? `${name} closed: 1 component is not loaded` : `${name} closed: ${closed.length} components are not loaded`,
  });
  drawComponents();
}

/**
 * Close > Part: the part of the component leaves the session, every component of it staying listed,
 * unloaded. A part with changes no file holds is offered to be saved first, to a file of its name.
 */
export function closeComponentPart(path: readonly number[]): void {
  const found = componentAtPath(path);
  if (!found?.loaded) return;
  if (sketchInProgress()) return store.set({ menu: null, status: "Finish or exit the sketch before closing a part" });
  const { doc } = found;
  const name = partLabel(found);
  const closed = pathsOfPart(store.get().assembly?.components ?? [], doc);
  void run(async () => {
    await cancelCommand();
    if (await engine.closeIfSaved(doc)) return afterPartClosed(doc, name, closed);
    const close = (save: boolean) =>
      void run(async () => {
        if (save) download(`${name}.mprt`, await engine.saveToFile(doc), "application/json");
        await engine.closeDocument(doc);
        await afterPartClosed(doc, name, closed);
      });
    const displayed = store.get().doc;
    // Shown in a tab or by another assembly, the part closes there too: its changes are not offered to be dropped.
    const shared = openElsewhere([doc], new Set(displayed !== null ? [displayed] : []), await openPartUses());
    const discard = shared ? {} : { other: { label: "Close Without Saving", action: () => close(false) } };
    store.set({
      menu: null,
      confirm: { title: "Close Part", message: `${name} has changes that are not saved to a file. Save them before the part is closed?`, lines: [], accept: "Save and Close", action: () => close(true), ...discard },
    });
  });
}

/** Open > Component: the part of an unloaded component read again from a file chosen, its own or that of an assembly holding it. */
export function reopenComponent(path: readonly number[]): void {
  const found = componentAtPath(path);
  if (!found || found.loaded) return;
  if (sketchInProgress()) return store.set({ menu: null, status: "Finish or exit the sketch before opening a part" });
  const name = partLabel(found);
  const held = heldFileOf(found.part);
  if (held) return loadHeldComponent(found.part, name, held);
  const input = document.createElement("input");
  input.type = "file";
  input.accept = ".mprt,application/json";
  input.hidden = true;
  input.setAttribute("aria-label", "Component file");
  const done = () => input.remove();
  input.addEventListener("cancel", done);
  input.addEventListener("change", () => {
    const file = input.files?.[0];
    done();
    if (!file) return;
    void file.text().then((content) =>
      run(async () => {
        try {
          const { doc } = await engine.openPartFrom(content, found.part);
          rememberLabel(doc, name);
        } catch (error) {
          store.set({ alert: `${name} could not be opened from ${file.name}: ${error instanceof Error ? error.message : String(error)}` });
          return;
        }
        const { dirty } = store.get();
        await refresh();
        store.set({ dirty, status: `${name} opened from ${file.name}` });
        drawComponents();
      }),
    );
  });
  document.body.append(input);
  store.set({ menu: null });
  input.click();
}

/** A component left unloaded by Structure Only, loaded from the file it was opened with. */
function loadHeldComponent(part: string, name: string, file: { path: string; content: string }): void {
  store.set({ menu: null });
  void run(async () => {
    const { load } = loadOptions();
    try {
      // A file of a work folder is that of the part alone: resolved, so that its place is kept for the next save.
      if (/"(monge3d|forge3d)-assembly"/.test(file.content)) rememberLabel((await engine.openPartFrom(file.content, part, load)).doc, name);
      else await engine.resolvePartFiles({ [part]: file }, load);
    } catch (error) {
      store.set({ alert: `${name} could not be loaded from ${file.path}: ${error instanceof Error ? error.message : String(error)}` });
      return;
    }
    const { dirty } = store.get();
    await refresh();
    store.set({ dirty, status: `${name} loaded` });
    drawComponents();
  }, `Loading ${name}`);
}

/** Show Exact and Show Lightweight of the representation cell of a component: those that would change one of its parts. */
export function representationItems(found: AssemblyComponent): MenuItem[] {
  const { docs, toExact, toLightweight } = loadStateTargets([found], factsOfParts(store.get().assembly?.parts ?? []));
  const name = found.name || found.partName;
  const show = (state: "exact" | "lightweight") => () =>
    change(async () => {
      const { refused } = await engine.setLoadState(docs, state);
      if (refused.length > 0) store.set({ alert: refused.map((each) => each.message).join("\n") });
    }, `${name} shown ${state}`);
  if (docs.length === 0) return [{ label: "Show Lightweight", disabled: true }];
  return [...(toExact ? [{ label: "Show Exact", action: show("exact") }] : []), ...(toLightweight ? [{ label: "Show Lightweight", action: show("lightweight") }] : [])];
}

export function loadItems(found: AssemblyComponent): MenuItem[] {
  return [
    { label: "Open", children: [{ label: "Component", disabled: found.loaded, action: () => reopenComponent(found.path) }] },
    { label: "Close", children: [{ label: "Part", disabled: !found.loaded, action: () => closeComponentPart(found.path) }] },
  ];
}

/** Selects a component of any level, by its path in the displayed assembly; an open assembly dialog takes a top-level one instead. */
// --- the bodies of a component -----------------------------------------------------------

export interface ComponentBody {
  name: string;
  label: string;
  /** Its faces, by their ids in the assembly. */
  faces: number[];
}

const occurrenceAt = (path: readonly number[]) => store.get().assembly?.occurrences.find((each) => each.path.length > 0 && samePath(each.path, path));

function hiddenBodyIndices(occurrence: AssemblyState["occurrences"][number]): number[] {
  const hidden = occurrence.hiddenBodies;
  const inPart = partHiddenBodies.get(occurrence.doc);
  const ranges = partNames.get(occurrence.doc)?.bodies;
  if (!ranges) return [];
  return ranges.flatMap((range, index) => (hidden?.includes(range.name) || inPart?.has(range.firstFace) ? [index] : []));
}

/** The bodies a component draws, by its reference set, with the names their file gave them. */
export function componentBodyList(path: readonly number[]): ComponentBody[] {
  const occurrence = occurrenceAt(path);
  const ranges = occurrence ? partNames.get(occurrence.doc)?.bodies : undefined;
  if (!occurrence || !ranges) return [];
  const titles = partBodyTitles.get(occurrence.doc);
  return ranges.flatMap((range, index) =>
    occurrence.bodies && !occurrence.bodies.includes(index) ? [] : [{ name: range.name, label: bodyRowLabel(titles?.get(range.firstFace), index), faces: Array.from({ length: range.faceCount }, (_, k) => occurrence.faceBase + range.firstFace + k) }],
  );
}

/** Measure Body: the key of the component body a face of the assembly lies in. */
export function measuredComponentBody(face: number): string | null {
  const occurrences = store.get().assembly?.occurrences;
  const found = occurrences ? bodyOfComponentFace(occurrences, face, bodiesOfPart) : null;
  return found && found.occurrence.path.length > 0 ? componentBodyKey(found.occurrence.path, found.body) : null;
}

/** Measure Body: the keys of the component bodies every face of which is among `faces`. */
export function componentBodiesWithin(faces: readonly number[]): string[] {
  const inside = new Set(faces);
  return (store.get().assembly?.occurrences ?? []).flatMap((occurrence) =>
    occurrence.path.length === 0 ? [] : componentBodyList(occurrence.path).flatMap((body) => (body.faces.length > 0 && body.faces.every((id) => inside.has(id)) ? [componentBodyKey(occurrence.path, body.name)] : [])),
  );
}

/** Measure Body: how a component body is listed. */
export function measuredComponentBodyLabel(path: readonly number[], body: string): string {
  return `${componentBodyList(path).find((each) => each.name === body)?.label ?? "Body"} of ${componentPathLabel(path)}`;
}

export const componentBodyHidden = (path: readonly number[], name: string): boolean => occurrenceAt(path)?.hiddenBodies?.includes(name) ?? false;

/** A body row of a component: its faces become the selection, or join or leave it with Ctrl. */
export function selectComponentBody(path: readonly number[], body: ComponentBody, toggle: boolean): void {
  if (store.get().command || store.get().assemblyDialog) return;
  const faces = body.faces.map((id): Target => ({ kind: "face", id }));
  const held = new Set(store.get().selection.flatMap((target) => (target.kind === "face" ? [target.id] : [])));
  const status = `${body.label} in ${componentPathLabel(path)}`;
  if (!toggle) replaceSelection(faces, status);
  else if (body.faces.every((id) => held.has(id))) replaceSelection(store.get().selection.filter((target) => !(target.kind === "face" && body.faces.includes(target.id))), status);
  else replaceSelection([...store.get().selection.filter((target) => !(target.kind === "face" && body.faces.includes(target.id))), ...faces], status);
  drawComponents();
}

export function hoverComponentBody(body: ComponentBody | null): void {
  if (store.get().command || store.get().assemblyDialog) return;
  commandPreselected = body ? body.faces.map((id): Pick => ({ kind: "face", id })) : null;
  drawComponents();
}

/** Hides a body in one occurrence only, kept in the displayed assembly: the part and its other occurrences keep it. */
export function setComponentBodyHidden(path: readonly number[], body: ComponentBody, hidden: boolean): void {
  const without = (occurrenceAt(path)?.hiddenBodies ?? []).filter((name) => name !== body.name);
  const hiddenBodies = hidden ? [...without, body.name] : without;
  change((doc) => engine.hideOccurrenceBodies(doc, [{ path: [...path], hiddenBodies }]), `${body.label} ${hidden ? "hidden" : "shown"} in ${componentPathLabel(path)}`);
}

/** Hide (Ctrl+B) of component bodies picked in the graphics window under the Solid Body filter: each hidden in its occurrence, as one step. */
export function hideSelectedComponentBodies(): boolean {
  const { assembly, selection, typeFilter } = store.get();
  if (!assembly || typeFilter !== "body") return false;
  const byPath = new Map<string, { path: number[]; hiddenBodies: Set<string> }>();
  for (const target of selection) {
    const found = target.kind === "face" ? bodyOfComponentFace(assembly.occurrences, target.id, bodiesOfPart) : null;
    if (!found || found.occurrence.path.length === 0) continue;
    const key = found.occurrence.path.join("/");
    const held = byPath.get(key) ?? { path: [...found.occurrence.path], hiddenBodies: new Set(found.occurrence.hiddenBodies ?? []) };
    held.hiddenBodies.add(found.body);
    byPath.set(key, held);
  }
  if (byPath.size === 0) return false;
  const entries = [...byPath.values()].map((held) => ({ path: held.path, hiddenBodies: [...held.hiddenBodies] }));
  change((doc) => engine.hideOccurrenceBodies(doc, entries), "Bodies hidden in their components");
  return true;
}

export function selectComponent(id: number, toggle: boolean, path: readonly number[] = [id]): void {
  if (store.get().assemblyDialog) {
    const move = moveDialog();
    if (move?.step === "components") {
      const moved = movedComponentPath(path, movingLevel());
      if (moved) designateMovedComponent(move, moved);
      else store.set({ status: `${componentPathLabel(path)} is outside the work part, whose components are the ones moved` });
      return;
    }
    if (path.length > 1) store.set({ status: `${componentPathLabel(path)}: the dialogs hold the components of the displayed assembly; select ${componentLabel(path[0]!)}` });
    else if (!designateComponent(id)) store.set({ status: `${componentLabel(id)}: the active step takes a face, an edge, a point or a datum, not a whole component` });
    return;
  }
  if (store.get().command && takeComponentForCommand(path, toggle)) return;
  const target: Target = { kind: "component", id, path: [...path] };
  const same = (other: Target) => other.kind === "component" && samePath(other.path, path);
  const selection = store.get().selection;
  const held = selection.some(same);
  store.set({ selectedConstraint: null, selection: toggle ? (held ? selection.filter((other) => !same(other)) : [...selection, target]) : [target], status: componentPathLabel(path) });
  drawComponents();
}

/** Selects the components a packed row of the navigator stands for, as one change of the selection. */
export function selectComponents(paths: readonly (readonly number[])[], toggle: boolean): void {
  if (paths.length < 2 || store.get().assemblyDialog || store.get().command) {
    paths.forEach((path, index) => selectComponent(path[path.length - 1]!, toggle || index > 0, path));
    return;
  }
  store.set({ selectedConstraint: null, selection: selectionWithGroup(store.get().selection, paths, toggle), status: `${componentPathLabel(paths[0]!)} and ${paths.length - 1} identical components` });
  drawComponents();
}

/** A Shift click in the Assembly Navigator: the components of the rows between the anchor and the clicked row, replacing the selection or added to it. */
export function selectComponentRange(paths: readonly (readonly number[])[], add: boolean): void {
  if (paths.length < 2 || store.get().assemblyDialog || store.get().command) {
    paths.forEach((path, index) => selectComponent(path[path.length - 1]!, add || index > 0, path));
    return;
  }
  const held = store.get().selection;
  const targets: Target[] = paths.map((path) => ({ kind: "component", id: path[path.length - 1]!, path: [...path] }));
  const kept = add ? held.filter((target) => !targets.some((each) => each.kind === "component" && target.kind === "component" && samePath(each.path, target.path))) : [];
  store.set({ selectedConstraint: null, selection: [...kept, ...targets], status: `${paths.length} components selected` });
  drawComponents();
}

/** Show in Assembly Navigator: the tab comes forward with the component selected and scrolled into view. */
export function showInAssemblyNavigator(path: readonly number[]): void {
  const found = componentAt(store.get().assembly?.components ?? [], path);
  if (!found) return;
  selectComponent(found.id, false, path);
  store.set({ navigatorTab: "assembly", revealComponent: [...path], menu: null });
}

/** The context menu of a component of any level, by its path in the displayed assembly. */
export function componentMenu(id: number, path: readonly number[] = [id], pack?: ComponentMenuContext["pack"]): MenuItem[] {
  const tree = store.get().assembly?.components ?? [];
  const found = componentAt(tree, path);
  if (!found) return [];
  const nested = path.length > 1;
  return componentMenuItems(found, {
    tree,
    parents: [...store.get().displayStack].reverse().map((doc) => labels.get(doc) ?? `Part ${doc}`),
    freedomsShown: store.get().freedomsShown,
    exploded: shownExplosion() !== null,
    windowItems: componentWindowItems(found),
    loadItems: loadItems(found),
    setItems: nested ? [] : [...componentSetItems(found), { label: "", separator: true }],
    ...(pack ? { pack } : {}),
    reusable: reusableTarget(path),
    clipboard: clipboardHeld(),
    selected: store.get().selection.flatMap((target) => {
      const each = target.kind === "component" ? componentAt(tree, target.path) : undefined;
      return each ? [each] : [];
    }),
    actions: {
      makeWorkPart: (at) => makeWorkPart([...at]),
      makeDisplayed,
      displayParent: displayParentAt,
      makeUnique: (at) => void openMakeUnique([at]),
      replace: (at) => void openReplaceComponent([at]),
      editReusable: (at) => void openEditReusable(at),
      constraints: () => void openConstraints(),
      move: (at) => void openMoveComponent([at]),
      pattern: (at) => void openPatternComponent([at]),
      editPattern: (pattern) => void editComponentPattern(pattern),
      editExplosion: (at) => openEditExplosion([at]),
      unexplode: (at) => unexplodeComponents([[at]]),
      setSuppressed: setComponentSuppressed,
      setSuppressedMany: setComponentsSuppressed,
      setVisible: setComponentVisible,
      showOccurrences: (changes, status) => (changes.length === 0 ? store.set({ status }) : change((doc) => engine.showOccurrences(doc, changes), status)),
      rename: (at) => store.set({ navigatorTab: "assembly", renamingComponent: at, menu: null }),
      cut: (at) => cutComponents(clipboardTargets(store.get().selection, at)),
      copy: (at) => copyComponents(clipboardTargets(store.get().selection, at)),
      paste: pasteComponents,
      remove: removeComponent,
      removeMany: removeComponents,
      selectAssembly: (at) => selectComponent(at.at(-1)!, false, at),
      freedoms: (at, shown) => showFreedoms(shown ? store.get().freedomsShown : [at]),
      properties: (at) => void openComponentProperties(at.at(-1)!, at),
      objectDisplay: (at) => {
        store.set({ selection: [{ kind: "component", id: at.at(-1)!, path: [...at] }], panel: "objectDisplay", menu: null });
        syncHighlights();
      },
      deform: (at) => void openComponentProperties(at.at(-1)!, at, "deform"),
      setLoadState: (docs, state, status) =>
        change(async () => {
          const { refused } = await engine.setLoadState(docs, state);
          if (refused.length > 0) store.set({ alert: refused.map((each) => each.message).join("\n") });
        }, status),
    },
    representationOf: (each) => componentRepresentation(each, factsOfParts(store.get().assembly?.parts ?? [])),
  });
}

/** What the shortcut toolbar needs of the component at `path`, null when there is none. */
export function componentShortcut(path: readonly number[]): ShortcutComponent | null {
  const found = path.length > 1 ? componentAt(store.get().assembly?.components ?? [], path) : component(path[0]!);
  if (!found) return null;
  const notWorkable = !found.loaded ? "The component is not loaded" : found.suppressed ? "The component is suppressed" : undefined;
  return { visible: found.visible, ...(notWorkable ? { notWorkable } : {}), ...(path.length > 1 ? { nested: true } : {}) };
}

/** Runs a component entry of the shortcut toolbar on the component at `path`. */
export function runComponentShortcut(name: ShortcutAction, path: readonly number[]): void {
  const id = path[0]!;
  if (name === "makeWorkPart") return makeWorkPart([...path]);
  if (name === "moveComponent") return void openMoveComponent([id]);
  if (name === "assemblyConstraints") return void openConstraints();
  if (name === "hide") {
    const found = component(id);
    if (found) setComponentVisible(id, !found.visible);
  }
}

/** The plane or axis of a component that the displayed part cannot refer to, standing for that component: without a work part, a feature of the assembly does not name geometry of its components. */
export function componentOfDatum(pick: Pick | Target | null): number | null {
  if (!pick || (pick.kind !== "datum" && pick.kind !== "axis") || workPart()) return null;
  return componentDatumOf(pick as Pick)?.component ?? null;
}

/** The context menu of the root of the Assembly Navigator: the displayed assembly. */
export function rootMenu(): MenuItem[] {
  return [{ label: "Make Work Part", primary: true, disabled: workPart() === null, action: () => makeWorkPart([]) }];
}

/** The assembly entries of the popup on the background of the graphics window. */
export function backgroundMenu(): MenuItem[] {
  const commands = backgroundAssemblyCommands(store.get().assembly as (AssemblyState & { workPart?: WorkPart }) | null);
  return commands.length === 0 ? [] : [{ label: "Work on Displayed Assembly", action: () => makeWorkPart([]) }, { label: "", separator: true }];
}

// --- Add Component -------------------------------------------------------------------

/** The parts of the session that Add Component lists, by name. */
export async function sessionParts(): Promise<{ doc: number; name: string; named: boolean }[]> {
  // Names only: the frozen geometry of drawing views is not written for it.
  const { documents } = await engine.saveSession(false, false);
  return loadedParts(documents, store.get().doc, labels);
}

export async function openAddComponent(): Promise<void> {
  await cancelCommand();
  placing = [];
  hovered = null;
  lastSnap = null;
  leaveExplodedView("Add Component");
  store.set({ assemblyDialog: { kind: "addComponent", parts: [], count: "1", location: "snap", point: null, turn: NO_TURN, following: true, name: "", placement: "location", referenceSet: "model", partSets: [], error: "" }, measure: null, menu: null });
}

export function updateAddComponent(patch: Partial<AddComponentDialog>): void {
  const add = addDialog();
  if (!add) return;
  const next = { ...add, ...patch, error: "" };
  store.set({ assemblyDialog: next });
  const chosen = patch.parts?.length === 1 ? patch.parts[0] : undefined;
  if (chosen?.kind === "loaded") void offerFamilyMember(chosen.doc, "add");
  if (patch.parts) void readPartSets(next);
  placing = [];
  drawComponents();
  if (next.parts.length === 0) return;
  void addPlan(next).then((plan) => {
    // The plan follows the parts and the count only: the reference sets read meanwhile replace the dialog's state.
    const now = addDialog();
    if (!now || now.parts !== next.parts || now.count !== next.count) return;
    placing = plan.flatMap(({ part, offset }) => (part.kind === "loaded" ? [{ doc: part.doc, offset }] : []));
    drawComponents();
    placePreview();
  }, () => {});
}

/** The reference sets every part chosen defines, offered beside Model, Entire Part and Empty. */
async function readPartSets(add: AddComponentDialog): Promise<void> {
  const loaded = add.parts.flatMap((part) => (part.kind === "loaded" ? [part.doc] : []));
  let shared: string[] = [];
  if (loaded.length === add.parts.length && loaded.length > 0) {
    try {
      const lists = await Promise.all(loaded.map(async (doc) => (await engine.arrangementsAndSets(doc)).referenceSets.map((set) => set.name)));
      shared = lists[0]!.filter((name) => lists.every((list) => list.includes(name)));
    } catch {
      shared = [];
    }
  }
  const now = addDialog();
  if (!now || now.parts !== add.parts) return;
  const kept = ["model", "entire", "empty", ...shared].includes(now.referenceSet) ? now.referenceSet : "model";
  store.set({ assemblyDialog: { ...now, partSets: shared, referenceSet: kept } });
}

/** The point the cursor is over while Snap follows it, which the translucent parts go to. */
let hovered: SnappedPoint | null = null;

/** Where the anchor of the parts being placed goes now: the point hovered while following, else the one clicked, else the origin. */
function anchorOf(add: AddComponentDialog, following = add.following): SnappedPoint {
  const frame = locationFrame(add.location, workPart()?.matrix ?? null, wcsFrame());
  if (frame) return { at: frame.at, normal: null, label: add.location === "wcs" ? "WCS" : "Work Part Origin" };
  if (add.location === "snap" && following && hovered) return hovered;
  if (add.location === "snap" && add.point) return add.point;
  return { at: [0, 0, 0], normal: null, label: "Absolute Origin" };
}

const wcsFrame = (): Frame | null => (store.get().document as { wcs?: Frame } | null)?.wcs ?? null;

const axesOf = (add: AddComponentDialog, anchor: SnappedPoint) => locationFrame(add.location, workPart()?.matrix ?? null, wcsFrame())?.axes ?? placedAxes(add.location === "snap" ? anchor.normal : null, add.turn, wcsFrame());

function placePreview(): void {
  const add = addDialog();
  if (!add || !viewport) return;
  const anchor = anchorOf(add);
  const axes = axesOf(add, anchor);
  viewport.movePlacing(placing.map((each) => placedMatrix(anchor.at, axes, each.offset)));
}

const ABSOLUTE_XY: Frame = { origin: [0, 0, 0], x: [1, 0, 0], y: [0, 1, 0], normal: [0, 0, 1] };

/** The polyline of an edge of the displayed assembly, by its id there, in the coordinates of the assembly as drawn, exploded or not, with its circle. */
export function assemblyEdge(id: number): EdgePolyline | null {
  const occurrences = store.get().assembly?.occurrences ?? [];
  const occurrence = occurrences.find((each) => id > each.edgeBase && id <= each.edgeBase + each.edgeCount);
  const mesh = occurrence ? (occurrence.path.length === 0 ? store.get().mesh : meshes.get(occurrence.doc)?.mesh) : occurrences.length === 0 ? store.get().mesh : null;
  const local = mesh ? edgePolyline(mesh, id - (occurrence?.edgeBase ?? 0)) : null;
  if (!local || !occurrence) return local;
  return placedPolyline(local, explodedMatrix(occurrence.path) ?? occurrence.matrix ?? IDENTITY);
}

/** Where Snap places the parts: the snap point under the cursor, else the point of the absolute XY plane there. */
function snapForPlacement(pick: Pick | null, pointer: PointerInfo): { point: SnappedPoint; type: PointSnapType | null; screen: Vec2 | null } | null {
  const view = viewport;
  if (!view) return null;
  const found = locationSnap(pick, pointer);
  if (found) return found;
  const plane = view.screenToPlane(ABSOLUTE_XY, pointer.x, pointer.y);
  return plane ? { point: { at: [plane[0], plane[1], 0], normal: null, label: "Point on the XY plane" }, type: null, screen: null } : null;
}

function snapAtClick(pick: Pick | null, pointer: PointerInfo): SnappedPoint | null {
  if (lastSnap && lastSnap.x === pointer.x && lastSnap.y === pointer.y) return lastSnap.point;
  return snapForPlacement(pick, pointer)?.point ?? null;
}

/** While no point is clicked, the parts being placed follow the cursor over the graphics window; false when Add Component does not take the hover. */
export function addComponentHover(pick: Pick | null, pointer: PointerInfo | undefined): boolean {
  const add = addDialog();
  if (!add || add.location !== "snap" || !add.following || add.parts.length === 0) return false;
  const found = pointer && !pointer.left ? snapForPlacement(pick, pointer) : null;
  hovered = found?.point ?? null;
  lastSnap = found && pointer ? { x: pointer.x, y: pointer.y, point: found.point } : null;
  const hit = found?.type && found.screen ? { type: found.type, x: Math.round(found.screen[0]), y: Math.round(found.screen[1]) } : null;
  const shown = store.get().snapHit;
  if (hit?.type !== shown?.type || hit?.x !== shown?.x || hit?.y !== shown?.y) store.set({ snapHit: hit });
  placePreview();
  return true;
}

export function cycleOrientation(how: "reverse" | "rotate" | "reset" | "wcs"): void {
  const add = addDialog();
  if (!add) return;
  const turn = how === "reverse" ? { ...add.turn, reverse: !add.turn.reverse } : how === "rotate" ? { ...add.turn, quarters: (add.turn.quarters + 1) % 4 } : how === "reset" ? NO_TURN : { ...NO_TURN, wcs: true };
  store.set({ assemblyDialog: { ...add, turn } });
  placePreview();
}

export function followCursor(): void {
  const add = addDialog();
  if (add?.location === "snap") store.set({ assemblyDialog: { ...add, following: true } });
}

/**
 * Open in Part to Place: each file is loaded into the session, so that it is listed with the
 * loaded parts, previewed and placed like them; it stays loaded if the dialog is cancelled.
 */
export async function openComponentFiles(files: readonly { name: string; content: string }[]): Promise<boolean> {
  const chosen: PartChoice[] = [];
  try {
    for (const file of files) {
      const doc = await engine.loadDocument(file.content, { file: true });
      rememberLabel(doc, file.name);
      const listed = loadedParts([{ doc, content: file.content }], null, labels)[0];
      chosen.push({ kind: "loaded", doc, name: listed?.name ?? file.name, named: listed?.named ?? false });
    }
  } catch (error) {
    const add = addDialog();
    if (add) store.set({ assemblyDialog: { ...add, error: error instanceof Error ? error.message : String(error) } });
    return false;
  }
  updateAddComponent({ parts: chosen });
  return true;
}

/** A new component's part takes the units of the part it is made in. */
function sourceOf(part: PartChoice) {
  if (part.kind === "loaded") return part.doc;
  const units = workUnits();
  return units === "in" ? { new: true as const, name: part.name, units } : { new: true as const, name: part.name };
}

/** Each component the dialog places and where its origin goes from the anchor, in the axes of the anchor, from the extents of the parts. */
async function addPlan(add: AddComponentDialog): Promise<{ part: PartChoice; offset: Vec3 }[]> {
  const count = addCount(add.count);
  if (typeof count === "string") throw new Error(count);
  const choices = placedChoices(add.parts, count);
  const extents = new Map<number, ReturnType<typeof meshExtent>>();
  for (const part of add.parts) {
    if (part.kind !== "loaded" || extents.has(part.doc)) continue;
    const state = await engine.partDocumentState(part.doc);
    await ensureMesh(part.doc, state.revision, state.bodies.length);
    extents.set(part.doc, meshExtent(meshes.get(part.doc)?.mesh));
  }
  const origins = scatteredOrigins(
    choices.map((part) => (part.kind === "loaded" ? (extents.get(part.doc) ?? null) : null)),
    [0, 0, 0],
  );
  return choices.map((part, k) => ({ part, offset: origins[k]! }));
}

export function addComponentApply(close: boolean): void {
  const add = addDialog();
  const { doc } = store.get();
  if (!add || doc === null) return;
  if (add.parts.length === 0) return store.set({ assemblyDialog: { ...add, error: "Select a part to place" } });
  const count = addCount(add.count);
  if (typeof count === "string") return store.set({ assemblyDialog: { ...add, error: count } });
  void runPositioning(async () => {
    let plan: { part: PartChoice; offset: Vec3 }[];
    let added: { id: number; doc: number }[];
    let stepped: number;
    try {
      // A part placed under a name the interface gave it keeps that name in the assembly file.
      for (const part of add.parts) if (part.kind === "loaded" && !part.named) await engine.renamePart(part.doc, part.name);
      plan = await addPlan(add);
      // OK places at the point clicked, not where the cursor last was on its way to the button.
      const anchor = anchorOf(add, false);
      const axes = axesOf(add, anchor);
      // Placed where they go by the add itself, all in one call: a move after it, or one call each, would be more steps of undo.
      // The engine adds to the work part, in its coordinates: the place previewed is the displayed assembly's.
      const work = workPart();
      const entries = plan.map(({ part, offset }) => {
        const displayed = placedMatrix(anchor.at, axes, offset);
        const m = work ? inWorkFrame(displayed, work.matrix) : displayed;
        return {
          part: sourceOf(part),
          name: plan.length === 1 ? add.name.trim() || part.name : part.name,
          transform: { matrix: m },
          ...(part.kind === "loaded" && part.criteria ? { criteria: part.criteria } : {}),
          ...(add.referenceSet !== "model" ? { referenceSet: add.referenceSet } : {}),
        };
      });
      if (entries.length === 1) {
        const one = await engine.addComponent(doc, entries[0]!.part, entries[0]!);
        added = [one];
        stepped = one.assembly ?? doc;
      } else {
        const many = await engine.addComponents(doc, entries);
        added = many.components;
        stepped = many.assembly ?? doc;
      }
    } catch (error) {
      store.set({ assemblyDialog: { ...add, error: error instanceof Error ? error.message : String(error) } });
      return null;
    }
    plan.forEach((each, k) => rememberLabel(added[k]?.doc ?? null, each.part.name));
    placing = [];
    if (close) {
      hovered = null;
      lastSnap = null;
    }
    const first = !store.get().assembly;
    store.set({ assemblyDialog: close ? null : { ...add, point: null, following: true, turn: NO_TURN, error: "" }, snapHit: null });
    await refresh();
    if (first) viewport?.fit();
    if (!close && addDialog()) updateAddComponent({});
    store.set({ status: plan.length === 1 ? `${add.name.trim() || plan[0]!.part.name} added to the assembly` : `${plan.length} components added to the assembly` });
    // Placement acts on components of the displayed assembly: those added inside a work part stay where Location put them.
    if (close && add.placement !== "location" && !workPart() && stepped === doc) placeAdded(add.placement, added.map((each) => each.id));
    else if (first && added.length === 1 && add.placement === "location" && !workPart() && stepped === doc) offerFix(doc, added[0]!.id);
    return stepped;
  });
}

/** The first component of an assembly should be fixed: placed without a constraint, a Fix is offered on it. */
function offerFix(doc: number, id: number): void {
  store.set({
    confirm: {
      title: "Create Fix Constraint",
      message: `Create a Fix constraint for ${componentLabel(id)}?`,
      lines: [],
      accept: "Yes",
      action: () =>
        void runPositioning(async () => {
          const outcome = await engine.addConstraint(doc, { type: "fix", a: { occurrence: [id] } });
          await afterConstraint(outcome, "created");
          return doc;
        }),
    },
  });
}

/** Placement after OK: Move Component on the components just added, or Assembly Constraints taking its first objects on them. */
function placeAdded(placement: "move" | "constrain", ids: number[]): void {
  if (placement === "move") return void openMoveComponent(ids);
  void openConstraints().then(() => {
    const constrain = constraintsDialog();
    if (constrain) store.set({ assemblyDialog: { ...constrain, placing: ids }, status: `Select an object of ${ids.map(componentLabel).join(", ")}, then one of the assembly` });
  });
}

// --- New Component, New Parent --------------------------------------------------------

/** The body of the displayed assembly itself that a pick lies in, by name; null for geometry of a component. */
function ownBodyOf(pick: Pick | { kind: "body"; id: number } | null): string | null {
  const names = store.get().names;
  if (!pick || !names) return null;
  if (pick.kind === "body") return names.bodies[pick.id - 1]?.name ?? null;
  if (componentPick(pick)) return null;
  const inside = (range: (typeof names.bodies)[number]) => (pick.kind === "face" ? pick.id >= range.firstFace && pick.id < range.firstFace + range.faceCount : pick.kind === "edge" ? pick.id >= range.firstEdge && pick.id < range.firstEdge + range.edgeCount : false);
  return names.bodies.find(inside)?.name ?? null;
}

const newComponentDialog = () => (store.get().assemblyDialog?.kind === "newComponent" ? (store.get().assemblyDialog as NewComponentDialog) : null);

/** The bodies of the assembly selected when it opens are the objects to move into the new part, unless a component is the work part. */
export async function openNewComponent(): Promise<void> {
  const selection = store.get().selection;
  await cancelCommand();
  const bodies = workPart() ? [] : [...new Set(selection.flatMap((target) => (target.kind === "body" || target.kind === "face" ? [ownBodyOf(target)] : [])).filter((name): name is string => name !== null))];
  const count = 1 + [...labels.values()].filter((label) => /^component\d*$/.test(label)).length;
  store.set({ assemblyDialog: { kind: "newComponent", name: `component${count}`, componentName: "", origin: "wcs", bodies, deleteOriginal: true, error: "" }, measure: null, menu: null });
}

export function updateNewComponent(patch: Partial<NewComponentDialog>): void {
  const dialog = newComponentDialog();
  if (dialog) store.set({ assemblyDialog: { ...dialog, ...patch, error: "" } });
}

export function newComponentApply(close: boolean): void {
  const dialog = newComponentDialog();
  const { doc } = store.get();
  if (!dialog || doc === null) return;
  const name = dialog.name.trim();
  if (!name) return store.set({ assemblyDialog: { ...dialog, error: "Give the new part a name" } });
  void runPositioning(async () => {
    let stepped: number;
    try {
      const made = await engine.createComponent(doc, { name, ...(dialog.componentName.trim() ? { componentName: dialog.componentName.trim() } : {}), origin: dialog.origin, ...(dialog.bodies.length > 0 ? { bodies: dialog.bodies, deleteOriginal: dialog.deleteOriginal } : {}) });
      rememberLabel(made.doc, name);
      stepped = made.assembly ?? doc;
    } catch (error) {
      store.set({ assemblyDialog: { ...dialog, error: error instanceof Error ? error.message : String(error) } });
      return null;
    }
    const first = !store.get().assembly;
    const count = 1 + [...labels.values()].filter((label) => /^component\d*$/.test(label)).length;
    store.set({ assemblyDialog: close ? null : { ...dialog, name: `component${count}`, componentName: "", bodies: [], error: "" }, selection: [] });
    await refresh();
    if (first) viewport?.fit();
    store.set({ status: `New component ${dialog.componentName.trim() || name}: an ${dialog.bodies.length > 0 ? "" : "empty "}part of the assembly, saved with it; Make Work Part to model in it` });
    return stepped;
  });
}

export async function openNewParent(): Promise<void> {
  if (sketchInProgress()) return store.set({ menu: null, status: "Finish or exit the sketch before making a new parent" });
  await cancelCommand();
  const count = 1 + [...labels.values()].filter((label) => label.startsWith("assembly")).length;
  store.set({ assemblyDialog: { kind: "newParent", name: `assembly${count}`, error: "" }, measure: null, menu: null });
}

export function updateNewParent(name: string): void {
  const dialog = store.get().assemblyDialog;
  if (dialog?.kind === "newParent") store.set({ assemblyDialog: { ...dialog, name, error: "" } });
}

/** A new assembly holding the displayed part at its origin, then displayed; the part itself is not changed. */
export function newParentApply(): void {
  const dialog = store.get().assemblyDialog;
  const { doc, fileName } = store.get();
  if (dialog?.kind !== "newParent" || doc === null) return;
  const name = dialog.name.trim();
  if (!name) return store.set({ assemblyDialog: { ...dialog, error: "Give the new assembly a name" } });
  void run(async () => {
    let parent: number | null = null;
    try {
      ({ doc: parent } = await engine.createPart(name));
      await engine.addComponent(parent, doc, { name: labels.get(doc) ?? fileName });
    } catch (error) {
      if (parent !== null) await engine.closeDocument(parent).catch(() => undefined);
      store.set({ assemblyDialog: { ...dialog, error: error instanceof Error ? error.message : String(error) } });
      return;
    }
    rememberLabel(parent, name);
    const dirty = store.get().dirty;
    // The wrapped part keeps its own display stack in its window: the new parent starts one of its own.
    if (!(await displayPart(parent, { name, dirty: false, assembly: true, displayStack: [] }))) {
      await engine.closeDocument(parent).catch(() => undefined);
      return;
    }
    store.set({ assemblies: true, navigatorTab: "assembly" });
    viewport?.fit();
    store.set({ tab: "assemblies", dirty: true, status: `New parent ${name}: an assembly holding ${labels.get(doc) ?? fileName}${dirty ? ", whose changes are not saved yet" : ""}` });
  });
}

// --- Move Component -------------------------------------------------------------------

/** Where components are moved: the work part once it holds components, else the displayed assembly (`moveLevel`). */
function movingLevel(): number[] {
  const work = workPart();
  return moveLevel(work, Boolean(work && componentAt(store.get().assembly?.components ?? [], work.occurrence)?.children.length));
}

/** A component moved, by its id at `movingLevel`, placed in the displayed assembly (`movedComponentAt`). */
const movedComponent = (id: number): AssemblyComponent | undefined => movedComponentAt(store.get().assembly?.components ?? [], movingLevel(), id, workPart()?.matrix ?? IDENTITY);

export const movedLabel = (id: number): string => componentPathLabel([...movingLevel(), id]);

/** The components selected that a move takes, by their ids at `movingLevel`. */
function selectedMovedIds(): number[] {
  const level = movingLevel();
  const paths = store.get().selection.flatMap((target) => (target.kind === "component" ? [movedComponentPath(target.path, level)] : []));
  return [...new Set(paths.flatMap((path) => (path ? [path.at(-1)!] : [])))];
}

/** The document a move takes its step of undo in: the subassembly work part's, or the displayed assembly's (undefined). */
const movingDoc = (): number | undefined => (movingLevel().length > 0 ? workPart()?.doc : undefined);

function designateMovedComponent(move: MoveComponentDialog, path: readonly number[]): void {
  if (move.explosion !== undefined && path.length > 1) return store.set({ assemblyDialog: { ...move, error: `${componentPathLabel(path)} is in a subassembly: an explosion moves the components of the displayed assembly` } });
  designateComponent(path.at(-1)!);
}

export async function openMoveComponent(ids?: number[], explosion?: number): Promise<void> {
  await cancelCommand();
  dragEpoch += 1;
  const components = ids ?? (explosion === undefined || movingLevel().length === 0 ? selectedMovedIds() : []);
  if (explosion === undefined) leaveExplodedView("Move Component");
  store.set({ assemblyDialog: { kind: "moveComponent", ...(explosion === undefined ? {} : { explosion }), components, motion: "dynamic", vector: "+Z", vectorRef: null, distance: "", angle: "", axisPoint: null, from: null, to: null, step: "components", dragged: null, error: "" }, measure: null, menu: null, selection: [] });
  drawComponents();
  syncAssemblyHandles();
}

/** Edit Explosion never moves components in an explosion the view no longer shows. */
export function closeStaleExplosionEdit(): void {
  const move = moveDialog();
  if (move?.explosion === undefined || move.explosion === shownExplosion()) return;
  closeAssemblyDialog();
  store.set({ status: "Edit Explosion closed: the view no longer shows its explosion" });
}

/** Edit Explosion moves a component from where the explosion draws it. */
const movedMatrix = (move: MoveComponentDialog, found: AssemblyComponent): number[] => (move.explosion === undefined ? found.matrix : (explodedMatrix([found.id]) ?? found.matrix));

/** The step a click answers: after the components, the first point the motion needs. */
function firstPointStep(motion: MoveComponentDialog["motion"]): MoveComponentDialog["step"] {
  return motion === "angle" || motion === "threePoints" || motion === "alignAxis" ? "axisPoint" : motion === "pointToPoint" ? "from" : "components";
}

export function setMoveStep(step: MoveComponentDialog["step"]): void {
  const move = moveDialog();
  if (!move) return;
  store.set({ assemblyDialog: { ...move, step: step === "components" || move.components.length === 0 ? "components" : (step === "from" || step === "to") && move.motion !== "pointToPoint" && move.motion !== "threePoints" ? firstPointStep(move.motion) : step } });
}

export function updateMoveComponent(patch: Partial<MoveComponentDialog>): void {
  const move = moveDialog();
  if (!move) return;
  const next = { ...move, ...patch, error: "" };
  if (patch.vector) next.vectorRef = null;
  if (patch.toVector) next.toVectorRef = null;
  if (patch.collision !== undefined) next.collided = [];
  if (patch.motion && patch.motion !== move.motion) Object.assign(next, { dragged: null, handle: null, from: null, to: null, axisPoint: null, vectorRef: null, toVectorRef: null, collided: [], step: next.components.length > 0 ? firstPointStep(patch.motion) : "components" });
  store.set({ assemblyDialog: next, snapHit: null });
  drawComponents();
  syncAssemblyHandles();
}

/** The handles of Dynamic, at the first component to move. */
export function syncAssemblyHandles(): void {
  const move = moveDialog();
  const first = move?.components[0];
  const found = first === undefined ? undefined : movedComponent(first);
  if (!move || !found) return viewport?.setHandles([]);
  if (move.motion !== "dynamic") return viewport?.setHandles(motionHandles(move, originOf(movedMatrix(move, found)), 60 * (viewport?.unitsPerPixel() ?? 1)));
  const at = move.handle ?? move.dragged ?? movedMatrix(move, found);
  viewport?.setHandles(dynamicHandles(at, 70 * (viewport.unitsPerPixel() ?? 1)));
}

// --- SpaceMouse move ------------------------------------------------------------------

/** The motion the SpaceMouse has given these components so far, drawn before it is sent. */
let spaceMotion: { ids: readonly number[]; motion: number[] } | null = null;

export function showSpaceMotion(next: { ids: readonly number[]; motion: number[] } | null): void {
  spaceMotion = next;
  drawComponents();
  syncAssemblyHandles();
}

/** What the SpaceMouse moves: the components of Move Component, else those selected, each with the placement it starts from. */
export function spaceMoveTargets(): { components: AssemblyComponent[]; start: Map<number, number[]>; pivot: Vec3 | null; pivotFixed: boolean; inDialog: boolean; handle: number[] | null } | null {
  const move = moveDialog();
  if (move?.explosion !== undefined || (store.get().assemblyDialog && !move)) return null;
  const ids = move && move.components.length > 0 ? move.components : selectedMovedIds();
  const components = ids.flatMap((id) => movedComponent(id) ?? []);
  if (components.length === 0) return null;
  const start = new Map(components.map((each) => [each.id, move?.dragged && each.id === move.components[0] ? move.dragged : each.matrix]));
  const handle = move?.handle ?? null;
  return { components, start, pivot: move?.axisPoint?.at ?? (handle ? (originOf(handle) as Vec3) : null), pivotFixed: Boolean(move?.axisPoint), inDialog: move !== null, handle };
}

/** The middle of a component's bounding box, in the assembly. */
export function componentCentre(id: number, matrix: readonly number[]): Vec3 {
  const path = [...movingLevel(), id];
  const occurrence = store.get().assembly?.occurrences.find((each) => samePath(each.path, path));
  const mesh = occurrence ? meshes.get(occurrence.doc)?.mesh : null;
  return placePoint(matrix, (mesh ? meshBox(mesh)?.centre : null) ?? [0, 0, 0]);
}

/** One move of the SpaceMouse sent as one request, so one step of undo; constrained components follow as after a drag of Dynamic. */
export async function applySpaceMotion(ids: readonly number[], from: readonly number[], to: readonly number[]): Promise<void> {
  const { doc } = store.get();
  if (doc === null) return showSpaceMotion(null);
  await runPositioning(async () => {
    try {
      await engine.moveComponentsWith(doc, [...ids], { type: "csysToCsys", from: placementOf(from), to: placementOf(to) }, {});
    } catch (error) {
      showSpaceMotion(null);
      store.set({ status: error instanceof Error ? error.message : String(error) });
      return null;
    }
    await refresh();
    showSpaceMotion(null);
    store.set({ status: `${ids.map(movedLabel).join(", ")} moved` });
    return movingDoc();
  });
}

/** Bumped when the components of Move Component start again from where the engine has them: a check asked before is dropped. */
let dragEpoch = 0;
let dragWanted: { component: number[]; handle: number[] | null } | null = null;
let dragChecking = false;

/** A drag of Dynamic or a push of the SpaceMouse inside Move Component: drawn, and checked for collisions as the dialog asks. */
export function dragMoveTo(to: number[], handle: number[] | null): void {
  const move = moveDialog();
  if (!move) return;
  const action = dragCollision(move);
  // Stop Before Collision shows only where a check has let the components go.
  if (action !== "stop") store.set({ assemblyDialog: { ...move, motion: "dynamic", dragged: to, handle, error: "" } });
  else if (move.motion !== "dynamic") store.set({ assemblyDialog: { ...move, motion: "dynamic", error: "" } });
  drawComponents();
  syncAssemblyHandles();
  if (action === "none") return;
  dragWanted = { component: to, handle };
  if (!dragChecking) void checkDrags();
}

/** One check at a time, always of the latest place asked. */
async function checkDrags(): Promise<void> {
  dragChecking = true;
  try {
    while (dragWanted) {
      const asked = dragWanted;
      dragWanted = null;
      const epoch = dragEpoch;
      const move = moveDialog();
      const first = move ? movedComponent(move.components[0] ?? -1) : undefined;
      const { doc } = store.get();
      const action = move ? dragCollision(move) : "none";
      if (!move || !first || doc === null || action === "none") break;
      let outcome: MoveOutcome;
      try {
        outcome = await engine.checkMove(doc, move.components, { type: "csysToCsys", from: placementOf(first.matrix), to: placementOf(asked.component) }, action);
      } catch (error) {
        store.set({ status: error instanceof Error ? error.message : String(error) });
        continue;
      }
      const now = moveDialog();
      if (!now || epoch !== dragEpoch) continue;
      store.set({ assemblyDialog: checkedDrag(now, asked, outcome) });
      drawComponents();
      syncAssemblyHandles();
    }
  } finally {
    dragChecking = false;
  }
}

/** A handle of Move Component by Distance or Angle is dragged: its field follows on the whole millimetre or degree. */
function motionArrowDrag(move: MoveComponentDialog, phase: "start" | "move" | "end", distance: number, id: number): boolean {
  const field = id === MOVE_DISTANCE_HANDLE && move.motion === "distance" ? "distance" : id === MOVE_ANGLE_HANDLE && move.motion === "angle" ? "angle" : null;
  if (!field) return false;
  const value = Number(move[field]);
  if (phase === "start") {
    motionBase = Number.isFinite(value) ? value : 0;
    motionTurn = 0;
  }
  if (phase !== "move") return true;
  let next: number;
  if (field === "distance") next = draggedDistance(motionBase, distance);
  else {
    // The pointer angle wraps at half a turn: the turn kept is the one nearest the last.
    motionTurn = distance + 360 * Math.round((motionTurn - distance) / 360);
    next = snapHandle(motionBase + motionTurn);
  }
  if (String(next) !== move[field]) updateMoveComponent(field === "distance" ? { distance: String(next) } : { angle: String(next) });
  return true;
}

/** A value typed in the box of a Move Component handle. */
export function assemblyHandleValue(id: number, text: string): boolean {
  const move = moveDialog();
  if (!move) return false;
  if (id === MOVE_DISTANCE_HANDLE && move.motion === "distance") updateMoveComponent({ distance: text });
  else if (id === MOVE_ANGLE_HANDLE && move.motion === "angle") updateMoveComponent({ angle: text });
  else return false;
  return true;
}

/** A double-click on the arrow of Move Component turns its vector round, as Reverse Direction. */
export function assemblyHandleReverse(id: number): boolean {
  const move = moveDialog();
  if (!move || move.vectorRef || (move.motion !== "distance" && move.motion !== "angle") || (id !== MOVE_DISTANCE_HANDLE && id !== MOVE_ANGLE_HANDLE)) return false;
  updateMoveComponent({ vector: reversedAxis(move.vector) });
  return true;
}

/** A handle of Dynamic is dragged: the component follows on the whole millimetre or five degrees. */
export function assemblyArrowDrag(phase: "start" | "move" | "end", distance: number, id: number): boolean {
  const move = moveDialog();
  if (move && move.motion !== "dynamic") return motionArrowDrag(move, phase, distance, id);
  if (!move || move.motion !== "dynamic" || id < DYNAMIC_HANDLE || id > DYNAMIC_HANDLE + 5) return false;
  const found = movedComponent(move.components[0] ?? -1);
  if (!found) return true;
  if (phase === "start") dragStart = { component: move.dragged ?? movedMatrix(move, found), handle: move.handle ?? null };
  if (phase === "move" && dragStart) {
    const amount = id < DYNAMIC_HANDLE + 3 ? snapHandle(distance, 1) : snapHandle(distance, 5);
    const next = dynamicDragged(dragStart, id, amount, move.handlesOnly ?? false);
    // The handles go with the component; the drag reads only their axes, which an arrow keeps and a ball's own axis keeps too.
    if (next.component) dragMoveTo(next.component, next.handle);
    else {
      store.set({ assemblyDialog: { ...move, handle: next.handle, error: "" } });
      syncAssemblyHandles();
    }
  }
  if (phase === "end") {
    syncAssemblyHandles();
    // Replacing the handles does not ask for a frame; drawing the components does.
    drawComponents();
  }
  return true;
}

export function moveApply(close: boolean): void {
  const move = moveDialog();
  const { doc } = store.get();
  if (!move || doc === null) return;
  if (move.components.length === 0) return store.set({ assemblyDialog: { ...move, error: "Select the components to move", step: "components" } });
  const first = movedComponent(move.components[0]!);
  if (!first) return;
  if (move.explosion !== undefined && move.explosion !== shownExplosion()) return closeStaleExplosionEdit();
  const at = movedMatrix(move, first);
  const motion = move.motion === "dynamic" ? (move.dragged ? { type: "csysToCsys" as const, from: placementOf(at), to: placementOf(move.dragged) } : "Drag a handle of the component") : motionOf(move, originOf(at) as Vec3);
  if (typeof motion === "string") return store.set({ assemblyDialog: { ...move, error: motion } });
  const options = move.explosion === undefined ? moveOptionsOf(move) : {};
  if (typeof options === "string") return store.set({ assemblyDialog: { ...move, error: options } });
  const startMatrices = move.components.map((id) => movedComponent(id)?.matrix ?? null);
  void runPositioning(async () => {
    let outcome: MoveOutcome | null = null;
    try {
      if (move.explosion === undefined) outcome = await engine.moveComponentsWith(doc, move.components, motion, options);
      else await engine.moveInExplosion(doc, move.explosion, move.components, motion);
    } catch (error) {
      store.set({ assemblyDialog: { ...move, error: error instanceof Error ? error.message : String(error) } });
      return null;
    }
    const collided = outcome?.collisions ?? [];
    dragEpoch += 1;
    store.set({ assemblyDialog: close ? null : { ...move, dragged: null, handle: null, from: null, to: null, axisPoint: null, collided, step: firstPointStep(move.motion), error: "" }, snapHit: null });
    // A motion typed or picked glides like a solve; a drag of Dynamic already shows where the component goes.
    const shown = async () => {
      await refresh();
      drawComponents();
    };
    await (move.motion === "dynamic" ? shown() : gliding(shown));
    syncAssemblyHandles();
    const names = move.components.map(movedLabel).join(", ");
    const ran = collided.length === 0 ? "" : `; ${outcome?.stopped !== undefined ? "stopped before" : "collides with"} ${collided.map(movedLabel).join(", ")}`;
    const copies = outcome?.copies?.length ?? 0;
    // The solve may put a constrained component back where it was: saying it moved would be false.
    const unmoved = move.explosion === undefined && copies === 0 && move.components.every((id, k) => {
      const now = movedComponent(id)?.matrix;
      const was = startMatrices[k];
      return now && was && now.every((value, index) => Math.abs(value - (was[index] ?? 0)) < 1e-9);
    });
    // Already touching, Stop Before Collision leaves no motion to make: the collision holds it, not the constraints.
    const blocked = unmoved && outcome?.stopped !== undefined && collided.length > 0;
    store.set({ status: blocked ? `${names} did not move: stopped before ${collided.map(movedLabel).join(", ")}` : unmoved ? `${names} did not move: its constraints hold it in place` : copies > 0 ? `${copies} ${copies === 1 ? "copy" : "copies"} of ${names} made` : `${names} moved${move.explosion === undefined ? "" : " in the explosion"}${ran}` });
    return move.explosion === undefined ? movingDoc() : undefined;
  });
}

// --- Replace Component ----------------------------------------------------------------

/** The components to replace come from the selection, at the first level of the displayed assembly. */
export async function openReplaceComponent(ids?: number[]): Promise<void> {
  await cancelCommand();
  const components = ids ?? topComponentIds(store.get().selection);
  store.set({
    assemblyDialog: { kind: "replaceComponent", components, part: null, step: components.length > 0 ? "part" : "components", maintainRelationships: true, all: false, nameRule: "maintain", name: "", referenceSet: "maintain", error: "" },
    measure: null,
    menu: null,
    selection: [],
  });
  drawComponents();
  const first = store.get().assembly?.components.find((component) => component.id === components[0]);
  if (first && first.doc !== 0) void offerSiblings(first.doc, components.length === 1 ? first.id : undefined, first.criteria ?? {});
}

export function updateReplaceComponent(patch: Partial<ReplaceComponentDialog>): void {
  const replace = replaceDialog();
  if (!replace) return;
  store.set({ assemblyDialog: { ...replace, ...patch, error: "" } });
  if (patch.part) void offerFamilyMember(patch.part.doc, "replace");
  drawComponents();
}

/** The open parts a component may be replaced by: neither the displayed part nor a drawing. */
export async function replacementParts(): Promise<{ doc: number; name: string }[]> {
  return (await sessionParts()).map(({ doc, name }) => ({ doc, name }));
}

/** Browse: a part file read and loaded, which stays open if the dialog is cancelled, as with Add Component. */
export async function openReplacementFile(file: { name: string; content: string }): Promise<boolean> {
  try {
    const doc = await engine.loadDocument(file.content, { file: true });
    rememberLabel(doc, file.name);
    const listed = loadedParts([{ doc, content: file.content }], null, labels)[0];
    updateReplaceComponent({ part: { doc, name: listed?.name ?? file.name } });
    return true;
  } catch (error) {
    const replace = replaceDialog();
    if (replace) store.set({ assemblyDialog: { ...replace, error: error instanceof Error ? error.message : String(error) } });
    return false;
  }
}

/** The chosen part is let go once it is no longer open. */
export function forgetVanishedReplacement(open: readonly number[]): void {
  const replace = replaceDialog();
  if (replace?.part && !open.includes(replace.part.doc)) store.set({ assemblyDialog: { ...replace, part: null, step: replace.components.length > 0 ? "part" : replace.step } });
}

/** How many components Apply changes, as the dialog announces it. */
export function replaceCount(replace: ReplaceComponentDialog): number {
  const state = store.get().assembly as (AssemblyState & { patterns?: { seed: number | number[]; instances: { component: number }[] }[] }) | null;
  return replacedComponents(state?.components ?? [], state?.patterns ?? [], replace.components, replace.all).length;
}

export function replaceComponentApply(close: boolean): void {
  const replace = replaceDialog();
  const { doc } = store.get();
  if (!replace || doc === null) return;
  if (replace.components.length === 0) return store.set({ assemblyDialog: { ...replace, step: "components", error: "Select the components to replace" } });
  if (!replace.part) return store.set({ assemblyDialog: { ...replace, step: "part", error: "Select the replacement part: an open part, or a part file" } });
  if (replace.nameRule === "specified" && !replace.name.trim()) return store.set({ assemblyDialog: { ...replace, error: "Type the name the components take" } });
  const part = replace.part;
  const before = new Map(replacedComponents(store.get().assembly?.components ?? [], [], replace.components, false).map((id) => [id, componentLabel(id)]));
  void runPositioning(async () => {
    let result;
    try {
      result = await engine.replaceComponents(doc, replace.components, part.doc, {
        all: replace.all,
        maintainRelationships: replace.maintainRelationships,
        referenceSet: replace.referenceSet,
        ...(replace.nameRule === "specified" ? { name: replace.name.trim() } : {}),
        ...(part.criteria ? { criteria: part.criteria } : {}),
      });
    } catch (error) {
      // The dialog may have been cancelled or changed while the engine answered: only what is open now takes the error.
      const now = replaceDialog();
      if (now) store.set({ assemblyDialog: { ...now, error: error instanceof Error ? error.message : String(error) } });
      return null;
    }
    const now = replaceDialog();
    if (now) store.set({ assemblyDialog: close ? null : { ...now, components: [], step: "components", error: "" } });
    await gliding(async () => {
      await refresh();
      drawComponents();
    });
    const what = `${result.replaced.length === 1 ? (before.get(result.replaced[0]!) ?? componentLabel(result.replaced[0]!)) : `${result.replaced.length} components`} replaced by ${part.name}`;
    const plural = (n: number) => `${n} constraint${n === 1 ? "" : "s"}`;
    const lost = result.lost.length > 0 ? `; ${plural(result.lost.length)} found nothing of the same name in ${part.name} and ${result.lost.length === 1 ? "is" : "are"} marked lost in the Constraint Navigator` : "";
    const removed = result.removed.length > 0 ? `; ${plural(result.removed.length)} removed` : "";
    store.set({ status: `${what}${removed}${lost}` });
    const one = result.lost.length === 1;
    if (result.lost.length > 0) store.set({ alert: `${what}. ${plural(result.lost.length)} could not be held again: the new part has no face of the same name. ${one ? "It is" : "They are"} marked lost in the Constraint Navigator; redefine or delete ${one ? "it" : "them"}.` });
  });
}

// --- Make Unique ------------------------------------------------------------------------

/** The components come from the selection, at the first level of the displayed assembly. */
export async function openMakeUnique(ids?: number[]): Promise<void> {
  await cancelCommand();
  const components = ids ?? topComponentIds(store.get().selection);
  store.set({ assemblyDialog: { kind: "makeUnique", components, edited: {}, taken: null, error: "" }, measure: null, menu: null, selection: [] });
  drawComponents();
  const taken = await openDocumentNames();
  const now = uniqueDialog();
  if (now) store.set({ assemblyDialog: { ...now, taken } });
}

/** The names of every open document as the engine keeps them, the displayed assembly and drawings included. */
function openDocumentNames(): Promise<string[]> {
  return engine.saveSession(false, false).then(
    ({ documents }) =>
      documents.flatMap(({ content }) => {
        try {
          const name = (JSON.parse(content) as { name?: unknown }).name;
          return typeof name === "string" && name !== "" ? [name] : [];
        } catch {
          return [];
        }
      }),
    () => [],
  );
}

export function updateMakeUnique(patch: Partial<MakeUniqueDialog>): void {
  const dialog = uniqueDialog();
  if (!dialog) return;
  store.set({ assemblyDialog: { ...dialog, ...patch, error: "" } });
  drawComponents();
}

/** The copies the dialog would make, with the names it proposes or was given. */
export function uniqueCopies(dialog: MakeUniqueDialog) {
  const state = store.get().assembly as (AssemblyState & { patterns?: { seed: number | number[]; instances: { component: number }[] }[] }) | null;
  return uniqueRows(state?.components ?? [], state?.patterns ?? [], dialog);
}

export function makeUniqueApply(close: boolean): void {
  const dialog = uniqueDialog();
  const { doc } = store.get();
  if (!dialog || doc === null) return;
  if (dialog.components.length === 0) return store.set({ assemblyDialog: { ...dialog, error: "Select the components to make unique" } });
  const rows = uniqueCopies(dialog);
  if (dialog.taken === null) return;
  const problem = uniqueNameProblem(rows, dialog.taken);
  if (problem) return store.set({ assemblyDialog: { ...dialog, error: problem } });
  const names = Object.fromEntries(rows.map((row) => [row.part, row.name.trim()]));
  void runPositioning(async () => {
    let result;
    try {
      result = await engine.makeComponentsUnique(doc, dialog.components, names);
    } catch (error) {
      const now = uniqueDialog();
      if (now) store.set({ assemblyDialog: { ...now, error: error instanceof Error ? error.message : String(error) } });
      return null;
    }
    const now = uniqueDialog();
    if (now) store.set({ assemblyDialog: close ? null : { ...now, components: [], edited: {}, taken: [...(now.taken ?? []), ...result.parts.map((each) => each.name)], error: "" } });
    await gliding(async () => {
      await refresh();
      drawComponents();
    });
    const shown = result.parts.reduce((n, each) => n + each.components.length, 0);
    store.set({ status: shown === 1 ? `${result.parts.map((each) => each.name).join(", ")} made for 1 component` : `${result.parts.map((each) => each.name).join(", ")} made for ${shown} components` });
  });
}

// --- Mirror Assembly ---------------------------------------------------------------------

// Answers of the engine to an earlier opening of the dialog are dropped.
let mirrorOpening = 0;
const mirrorAsked = new Set<number>();

/** The components come from the selection, at the first level of the displayed assembly, which is the work part. */
export async function openMirrorAssembly(ids?: number[]): Promise<void> {
  await cancelCommand();
  if (workPart()) return store.set({ status: "Mirror Assembly mirrors components of the displayed assembly: make it the work part first" });
  const components = ids ?? topComponentIds(store.get().selection);
  leaveExplodedView("Mirror Assembly");
  mirrorOpening += 1;
  mirrorAsked.clear();
  store.set({
    assemblyDialog: { kind: "mirrorAssembly", components, step: components.length > 0 ? "plane" : "components", plane: null, types: {}, setup: {}, prefix: "mirror_", taken: null, error: "" },
    measure: null,
    menu: null,
    selection: [],
  });
  drawComponents();
  requestMirrorSetup();
  const opening = mirrorOpening;
  const taken = await openDocumentNames();
  const now = mirrorDialog();
  if (now && opening === mirrorOpening) store.set({ assemblyDialog: { ...now, taken } });
}

/** The setup of every component of the dialog whose part is answered for already. */
function withKnownSetup(mirror: MirrorAssemblyDialog): MirrorAssemblyDialog {
  const byPart = new Map<string, MirrorAssemblyDialog["setup"][number]>();
  for (const [id, row] of Object.entries(mirror.setup)) byPart.set(partOf(Number(id)), row);
  const filled = mirror.components.flatMap((id) => {
    const known = mirror.setup[id] === undefined ? byPart.get(partOf(id)) : undefined;
    return known ? [[id, { ...known, component: id }] as const] : [];
  });
  return filled.length === 0 ? mirror : { ...mirror, setup: { ...mirror.setup, ...Object.fromEntries(filled) } };
}

/** Asks the engine what the components of each part not yet known would be mirrored as by default, once for each part. */
function requestMirrorSetup(): void {
  const known = mirrorDialog();
  const { doc } = store.get();
  if (!known || doc === null) return;
  const mirror = withKnownSetup(known);
  if (mirror !== known) store.set({ assemblyDialog: mirror });
  const asked = new Set([...mirrorAsked].map(partOf));
  const missing: number[] = [];
  for (const id of mirror.components) {
    if (mirror.setup[id] !== undefined || asked.has(partOf(id))) continue;
    asked.add(partOf(id));
    missing.push(id);
  }
  if (missing.length === 0) return;
  for (const id of missing) mirrorAsked.add(id);
  const opening = mirrorOpening;
  const answered = (rows: MirrorAssemblyDialog["setup"][number][]) => {
    const now = mirrorDialog();
    if (now && opening === mirrorOpening) store.set({ assemblyDialog: withKnownSetup({ ...now, setup: { ...now.setup, ...Object.fromEntries(rows.map((row) => [row.component, row])) } }) });
  };
  void engine.mirrorSetup(doc, missing).then(answered, (error: unknown) => answered(missing.map((component) => ({ component, error: error instanceof Error ? error.message : String(error) }))));
}

export function updateMirrorAssembly(patch: Partial<MirrorAssemblyDialog>): void {
  const mirror = mirrorDialog();
  if (!mirror) return;
  store.set({ assemblyDialog: { ...mirror, ...patch, error: "" } });
  drawComponents();
  syncHighlights();
}

function setMirrorPlane(mirror: MirrorAssemblyDialog, plane: AssemblyPickRef): void {
  store.set({ assemblyDialog: { ...mirror, plane, error: "" } });
  drawComponents();
  syncHighlights();
}

/** Components in the first step; then a planar face of a component or a datum plane drawn for one. */
function mirrorClick(mirror: MirrorAssemblyDialog, pick: Pick | null): void {
  if (mirror.step === "components") {
    const owner = ownerOf(pick);
    if (owner !== null) designateComponent(owner);
    return;
  }
  const datum = componentDatumOf(pick);
  if (datum) {
    if (datum.kind !== "datum") return store.set({ assemblyDialog: { ...mirror, error: "Components are mirrored in a plane: select a datum plane, not an axis" } });
    return setMirrorPlane(mirror, { kind: "reference", id: 0, label: datum.label, ref: datum.ref });
  }
  if (!pick || ownerOf(pick) === null) return;
  if (pick.kind !== "face") return store.set({ assemblyDialog: { ...mirror, error: "Select a planar face or a datum plane" } });
  const occurrence = geometryOf(pick);
  const mesh = occurrence ? meshes.get(occurrence.doc)?.mesh : null;
  if (occurrence && mesh && !planarFace(mesh, pick.id - occurrence.faceBase)) return store.set({ status: "That face is curved: components are mirrored in a planar face or a datum plane" });
  const found = pickRef(pick);
  if (found) setMirrorPlane(mirror, found);
}

const partNameOf = (id: number): string => component(id)?.partName || component(id)?.name || `Component ${id}`;
const partOf = (id: number): string => component(id)?.part ?? String(id);

/** The Mirror Setup table of the dialog as it stands. */
export function mirrorTable(mirror: MirrorAssemblyDialog) {
  const excluded = (id: number) => (mirror.types[id] ?? (mirror.setup[id]?.refused ? "exclude" : null)) === "exclude";
  return mirrorRows(mirror, partNameOf, mirrorBrought(mirror.components, mirrorCarry(mirror), patternsOf(), excluded), partOf);
}

/** The pattern each component brings whole, by default the latest it belongs to; absent for a component mirrored alone. */
export function mirrorCarry(mirror: MirrorAssemblyDialog): Record<number, number> {
  const patterns = patternsOf();
  return Object.fromEntries(
    mirror.components.flatMap((id) => {
      const chosen = mirror.carry?.[id];
      const carried = chosen === undefined ? defaultCarry(patterns, id) : chosen;
      return carried === null ? [] : [[id, carried]];
    }),
  );
}

/** The patterns a component of the mirror may bring whole, as choices of its row. */
export function mirrorCarryChoices(id: number): [string, string][] {
  const holding = patternsHolding(patternsOf(), id);
  return holding.length === 0 ? [] : [["none", "This component only"], ...holding.map((pattern): [string, string] => [String(pattern.id), `All of ${patternLabel(pattern)}`])];
}

export function mirrorIssue(mirror: MirrorAssemblyDialog): string | null {
  return mirrorProblem(mirror, mirrorTable(mirror), partOf);
}

export function mirrorAssemblyApply(close: boolean): void {
  const mirror = mirrorDialog();
  const { doc } = store.get();
  if (!mirror || doc === null) return;
  const rows = mirrorTable(mirror);
  const problem = mirrorProblem(mirror, rows, partOf);
  if (problem) return store.set({ assemblyDialog: { ...mirror, error: problem, ...(mirror.components.length === 0 ? { step: "components" as const } : mirror.plane === null ? { step: "plane" as const } : {}) } });
  const types = Object.fromEntries(rows.map((row) => [row.component, row.type!]));
  const plane = refOf(mirror.plane!);
  void runPositioning(async () => {
    let made;
    try {
      made = await engine.mirrorComponents(doc, mirror.components, plane, { types, prefix: mirror.prefix, carry: mirrorCarry(mirror) });
    } catch (error) {
      const now = mirrorDialog();
      if (now) store.set({ assemblyDialog: { ...now, error: error instanceof Error ? error.message : String(error) } });
      return null;
    }
    const names = [...new Set(rows.flatMap((row) => (row.newPart !== null ? [row.newPart] : [])))];
    const now = mirrorDialog();
    if (now) store.set({ assemblyDialog: close ? null : { ...now, components: [], types: {}, carry: {}, step: "components", taken: [...(now.taken ?? []), ...names], error: "" } });
    await gliding(async () => {
      await refresh();
      drawComponents();
    });
    const reused = made.filter((each) => each.type === "reuse").length;
    const pieces = [...(reused > 0 ? [`${reused} reused`] : []), ...(names.length > 0 ? [`${made.length - reused} into ${names.join(", ")}`] : [])];
    store.set({ status: made.length === 1 ? `1 component mirrored: ${pieces.join(", ")}` : `${made.length} components mirrored: ${pieces.join(", ")}` });
  });
}

// --- Simple Interference and Assembly Clearance ---------------------------------------

export const pathLabel = (path: readonly number[]): string => (path[0] === undefined ? "the assembly" : componentLabel(path[0]));

/** The solids the engine kept, drawn in the assembly; nothing when none was kept. */
async function showCommon(doc: number, kept: number): Promise<void> {
  common = kept > 0 ? await engine.tessellateInterference(doc, LINEAR_DEFLECTION) : null;
}

export async function openInterference(): Promise<void> {
  await cancelCommand();
  common = null;
  const chosen = topComponentIds(store.get().selection);
  const [first = null, second = null] = chosen;
  leaveExplodedView("Simple Interference");
  store.set({ assemblyDialog: { kind: "interference", first, second, step: first === null ? "first" : "second", result: null, error: "" }, measure: null, menu: null, selection: [] });
  drawComponents();
}

export function setInterferenceStep(step: InterferenceDialog["step"]): void {
  const compare = interferenceDialog();
  if (!compare) return;
  common = null;
  store.set({ assemblyDialog: { ...compare, step, result: null } });
  drawComponents();
}

/** Apply of Simple Interference: the solid in common is shown with its volume, or the distance between the two. */
export function interferenceApply(): void {
  const compare = interferenceDialog();
  const { doc } = store.get();
  if (!compare || doc === null) return;
  if (compare.first === null || compare.second === null) return store.set({ assemblyDialog: { ...compare, error: "Select the two components to compare" } });
  const [first, second] = [compare.first, compare.second];
  void run(async () => {
    let result;
    try {
      result = await engine.interference(doc, [first], [second], { keepBody: true });
      await showCommon(doc, result.keptBodies);
    } catch (error) {
      store.set({ assemblyDialog: { ...compare, error: error instanceof Error ? error.message : String(error) } });
      return;
    }
    if (interferenceDialog() !== compare) return;
    store.set({ assemblyDialog: { ...compare, result, error: "" }, status: result.type === "hard" || result.type === "contained" ? `${componentLabel(first)} and ${componentLabel(second)} interfere` : `${componentLabel(first)} and ${componentLabel(second)} do not interfere` });
    drawComponents();
  });
}

/** The clearance sets of each displayed assembly, by document, for the session: the last one used first. */
const clearanceSets = new Map<number, ClearanceSet[]>();
const newClearanceSet = (name: string): ClearanceSet => ({ name, zone: "0", objects: "all", components: [], exceptions: [] });

export function clearanceSetsOf(doc: number | null): ClearanceSet[] {
  return doc === null ? [] : (clearanceSets.get(doc) ?? []);
}

function keepClearanceSet(check: ClearanceDialog): void {
  const { doc } = store.get();
  if (doc === null) return;
  const set: ClearanceSet = { name: check.name, zone: check.zone, objects: check.objects, components: check.components, exceptions: check.exceptions };
  clearanceSets.set(doc, [set, ...clearanceSetsOf(doc).filter((each) => each.name !== set.name)]);
}

export async function openClearance(): Promise<void> {
  await cancelCommand();
  common = null;
  const chosen = topComponentIds(store.get().selection);
  leaveExplodedView("Assembly Clearance");
  const set = clearanceSetsOf(store.get().doc)[0] ?? { ...newClearanceSet("Set1"), ...(chosen.length > 1 ? { objects: "selected" as const, components: chosen } : {}) };
  store.set({ assemblyDialog: { kind: "clearance", ...set, result: null, row: null, error: "" }, measure: null, menu: null, selection: [] });
  drawComponents();
}

export function updateClearance(patch: Partial<ClearanceSet>): void {
  const check = clearanceDialog();
  if (!check) return;
  const stale = patch.zone !== undefined || patch.objects !== undefined || patch.components !== undefined;
  if (stale) common = null;
  store.set({ assemblyDialog: { ...check, ...patch, ...(stale ? { result: null, row: null } : {}), error: "" } });
  if (stale) drawComponents();
}

export const setClearanceZone = (zone: string): void => updateClearance({ zone });

/** Another set of the session, or New Set (null): a set named after the next free number. */
export function chooseClearanceSet(name: string | null): void {
  const check = clearanceDialog();
  if (!check) return;
  keepClearanceSet(check);
  const sets = clearanceSetsOf(store.get().doc);
  let k = sets.length + 1;
  while (sets.some((each) => each.name === `Set${k}`)) k++;
  const set = sets.find((each) => each.name === name) ?? newClearanceSet(`Set${k}`);
  common = null;
  store.set({ assemblyDialog: { ...check, ...set, result: null, row: null, error: "" } });
  drawComponents();
}

/** An exception for the pair of a row: ignored, allowed to touch, or none; it counts from the next analysis. */
export function setClearanceException(a: readonly number[], b: readonly number[], allow: ClearanceException["allow"] | null): void {
  const check = clearanceDialog();
  if (check) store.set({ assemblyDialog: { ...check, exceptions: withException(check.exceptions, a, b, allow), error: "" } });
}

export function chooseClearanceRow(row: number | null): void {
  const check = clearanceDialog();
  if (check) store.set({ assemblyDialog: { ...check, row, error: "" } });
}

/** Create Interference Body: the solids in common of the row chosen, or of every row, made bodies of the displayed assembly. */
export function createInterferenceBodies(): void {
  const check = clearanceDialog();
  const { doc } = store.get();
  if (!check?.result || doc === null) return;
  const rows = check.row === null ? check.result.pairs : check.result.pairs.slice(check.row, check.row + 1);
  const bodies = rows.flatMap((pair) => pair.bodies ?? []);
  if (bodies.length === 0) return store.set({ assemblyDialog: { ...check, error: "No solid in common: only pairs that interfere give an interference body" } });
  if (workPart()) return store.set({ assemblyDialog: { ...check, error: "An interference body is made in the displayed assembly: make it the work part again" } });
  const { consultation } = store.get();
  if (consultation) return store.set({ assemblyDialog: { ...check, error: consultationReason(consultation) } });
  void run(async () => {
    let made;
    try {
      made = await engine.interferenceBody(doc, bodies);
    } catch (error) {
      store.set({ assemblyDialog: { ...check, error: errorText(error) } });
      return;
    }
    await refresh();
    const now = clearanceDialog();
    // The engine drops the solids it kept once the assembly changes: the rows would point at nothing.
    if (now) store.set({ assemblyDialog: { ...now, result: null, row: null } });
    common = null;
    drawComponents();
    const count = made.features.length;
    store.set({ status: count === 1 ? "1 interference body made in the assembly, following no component" : `${count} interference bodies made in the assembly, following no component` });
  });
}

/** Perform Analysis: every pair of components that is not clear, the solids in common shown. */
export function clearanceApply(): void {
  const check = clearanceDialog();
  const { doc } = store.get();
  if (!check || doc === null) return;
  const zone = Number(check.zone);
  if (check.zone.trim() === "" || !Number.isFinite(zone) || zone < 0) return store.set({ assemblyDialog: { ...check, error: "The clearance zone is a distance of 0 or more" } });
  void run(async () => {
    let result;
    try {
      if (check.objects === "selected" && check.components.length < 2) throw new Error("Select at least two components to analyse");
      result = await engine.clearance(doc, { clearance: zone, keepBodies: true, exceptions: check.exceptions, ...(check.objects === "selected" ? { components: check.components.map((id) => [id]) } : {}) });
      await showCommon(doc, result.keptBodies);
    } catch (error) {
      store.set({ assemblyDialog: { ...check, error: error instanceof Error ? error.message : String(error) } });
      return;
    }
    if (clearanceDialog() !== check) return;
    const unloaded = result.unloaded?.length ?? 0;
    const left = unloaded === 0 ? "" : `; ${unloaded} component${unloaded === 1 ? " is" : "s are"} not loaded and ${unloaded === 1 ? "was" : "were"} not checked`;
    keepClearanceSet(check);
    const excepted = result.excepted ? `; ${result.excepted} left out by exceptions` : "";
    store.set({ assemblyDialog: { ...check, result, row: null, error: "" }, status: result.pairs.length === 1 ? `1 pair of components to look at${left}${excepted}` : `${result.pairs.length} pairs of components to look at${left}${excepted}` });
    drawComponents();
  });
}

// --- Assembly Constraints -------------------------------------------------------------

const errorText = (error: unknown): string => (error instanceof Error ? error.message : String(error));
const constraintOf = (id: number) => store.get().assembly?.constraints.find((each) => each.id === id);
export const constraintLabel = (id: number): string => {
  const found = constraintOf(id);
  return found ? constraintTitle(found, pathLabel) : `Constraint ${id}`;
};

export async function openConstraints(): Promise<void> {
  await cancelCommand();
  leaveExplodedView("Assembly Constraints");
  store.set({ assemblyDialog: { kind: "constraints", type: "touchAlign", orientation: "preferTouch", value: "0", first: null, second: null, step: "first", editing: null, last: null, error: "" }, measure: null, menu: null, selection: [] });
  drawComponents();
}

export function editConstraint(id: number): void {
  const found = constraintOf(id);
  if (!found) return;
  void cancelCommand().then(() => {
    leaveExplodedView("Assembly Constraints");
    store.set({ assemblyDialog: editDialogOf(found, pathLabel), measure: null, menu: null, selection: [] });
    drawComponents();
  });
}

export function updateConstraintsDialog(patch: Partial<ConstraintsDialog>): void {
  const constrain = constraintsDialog();
  if (!constrain) return;
  const next = { ...constrain, ...patch, error: "" };
  // Objects of one kind do not serve the other: components for Fix and Bond, geometry for the rest.
  if (patch.type && takesComponents(patch.type) !== takesComponents(constrain.type)) Object.assign(next, { first: null, second: null, step: "first" });
  if (patch.type && objectCount(patch.type) === 1) Object.assign(next, { second: null, step: "first" });
  // Objects beyond the first two belong to one shape of constraint: another type or subtype starts them again.
  if ((patch.type && patch.type !== constrain.type) || (patch.subtype && patch.subtype !== constrain.subtype) || (patch.angleType && patch.angleType !== constrain.angleType)) {
    Object.assign(next, { first2: null, second2: null, axis: null, more: [] });
    const steps = constraintSteps(next);
    next.step = steps.find((step) => !next[step]) ?? steps[0]!;
  }
  store.set({ assemblyDialog: next });
  drawComponents();
}

/** Concentric takes circular edges: a round face picked gives the closed edge that bounds it. */
function circleOfFace(pick: Pick, at: Vec3 | null): Pick | null {
  const occurrence = geometryOf(pick);
  const mesh = occurrence ? meshes.get(occurrence.doc)?.mesh : null;
  if (!occurrence || !mesh) return null;
  const edge = closedEdgeOfFace(mesh, pick.id - occurrence.faceBase, at ? inPart(occurrence.matrix, at) : undefined);
  return edge === null ? null : { kind: "edge", id: occurrence.edgeBase + edge };
}

/** The snap point a click of Assembly Constraints takes, when one is in reach: the object it designates and its label. */
function constraintPointAt(pick: Pick | null, pointer: PointerInfo | null): ConstraintObject | "outside" | null {
  if (!pointer || pointer.alt) return null;
  const snapped = objectPointSnap(pick, pointer);
  if (!snapped) return null;
  const target = snapped.spot.target;
  const datum = componentDatumOf(target);
  if (datum) return { ref: datum.ref, label: datum.label };
  const occurrence = geometryOf(target);
  if (!target || !occurrence) return "outside";
  const label = `${POINT_SNAP_LABELS[snapped.type]} of ${componentLabel(occurrence.path[0]!)}`;
  if (snapped.spot.on === "vertex" && target.kind === "vertex") return { ref: { type: "vertex", assemblyId: target.id }, label };
  return { ref: constraintPointRef(snapped.spot, target.kind === "edge" ? target.id : null, occurrence, snapped.at), label };
}

function constraintClick(constrain: ConstraintsDialog, pick: Pick | null, at: Vec3 | null, pointer: PointerInfo | null): void {
  const point = constraintPointStep(constrain) ? constraintPointAt(pick, pointer) : null;
  if (point === "outside") return store.set({ assemblyDialog: { ...constrain, error: "A constraint cannot hold this snap point: hold Alt to pick the object itself" } });
  if (point) {
    store.set({ assemblyDialog: withObject(constrain, point), snapHit: null });
    drawComponents();
    return syncHighlights();
  }
  const datum = componentDatumOf(pick);
  const refused = placingRefusal(constrain, datum ? datum.component : ownerOf(pick));
  if (refused) return store.set({ assemblyDialog: { ...constrain, error: refused } });
  if (datum) {
    if (takesComponents(constrain.type)) designateComponent(datum.component);
    else store.set({ assemblyDialog: withObject(constrain, { ref: datum.ref, label: datum.label }) });
    syncHighlights();
    return;
  }
  const owner = ownerOf(pick);
  if (!pick || owner === null) return;
  if (takesComponents(constrain.type)) {
    designateComponent(owner);
    return;
  }
  const inferred = constrain.type === "concentric" && pick.kind === "face" ? circleOfFace(pick, at) : null;
  if (constrain.type === "concentric" && pick.kind === "face" && !inferred) return store.set({ assemblyDialog: { ...constrain, error: "Select a circular edge, or a round face bounded by one" } });
  const found = pickRef(inferred ?? pick);
  if (!found || found.kind === "reference" || found.kind === "location") return;
  const object: ConstraintObject = { ref: refOf(found), label: inferred ? `Circular Edge of ${componentLabel(owner)} (from its face)` : found.label, ...(found.kind === "vertex" ? {} : { pick: { kind: found.kind, id: found.id } }) };
  store.set({ assemblyDialog: withObject(constrain, object) });
  drawComponents();
}

// A component dragged while Assembly Constraints is open moves within its freedoms and stays moved; the dialog and its objects are kept.
let constraintDrag: { drag: ComponentDrag; grab: Vec3; plane: { origin: Vec3; normal: Vec3 }; freedom: ComponentFreedom | undefined; refused: string | null } | null = null;
let dragShown: ReadonlyMap<number, number[]> | null = null;

/** The press, move and release of the left button on a component while Assembly Constraints is open: "start" answers whether a drag may follow. */
export function constraintsDrag(phase: "start" | "move" | "end" | "cancel", pick: Pick | null, pointer: PointerInfo): boolean {
  if (phase === "start") {
    constraintDrag?.drag.cancel();
    constraintDrag = null;
    const { doc } = store.get();
    const found = constraintsDialog() && doc !== null && viewport ? geometryOf(pick) : null;
    const path = found ? movedComponentPath(found.path, movingLevel()) : null;
    const held = path ? movedComponent(path.at(-1)!) : undefined;
    if (!path || !held || !viewport || doc === null) return false;
    const label = componentPathLabel(path);
    const refused = held.position === "fixed" ? `${label} is fixed and does not move` : held.position === "fullyConstrained" ? `${label} is fully constrained and does not move` : null;
    const surface = viewport.componentPointAt(pointer.x, pointer.y, pick ?? undefined) ?? viewport.surfacePointAt(pointer.x, pointer.y)?.at ?? null;
    if (!surface) return false;
    const { orientation } = viewport.saveView();
    const eye = new Vector3(0, 0, 1).applyQuaternion(orientation).toArray() as Vec3;
    const freedom = held.dof;
    const axis = turnsOnly(freedom) ? freedom!.rotations[0]! : null;
    // Seen edge-on, the plane square to the axis would throw the cursor far away: the turn is then read on the plane of the screen.
    const plane = axis && Math.abs(new Vector3(...axis.axis).normalize().dot(new Vector3(...eye))) > 0.25 ? { origin: axis.point, normal: axis.axis } : { origin: surface, normal: eye };
    const grab = viewport.planePoint(pointer.x, pointer.y, plane.origin, plane.normal) ?? surface;
    const stepped = movingDoc();
    const drag = new ComponentDrag(held.id, held.matrix, {
      solve: (id, matrix, from) => engine.dragComponent(doc, id, { matrix }, from ?? undefined),
      commit: (id, matrix) => runPositioning(async () => {
        try {
          await engine.setComponentTransform(doc, id, { matrix });
        } catch (error) {
          store.set({ status: errorText(error) });
          return null;
        }
        await refresh();
        store.set({ status: `${label} moved` });
        return stepped;
      }),
      show: (placed) => {
        dragShown = placed;
        drawComponents();
      },
    });
    constraintDrag = { drag, grab, plane, freedom, refused };
    return true;
  }
  const held = constraintDrag;
  if (!held) return false;
  if (phase === "move") {
    if (held.refused) {
      store.set({ status: held.refused });
      return true;
    }
    const now = viewport?.planePoint(pointer.x, pointer.y, held.plane.origin, held.plane.normal);
    if (now) held.drag.move(dragMotion(held.grab, now, held.freedom));
    return true;
  }
  constraintDrag = null;
  if (phase === "end" && !held.refused) void held.drag.end();
  else held.drag.cancel();
  return true;
}

/** Placed by Add Component: the first object of each constraint is taken on the components just added, the second elsewhere. */
function placingRefusal(constrain: ConstraintsDialog, owner: number | null): string | null {
  const placing = constrain.placing ?? [];
  if (placing.length === 0 || owner === null || (constrain.step !== "first" && constrain.step !== "second")) return null;
  const on = placing.includes(owner);
  if (constrain.step === "first" && !on) return `Select the first object on ${placing.map(componentLabel).join(" or ")}, the component being placed`;
  if (constrain.step === "second" && on) return "Select the second object on the assembly: another component than the one being placed";
  return null;
}

/** The components drawn where the solve put them, and the status of the constraint said. */
function afterConstraint(outcome: { id: number; status: string; message: string }, what: string): Promise<void> {
  return gliding(async () => {
    await refresh();
    const made = `${constraintLabel(outcome.id)} ${what}`;
    store.set({ status: outcome.status === "solved" ? made : `${made}: ${constraintStatusLabel(outcome.status)}${outcome.message ? `, ${outcome.message}` : ""}` });
    drawComponents();
  });
}

/** Apply or OK: the constraint is made, or the one being redefined changed, and the components move to satisfy it. */
export function constraintsApply(close: boolean): void {
  const constrain = constraintsDialog();
  const { doc } = store.get();
  if (!constrain || doc === null) return;
  const input = constraintInputOf(constrain);
  if (typeof input === "string") {
    // OK with nothing picked after a constraint was made closes.
    if (close && constrain.first === null && constrain.last !== null) return closeAssemblyDialog();
    return store.set({ assemblyDialog: { ...constrain, error: input } });
  }
  void runPositioning(async () => {
    let outcome;
    let group: ConstraintOutcome[] = [];
    try {
      if (constrain.editing !== null) {
        outcome = await engine.updateConstraint(doc, constrain.editing, input);
      } else {
        // Bond of more than two: the first is bonded to each further component, all in one request.
        const specific = (one: typeof input) => (constrain.arrangements === "used" ? { ...one, arrangementSpecific: true } : one);
        const further = furtherBonds(constrain);
        if (further.length === 0) {
          outcome = await engine.addConstraint(doc, specific(input));
        } else {
          group = (await engine.addConstraints(doc, [input, ...further].map(specific))).constraints;
          outcome = group[0]!;
        }
      }
    } catch (error) {
      store.set({ assemblyDialog: { ...constrain, error: errorText(error) } });
      return null;
    }
    // Associative off positions once: the constraint made is removed, a second step of undo.
    const once = constrain.editing === null && constrain.associative === false;
    if (once) {
      if (workPart()) workTrail.record(movingDoc() ?? doc);
      for (const made of group.length > 0 ? group : [outcome]) await engine.removeConstraint(doc, made.id);
    }
    const keep = !close && constrain.editing === null;
    store.set({ assemblyDialog: keep ? { ...constrain, first: null, second: null, first2: null, second2: null, axis: null, more: [], step: constraintSteps(constrain)[0]!, last: once ? null : outcome.id, error: "" } : null });
    if (once) {
      await gliding(refresh);
      store.set({ status: "Components positioned; no constraint kept (Associative off)" });
      drawComponents();
      return movingDoc();
    }
    // A group is reported by its first member that is not solved, or by the first.
    const reported = group.find((one) => one.status !== "solved") ?? outcome;
    await afterConstraint(reported, constrain.editing !== null ? "changed" : group.length > 1 ? `made (${group.length} in all)` : "made");
    return movingDoc();
  });
}

/** Reverse Last Constraint, and Reverse on a constraint of the Assembly Navigator; `cycle`, Cycle Last Constraint. */
export function reverseConstraint(id?: number, cycle = false): void {
  const constrain = constraintsDialog();
  const target = id ?? constrain?.editing ?? constrain?.last;
  const { doc } = store.get();
  if (target === null || target === undefined || doc === null) return;
  void runPositioning(async () => {
    let outcome;
    try {
      outcome = await engine.reverseConstraint(doc, target, cycle);
    } catch (error) {
      if (constrain && constraintsDialog() === constrain) store.set({ assemblyDialog: { ...constrain, error: errorText(error) } });
      else store.set({ status: errorText(error) });
      return null;
    }
    await afterConstraint(outcome, cycle ? "cycled" : "reversed");
  });
}

/** Show Degrees of Freedom in Assembly Constraints: the components of the objects picked, else of the constraint made last, else all of them. */
export function showDialogFreedoms(): void {
  const constrain = constraintsDialog();
  const { assembly } = store.get();
  if (!constrain || !assembly) return;
  const ownerOfObject = (object: ConstraintObject | null): number[] => {
    if (!object) return [];
    const owner = (object.ref as { occurrence?: number[] }).occurrence?.[0] ?? (object.pick ? ownerOf(object.pick) : null);
    return owner === null || owner === undefined ? [] : [owner];
  };
  let ids = [...ownerOfObject(constrain.first), ...ownerOfObject(constrain.second)];
  const last = constrain.editing ?? constrain.last;
  const made = last === null ? undefined : constraintOf(last);
  if (ids.length === 0 && made) ids = [made.a, made.b].flatMap((ref) => (ref?.occurrence?.[0] === undefined ? [] : [ref.occurrence[0]]));
  if (ids.length === 0) ids = assembly.components.filter((each) => !each.suppressed).map((each) => each.id);
  showFreedoms([...new Set(ids)]);
}

/** Convert To: the constraint keeps its objects and takes another type; Distance and Angle open Redefine for their value. */
export function convertConstraint(id: number, choice: ConvertChoice): void {
  const found = constraintOf(id);
  if (!found) return;
  if (choice.needsValue) {
    void cancelCommand().then(() => {
      store.set({ assemblyDialog: { ...editDialogOf(found, pathLabel), type: choice.change.type, value: "0" }, measure: null, menu: null, selection: [] });
      drawComponents();
    });
    return;
  }
  const { doc } = store.get();
  if (doc === null) return;
  void runPositioning(async () => {
    let outcome;
    try {
      outcome = await engine.updateConstraint(doc, id, choice.change);
    } catch (error) {
      store.set({ status: errorText(error) });
      return null;
    }
    await afterConstraint(outcome, "converted");
  });
}

/** The constraints a menu opened on `id` acts on: every constraint selected when `id` is among several. */
export const constraintGroup = (id: number): number[] => {
  const { selectedConstraint, selectedConstraints } = store.get();
  return actedOn(id, selectedConstraint === null ? [] : selectedConstraints);
};

export function setConstraintsSuppressed(ids: readonly number[], suppressed: boolean): void {
  change(async (doc) => {
    for (const id of ids) await engine.suppressConstraint(doc, id, suppressed);
  }, `${ids.length} constraints ${suppressed ? "suppressed" : "unsuppressed"}`);
}
export const setConstraintSuppressed = (id: number, suppressed: boolean) => change((doc) => engine.suppressConstraint(doc, id, suppressed), `${constraintLabel(id)} ${suppressed ? "suppressed" : "unsuppressed"}`);
/** An empty name gives the constraint back the name of its type. */
export function renameConstraint(id: number, name: string): void {
  const before = constraintLabel(id);
  change((doc) => engine.updateConstraint(doc, id, { name }), name ? `${before} renamed ${name}` : `${before} named after its type`);
}
export function removeConstraints(ids: readonly number[]): void {
  change(async (doc) => {
    for (const id of ids) await engine.removeConstraint(doc, id);
  }, `${ids.length} constraints deleted`);
}
export function removeConstraint(id: number): void {
  const label = constraintLabel(id);
  change((doc) => engine.removeConstraint(doc, id), `${label} deleted`);
}

export function constraintMenu(id: number): MenuItem[] {
  const found = constraintOf(id);
  if (!found) return [];
  const group = constraintGroup(id);
  const hidden = store.get().hiddenConstraints.includes(id);
  return [
    { label: "Redefine…", primary: true, action: () => editConstraint(id) },
    { label: "Reverse", action: () => reverseConstraint(id) },
    { label: "Convert To", disabled: convertChoices(found).length === 0, children: convertChoices(found).map((choice) => ({ label: choice.label, action: () => convertConstraint(id, choice) })) },
    { label: found.suppressed ? "Unsuppress" : "Suppress", action: () => (group.length > 1 ? setConstraintsSuppressed(group.filter((each) => constraintOf(each)?.suppressed === found.suppressed), !found.suppressed) : setConstraintSuppressed(id, !found.suppressed)) },
    { label: hidden ? "Show" : "Hide", action: () => setConstraintsShown(group.filter((each) => store.get().hiddenConstraints.includes(each) === hidden), hidden) },
    { label: "Rename", action: () => store.set({ navigatorTab: "constraints", renamingConstraint: id, menu: null }) },
    { label: "", separator: true },
    { label: "Delete", action: () => (group.length > 1 ? removeConstraints(group) : removeConstraint(id)) },
  ];
}

export function closeAssemblyDialog(): void {
  // What Move Component dragged was never sent: closing it leaves the components where the engine has them.
  dragEpoch += 1;
  dragWanted = null;
  placing = [];
  hovered = null;
  lastSnap = null;
  viewport?.movePlacing([]);
  if (store.get().assemblyDialog?.kind === "addComponent") store.set({ snapHit: null });
  common = null;
  store.set({ assemblyDialog: null });
  viewport?.setHandles([]);
  drawComponents();
}

/** MB2 in an assembly dialog: OK. */
export function assemblyOk(): void {
  const dialog = store.get().assemblyDialog;
  if (dialog?.kind === "addComponent") addComponentApply(true);
  else if (dialog?.kind === "newComponent") newComponentApply(true);
  else if (dialog?.kind === "newParent") newParentApply();
  else if (dialog?.kind === "moveComponent") moveApply(true);
  else if (dialog?.kind === "constraints") constraintsApply(true);
  else if (dialog?.kind === "replaceComponent") replaceComponentApply(true);
  else if (dialog?.kind === "makeUnique") makeUniqueApply(true);
  else if (dialog?.kind === "componentPattern") componentPatternApply(true);
  else if (dialog?.kind === "mirrorAssembly") mirrorAssemblyApply(true);
  else if (dialog?.kind === "componentProperties") componentPropertiesApply(true);
  else if (dialog) closeAssemblyDialog();
}

// --- Show and Hide Constraints -------------------------------------------------------

const showHideDialog = (): ShowHideConstraintsDialog | null => (store.get().assemblyDialog?.kind === "showHideConstraints" ? (store.get().assemblyDialog as ShowHideConstraintsDialog) : null);

export async function openShowHideConstraints(): Promise<void> {
  const { selection, selectedConstraint, selectedConstraints } = store.get();
  const components = topComponentIds(selection);
  const constraints = selectedConstraint === null ? [] : [...selectedConstraints];
  await cancelCommand();
  store.set({ assemblyDialog: { kind: "showHideConstraints", components, constraints, scope: "connected", changeVisibility: false, error: "" }, measure: null, menu: null, selection: [] });
  drawComponents();
}

export function updateShowHideConstraints(patch: Partial<ShowHideConstraintsDialog>): void {
  const dialog = showHideDialog();
  if (dialog) store.set({ assemblyDialog: { ...dialog, ...patch, error: "" } });
}

/** Show All or Hide All: every constraint of the displayed assembly in the graphics window, or none. */
export function showAllConstraints(shown: boolean): void {
  const all = store.get().assembly?.constraints.map((each) => each.id) ?? [];
  store.set({ hiddenConstraints: shown ? [] : all, constraintsInGraphics: true, status: shown ? "Every constraint shown" : "Every constraint hidden" });
}

/** Apply: the constraints of the components and those chosen are shown, every other hidden; with Change Component Visibility, only the components they hold stay shown. */
export function showHideConstraintsApply(close: boolean): void {
  const dialog = showHideDialog();
  const constraints = store.get().assembly?.constraints ?? [];
  if (!dialog) return;
  if (dialog.components.length === 0 && dialog.constraints.length === 0) return store.set({ assemblyDialog: { ...dialog, error: "Select components or constraints" } });
  const shown = constraintsToShow(constraints, dialog.components, dialog.constraints, dialog.scope);
  store.set({
    hiddenConstraints: constraints.filter((each) => !shown.includes(each.id)).map((each) => each.id),
    constraintsInGraphics: true,
    assemblyDialog: close ? null : dialog,
    status: shown.length === 1 ? `1 constraint shown, ${constraints.length - shown.length} hidden` : `${shown.length} constraints shown, ${constraints.length - shown.length} hidden`,
  });
  if (dialog.changeVisibility) {
    const held = new Set([...componentsHeld(constraints, shown), ...dialog.components]);
    const top = store.get().assembly?.components ?? [];
    const changes = top.filter((each) => each.visible !== held.has(each.id)).map((each) => ({ path: [each.id], visible: held.has(each.id) }));
    if (changes.length > 0) change((doc) => engine.showOccurrences(doc, changes), `${held.size} component${held.size === 1 ? "" : "s"} shown, the others hidden`);
  }
  drawComponents();
}

// --- Interpart Link Browser ----------------------------------------------------------

const linkDialog = (): LinkBrowserDialog | null => (store.get().assemblyDialog?.kind === "linkBrowser" ? (store.get().assemblyDialog as LinkBrowserDialog) : null);

async function readLinks(read: () => Promise<InterpartLink[]>, status?: string): Promise<void> {
  let links: InterpartLink[];
  try {
    links = await read();
  } catch (error) {
    const now = linkDialog();
    if (now) store.set({ assemblyDialog: { ...now, error: errorText(error) } });
    return;
  }
  const now = linkDialog();
  if (now) store.set({ assemblyDialog: { ...now, links, row: null, error: "" }, ...(status ? { status } : {}) });
}

export async function openLinkBrowser(): Promise<void> {
  await cancelCommand();
  store.set({ assemblyDialog: { kind: "linkBrowser", links: null, display: "session", row: null, error: "" }, measure: null, menu: null });
  await readLinks(() => engine.interpartLinks());
}

export function updateLinkBrowser(patch: Partial<LinkBrowserDialog>): void {
  const dialog = linkDialog();
  if (dialog) store.set({ assemblyDialog: { ...dialog, ...patch, error: "" } });
}

/** The rows the browser lists: every link of the session, or those the displayed part holds. */
export function linkRows(dialog: LinkBrowserDialog): InterpartLink[] {
  const { doc } = store.get();
  return (dialog.links ?? []).filter((link) => dialog.display === "session" || link.doc === doc);
}

/** Update: the links are read again, those whose source was missing included. */
export function updateLinks(): void {
  void run(async () => {
    await readLinks(() => engine.updateInterpartLinks(), "Links read again from their sources");
    await refresh();
  });
}

/** Break: a linked geometry keeps its copy and stops following; an expression keeps the value last read in place of the reference. */
export function breakInterpartLink(link: InterpartLink): void {
  if (link.kind === "geometry" && link.state === "unlinked") return;
  void run(async () => {
    try {
      if (link.kind === "geometry") await engine.updateFeature(link.doc, link.feature, { associative: false } as never);
      else {
        // Every expression rewritten is one step of undo, and none is if one is refused.
        const since = await engine.steps(link.doc);
        try {
          const expressions = await engine.expressions(link.doc);
          for (const name of link.holders) {
            const held = expressions.find((each) => each.name === name);
            if (held) await engine.updateExpression(link.doc, name, brokenFormula(held.formula, link.token, link.value, link.length));
          }
        } catch (error) {
          await engine.revert(link.doc, since);
          throw error;
        }
        await engine.joinSteps(link.doc, since);
      }
    } catch (error) {
      const now = linkDialog();
      if (now) store.set({ assemblyDialog: { ...now, error: errorText(error) } });
      return;
    }
    await readLinks(() => engine.interpartLinks(), `The link of ${link.part} to ${link.source} is broken: it no longer follows its source`);
    await refresh();
  });
}
