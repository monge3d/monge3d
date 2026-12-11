// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { onNoPart } from "./workbench";
import { useSyncExternalStore } from "react";

import { commandOfItem, componentOfFaceName, componentSources, meshDialogSized, setComponentSources, setDefaultMeshSize, setFrictionlessOffered, SIMULATION_KINDS, type ContactRegionLoad, type SimulationEdit } from "../commands/simulation";
import { componentFacePatches, componentMeshOf, componentsDiagonal } from "./assembly";
import { bodyViewGeometry, type BodyViewPiece } from "./bodyViewsModel";
import type { BodyViewInput } from "../viewport/bodyViews";
import { EngineError, EngineInterrupted } from "../engine/client";
import type { AnyField, ContactSide, FreePiece, MeshState, MeshSurface, ResultFieldValues, ResultSection, ResultsSummary, ContactRegion, ContactType, SimulationConnections, SimulationContactRegion, SimulationStudy, StudyConnections, Vec3 } from "../engine/types";
import { MOVIE_MIME, MovieEncoder, movieFileName, movieSize } from "../render/movie";
import { moviePhase, type ResultsMovieOptions } from "./resultsMovie";
import { clipSegments, clipSurface, cones, DEFAULT_DENSITY, DEFAULT_LEGEND_PLACE, DEFAULT_SECTION, facetPlane, referencePlane, isoLevels, isoLines, paintLegend, planeAxes, sectionMoved, sectionPlane, vectorGlyphs, type LegendContent, type LegendPlace, type SectionSettings } from "./resultsDisplay";
import { snapHandle } from "../viewport/handles";
import type { Units } from "./units";
import type { Rgb } from "../theme";
import type { DirectionArrow, PointerInfo } from "../viewport/ViewportScene";
import type { Pick as ObjectPick } from "../viewport/picking";
import { activeViewport, bodyLabel, cancelCommand, download, engine, handleSimulationEdits, openPanel, refreshDocument, provideSimulationBodyMenu, provideHandles, sectionReferenceOf, run, startCommand, startLoadedCommand, syncHandles, syncHighlights, onEngineProgress, replaceSelection, showJoinSides } from "./controller";
import {
  animationPhase,
  anchor,
  arrow,
  connectionsKey,
  BANDS,
  contourColours,
  deformationFactor,
  deformed,
  diagonal,
  faceBoundaries,
  meshProgressStart,
  meshProgressStep,
  facePatches,
  fieldShown,
  fieldTitle,
  fieldUnit,
  formatValue,
  formatDigits,
  legendDigits,
  lowestYield,
  legendValues,
  withBodyLabels,
  modeLabel,
  type FacePatch,
  isThermalField,
  loadDirection,
  meshFailureStatus,
  newStudy,
  nextItemName,
  nextStudyName,
  normalized,
  animationRange,
  contourFactor,
  type ContourRange,
  probe,
  segments,
  studyBodies,
  temperatureLabel,
  temperatureShown,
  THERMAL_ITEMS,
  withItem,
  withoutItem,
  type BodyMeshState,
  type DeformationScale,
  type NodeKey,
} from "./simulationModel";
import { studyReport } from "./simulationReport";
import { t, tm } from "../i18n/i18n";
import { DEFAULT_IMAGE } from "../viewport/imageExport";
import { focusOf, lineOfBody, nodeById, regionLabel, regionNodeId, shortBody, studyTree, type TreeNode } from "./simulationTree";
import { store, type MenuItem, type Target } from "./store";

export * from "./simulationModel";
export { SIMULATION_KINDS };

export interface SimulationState {
  /** The study shown, by name. */
  active: string | null;
  mesh: MeshState | null;
  surface: MeshSurface | null;
  /** Meshing body by body: `surface` holds the bodies meshed so far. */
  meshingByBody: boolean;
  /** Each body's state while the study is meshed, null otherwise. */
  meshStates: Record<string, BodyMeshState> | null;
  summary: (ResultsSummary & { current: boolean }) | null;
  /** What keeps the study from being solved, as the engine says it. */
  problems: string[];
  /** The contact regions, for a study of two solids or more. */
  connections: StudyConnections | null;
  /** The last refusal of a mesh or a solve. */
  error: string;
  /** Results: the contour is drawn in place of the part. */
  view: "model" | "results";
  field: AnyField;
  /** The mode shown of a modal study, from 1. */
  mode: number;
  values: ResultFieldValues | null;
  deformation: number[] | null;
  /** The heat flux at each vertex of a thermal study, three values each, W/m². */
  flux: number[] | null;
  /** Heat flux cones over a thermal contour. */
  vectors: boolean;
  /** Cones across the diagonal of the part. */
  density: number;
  isolines: boolean;
  /** The part beyond a plane removed, the field shown on the cut. */
  section: boolean;
  sectionSettings: SectionSettings;
  /** The next click on the results places the custom plane: on a facet, or through a point. */
  sectionPicking: "face" | "point" | "plane" | "edge" | null;
  cut: ResultSection | null;
  legendPlace: LegendPlace;
  contour: "smooth" | "banded";
  deform: boolean;
  scale: DeformationScale;
  undeformed: boolean;
  showMesh: boolean;
  markers: boolean;
  identify: boolean;
  animating: boolean;
  /** The share of the deformation drawn while animating, 0 to 1, or -1 to 1 for a mode shape. */
  phase: number;
  /** While animating, the legend spans the frame drawn rather than every frame of the cycle. */
  updateRange: boolean;
  probe: { point: Vec3; value: number } | null;
  /** The navigator's selected line, by its tree id. */
  selected: string | null;
  /** Body Views: a single contact region selected shows its contact and target bodies alone, each in a window of its own. */
  bodyViews: boolean;
  /** Bumped when the expansion or the drawing kept for a study changes. */
  memory: number;
}

const INITIAL: SimulationState = {
  active: null,
  mesh: null,
  surface: null,
  meshingByBody: false,
  meshStates: null,
  summary: null,
  problems: [],
  connections: null,
  error: "",
  view: "model",
  field: "vonMises",
  mode: 1,
  values: null,
  deformation: null,
  flux: null,
  vectors: true,
  density: DEFAULT_DENSITY,
  isolines: false,
  section: false,
  sectionSettings: DEFAULT_SECTION,
  sectionPicking: null,
  cut: null,
  legendPlace: readLegendPlace(),
  contour: "smooth",
  deform: true,
  scale: { type: "percent", value: 5 },
  undeformed: true,
  showMesh: false,
  markers: true,
  identify: true,
  animating: false,
  phase: 1,
  updateRange: false,
  probe: null,
  selected: null,
  bodyViews: true,
  memory: 0,
};

interface StudyMemory {
  /** Groups the user folded or opened, by tree id. */
  toggled: Map<string, boolean>;
  /** Item names, and "mesh", not drawn. */
  hidden: Set<string>;
  /** The results field the study was left showing; absent when it was left on the model. */
  shown?: { field: AnyField; mode: number };
}

const memories = new Map<string, StudyMemory>();

/** What the navigator keeps of a study for the session: its folded groups and its hidden objects. */
export function studyMemory(study: string | null = state.active): StudyMemory {
  const key = `${store.get().doc}/${study}`;
  let memory = memories.get(key);
  if (!memory) memories.set(key, (memory = { toggled: new Map(), hidden: new Set() }));
  return memory;
}

export function toggleGroup(id: string, open: boolean): void {
  studyMemory().toggled.set(id, open);
  set({ memory: state.memory + 1 });
}

/** The selection the navigator last put in the view, told apart from one picked there. */
let ownSelection: readonly Target[] | null = null;

function selectInView(targets: Target[]): void {
  ownSelection = targets;
  replaceSelection(targets);
}

/** A line of the navigator chosen: its bodies or faces selected in the view, or the sides of its joins shown there. */
export function toggleBodyViews(): void {
  set({ bodyViews: !state.bodyViews });
}

export function selectNode(id: string | null): void {
  set({ selected: id });
  const study = activeStudy();
  const node = id !== null && study ? nodeById(treeOf(study), id) : null;
  const focus = node ? focusOf(node) : null;
  if (focus?.kind === "bodies") selectInView(bodyTargets(focus.bodies));
  else if (focus?.kind === "faces") selectInView([...ownFaceIds(focus.faces).map((face): Target => ({ kind: "face", id: face })), ...bodyTargets(focus.bodies)]);
  else if (focus?.kind === "sides" || store.get().selection === ownSelection) selectInView([]);
}

/** The faces of the displayed part named by a study, by id. */
function ownFaceIds(faces: readonly string[]): number[] {
  const shown = store.get().names?.faces ?? [];
  return faces.flatMap((name) => shown.flatMap((each, k) => (each === name ? [k + 1] : [])));
}

function bodyOfFace(face: number): string | null {
  return store.get().names?.bodies.find((body) => face >= body.firstFace && face < body.firstFace + body.faceCount)?.name ?? null;
}

function bodyIndexOf(bodyRanges: Uint32Array, firstFace: number): number | null {
  for (let k = 0; 4 * k < bodyRanges.length; k++) if (bodyRanges[4 * k] === firstFace) return k;
  return null;
}

/** A study body of a component: the mesh of its part, where the component places it, and the body's range there (none when the part has that body alone). */
function componentBody(name: string) {
  const source = componentSources().find((each) => each.name === name);
  const held = source && componentMeshOf(source.occurrence);
  if (!source || !held) return null;
  const alone = componentSources().filter((each) => samePath(each.occurrence, source.occurrence)).length === 1;
  const range = alone ? undefined : held.names.bodies.find((each) => each.name === source.body);
  return { ...held, path: [...source.occurrence], range, index: range ? bodyIndexOf(held.mesh.bodyRanges, range.firstFace) : null };
}

