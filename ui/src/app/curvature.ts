// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { useSyncExternalStore } from "react";

import type { AnyMeasureRef, CurvatureAnalysis, SavedAnalysis } from "../engine/types";
import type { CurvatureDrawing } from "../viewport/ViewportScene";
import { activeViewport, changeViews, engine } from "./controller";
import {
  analysisLabel,
  AXIS_VECTORS,
  defaultSettings,
  drawingOf,
  nextName,
  refsOf,
  settingsOf,
  type CombSettings,
  type ContinuitySettings,
  type CurvatureKind,
  type DeviationSettings,
  type DraftSettings,
  type ReflectionSettings,
  type SectionSettings,
  type Settings,
  type ShadeSettings,
} from "./curvatureModel";
import { store } from "./store";

export * from "./curvatureModel";

export interface CurvatureObject {
  name: string;
  refs: AnyMeasureRef[];
  visible: boolean;
  analysis: Settings;
  results: CurvatureAnalysis[];
  /** What it analyses is gone from the part: it stays saved and draws nothing, so that an undo brings it back. */
  lost: boolean;
}

export interface CurvatureDialog {
  analysis: Settings;
  refs: AnyMeasureRef[];
  /** The name of the object edited, null for a new one. */
  editing: string | null;
  results: CurvatureAnalysis[];
  error: string;
  /** Of a Deviation Gauge: the selection fills the targets (0) or the references (1). */
  step?: 0 | 1;
}

interface State {
  dialog: CurvatureDialog | null;
  /** The analysis objects the part keeps, with what was measured for them. */
  objects: CurvatureObject[];
}

let state: State = { dialog: null, objects: [] };
const listeners = new Set<() => void>();

function set(patch: Partial<State>): void {
  state = { ...state, ...patch };
  for (const listener of listeners) listener();
  draw();
}

export const curvatureState = (): State => state;

export function useCurvature(): State {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => state,
  );
}

const saved = (): SavedAnalysis[] => store.get().document?.analyses ?? [];

// --- the dialogs and the analysis objects ---------------------------------------------------

function selectedRefs(kind: CurvatureKind | "reference"): AnyMeasureRef[] {
  const { selection, names, wire } = store.get();
  return refsOf(selection, kind, names, wire?.firstEdge ?? null);
}

const samplesOf = (analysis: Settings): number | undefined =>
  analysis.kind === "comb" || analysis.kind === "section" || analysis.kind === "continuity" ? Math.round(Math.max(2, Math.min(5000, analysis.settings.density))) : undefined;

const sectionOf = (analysis: Settings) =>
  analysis.kind === "section" ? { normal: AXIS_VECTORS[analysis.settings.direction], offset: analysis.settings.offset, spacing: analysis.settings.spacing } : undefined;

// Measures kept while the mesh of the part stays the same: saving, hiding or editing an object
// changes the document but not its geometry.
let measured = new Map<string, Promise<CurvatureAnalysis>>();
let measuredFor: unknown = null;

function analyse(refs: AnyMeasureRef[], analysis: Settings): Promise<CurvatureAnalysis[]> {
  const { doc, mesh } = store.get();
  if (doc === null) return Promise.resolve([]);
  if (mesh !== measuredFor) {
    measured = new Map();
    measuredFor = mesh;
  }
  const samples = samplesOf(analysis);
  const section = sectionOf(analysis);
  const calls: [unknown, () => Promise<CurvatureAnalysis>][] = [];
  if (analysis.kind === "continuity") {
    const faces = refs.filter((ref) => ref.type === "face");
    for (const entity of refs.filter((ref) => ref.type === "edge")) calls.push([["continuity", entity, samples], () => engine.measureContinuity(doc, { entity }, samples!)]);
    if (faces.length >= 2) calls.push([["continuity", faces, samples], () => engine.measureContinuity(doc, { faces }, samples!)]);
  } else if (analysis.kind === "deviation") {
    const references = refs.slice(analysis.settings.split);
    if (references.length > 0) for (const entity of refs.slice(0, analysis.settings.split)) calls.push([["deviation", entity, references], () => engine.measureDeviation(doc, entity, references)]);
  } else {
    for (const entity of refs) {
      calls.push([[entity, analysis.kind === "comb" ? samples : section ? [samples, section] : "face"], () => engine.measureCurvature(doc, entity, { ...(samples ? { samples } : {}), ...(section ? { section } : {}) })]);
    }
  }
  return Promise.all(
    calls.map(([what, measure]) => {
      const key = JSON.stringify([doc, what]);
      let found = measured.get(key);
      if (!found) {
        found = measure();
        const pending = found;
        void pending.catch(() => measured.get(key) === pending && measured.delete(key));
        measured.set(key, found);
      }
      return found;
    }),
  );
}