/** A face of a component named `<body>/<face>`: its component, its body, and its ids in the part. */
function componentFace(name: string): { body: string; path: number[]; local: number[]; faceBase: number } | null {
  const found = componentOfFaceName(name);
  const held = found && componentBody(found.source.name);
  if (!found || !held) return null;
  const { range } = held;
  const local = held.names.faces.flatMap((each, k) => (each === found.face && (!range || (k + 1 >= range.firstFace && k + 1 < range.firstFace + range.faceCount)) ? [k + 1] : []));
  return { body: found.source.name, path: held.path, local, faceBase: held.faceBase };
}

/** What the body view of a side draws: its bodies, of the displayed part or of components, with the side's faces. */
function bodyViewOf(side: ContactSide): BodyViewPiece[] {
  const { mesh, names } = store.get();
  const own = new Set(ownFaceIds(side.faces));
  return [...new Set(side.bodies.map((each) => each.body))].flatMap((body): BodyViewPiece[] => {
    const range = names?.bodies.find((each) => each.name === body);
    const index = range && mesh ? bodyIndexOf(mesh.bodyRanges, range.firstFace) : null;
    if (mesh && index !== null) return [{ mesh, body: index, sides: own }];
    const held = componentBody(body);
    if (!held) return [];
    const local = side.faces.flatMap((name) => {
      const found = componentFace(name);
      return found && found.body === body ? found.local : [];
    });
    return [{ mesh: held.mesh, body: held.index, sides: new Set(local), matrix: held.matrix }];
  });
}

/** The sides of the joins under the selected line, shown in the view, and with Body Views each side of a single region alone; nothing when the line holds none. */
function syncJoinSides(): void {
  const study = activeStudy();
  const node = store.get().simulationApplication && study && state.selected !== null ? nodeById(treeOf(study), state.selected) : null;
  const focus = node ? focusOf(node) : null;
  const region = node?.object.kind === "region" && state.bodyViews ? node.object.region : null;
  activeViewport()?.setBodyViews(
    region &&
      (["source", "target"] as const).flatMap((role): BodyViewInput[] => {
        const side = role === "source" ? region.contact : region.target;
        const pieces = bodyViewOf(side);
        const title = [...new Set(side.bodies.map((each) => each.body))].map((body) => bodyLabel(body)).join(", ");
        return pieces.length > 0 ? [{ role, title, geometry: bodyViewGeometry(pieces) }] : [];
      }),
  );
  if (focus?.kind !== "sides") return showJoinSides(null);
  const source = ownFaceIds(focus.source);
  const target = ownFaceIds(focus.target);
  const bodies = [...new Set([...source, ...target].flatMap((face) => bodyOfFace(face) ?? []))];
  const components = new Map<string, { path: number[]; source: number[]; target: number[] }>();
  for (const [role, faces] of [["source", focus.source], ["target", focus.target]] as const) {
    for (const name of faces) {
      const found = componentFace(name);
      if (!found) continue;
      const key = found.path.join("/");
      let entry = components.get(key);
      if (!entry) components.set(key, (entry = { path: found.path, source: [], target: [] }));
      entry[role].push(...found.local.map((id) => found.faceBase + id));
    }
  }
  const joined = [...components.values()];
  showJoinSides(source.length + target.length > 0 || joined.length > 0 ? { source, target, bodies, components: joined } : null);
}

/** A body picked in the view while the navigator is shown: its line selected there. */
function followPick(selection: readonly Target[]): void {
  const study = activeStudy();
  if (!study) return;
  const last = selection.at(-1);
  const bodies = store.get().names?.bodies ?? [];
  const body =
    last?.kind === "body" ? (bodies[last.id - 1]?.name ?? null)
    : last?.kind === "face" ? bodyOfFace(last.id)
    : last?.kind === "feature" ? (bodies.find((each) => each.feature === last.id)?.name ?? null)
    : last?.kind === "component" ? (componentSources().find((each) => samePath(each.occurrence, last.path))?.name ?? null)
    : null;
  set({ selected: body ? lineOfBody(treeOf(study), body) : null });
}

/** Hide or Show: the glyphs of items, or the element edges of the mesh, drawn or not. */
export function setHidden(names: readonly string[], hidden: boolean): void {
  const kept = studyMemory().hidden;
  for (const name of names) {
    if (hidden) kept.add(name);
    else kept.delete(name);
  }
  set({ memory: state.memory + 1 });
}

let state: SimulationState = INITIAL;

const LEGEND_KEY = "forge3d.resultsLegend";

function readLegendPlace(): LegendPlace {
  try {
    const kept = JSON.parse(window.localStorage.getItem(LEGEND_KEY) ?? "null") as LegendPlace | null;
    if (kept && Number.isFinite(kept.x) && Number.isFinite(kept.y)) return { x: kept.x, y: kept.y };
  } catch {
    // No storage, or a value not ours: the legend starts where it always does.
  }
  return DEFAULT_LEGEND_PLACE;
}

/** Where the legend is dragged to in the graphics window, kept for the next session. */
export function placeLegend(place: LegendPlace, keep: boolean): void {
  set({ legendPlace: place });
  if (!keep) return;
  try {
    window.localStorage.setItem(LEGEND_KEY, JSON.stringify(place));
  } catch {
    // Kept for this session only.
  }
}
const listeners = new Set<() => void>();

function set(patch: Partial<SimulationState>): void {
  state = { ...state, ...patch };
  for (const listener of listeners) listener();
  if ("selected" in patch || "gluing" in patch || "active" in patch || "bodyViews" in patch) syncJoinSides();
  draw();
}

export const simulationState = (): SimulationState => state;

export function useSimulation(): SimulationState {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => state,
  );
}

export const studies = (): SimulationStudy[] => store.get().document?.studies ?? [];
export const activeStudy = (): SimulationStudy | null => studies().find((study) => study.name === state.active) ?? null;

// The study as it was when the shown error was met: any edit of it makes the error stale.
let failedOn = "";

/** An engine message with the bodies it names as the navigator writes them. */
function named(message: string): string {
  const names = [...(store.get().document?.bodies ?? []).map((body) => body.name), ...componentSources().map((source) => source.name)];
  return withBodyLabels(message, names, (name) => shortBody(bodyLabel, name));
}

/** The navigator's tree of the active study. */
export function treeOf(study: SimulationStudy): TreeNode[] {
  return studyTree(
    {
      study,
      bodies: store.get().document?.bodies ?? [],
      mesh: state.mesh,
      results: state.summary,
      gluing: state.connections && { regions: state.connections.regions.length, assembly: state.connections.assembly },
      summary: state.summary,
      regions: state.connections?.regions ?? [],
      problems: state.problems,
      error: state.error,
      hidden: studyMemory(study.name).hidden,
      meshStates: state.meshStates,
    },
    bodyLabel,
  );
}

// --- entering and leaving -------------------------------------------------------------------------

/** Application > Simulation: its tabs and the Simulation Navigator; off, the model is drawn as it is again. */
export function toggleSimulationApplication(on: boolean): void {
  stopAnimation();
  if (on) {
    store.set({ simulationApplication: true, sheetMetalApplication: false, pmiApplication: false, tab: "simulation", navigatorTab: "simulation" });
    set({ ...INITIAL, legendPlace: state.legendPlace, active: studies()[0]?.name ?? null });
    void refreshStudy();
  } else {
    void cancelCommand();
    store.set({ simulationApplication: false, tab: "home", navigatorTab: "part" });
    set({ ...INITIAL, legendPlace: state.legendPlace });
  }
}

export function chooseStudy(name: string): void {
  stopAnimation();
  if (state.active) studyMemory(state.active).shown = state.view === "results" ? { field: state.field, mode: state.mode } : undefined;
  const shown = studyMemory(name).shown;
  set({ ...INITIAL, legendPlace: state.legendPlace, active: name, ...(shown ? { field: shown.field, mode: shown.mode } : {}) });
  // A study left on its results comes back on them.
  void refreshStudy().then(() => (shown && state.active === name && state.summary ? showResultsNow() : undefined));
}

let refreshing: Promise<void> | null = null;
let again = false;

/** Reads again what the engine holds for the active study: its mesh, its problems and its results. */
export function refreshStudy(): Promise<void> {
  if (refreshing) {
    again = true;
    return refreshing;
  }
  refreshing = (async () => {
    do {
      again = false;
      await readStudy();
    } while (again);
  })().finally(() => (refreshing = null));
  return refreshing;
}

let foundConnections: { key: string; shapes: unknown; assembly: unknown; value: StudyConnections } | null = null;

async function readStudy(): Promise<void> {
  const { doc } = store.get();
  const study = activeStudy();
  if (doc === null || !study) {
    setComponentSources([]);
    setDefaultMeshSize(null);
  }
  if (doc === null || !study) return set({ mesh: null, surface: null, summary: null, problems: [], connections: null, values: null, deformation: null, view: "model" });
  // Each request read alone: one refused must not blank what the others answered.
  // Finding the touching faces of every pair of bodies is the long read: a constraint or a load leaves the regions as they were.
  const { mesh: shapes, assembly } = store.get();
  const key = `${doc}:${connectionsKey(study)}`;
  const known = foundConnections?.key === key && foundConnections.shapes === shapes && foundConnections.assembly === assembly ? foundConnections.value : null;
  const [meshRead, checkRead, connectionsRead] = await Promise.allSettled([engine.meshState(doc, study.name), engine.checkStudy(doc, study.name), known ? Promise.resolve(known) : engine.studyConnections(doc, study.name)]);
  foundConnections = connectionsRead.status === "fulfilled" ? { key, shapes, assembly, value: connectionsRead.value } : null;
  const refused = [meshRead, checkRead, connectionsRead].flatMap((read) => (read.status === "rejected" ? [read.reason as unknown] : []));
  const unexpected = refused.find((reason) => !(reason instanceof EngineError));
  if (unexpected !== undefined) throw unexpected;
  const mesh = meshRead.status === "fulfilled" ? meshRead.value : null;
  const connections = connectionsRead.status === "fulfilled" ? connectionsRead.value : null;
  const summary = await engine.resultsSummary(doc, study.name).catch(() => null);
  const surface = mesh && ((mesh.meshed && mesh.failed.length === 0) || (!mesh.meshed && mesh.bodies.some((body) => !body.error))) ? await engine.meshSurface(doc, study.name).catch(() => null) : null;
  if (connections) setComponentSources(connections.components ?? []);
  setFrictionlessOffered(study.type === "linearStatics");
  if (mesh) showDefaultMeshSize(mesh.defaultSize ?? null, mesh.defaultSizes ?? []);
  const firstRefusal = refused[0];
  set({
    ...(mesh ? { mesh } : {}),
    ...(checkRead.status === "fulfilled" ? { problems: checkRead.value.problems.map(named) } : {}),
    ...(connections ? { connections: connections.assembly || connections.solids >= 2 ? connections : null } : {}),
    ...(firstRefusal instanceof EngineError ? { error: firstRefusal.message } : failedOn === JSON.stringify(study) ? {} : { error: "" }),
    summary,
    surface,
    ...(summary ? {} : { view: "model" as const, values: null, deformation: null }),
  });
  if (!summary || state.view !== "results") return;
  try {
    await readFieldAndSection();
  } catch (error) {
    if (!(error instanceof EngineError)) throw error;
    set({ error: error.message });
  }
}

function showDefaultMeshSize(size: number | null, sizes: readonly number[] = []): void {
  setDefaultMeshSize(size, sizes);
  const sized = meshDialogSized(store.get().command, size);
  if (sized) store.set({ command: sized });
}

const isModal = (): boolean => state.summary?.type === "modal";

async function readField(): Promise<void> {
  const { doc } = store.get();
  const study = activeStudy();
  const summary = state.summary;
  if (doc === null || !study || !summary) return;
  if (summary.type === "thermal") {
    const field = isThermalField(state.field) ? state.field : "temperature";
    const [values, flux] = await Promise.all([engine.resultField(doc, study.name, field), engine.resultField(doc, study.name, "heatFluxVector")]);
    return set({ field, values, deformation: null, flux: flux.values, probe: null });
  }
  const coupled = summary.type === "thermalStructural";
  const contact = summary.type === "linearStatics" && summary.contact !== undefined;
  if ((isThermalField(state.field) && !(coupled && state.field === "temperature")) || (!coupled && state.field === "thermalStrain") || (!contact && state.field.startsWith("contact"))) state = { ...state, field: "vonMises" };
  if (summary.type === "modal") {
    // A mode shape has displacements only; the mode asked is kept when the study still has it.
    const field = state.field.startsWith("displacement") ? state.field : "displacement";
    const mode = Math.min(Math.max(1, state.mode), summary.modes.length);
    if (summary.modes.length === 0) return set({ values: null, deformation: null, probe: null });
    const [values, deformation] = await Promise.all([engine.resultField(doc, study.name, field, mode), engine.resultField(doc, study.name, "deformation", mode)]);
    return set({ field, mode, values, deformation: deformation.values, flux: null, probe: null });
  }
  const [values, deformation] = await Promise.all([engine.resultField(doc, study.name, state.field), engine.resultField(doc, study.name, "deformation")]);
  set({ values, deformation: deformation.values, flux: null, probe: null });
}

let sectionAsked = 0;

/** The cut of the section plane, read again whenever the field, the mode or the plane changes. */
async function readSection(): Promise<void> {
  const asked = ++sectionAsked;
  const { doc } = store.get();
  const study = activeStudy();
  const surface = state.surface;
  if (!state.section || state.view !== "results" || doc === null || !study || !surface || !state.values || !("min" in state.values)) {
    if (state.cut) set({ cut: null });
    return;
  }
  const plane = sectionPlane(surface.positions, state.sectionSettings);
  const cut = await engine.resultSection(doc, study.name, state.values.field, plane.origin, plane.normal, state.summary?.type === "modal" ? state.mode : undefined);
  if (asked === sectionAsked) set({ cut });
}

async function readFieldAndSection(): Promise<void> {
  await readField();
  await readSection();
}

// --- the dialogs ------------------------------------------------------------------------------------

/** The study a constraint or a load goes to: the active one, made at once with every solid body when there is none. */
async function studyFor(doc: number, thermal: boolean): Promise<SimulationStudy> {
  const study = activeStudy();
  if (study) return study;
  const made = newStudy(nextStudyName(studies()), [], undefined, thermal ? "thermal" : undefined);
  await engine.saveStudy(doc, made);
  state = { ...state, active: made.name };
  return made;
}

async function apply(edit: SimulationEdit): Promise<string> {
  const { doc } = store.get();
  if (doc === null) return "";
  if (edit.kind === "gluing") return setContactTolerance(edit.searchDistance);
  if (edit.kind === "contact") return saveRegion(edit.region);
  if (edit.kind === "study" && edit.name !== undefined) {
    const edited = studies().find((each) => each.name === edit.name);
    if (!edited) return "";
    const changed: SimulationStudy = { ...edited, bodies: edit.bodies, ...(edit.modes ? { modes: edit.modes } : {}), ...(edit.referenceTemperature !== undefined ? { referenceTemperature: edit.referenceTemperature } : {}) };
    await engine.saveStudy(doc, changed);
    void refreshStudy();
    return `${edited.name} updated`;
  }
  if (edit.kind === "study") {
    // A further study of the part keeps the mesh settings of the one shown, so that it takes its meshes.
    const shown = activeStudy();
    const fresh = { ...newStudy(nextStudyName(studies()), edit.bodies, edit.modes, edit.analysis), ...(shown ? { mesh: shown.mesh } : {}) };
    const made = edit.referenceTemperature !== undefined ? { ...fresh, referenceTemperature: edit.referenceTemperature } : fresh;
    await engine.saveStudy(doc, made);
    stopAnimation();
    set({ ...INITIAL, legendPlace: state.legendPlace, active: made.name });
    void refreshStudy();
    if (made.type === "thermal") return `${made.name} created: assign materials, mesh, give faces a temperature or a convection, then Solve`;
    if (made.type === "thermalStructural") return `${made.name} created: assign materials, mesh, hold the part, give it temperatures, then Solve`;
    return made.type === "modal" ? `${made.name} created: assign materials, mesh, hold the part where it is held, then Solve` : `${made.name} created: assign materials, mesh, hold and load the part, then Solve`;
  }
  const study = await studyFor(doc, edit.kind !== "mesh" && THERMAL_ITEMS.has(edit.item.type));
  if (edit.kind === "mesh") {
    await engine.saveStudy(doc, { ...study, mesh: edit.mesh });
    store.set({ busyLabel: "3D Tetrahedral Mesh" });
    return meshStudy(doc, study.name);
  }
  const item = edit.item.name ? edit.item : { ...edit.item, name: nextItemName(study, edit.item.type) };
  await engine.saveStudy(doc, withItem(study, item, edit.kind));
  // The item made or edited is the navigator's selection, its values in Details.
  set({ selected: `${edit.kind === "constraint" ? "constraints" : "loads"}/${item.name}` });
  void refreshStudy();
  return `${item.name} ${edit.item.name ? "updated" : "created"}`;
}

/** Meshes the study, or its `bodies` only, each mesh drawn as it comes; returns what the Status line says. */
async function meshStudy(doc: number, name: string, bodies?: readonly string[]): Promise<string> {
  let said: string;
  const known = await engine.meshState(doc, name);
  const meshed = new Set(known.bodies.filter((body) => body.current && !body.error).map((body) => body.body));
  const wanted = bodies ?? known.studyBodies;
  const watching = wanted.every((body) => meshed.has(body)) ? null : watchMeshing([...wanted]);
  try {
    const report = await engine.generateMesh(doc, name, watching !== null, bodies);
    const elements = report.bodies.reduce((sum, body) => sum + (body.elements ?? 0), 0);
    said = report.failed.length > 0 ? meshFailureStatus(report.failed, named) : `Meshed: ${elements} parabolic tetrahedra`;
    failedOn = JSON.stringify(activeStudy());
    set({ error: report.failed.length > 0 ? said : "" });
  } catch (error) {
    if (!(error instanceof EngineInterrupted)) throw error;
    const kept = Object.values(state.meshStates ?? {}).filter((each) => each === "done").length;
    said = kept > 0 ? `Meshing stopped: ${kept} of ${wanted.length} bodies meshed are kept` : "Meshing stopped: the mesh settings are kept";
  } finally {
    watching?.();
    store.set({ meshingBodies: [] });
    syncHighlights();
    set({ meshingByBody: false, meshStates: null });
  }
  void refreshStudy();
  return said;
}

/** Generate Mesh: the study's bodies whose mesh is missing or out of date, or the `bodies` named. */
export function generateMesh(bodies?: readonly string[]): void {
  const { doc } = store.get();
  const study = activeStudy();
  if (doc === null || !study) return store.set({ status: "Create a study first: New Study" });
  toModel();
  void run(async () => store.set({ status: await meshStudy(doc, study.name, bodies) }), "Generate Mesh");
}

/** Clear Generated Data: the meshes of the study, or of its `bodies`, and the results made from them. */
export function clearMesh(bodies?: readonly string[]): void {
  const { doc } = store.get();
  const study = activeStudy();
  if (doc === null || !study) return;
  toModel();
  void run(async () => {
    const { bodies: cleared } = await engine.clearMesh(doc, study.name, bodies);
    set({ surface: null, summary: null, error: "" });
    await refreshStudy();
    store.set({ status: bodies && cleared.length === 1 ? `Mesh of ${bodyLabel(cleared[0]!)} cleared` : "Generated data cleared" });
  }, "Clear Generated Data");
}