let asked = 0;

async function refreshDialog(): Promise<void> {
  const dialog = state.dialog;
  if (!dialog) return;
  const ask = ++asked;
  try {
    const results = await analyse(dialog.refs, dialog.analysis);
    if (ask === asked && state.dialog) set({ dialog: { ...state.dialog, results, error: "" } });
  } catch (failure) {
    if (ask === asked && state.dialog) set({ dialog: { ...state.dialog, results: [], error: failure instanceof Error ? failure.message : String(failure) } });
  }
}

export function openCurvature(kind: CurvatureKind, editing: CurvatureObject | null = null): void {
  let analysis = editing ? editing.analysis : defaultSettings(kind);
  const refs = editing ? editing.refs : selectedRefs(kind);
  if (!editing && analysis.kind === "deviation") analysis = { kind: "deviation", settings: { ...analysis.settings, split: refs.length } };
  set({ dialog: { analysis, refs, editing: editing?.name ?? null, results: [], error: "", ...(kind === "deviation" ? { step: refs.length > 0 ? 1 : 0 } : {}) } });
  // The targets taken, the selection starts afresh for the references.
  if (kind === "deviation" && !editing && refs.length > 0) store.set({ selection: [] });
  void refreshDialog();
}

export function editObject(name: string): void {
  const object = state.objects.find((each) => each.name === name);
  if (object) openCurvature(object.analysis.kind, object);
}

export function setCombSettings(patch: Partial<CombSettings>): void {
  const dialog = state.dialog;
  if (dialog?.analysis.kind !== "comb") return;
  const density = dialog.analysis.settings.density;
  set({ dialog: { ...dialog, analysis: { kind: "comb", settings: { ...dialog.analysis.settings, ...patch } } } });
  if (patch.density !== undefined && patch.density !== density) void refreshDialog();
}

export function setShadeSettings(patch: Partial<ShadeSettings>): void {
  const dialog = state.dialog;
  if (dialog?.analysis.kind !== "shade") return;
  set({ dialog: { ...dialog, analysis: { kind: "shade", settings: { ...dialog.analysis.settings, ...patch } } } });
}

export function setReflectionSettings(patch: Partial<ReflectionSettings>): void {
  const dialog = state.dialog;
  if (dialog?.analysis.kind !== "reflection") return;
  set({ dialog: { ...dialog, analysis: { kind: "reflection", settings: { ...dialog.analysis.settings, ...patch } } } });
}

export function setDraftSettings(patch: Partial<DraftSettings>): void {
  const dialog = state.dialog;
  if (dialog?.analysis.kind !== "draft") return;
  set({ dialog: { ...dialog, analysis: { kind: "draft", settings: { ...dialog.analysis.settings, ...patch } } } });
}

export function setSectionSettings(patch: Partial<SectionSettings>): void {
  const dialog = state.dialog;
  if (dialog?.analysis.kind !== "section") return;
  const before = dialog.analysis.settings;
  const settings = { ...before, ...patch };
  set({ dialog: { ...dialog, analysis: { kind: "section", settings } } });
  if (settings.direction !== before.direction || settings.spacing !== before.spacing || settings.offset !== before.offset || settings.density !== before.density) void refreshDialog();
}

export function setContinuitySettings(patch: Partial<ContinuitySettings>): void {
  const dialog = state.dialog;
  if (dialog?.analysis.kind !== "continuity") return;
  const density = dialog.analysis.settings.density;
  set({ dialog: { ...dialog, analysis: { kind: "continuity", settings: { ...dialog.analysis.settings, ...patch } } } });
  if (patch.density !== undefined && patch.density !== density) void refreshDialog();
}