/** The view's shortcut menu items for study bodies picked while the study is shown. */
function meshBodyMenu(names: readonly string[]): MenuItem[] {
  const mesh = state.mesh;
  const bodies = names.filter((name) => mesh?.studyBodies.includes(name));
  if (!activeStudy() || bodies.length === 0) return [];
  const meshed = bodies.some((name) => mesh?.bodies.some((body) => body.body === name));
  return [
    { label: "Generate Mesh On Selected Bodies", icon: "simMesh", action: () => generateMesh(bodies) },
    ...(meshed ? [{ label: "Clear Generated Data On Selected Bodies", action: () => clearMesh(bodies) }] : []),
  ];
}

/** Follows a meshing of the study's `bodies`: each mesh drawn as it comes, the bodies under way highlighted. Returns the end of it. */
function watchMeshing(bodies: string[]): () => void {
  let view = meshProgressStart(bodies);
  set({ meshingByBody: true, surface: null, meshStates: view.states });
  return onEngineProgress((events, progress) => {
    if (events.length === 0 && progress?.meshing === undefined) return;
    view = meshProgressStep(view, events, progress?.meshing);
    set({ surface: view.surface, meshStates: view.states });
    store.set({ meshingBodies: bodies.filter((body) => view.states[body] === "meshing") });
    syncHighlights();
  });
}

handleSimulationEdits(apply);
provideSimulationBodyMenu(meshBodyMenu);
onNoPart(() => {
  if (store.get().simulationApplication) toggleSimulationApplication(false);
});

function toModel(): void {
  if (state.view === "results") {
    stopAnimation();
    set({ view: "model", probe: null });
    store.set({ tab: "simulation" });
  }
}

export function newStudyCommand(): void {
  toModel();
  startCommand(SIMULATION_KINDS.study);
}

export function itemCommand(kind: keyof typeof SIMULATION_KINDS): void {
  toModel();
  startCommand(SIMULATION_KINDS[kind]);
}

export function editMesh(): void {
  toModel();
  const study = activeStudy();
  if (!study) return startCommand(SIMULATION_KINDS.mesh);
  startLoadedCommand(SIMULATION_KINDS.mesh, study.mesh);
}

export function editItem(name: string): void {
  const item = [...(activeStudy()?.constraints ?? []), ...(activeStudy()?.loads ?? [])].find((each) => each.name === name);
  if (!item) return;
  toModel();
  startLoadedCommand(commandOfItem(item), item);
}

/** The study's contact regions as it keeps them: only what differs from what is found, and the regions given by faces. */
function keptRegions(regions: readonly ContactRegion[]): SimulationContactRegion[] {
  return regions.flatMap((region): SimulationContactRegion[] => {
    const own = { type: region.type, ...(region.name ? { name: region.name } : {}), ...(region.suppressed ? { suppressed: true } : {}) };
    if (region.scope === "manual") return [{ ...own, contact: region.contact.faces, target: region.target.faces, searchDistance: region.searchDistance }];
    const changed = region.name || region.type !== "bonded" || region.suppressed || region.flipped;
    return changed && region.key ? [{ ...own, bodies: region.key, ...(region.flipped ? { flipped: true } : {}) }] : [];
  });
}

/** Saves the study's regions as `change` leaves them, in place of the lists of a study saved before regions. */
function saveRegions(change: (regions: ContactRegion[]) => ContactRegion[], status: string, searchDistance?: number): Promise<string> {
  const study = activeStudy();
  const { doc } = store.get();
  const found = state.connections;
  if (!study || doc === null) return Promise.resolve("");
  const regions = change(found?.regions ?? []);
  const connections: SimulationConnections = { searchDistance: searchDistance ?? found?.searchDistance ?? 0.01, regions: keptRegions(regions) };
  const rest: SimulationStudy = { ...study };
  delete rest.gluing;
  delete rest.unglued;
  delete rest.contacts;
  return (async () => {
    await engine.saveStudy(doc, { ...rest, connections });
    await refreshDocument();
    await refreshStudy();
    return status;
  })();
}

const regionOf = (id: string): ContactRegion | undefined => state.connections?.regions.find((region) => region.id === id);

function changeRegion(id: string, patch: Partial<ContactRegion>, status: (label: string, renamed: string) => string): void {
  const region = regionOf(id);
  if (!region) return;
  void run(async () => store.set({ status: await saveRegions((regions) => regions.map((each) => (each.id === id ? { ...each, ...patch } : each)), status(regionLabel(region, bodyLabel), regionLabel({ ...region, ...patch }, bodyLabel))) }));
}

/** Frictionless only where the study solves it: linear statics. */
export function setRegionType(id: string, type: ContactType): void {
  if (type === "frictionless" && activeStudy()?.type !== "linearStatics") return;
  changeRegion(id, { type }, (label, renamed) => (label === renamed ? `${label}: ${type === "bonded" ? "Bonded" : "Frictionless"}` : renamed));
}

/** Suppressed, the region stays in the tree and joins nothing. */
export function suppressRegion(id: string, suppressed: boolean): void {
  changeRegion(id, { suppressed }, (label) => `${label} ${suppressed ? "suppressed" : "unsuppressed"}`);
}

/** The contact side integrated against the target: a frictionless region only. */
export function flipRegion(id: string): void {
  const region = regionOf(id);
  if (!region || region.type !== "frictionless") return;
  const swapped = region.scope === "manual" ? { contact: region.target, target: region.contact } : { flipped: !region.flipped };
  changeRegion(id, swapped, (label) => `${label}: contact and target flipped`);
}

export function renameRegion(id: string, to: string): void {
  const wanted = to.trim();
  if (!wanted) return;
  changeRegion(id, { name: wanted }, (label) => `${label} renamed ${wanted}`);
}

/** Every region named again by its type and its bodies. */
export function renameRegionsByDefinition(): void {
  void run(async () => store.set({ status: await saveRegions((regions) => regions.map((region) => ({ ...region, name: "" })), "Contact regions renamed") }));
}

export function deleteRegion(id: string): void {
  const region = regionOf(id);
  if (!region || region.scope !== "manual") return;
  void run(async () => store.set({ status: await saveRegions((regions) => regions.filter((each) => each.id !== id), `${regionLabel(region, bodyLabel)} deleted`) }));
}

export function editRegion(id: string): void {
  const region = regionOf(id);
  if (!region) return;
  toModel();
  const load: ContactRegionLoad = { id, automatic: region.scope === "automatic", type: region.type, contact: region.contact.faces, target: region.target.faces };
  startLoadedCommand(SIMULATION_KINDS.contact, load);
}

/** The Contact Region dialog's OK: the region edited, or a region of its faces added. */
function saveRegion(given: Extract<SimulationEdit, { kind: "contact" }>["region"]): Promise<string> {
  const study = activeStudy();
  if (!study) return Promise.resolve("");
  const type: ContactType = study.type === "linearStatics" ? given.type : "bonded";
  if (given.id !== null) {
    const region = regionOf(given.id);
    if (!region) return Promise.resolve("");
    const faces = region.scope === "manual" ? { contact: { ...region.contact, faces: given.contact }, target: { ...region.target, faces: given.target } } : {};
    return saveRegions((regions) => regions.map((each) => (each.id === given.id ? { ...each, ...faces, type } : each)), `${regionLabel(region, bodyLabel)} updated`);
  }
  const side = (faces: string[]) => ({ faces, bodies: [], area: 0 });
  const made: ContactRegion = { id: "", scope: "manual", type, name: "", suppressed: false, flipped: false, searchDistance: state.connections?.searchDistance ?? 0.01, contact: side(given.contact), target: side(given.target) };
  return saveRegions((regions) => [...regions, made], "Contact region created");
}

/** Contacts > Edit: the tolerance within which touching faces are found again. */
export function setContactTolerance(searchDistance: number): Promise<string> {
  return saveRegions((regions) => regions, `Tolerance ${searchDistance} mm`, searchDistance);
}

const sideBodies = (region: ContactRegion): string[] => [...region.contact.bodies, ...region.target.bodies].map((each) => each.body);

/** The bodies selected in the view, by name. */
function selectedBodies(): string[] {
  const bodies = store.get().names?.bodies ?? [];
  return store.get().selection.flatMap((target) => (target.kind === "body" ? [bodies[target.id - 1]?.name ?? ""] : [])).filter(Boolean);
}

/** Go To Contacts for Selected Bodies: the first region of the bodies selected in the view, the count on the status line. */
export function goToContactsOfSelection(): void {
  const chosen = new Set(selectedBodies());
  if (chosen.size === 0) return store.set({ status: "Select bodies first" });
  const regions = (state.connections?.regions ?? []).filter((region) => sideBodies(region).some((body) => chosen.has(body)));
  const [first] = regions;
  if (first) selectNode(regionNodeId(first));
  store.set({ status: `${regions.length} contact region${regions.length === 1 ? "" : "s"}` });
}

/** Bodies Without Contacts: the study's bodies no region joins, selected in the view. */
export function selectBodiesWithoutContacts(): void {
  const joined = new Set((state.connections?.regions ?? []).filter((region) => !region.suppressed).flatMap(sideBodies));
  const study = activeStudy();
  const names = store.get().names?.bodies ?? [];
  const alone = (study?.bodies.length ? study.bodies : (store.get().document?.bodies ?? []).filter((body) => body.kind === "solid").map((body) => body.name)).filter((name) => !joined.has(name));
  const targets = alone.flatMap((name): Target[] => {
    const index = names.findIndex((body) => body.name === name);
    return index >= 0 ? [{ kind: "body", id: index + 1 }] : [];
  });
  replaceSelection(targets);
  store.set({ status: alone.length === 1 ? `${alone.length} body without contacts` : `${alone.length} bodies without contacts` });
}

/** Renames a constraint or a load in place; a name another item has is refused. */
export function renameItem(name: string, to: string): void {
  const study = activeStudy();
  const { doc } = store.get();
  const wanted = to.trim();
  if (!study || doc === null || !wanted || wanted === name) return;
  if ([...study.constraints, ...study.loads].some((item) => item.name !== name && item.name.toLowerCase() === wanted.toLowerCase())) return store.set({ status: `${wanted} is already in the study` });
  const rename = <T extends { name: string }>(each: T): T => (each.name === name ? { ...each, name: wanted } : each);
  void run(async () => {
    await engine.saveStudy(doc, { ...study, constraints: study.constraints.map(rename), loads: study.loads.map(rename) });
    const { hidden } = studyMemory();
    if (hidden.delete(name)) hidden.add(wanted);
    const selected = state.selected;
    if (selected?.endsWith(`/${name}`)) set({ selected: `${selected.slice(0, selected.length - name.length)}${wanted}` });
    await refreshDocument();
    store.set({ status: `${name} renamed ${wanted}` });
    await refreshStudy();
    }, "Updating the study");
}

export function deleteItem(name: string): void {
  const study = activeStudy();
  const { doc } = store.get();
  if (!study || doc === null) return;
  void run(async () => {
    await engine.saveStudy(doc, withoutItem(study, name));
    await refreshDocument();
    store.set({ status: `${name} deleted` });
    await refreshStudy();
    }, "Updating the study");
}

/** Suppress or Unsuppress: the item stays in the study, out of its check and its solve. */
export function suppressItem(name: string, suppressed: boolean): void {
  const study = activeStudy();
  const { doc } = store.get();
  if (!study || doc === null) return;
  const change = <T extends { name: string; suppressed?: boolean }>(each: T): T => {
    if (each.name !== name) return each;
    const changed = { ...each };
    if (suppressed) changed.suppressed = true;
    else delete changed.suppressed;
    return changed;
  };
  void run(async () => {
    await engine.saveStudy(doc, { ...study, constraints: study.constraints.map(change), loads: study.loads.map(change) });
    await refreshDocument();
    store.set({ status: `${name} ${suppressed ? "suppressed" : "unsuppressed"}` });
    await refreshStudy();
  }, "Updating the study");
}

/** Clone: a copy of the study shown, its mesh settings, constraints and loads, under the next free name; the copy is shown. */
export function cloneStudy(): void {
  const study = activeStudy();
  const { doc } = store.get();
  if (!study || doc === null) return;
  void run(async () => {
    const copy = { ...study, name: nextStudyName(studies()) };
    await engine.saveStudy(doc, copy);
    await refreshDocument();
    chooseStudy(copy.name);
    store.set({ status: `${study.name} cloned as ${copy.name}` });
  }, "Updating the study");
}

/** Edit Solution Attributes: the study's dialog on its bodies and its modes; its type stays. */
export function editStudy(): void {
  const study = activeStudy();
  if (!study) return;
  toModel();
  startLoadedCommand(SIMULATION_KINDS.study, study);
}

export function deleteStudy(name: string): void {
  const { doc } = store.get();
  if (doc === null) return;
  void run(async () => {
    await engine.deleteStudy(doc, name);
    await refreshDocument();
    store.set({ status: `${name} deleted` });
    chooseStudy(studies()[0]?.name ?? "");
    }, "Updating the study");
}

/** A node of the guided flow clicked: the command that makes it, or the results. */
export function openNode(key: NodeKey): void {
  switch (key) {
    case "material":
      toModel();
      return openPanel("assignMaterials");
    case "mesh":
      return editMesh();
    case "gluing":
      toModel();
      return startLoadedCommand(SIMULATION_KINDS.gluing, { searchDistance: state.connections?.searchDistance ?? 0.01 });
    case "contact":
      toModel();
      return startCommand(SIMULATION_KINDS.contact);
    case "constraints":
      return itemCommand(activeStudy()?.type === "thermal" ? "temperature" : "fixed");
    case "loads":
      return itemCommand(activeStudy()?.type === "thermal" ? "heatFlux" : "force");
    // Solving starts from Solve only: a click on the Solution or Results line selects it.
    case "solution":
      return;
    case "results":
      return state.summary ? showResults() : undefined;
  }
}

/** Bodies of a study as the view selects them, components by their occurrence. */
function bodyTargets(names: readonly string[]): Target[] {
  const bodies = store.get().names?.bodies ?? [];
  const sources = componentSources();
  return [...new Set(names)].flatMap((name): Target[] => {
    const index = bodies.findIndex((body) => body.name === name);
    if (index >= 0) return [{ kind: "body", id: index + 1 }];
    const source = sources.find((each) => each.name === name);
    return source && source.occurrence.length > 0 ? [{ kind: "component", id: source.occurrence.at(-1)!, path: [...source.occurrence] }] : [];
  });
}

/** The bodies of the pieces left free, selected: highlighted in the view and in the Part Navigator. */
function selectFree(free: readonly FreePiece[]): void {
  const targets = bodyTargets(free.flatMap((piece) => piece.bodies));
  if (targets.length > 0) replaceSelection(targets);
}

/** Model Setup Check: what keeps the study from being solved, in the navigator and the status line. */
export function checkModel(): void {
  const { doc } = store.get();
  const study = activeStudy();
  if (doc === null || !study) return store.set({ status: "Create a study first: New Study" });
  void run(async () => {
    const { problems, free } = await engine.checkStudy(doc, study.name, true);
    set({ problems: problems.map(named) });
    selectFree(free);
    store.set({ status: problems.length === 0 ? "Model check: nothing keeps the study from being solved" : `Model check: ${problems.map(named).join("; ")}` });
  }, "Model Setup Check");
}

export function solve(): void {
  const { doc } = store.get();
  const study = activeStudy();
  if (doc === null || !study) return store.set({ status: "Create a study first: New Study" });
  toModel();
  void run(async () => {
    const { problems, free } = await engine.checkStudy(doc, study.name, true);
    if (problems.length > 0) {
      // Every missing piece, in the status line and under Solution, shown open.
      studyMemory().toggled.set("solution", true);
      set({ problems: problems.map(named), error: "", selected: "solution" });
      selectFree(free);
      store.set({ status: `The study cannot be solved: ${problems.map(named).join("; ")}` });
      return;
    }
    try {
      const reply = await engine.solveStudy(doc, study.name);
      set({ problems: [], error: "", summary: { ...reply, current: true } });
      const units = store.get().document?.units;
      const elastic = reply.type === "modal" ? reply.modes.find((mode) => !mode.rigid) : undefined;
      store.set({
        status:
          reply.type === "modal"
            ? `Solved in ${reply.seconds.toFixed(1)} s: ${reply.modes.length} modes${elastic ? `, the first elastic one at ${formatValue(elastic.frequency)} Hz` : ""}`
            : reply.type === "thermal"
              ? `Solved in ${reply.seconds.toFixed(1)} s: ${formatValue(temperatureShown(reply.fields.temperature.min, units))} to ${formatValue(temperatureShown(reply.fields.temperature.max, units))} ${temperatureLabel(units)}`
              : `Solved in ${reply.seconds.toFixed(1)} s: ${reply.unknowns} unknowns`,
      });
    } catch (error) {
      if (error instanceof EngineInterrupted || !(error instanceof EngineError)) throw error;
      failedOn = JSON.stringify(study);
      set({ error: named(error.message) });
      store.set({ status: named(error.message) });
      return;
    } finally {
      await refreshStudy();
    }
    await showResultsNow();
  }, "Solve");
}

async function showResultsNow(): Promise<void> {
  if (!state.summary) return;
  set({ view: "results" });
  store.set({ tab: "simResults" });
  await readFieldAndSection();
}

/** The Results tab: the contour of the field chosen over the deformed mesh. */
export function showResults(): void {
  if (!state.summary) return store.set({ status: "No results yet: Solve the study first" });
  void showResultsNow().catch((error: unknown) => set({ error: error instanceof Error ? error.message : String(error) }));
}

/** Return to Model: the part as it is, with the study's symbols. */
export const returnToModel = toModel;

export function setField(field: AnyField): void {
  set({ field });
  if (state.view === "results") void readFieldAndSection().catch(() => undefined);
}

/** The mode a modal study shows, from 1; the results are shown when they are not. */
export function setMode(mode: number): void {
  const summary = state.summary;
  if (summary?.type !== "modal" || summary.modes.length === 0) return;
  set({ mode: Math.min(Math.max(1, mode), summary.modes.length) });
  if (state.view === "results") void readFieldAndSection().catch(() => undefined);
  else showResults();
}

export const nextMode = (): void => setMode(state.mode + 1);
export const previousMode = (): void => setMode(state.mode - 1);

export function setDisplay(patch: Partial<Pick<SimulationState, "contour" | "deform" | "scale" | "undeformed" | "showMesh" | "markers" | "identify" | "vectors" | "density" | "isolines" | "updateRange">>): void {
  set({ ...patch, ...(patch.identify === false ? { probe: null } : {}) });
}

/** Section: the plane across the part, on or off, its axis, where it stands and the side kept. */
export function setSection(on: boolean, settings: Partial<SectionSettings> = {}): void {
  let next = { ...state.sectionSettings, ...settings };
  // A custom plane starts where the plane of the axis stood.
  if (next.axis === "custom" && (!next.origin || !next.normal) && state.surface) {
    const was = state.sectionSettings.axis === "custom" ? "x" : state.sectionSettings.axis;
    const plane = sectionPlane(state.surface.positions, { ...state.sectionSettings, axis: was, reversed: false });
    next = { ...next, origin: next.origin ?? plane.origin, normal: next.normal ?? plane.normal };
  }
  set({ section: on, sectionSettings: next, probe: null, ...(on ? {} : { cut: null, sectionPicking: null }) });
  void readSection().catch((error: unknown) => store.set({ status: error instanceof Error ? error.message : String(error) }));
}