export function setDeviationSettings(patch: Partial<DeviationSettings>): void {
  const dialog = state.dialog;
  if (dialog?.analysis.kind !== "deviation") return;
  set({ dialog: { ...dialog, analysis: { kind: "deviation", settings: { ...dialog.analysis.settings, ...patch } } } });
}

/** Which selection step of a Deviation Gauge the selection fills; the selection is emptied so that it starts afresh. */
export function setDeviationStep(step: 0 | 1): void {
  const dialog = state.dialog;
  if (dialog?.analysis.kind !== "deviation" || dialog.step === step) return;
  set({ dialog: { ...dialog, step } });
  store.set({ selection: [] });
}

/** The refs of a Deviation Gauge with one of its two sides replaced, `split` following the targets. */
function deviationRefs(dialog: CurvatureDialog, chosen: AnyMeasureRef[]): CurvatureDialog {
  if (dialog.analysis.kind !== "deviation") return dialog;
  const split = dialog.analysis.settings.split;
  const [targets, references] = dialog.step === 1 ? [dialog.refs.slice(0, split), chosen] : [chosen, dialog.refs.slice(split)];
  return { ...dialog, refs: [...targets, ...references], analysis: { kind: "deviation", settings: { ...dialog.analysis.settings, split: targets.length } } };
}

export function closeCurvature(): void {
  set({ dialog: null });
}

function stored(object: { name: string; refs: AnyMeasureRef[]; analysis: Settings; visible: boolean }): SavedAnalysis {
  return { name: object.name, kind: object.analysis.kind, refs: object.refs, settings: { ...object.analysis.settings }, visible: object.visible };
}

/** Keeps the dialog as an analysis object saved with the part, one step of undo; false when it has nothing to show. */
export async function applyCurvature(): Promise<boolean> {
  const dialog = state.dialog;
  if (!dialog || dialog.refs.length === 0 || dialog.error || dialog.results.length === 0) return false;
  const base = analysisLabel(dialog.analysis).replace(/ \(.*\)$/, "");
  const name = dialog.editing ?? nextName(base, saved().map((each) => each.name));
  const visible = saved().find((each) => each.name === name)?.visible ?? true;
  const done = await changeViews((doc) => engine.saveAnalysis(doc, stored({ name, refs: dialog.refs, analysis: dialog.analysis, visible })), `${name} kept as an analysis object`, {});
  if (done && state.dialog) set({ dialog: { ...state.dialog, editing: name } });
  return done;
}

// Shown or hidden but not yet saved: a reanalysis started from the part before the save lands must
// not tick the box back.
const unsaved = new Map<string, boolean>();

export async function setObjectVisible(name: string, visible: boolean): Promise<boolean> {
  const object = state.objects.find((each) => each.name === name);
  if (!object) return false;
  unsaved.set(name, visible);
  set({ objects: state.objects.map((each) => (each.name === name ? { ...each, visible } : each)) });
  try {
    return await changeViews((doc) => engine.saveAnalysis(doc, stored({ ...object, visible })), `${name} ${visible ? "shown" : "hidden"}`, {});
  } finally {
    if (unsaved.get(name) === visible) unsaved.delete(name);
  }
}

export function deleteObject(name: string): Promise<boolean> {
  if (state.dialog?.editing === name) set({ dialog: null });
  return changeViews((doc) => engine.deleteAnalysis(doc, name), `${name} deleted`, {});
}

// --- following the part and drawing -----------------------------------------------------------

let following = 0;

async function reanalyseObjects(): Promise<void> {
  const ask = ++following;
  const objects = await Promise.all(
    saved().map(async (each): Promise<CurvatureObject> => {
      const analysis = settingsOf(each.kind, each.settings);
      const object = { name: each.name, refs: each.refs, visible: each.visible, analysis };
      try {
        return { ...object, results: await analyse(each.refs, analysis), lost: false };
      } catch {
        return { ...object, results: [], lost: true };
      }
    }),
  );
  if (ask === following) set({ objects: objects.map((each) => ({ ...each, visible: unsaved.get(each.name) ?? each.visible })) });
}