/** Face or Point of a custom section plane: the next click on the results answers it. */
export function pickForSection(what: "face" | "point" | "plane" | "edge" | null): void {
  set({ sectionPicking: state.sectionPicking === what ? null : what });
  if (state.sectionPicking) store.set({ status: SECTION_PROMPTS[state.sectionPicking] });
}

const SECTION_PROMPTS = { face: "Select a face of the results", point: "Select a point on the results", plane: "Select a datum plane or a planar face", edge: "Select an edge or a datum axis" } as const;

/** The plane of the model picked, or the direction of its edge or axis: the section is laid there, its normal toward the eye for a plane. */
async function sectionReference(pick: ObjectPick | null, pointer: PointerInfo): Promise<void> {
  const what = state.sectionPicking;
  if (what !== "plane" && what !== "edge") return;
  const found = pick ? await sectionReferenceOf(pick, what === "plane" ? "plane" : "axis") : null;
  if (state.sectionPicking !== what) return;
  const sight = what === "plane" ? activeViewport()?.sight(pointer.x, pointer.y).direction : undefined;
  const plane = found ? referencePlane(found.origin, found.normal, sight) : null;
  if (!plane) return store.set({ status: SECTION_PROMPTS[what] });
  state = { ...state, sectionPicking: null };
  setSection(true, { axis: "custom", origin: plane.origin, normal: plane.normal, reversed: false });
}

function sectionPick(pointer: PointerInfo): void {
  const scene = activeViewport();
  if (!scene || !drawn) return;
  const sight = scene.sight(pointer.x, pointer.y);
  const hit = probe(drawn.positions, drawn.triangles, sight.origin, sight.direction);
  // The plane is laid on the undeformed facet under the one seen, where the section cuts.
  const corner = hit ? drawn.triangles[3 * hit.triangle]! : 0;
  const facet = hit ? facetPlane(drawn.base, drawn.triangles, hit.triangle, [drawn.base[3 * corner]!, drawn.base[3 * corner + 1]!, drawn.base[3 * corner + 2]!], sight.direction) : null;
  if (!facet) return store.set({ status: state.sectionPicking === "face" ? "Select a face of the results" : "Select a point on the results" });
  const d = sight.direction;
  const along = facet.normal[0] * d[0] + facet.normal[1] * d[1] + facet.normal[2] * d[2];
  const reach = Math.abs(along) > 1e-9 ? (facet.normal[0] * (facet.origin[0] - sight.origin[0]) + facet.normal[1] * (facet.origin[1] - sight.origin[1]) + facet.normal[2] * (facet.origin[2] - sight.origin[2])) / along : 0;
  const at: Vec3 = Math.abs(along) > 1e-9 ? [sight.origin[0] + d[0] * reach, sight.origin[1] + d[1] * reach, sight.origin[2] + d[2] * reach] : facet.origin;
  const exact = at.map((value) => Math.round(value * 1e6) / 1e6 + 0) as Vec3;
  const face = state.sectionPicking === "face";
  state = { ...state, sectionPicking: null };
  setSection(true, face ? { axis: "custom", origin: exact, normal: facet.normal, reversed: false } : { axis: "custom", origin: exact });
}

const SECTION_SHIFT = 91;
const SECTION_TURN = [92, 93] as const;
/** The plane when a handle of the section was taken, and the angle swept since. */
let sectionHeld: { base: SectionSettings; axes: { x: Vec3; y: Vec3 }; degrees: number } | null = null;

/** A custom section plane has an arrow on its normal for its offset and a ball on an arc about each of its axes. */
function sectionHandles(): DirectionArrow[] | null {
  const settings = state.sectionSettings;
  if (!store.get().simulationApplication || state.view !== "results" || !state.section || settings.axis !== "custom" || !settings.origin || !settings.normal || !state.surface) return null;
  const reach = 70 * (activeViewport()?.unitsPerPixel() ?? 1);
  const base = sectionHeld?.base ?? settings;
  const axes = sectionHeld?.axes ?? planeAxes(settings.normal);
  const n = base.normal!;
  const radial: Vec3 = [n[0] * reach, n[1] * reach, n[2] * reach];
  return [
    { id: SECTION_SHIFT, origin: settings.origin, direction: settings.normal, length: reach },
    ...SECTION_TURN.map((id, k): DirectionArrow => ({ id, origin: base.origin!, direction: k === 0 ? axes.x : axes.y, length: sectionHeld && sectionTurning === id ? sectionHeld.degrees : 0, radial })),
  ];
}
let sectionTurning = 0;
provideHandles(sectionHandles);

/** A handle of a custom section plane dragged: the plane moves on the whole millimetre, or turns on the whole degree. */
export function sectionHandleDrag(phase: "start" | "move" | "end", distance: number, id: number): boolean {
  if (id !== SECTION_SHIFT && !(SECTION_TURN as readonly number[]).includes(id)) return false;
  const settings = state.sectionSettings;
  if (settings.axis !== "custom" || !settings.origin || !settings.normal) return true;
  if (phase === "start") {
    sectionHeld = { base: settings, axes: planeAxes(settings.normal), degrees: 0 };
    sectionTurning = id;
  }
  const held = sectionHeld;
  if (!held) return true;
  const step = snapHandle(distance);
  const moved = sectionMoved(phase, held.base as { origin: Vec3; normal: Vec3 }, step, id === SECTION_SHIFT ? undefined : id === SECTION_TURN[0] ? held.axes.x : held.axes.y);
  if (id !== SECTION_SHIFT && moved) held.degrees = step;
  if (moved) setSection(true, moved);
  if (phase === "end") sectionHeld = null;
  syncHandles();
  return true;
}

let ticker: ReturnType<typeof setInterval> | null = null;
const FRAMES = 24;

function stopAnimation(): void {
  if (ticker !== null) clearInterval(ticker);
  ticker = null;
  if (state.animating) state = { ...state, animating: false, phase: 1 };
}

/** Animate: the deformation from none to the full scale and back, a mode shape from its negative to its positive, over and over. */
export function toggleAnimation(): void {
  if (state.summary?.type === "thermal") return;
  if (state.animating) {
    stopAnimation();
    return set({});
  }
  let frame = 0;
  set({ animating: true, deform: true });
  ticker = setInterval(() => {
    frame = (frame + 1) % (2 * FRAMES);
    set({ phase: animationPhase(frame, FRAMES, isModal()) });
  }, 60);
}

/** The contour of the frame drawn: the factor on the result's values, and the range the legend and the colours read. */
function frameContour(values: { field: AnyField } & ContourRange): { factor: number; range: ContourRange } {
  if (!state.animating) return { factor: 1, range: values };
  return { factor: contourFactor(values.field, state.phase), range: animationRange(values, values.field, isModal(), state.phase, state.updateRange) };
}

// --- the graphics window ---------------------------------------------------------------------------

const CONSTRAINT_COLOUR: Rgb = [38, 120, 214];
const LOAD_COLOUR: Rgb = [214, 74, 38];
const FLUX_SHADE: Vec3 = [0.12, 0.12, 0.12];

/** What the last frame of results drew, for Identify: the section takes away what it hides. */
/** `base` the same surface undeformed. */
let drawn: { positions: Float32Array; base: ArrayLike<number>; triangles: ArrayLike<number>; values: ArrayLike<number>; factor: number } | null = null;
const MAX_COLOUR: Rgb = [200, 30, 30];
const MIN_COLOUR: Rgb = [30, 60, 200];

function shownPositions(): Float32Array | null {
  const surface = state.surface;
  if (!surface) return null;
  if (state.view !== "results" || !state.deform || !state.deformation) return Float32Array.from(surface.positions);
  const factor = deformationFactor(state.scale, state.deformation, diagonal(surface.positions)) * (state.animating ? state.phase : 1);
  return deformed(surface.positions, state.deformation, factor);
}

function nearestVertex(positions: ArrayLike<number>, at: Vec3): number {
  let best = 0;
  let distance = Infinity;
  for (let k = 0; k < positions.length / 3; ++k) {
    const d = Math.hypot(positions[3 * k]! - at[0], positions[3 * k + 1]! - at[1], positions[3 * k + 2]! - at[2]);
    if (d < distance) [best, distance] = [k, d];
  }
  return best;
}

/** Places on the faces named by a study, those of the displayed part and those of components, `<body>/<face>`. */
function studyFacePatches(faces: readonly string[], count?: number): FacePatch[] {
  const { mesh, names } = store.get();
  const own = mesh && names ? facePatches(mesh, faces.flatMap((name) => names.faces.flatMap((each, k) => (each === name ? [k + 1] : []))), count) : [];
  const sources = componentSources();
  const placed = faces.flatMap((name) => {
    const found = componentOfFaceName(name);
    if (!found) return [];
    const alone = sources.filter((each) => samePath(each.occurrence, found.source.occurrence)).length === 1;
    return componentFacePatches(found.source.occurrence, alone ? undefined : found.source.body, [found.face], count);
  });
  return [...own, ...placed];
}

/** The faces of bodies of the displayed part, by name. */
function bodyFaces(names: readonly string[] | undefined): string[] {
  const shown = store.get().names;
  if (!names || !shown) return [];
  return shown.bodies.filter((body) => names.includes(body.name)).flatMap((body) => shown.faces.slice(body.firstFace - 1, body.firstFace - 1 + body.faceCount));
}

const samePath = (a: readonly number[], b: readonly number[]) => a.length === b.length && a.every((id, k) => b[k] === id);

function glyphs(study: SimulationStudy): { lines: Float32Array; colour: Rgb }[] {
  const { mesh } = store.get();
  const extent = componentSources().length > 0 ? componentsDiagonal() : mesh ? diagonal(mesh.positions) : 0;
  if (!(extent > 0)) return [];
  const size = extent * 0.07;
  const held: number[] = [];
  const { hidden } = studyMemory();
  for (const item of study.constraints.filter((each) => !hidden.has(each.name) && !each.suppressed)) for (const patch of studyFacePatches([...item.faces, ...bodyFaces("bodies" in item ? item.bodies : undefined)])) held.push(...anchor(patch.centre, patch.normal, size * 0.35));
  const loaded: number[] = [];
  // An assembly draws no mesh of its own: its middle is that of the study's mesh, once meshed.
  const around = componentSources().length > 0 ? state.surface?.positions : mesh?.positions;
  const centreOf = (): Vec3 => {
    const p = around ?? [];
    const low = [0, 1, 2].map((axis) => Math.min(...Array.from({ length: p.length / 3 }, (_, k) => p[3 * k + axis]!)));
    const high = [0, 1, 2].map((axis) => Math.max(...Array.from({ length: p.length / 3 }, (_, k) => p[3 * k + axis]!)));
    return [(low[0]! + high[0]!) / 2, (low[1]! + high[1]!) / 2, (low[2]! + high[2]!) / 2];
  };
  for (const item of study.loads.filter((each) => !hidden.has(each.name) && !each.suppressed)) {
    if ((item.type === "heatGeneration" || item.type === "bodyTemperature" || item.type === "gravity") && !around?.length) continue;
    if (item.type === "heatGeneration" || item.type === "bodyTemperature") {
      // A star at the middle of the part: the heat or the temperature is in the whole body.
      const centre = centreOf();
      for (const d of [[1, 0, 0], [0, 1, 0], [0, 0, 1], [0.577, 0.577, 0.577], [0.577, -0.577, 0.577], [-0.577, 0.577, 0.577], [0.577, 0.577, -0.577]] as Vec3[]) {
        loaded.push(centre[0] - d[0] * size * 0.5, centre[1] - d[1] * size * 0.5, centre[2] - d[2] * size * 0.5, centre[0] + d[0] * size * 0.5, centre[1] + d[1] * size * 0.5, centre[2] + d[2] * size * 0.5);
      }
      continue;
    }
    if (item.type === "gravity") {
      const centre = centreOf();
      const g = item.acceleration;
      const length = Math.hypot(...g) || 1;
      loaded.push(...arrow([centre[0] + (g[0] / length) * size, centre[1] + (g[1] / length) * size, centre[2] + (g[2] / length) * size], g, size * 2));
      continue;
    }
    for (const patch of studyFacePatches(item.faces, item.type === "torque" ? 6 : 9)) {
      if (item.type === "torque") {
        loaded.push(...anchor(patch.centre, patch.normal, size * 0.2));
        continue;
      }
      const direction = loadDirection(item, patch.normal);
      if (!direction) continue;
      const along = Math.hypot(...direction) || 1;
      const d: Vec3 = [direction[0] / along, direction[1] / along, direction[2] / along];
      // Pushing, the tip rests on the face; pulling, the tail does.
      const pulling = d[0] * patch.normal[0] + d[1] * patch.normal[1] + d[2] * patch.normal[2] > 0;
      const tip: Vec3 = pulling ? [patch.centre[0] + d[0] * size, patch.centre[1] + d[1] * size, patch.centre[2] + d[2] * size] : patch.centre;
      loaded.push(...arrow(tip, d, size));
    }
  }
  return [
    { lines: new Float32Array(held), colour: CONSTRAINT_COLOUR },
    { lines: new Float32Array(loaded), colour: LOAD_COLOUR },
  ];
}

/** What the legend of the results reads, in the part's units; null while no contour is shown. */
export function resultsLegend(units: Units | undefined): LegendContent | null {
  const { view, values, contour, deform, scale, probe: probed, summary } = state;
  if (view !== "results" || !values || !("min" in values)) return null;
  // The field of the values drawn, not the one asked: until those arrive, the legend reads the last ones.
  const field = values.field;
  const banded = contour === "banded";
  // A mode shape is scaled to 1 for its largest displacement: it has no unit to convert.
  const shape = values.unit === "";
  const shown = (value: number) => (shape ? value : fieldShown(field, value, units));
  const unit = shape ? "" : fieldUnit(field, units);
  const title = t(fieldTitle(field));
  const heading = shape && values.mode !== undefined && summary?.type === "modal" ? `${modeLabel(summary.modes[values.mode - 1] ?? { mode: values.mode, frequency: values.frequency ?? 0, rigid: false })}: ${title}` : `${title} (${unit})`;
  const frame = frameContour(values);
  const steps = legendValues(frame.range).map(shown);
  const digits = legendDigits(steps);
  const withUnit = (value: number) => `${formatDigits(shown(value), digits ?? 4)}${unit ? ` ${unit}` : ""}`;
  const notes: LegendContent["notes"] = [];
  if (!values.current || (summary && !summary.current)) notes.push({ text: "Out of date: solve again", error: true });
  if (summary?.type !== "thermal") notes.push({ text: deform ? `Deformation ${scale.type === "percent" ? `${formatValue(scale.value)}% of model` : `× ${formatValue(scale.value)}`}` : "Undeformed" });
  const rows: [string, string][] = [
    ["Max", withUnit(Math.max(frame.factor * values.max, frame.factor * values.min))],
    ["Min", withUnit(Math.min(frame.factor * values.max, frame.factor * values.min))],
  ];
  if (probed) rows.push(["Identify", withUnit(probed.value)]);
  // No factor of safety plot: the lowest yield of the study's materials marked on the von Mises scale.
  const yielding = field === "vonMises" && summary && "materials" in summary ? lowestYield(summary.materials ?? []) : null;
  let marker: LegendContent["marker"];
  if (yielding) {
    rows.push(["Yield", withUnit(yielding.yieldStrength)]);
    if (frame.factor * values.max > yielding.yieldStrength) notes.push({ text: `Above the yield of ${yielding.material}`, error: true });
    const span = frame.range.max - frame.range.min;
    if (span > 0 && yielding.yieldStrength >= frame.range.min && yielding.yieldStrength <= frame.range.max) marker = { at: (yielding.yieldStrength - frame.range.min) / span, label: "Yield" };
  }
  return { heading, notes, colours: contourColours(banded ? BANDS : 16), banded, ticks: digits === null ? [formatValue(steps[0]!)] : steps.map((value) => formatDigits(value, digits)), rows, ...(marker ? { marker } : {}) };
}

function paintResultsLegend(context: CanvasRenderingContext2D, size: { width: number; height: number }, window: { width: number; height: number }): void {
  const shown = resultsLegend(store.get().document?.units);
  if (!shown) return;
  const legend = { ...shown, notes: shown.notes.map((note) => ({ ...note, text: tm(note.text) })), rows: shown.rows.map(([label, value]): [string, string] => [t(label), value]) };
  const css = getComputedStyle(document.documentElement);
  const token = (name: string, fallback: string) => css.getPropertyValue(name).trim() || fallback;
  paintLegend(context, legend, state.legendPlace, size, window, { background: token("--chrome", "#f4f4f4"), text: token("--text", "#202020"), muted: token("--muted", "#606060"), error: token("--error", "#c02020") });
}

/** Create Report: the study's model, mesh, constraints, loads and results in one HTML page, with pictures of its main results. */
export function createReport(): void {
  const { doc } = store.get();
  const study = activeStudy();
  if (doc === null || !study) return store.set({ status: "Create a study first: New Study" });
  void run(async () => {
    const summary = state.summary;
    const images: { title: string; source: string }[] = [];
    const scene = activeViewport();
    if (summary && scene) {
      const kept = { field: state.field, mode: state.mode, view: state.view };
      const pictured: AnyField[] = summary.type === "thermal" ? ["temperature"] : summary.type === "modal" ? ["displacement"] : ["displacement", "vonMises"];
      set({ view: "results" });
      for (const field of pictured) {
        set({ field });
        await readFieldAndSection();
        draw();
        const blob = await scene.captureImage({ ...DEFAULT_IMAGE, size: "custom", width: 1200, background: "white" });
        const bytes = new Uint8Array(await blob.arrayBuffer());
        let binary = "";
        for (let k = 0; k < bytes.length; k += 0x8000) binary += String.fromCharCode(...bytes.subarray(k, k + 0x8000));
        images.push({ title: summary.type === "modal" ? modeLabel(summary.modes[state.mode - 1] ?? { mode: state.mode, frequency: 0, rigid: false }) : fieldTitle(field), source: `data:image/png;base64,${btoa(binary)}` });
      }
      set({ field: kept.field, mode: kept.mode, view: kept.view });
      if (kept.view === "results") await readFieldAndSection();
      else store.set({ tab: "simulation" });
    }
    const document = store.get().document;
    const html = studyReport({
      part: store.get().fileName || "Part",
      study,
      materials: studyBodies(study, document?.bodies ?? []).map((body) => ({ body: body.name, label: bodyLabel(body.name), material: body.material?.name ?? "" })),
      mesh: state.mesh,
      summary,
      units: document?.units,
      images,
      date: new Date(),
    });
    download(`${study.name}.html`, html, "text/html");
    store.set({ status: `Report of ${study.name} written` });
  }, "Create Report");
}

/** Export Image of the Results tab: the image export of the graphics window, the legend drawn in it. */
export const exportResultsImage = (): void => openPanel("exportImage");

let movieCancelled = false;