let watching: (() => void) | null = null;

/** Follows the part: its analysis objects, its changes of shape, the selection for an open dialog, the window drawn in. */
export function followCurvature(): () => void {
  if (watching) return watching;
  let seen = { selection: store.get().selection, mesh: store.get().mesh, doc: store.get().doc, analyses: saved(), scene: activeViewport() };
  const unsubscribe = store.subscribe(() => {
    const next = store.get();
    const scene = activeViewport();
    if (next.doc !== seen.doc) {
      seen = { selection: next.selection, mesh: next.mesh, doc: next.doc, analyses: saved(), scene };
      set({ dialog: null, objects: [] });
      void reanalyseObjects();
      return;
    }
    if (next.mesh !== seen.mesh || saved() !== seen.analyses) {
      const reshaped = next.mesh !== seen.mesh;
      seen.mesh = next.mesh;
      seen.analyses = saved();
      void reanalyseObjects();
      if (reshaped) void refreshDialog();
    }
    if (next.selection !== seen.selection) {
      seen.selection = next.selection;
      const dialog = state.dialog;
      if (dialog && dialog.analysis.kind === "deviation" && next.selection.length > 0) {
        set({ dialog: deviationRefs(dialog, selectedRefs(dialog.step === 1 ? "reference" : "deviation")) });
        void refreshDialog();
      } else if (dialog && dialog.editing === null && next.selection.length > 0) {
        set({ dialog: { ...dialog, refs: selectedRefs(dialog.analysis.kind) } });
        void refreshDialog();
      }
    }
    if (scene !== seen.scene) {
      seen.scene = scene;
      draw();
    }
  });
  void reanalyseObjects();
  watching = () => {
    unsubscribe();
    watching = null;
  };
  return watching;
}

/** The draft analysis whose legend is shown: the one in the dialog, else the last visible object. */
export function draftLegendSource(current: State = state): DraftSettings | null {
  if (current.dialog?.analysis.kind === "draft" && current.dialog.results.length > 0) return current.dialog.analysis.settings;
  const last = [...current.objects].reverse().find((object) => object.visible && !object.lost && object.analysis.kind === "draft");
  return last && last.analysis.kind === "draft" ? last.analysis.settings : null;
}

/** The Deviation Gauge whose legend is shown: the one in the dialog, else the last visible object. */
export function deviationLegendSource(current: State = state): { settings: DeviationSettings; results: CurvatureAnalysis[] } | null {
  if (current.dialog?.analysis.kind === "deviation" && current.dialog.results.length > 0) return { settings: current.dialog.analysis.settings, results: current.dialog.results };
  const last = [...current.objects].reverse().find((object) => object.visible && !object.lost && object.analysis.kind === "deviation");
  return last && last.analysis.kind === "deviation" ? { settings: last.analysis.settings, results: last.results } : null;
}

/** The face analysis whose legend is shown: the one in the dialog, else the last visible object. */
export function legendSource(current: State = state): { settings: ShadeSettings; results: CurvatureAnalysis[] } | null {
  if (current.dialog?.analysis.kind === "shade" && current.dialog.results.length > 0) return { settings: current.dialog.analysis.settings, results: current.dialog.results };
  const last = [...current.objects].reverse().find((object) => object.visible && !object.lost && object.analysis.kind === "shade");
  return last && last.analysis.kind === "shade" ? { settings: last.analysis.settings, results: last.results } : null;
}

function draw(): void {
  const scene = activeViewport();
  if (!scene) return;
  const drawing: CurvatureDrawing = { lines: [], points: [], inflections: [], meshes: [], reflections: [] };
  const editing = state.dialog?.editing ?? null;
  for (const object of state.objects) {
    if (object.visible && !object.lost && object.name !== editing) drawingOf(object.analysis, object.results, drawing);
  }
  if (state.dialog) drawingOf(state.dialog.analysis, state.dialog.results, drawing);
  const empty =
    drawing.lines.length === 0 && drawing.points.length === 0 && drawing.inflections.length === 0 && drawing.meshes.length === 0 && drawing.reflections.length === 0 && !drawing.coloured?.length;
  scene.setCurvature(empty ? null : drawing);
}