/** Export Animation: cycles of the animation at a size, a rate and a deformation scale, into a WebM movie; Cancel stops it. */
export async function exportResultsMovie(name: string, options: ResultsMovieOptions): Promise<void> {
  const scene = activeViewport();
  const window = scene?.windowSize();
  if (!scene || !window) return void store.set({ alert: "There is no graphics window to capture" });
  if (state.view !== "results" || state.summary?.type === "thermal" || store.get().movieProgress) return;
  const was = { animating: state.animating, deform: state.deform, scale: state.scale };
  stopAnimation();
  movieCancelled = false;
  const size = movieSize(window, options);
  const frames = options.frames * options.cycles;
  let encoder: MovieEncoder | null = null;
  try {
    encoder = await MovieEncoder.open(options.codec, size.width, size.height, options.frameRate);
    const opened = encoder;
    store.set({ movieProgress: { done: 0, total: frames } });
    // The movie's own phases, with `animating` on so that `draw` scales by them.
    await scene.renderFrames({ size, frames, background: "current", datums: false }, (index) => set({ animating: true, deform: true, scale: options.scale, phase: moviePhase(index, options.frames, isModal()) }), async (canvas, index) => {
      await opened.add(canvas, (index * 1e6) / options.frameRate);
      store.set({ movieProgress: { done: index + 1, total: frames } });
      await new Promise((resolve) => setTimeout(resolve, 0));
      return !movieCancelled;
    });
    if (movieCancelled) {
      encoder.abort();
      store.set({ movieProgress: null, status: "Movie export cancelled" });
    } else {
      const file = movieFileName(name, store.get().fileName);
      download(file, await encoder.finish((frames * 1e6) / options.frameRate), MOVIE_MIME);
      store.set({ panel: null, movieProgress: null, status: `Movie exported as ${file}` });
    }
  } catch (error) {
    encoder?.abort();
    store.set({ movieProgress: null, alert: error instanceof Error ? error.message : String(error) });
  } finally {
    state = { ...state, animating: false, phase: 1, deform: was.deform, scale: was.scale };
    if (was.animating) toggleAnimation();
    else set({});
  }
}

/** Cancel of Export Animation: stops the export under way, or closes the dialog. */
export function cancelResultsMovie(): void {
  if (store.get().movieProgress) movieCancelled = true;
  else store.set({ panel: null });
}

let handlesShown = "";

function draw(): void {
  const scene = activeViewport();
  if (!scene) return;
  const handles = JSON.stringify([store.get().simulationApplication, state.view, state.section, state.sectionSettings, state.surface !== null]);
  if (handles !== handlesShown) {
    handlesShown = handles;
    syncHandles();
  }
  scene.setOverlayPainter(store.get().simulationApplication && state.view === "results" ? paintResultsLegend : null);
  const study = activeStudy();
  if (!store.get().simulationApplication || !study) return scene.setSimulation(null);
  const surface = state.surface;
  if (state.view === "results" && surface && state.values && "min" in state.values) {
    const full = shownPositions()!;
    const banded = state.contour === "banded";
    const ramp = contourColours(banded ? BANDS : 64);
    const colours = ramp.map((rgb) => rgb.map((value) => Math.round(value * 255)) as unknown as Rgb);
    const range = state.values;
    const deformation = state.deform && state.deformation ? state.deformation : null;
    const factor = deformation ? deformationFactor(state.scale, deformation, diagonal(surface.positions)) * (state.animating ? state.phase : 1) : 0;
    const plane = state.section ? sectionPlane(surface.positions, state.sectionSettings) : null;
    // The section is cut on the undeformed mesh and both pieces are then moved alike, so that they meet.
    let base: ArrayLike<number> = surface.positions;
    let triangles: ArrayLike<number> = surface.triangles;
    let raw: ArrayLike<number> = range.values;
    let moved: ArrayLike<number> | null = deformation;
    let flux: ArrayLike<number> | null = state.flux;
    // The cut carries no flux: cones stand on the outer surface only.
    let outer = surface.positions.length;
    if (plane) {
      const clipped = clipSurface(surface.positions, surface.triangles, plane, [{ values: range.values, size: 1 }, deformation ? { values: deformation, size: 3 } : null, flux ? { values: flux, size: 3 } : null]);
      const cut = state.cut;
      const offset = clipped.positions.length / 3;
      const join = (a: ArrayLike<number>, b: ArrayLike<number>) => Float32Array.from([...Array.from(a), ...Array.from(b)]);
      base = cut ? join(clipped.positions, cut.positions) : clipped.positions;
      triangles = cut ? Uint32Array.from([...Array.from(clipped.triangles), ...cut.triangles.map((k) => k + offset)]) : clipped.triangles;
      raw = cut ? join(clipped.attributes[0]!, cut.values) : clipped.attributes[0]!;
      moved = deformation ? (cut ? join(clipped.attributes[1]!, cut.deformation) : clipped.attributes[1]!) : null;
      flux = clipped.attributes[2] ?? null;
      outer = clipped.positions.length;
    }
    const positions = moved && factor !== 0 ? deformed(base, moved, factor) : Float32Array.from(base);
    const frame = frameContour(range);
    const values = normalized(raw, frame.range, frame.factor);
    drawn = { positions, base, triangles, values: raw, factor: frame.factor };
    // A negative phase turns the largest value into the lowest.
    const [highest, lowest] = frame.factor < 0 ? [range.minAt, range.maxAt] : [range.maxAt, range.minAt];
    const dots = state.markers
      ? [
          { at: vertexAt(full, nearestVertex(surface.positions, highest.point)), colour: MAX_COLOUR },
          { at: vertexAt(full, nearestVertex(surface.positions, lowest.point)), colour: MIN_COLOUR },
        ]
      : [];
    if (state.probe) dots.push({ at: state.probe.point, colour: [20, 20, 20] });
    const edges = state.showMesh ? segments(full, surface.edges) : null;
    const outline = state.undeformed && state.deform ? segments(surface.positions, faceBoundaries(surface)) : null;
    // Over the heat flux they show, the cones read on the legend; over another field, on no scale shown.
    const onLegend = range.field === "heatFlux";
    const glyphs = state.vectors && flux ? vectorGlyphs(positions.subarray(0, outer), flux, state.density) : [];
    return scene.setSimulation({
      surface: { positions, indices: Uint32Array.from(triangles), values, colours, smooth: !banded },
      edges: edges && plane ? clipSegments(edges, plane) : edges,
      outline: outline && plane ? clipSegments(outline, plane) : outline,
      glyphs: [],
      cones: glyphs.length > 0 ? cones(glyphs, (glyph) => (onLegend ? ramp[Math.round(normalized([glyph.magnitude], range)[0]! * (ramp.length - 1))]! : FLUX_SHADE)) : null,
      isolines: state.isolines ? isoLines(positions, triangles, values, isoLevels(BANDS)) : null,
      dots,
    });
  }
  drawn = null;
  const meshShown = surface !== null && (state.mesh?.current === true || state.meshingByBody || state.mesh?.meshed === false) && !studyMemory().hidden.has("mesh");
  scene.setSimulation({ surface: null, edges: meshShown ? segments(surface.positions, surface.edges) : null, outline: null, glyphs: glyphs(study), dots: [] });
}

const vertexAt = (positions: ArrayLike<number>, vertex: number): Vec3 => [positions[3 * vertex]!, positions[3 * vertex + 1]!, positions[3 * vertex + 2]!];

/** Identify: the value of the field at the node nearest to where the cursor meets the contour. */
export function hoverSimulation(pointer: PointerInfo): boolean {
  if (!store.get().simulationApplication || state.view !== "results") return false;
  if (!state.identify || pointer.left || !state.surface || !state.values) return true;
  const scene = activeViewport();
  if (!scene || !drawn) return true;
  const { origin, direction } = scene.sight(pointer.x, pointer.y);
  const hit = probe(drawn.positions, drawn.triangles, origin, direction);
  const next = hit ? { point: vertexAt(drawn.positions, hit.vertex), value: drawn.factor * drawn.values[hit.vertex]! } : null;
  if (next?.value !== state.probe?.value || (next === null) !== (state.probe === null)) set({ probe: next });
  return true;
}

/** A click on the results selects nothing, the contour not being the model; it may place a custom section plane. */
export function clickSimulation(pointer?: PointerInfo, pick: ObjectPick | null = null): boolean {
  if (!store.get().simulationApplication || state.view !== "results") return false;
  if (pointer && (state.sectionPicking === "plane" || state.sectionPicking === "edge")) void sectionReference(pick, pointer).catch((error: unknown) => store.set({ status: error instanceof Error ? error.message : String(error) }));
  else if (state.sectionPicking && pointer) sectionPick(pointer);
  return true;
}

let watching: (() => void) | null = null;

/** Follows the part: another part leaves the application; a changed part reads the study again. */
export function followSimulation(): () => void {
  if (watching) return watching;
  let seen = { doc: store.get().doc, document: store.get().document, mesh: store.get().mesh, scene: activeViewport(), on: store.get().simulationApplication, selection: store.get().selection };
  const unsubscribe = store.subscribe(() => {
    const next = store.get();
    const scene = activeViewport();
    if (next.doc !== seen.doc) {
      seen = { doc: next.doc, document: next.document, mesh: next.mesh, scene, on: next.simulationApplication, selection: next.selection };
      if (next.simulationApplication) toggleSimulationApplication(false);
      return;
    }
    if (next.simulationApplication !== seen.on) {
      seen.on = next.simulationApplication;
      syncJoinSides();
      draw();
    }
    if (next.selection !== seen.selection) {
      seen.selection = next.selection;
      if (next.simulationApplication && next.selection !== ownSelection && !next.command) followPick(next.selection);
    }
    if (next.document !== seen.document || next.mesh !== seen.mesh) {
      seen.document = next.document;
      seen.mesh = next.mesh;
      syncJoinSides();
      if (next.simulationApplication) {
        if (!activeStudy() && studies().length > 0) state = { ...state, active: studies()[0]!.name };
        void refreshStudy().catch(() => undefined);
      }
    }
    if (scene !== seen.scene) {
      seen.scene = scene;
      draw();
    }
  });
  watching = () => {
    unsubscribe();
    watching = null;
  };
  return watching;
}
