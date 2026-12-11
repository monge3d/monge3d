// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { useSyncExternalStore } from "react";

import type { AnyMeasureRef, GeometricCharacteristic, LaidPmi, LaidPmiAnnotation, ListedPmi, PmiAnnotationRequest, PmiAnnotationType, PmiDatumReference, PmiExtraFields, PmiMethod, PmiPlane, PmiRequest, PmiToleranceType, StoredPmi, StoredPmiAnnotation, StoredPmiDimension, SurfaceFinishType, SurfaceLay, Vec2, Vec3 } from "../engine/types";
import type { Pick as ViewPick } from "../viewport/picking";
import type { PointerInfo } from "../viewport/ViewportScene";
import { FORM_CHARACTERISTICS, rowToSend } from "../drawing/annotations/annotation";
import { STANDARD_VIEWS } from "../viewport/views";
import { activeViewport, applyFlatPatternView, applyNamedView, changeViews, engine, inMain, saveNamedView, setView } from "./controller";
import { flatPatterns } from "./flatPattern";
import { activePlaneIndex, defaultMethod, facingPlane, isPmiAnnotation, lookingOf, modelViews, mostRefsOf, nextDatumLetter, nextPmiName, onPlaneOf, pmiAnnotationRefsOf, pmiLook, pmiRefsComplete, pmiRefsOf, planeOutlines, reachOf, recordedView, shownIn, shownOf, storedOf, storedOfAnnotation, toleranceOf, type PmiCommand, type ShownPmi } from "./pmiModel";
import { onPmiPreferences, pmiPreferences } from "./pmiPreferences";
import { store, type MenuItem } from "./store";

export * from "./pmiModel";

/** How the annotation plane of a dialog's PMI is chosen beyond the candidate Alternate Plane walks. */
export interface PlaneChoice {
  /** A candidate plane clicked in the graphics window, kept as given. */
  specified: PmiPlane | null;
  /** Specify Plane: the planar face whose plane the PMI is laid on. */
  planeOn: AnyMeasureRef | null;
  /** Specify Plane armed: the next face clicked gives the plane. */
  specifying: boolean;
  /** Edit Annotation Plane: the dialog changes the plane of a kept PMI and nothing else. */
  planeOnly: boolean;
}

export const NO_PLANE_CHOICE: PlaneChoice = { specified: null, planeOn: null, specifying: false, planeOnly: false };
const NO_CHOICE = { specified: null, planeOn: null, specifying: false } satisfies Partial<PlaneChoice>;

export interface PmiDialog extends PlaneChoice {
  command: PmiCommand;
  /** The name of the PMI edited, null for a new one. */
  editing: string | null;
  /** Reassociate: the retained PMI edited takes the objects selected anew, on its plane and at its place until Alternate Plane. */
  reassociating: boolean;
  refs: AnyMeasureRef[];
  /** Null: inferred from what is selected. */
  method: PmiMethod | null;
  /** Alternate Plane: which of the candidate planes. */
  alternate: number;
  tolerance: "none" | PmiToleranceType;
  upper: number;
  lower: number;
  precision: number;
  /** Where the cursor puts its text, in millimetres of its plane; null: where the engine puts it. */
  cursor: Vec2 | null;
  laid: LaidPmi | null;
  error: string;
}

/** The dialog of a datum feature symbol or a feature control frame. */
export interface PmiAnnotationDialog extends PlaneChoice {
  kind: PmiAnnotationType;
  /** The name of the PMI edited, null for a new one. */
  editing: string | null;
  /** Reassociate: the retained PMI edited takes the objects selected anew, on its plane and at its place until Alternate Plane. */
  reassociating: boolean;
  /** The associated faces, the leader ending on the first. */
  refs: AnyMeasureRef[];
  /** The PMI dimension it is attached to; null: on a leader to its first face. */
  dimension: string | null;
  alternate: number;
  letter: string;
  characteristic: GeometricCharacteristic;
  zone: "" | "diameter" | "sphericalDiameter";
  tolerance: string;
  material: "" | "M" | "L";
  /** Primary, secondary and tertiary; an empty letter is no datum. */
  datums: PmiDatumReference[];
  /** A note's text, as typed. */
  text: string;
  /** A note Parallel to Screen. */
  screen: boolean;
  symbol: SurfaceFinishType;
  ra: string;
  allAround: boolean;
  lay: "" | SurfaceLay;
  process: string;
  /** A surface finish symbol standing on its face rather than on a leader. */
  standing: boolean;
  /** A frame's modifiers and rows below its first, a datum target's fields, a datum feature symbol's triangle. */
  extra: PmiExtraFields;
  /** Where a datum target is put on its face, picked there; null: the middle of the face. */
  at: Vec3 | null;
  /** Where the cursor puts its box, in millimetres of its plane; null: where the engine puts it. */
  cursor: Vec2 | null;
  laid: LaidPmiAnnotation | null;
  error: string;
}

interface State {
  dialog: PmiDialog | null;
  annotation: PmiAnnotationDialog | null;
  /** The PMI the part keeps, laid out. */
  listed: ListedPmi[];
  /** The model view new PMI belongs to, and that decides which PMI are drawn. */
  workView: string;
  /** The PMI selected, in the PMI Navigator or the graphics window. */
  selected: string | null;
  /** The PMI under the cursor in the graphics window. */
  hovered: string | null;
  /** A PMI dragged on its plane, laid out where it is being dragged to. */
  dragging: { name: string; laid: LaidPmi | LaidPmiAnnotation | null } | null;
  /** Lock Plane: the plane the following PMI take, until unlocked. */
  lockedPlane: PmiPlane | null;
}

/** The note and surface finish fields of a new annotation dialog, those of the drawing's Surface Finish Symbol. */
const FRAME_KEYS = ["unequal", "cz", "freeState", "projected", "composite", "segments", "between", "around"] as const satisfies readonly (keyof PmiExtraFields)[];
const TARGET_KEYS = ["number", "target", "area", "width", "height", "hatched"] as const satisfies readonly (keyof PmiExtraFields)[];

function pickedOf(extra: PmiExtraFields, keys: readonly (keyof PmiExtraFields)[]): Partial<PmiExtraFields> {
  return Object.fromEntries(keys.flatMap((key) => (extra[key] === undefined || (extra[key] === "" && key !== "projected") ? [] : [[key, extra[key]]])));
}

const extraOf = (pmi: StoredPmiAnnotation): PmiExtraFields => pickedOf(pmi, pmi.type === "featureControlFrame" ? FRAME_KEYS : pmi.type === "datumTarget" ? TARGET_KEYS : ["filled"]);

/** A new datum target: a point of the first datum of the part (A when it has none), numbered after its other targets. */
function targetDefaults(): Pick<PmiAnnotationDialog, "letter" | "extra"> {
  const letter = datumLetters()[0] ?? "A";
  const numbers = kept().flatMap((each) => (isPmiAnnotation(each) && each.type === "datumTarget" && each.letter === letter ? [each.number ?? 0] : []));
  return { letter, extra: { target: "point", number: Math.max(0, ...numbers) + 1 } };
}

const surfaceDefaults: Pick<PmiAnnotationDialog, "text" | "screen" | "symbol" | "ra" | "allAround" | "lay" | "process" | "standing"> = { text: "", screen: false, symbol: "removal", ra: "3.2", allAround: false, lay: "", process: "", standing: false };

let state: State = { dialog: null, annotation: null, listed: [], workView: STANDARD_VIEWS[0]!.label, selected: null, hovered: null, dragging: null, lockedPlane: null };
const listeners = new Set<() => void>();

function set(patch: Partial<State>): void {
  state = { ...state, ...patch };
  for (const listener of listeners) listener();
  draw();
}

export const pmiState = (): State => state;

export function usePmi(): State {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => state,
  );
}

const kept = (): StoredPmi[] => store.get().document?.pmi ?? [];

/** Whether a PMI of the part is retained: a reference or its dimension gone, it is drawn as it was last laid out. */
export const isRetained = (name: string): boolean => state.listed.some((each) => each.name === name && each.retained !== undefined);

/** Application > PMI: the PMI tab and the PMI Navigator over Modeling, or back to Modeling alone. */
export function togglePmiApplication(on: boolean): void {
  const { tab, navigatorTab } = store.get();
  if (!on) set({ dialog: null, annotation: null, selected: null, hovered: null });
  store.set({ pmiApplication: on, tab: on ? "pmi" : tab === "pmi" ? "home" : tab, navigatorTab: on ? "pmi" : navigatorTab === "pmi" ? "part" : navigatorTab });
}

// --- the dimension dialog ------------------------------------------------------------------------

function looking() {
  const orientation = activeViewport()?.saveView().orientation;
  return lookingOf(orientation ? [orientation.x, orientation.y, orientation.z, orientation.w] : [0, 0, 0, 1]);
}

function requestOf(dialog: PmiDialog): PmiRequest {
  const editedPmi = dialog.editing === null ? undefined : kept().find((each): each is StoredPmiDimension => each.name === dialog.editing && !isPmiAnnotation(each));
  const plane = state.lockedPlane ?? dialog.specified ?? (editedPmi && dialog.alternate === 0 && !dialog.planeOn ? editedPmi.plane : undefined);
  const type = editedPmi ? editedPmi.type : dialog.command;
  const tolerance = toleranceOf(dialog.tolerance, dialog.upper, dialog.lower);
  return {
    type,
    refs: dialog.refs,
    ...(dialog.method && type !== "rapid" ? { method: dialog.method } : {}),
    ...(plane ? { plane } : dialog.planeOn ? { planeOn: dialog.planeOn } : { alternate: dialog.alternate }),
    ...(dialog.cursor ? { origin: dialog.cursor } : plane && editedPmi && plane === editedPmi.plane ? { origin: editedPmi.origin } : {}),
    ...(tolerance ? { tolerance } : {}),
    precision: dialog.precision,
  };
}

let asked = 0;

async function relay(): Promise<void> {
  const dialog = state.dialog;
  const { doc } = store.get();
  if (!dialog || doc === null) return;
  if (dialog.refs.length === 0) return set({ dialog: { ...dialog, laid: null, error: "" } });
  const ask = ++asked;
  try {
    const laid = await engine.layPmi(doc, requestOf(dialog), looking());
    if (ask === asked && state.dialog) set({ dialog: { ...state.dialog, laid, error: "" } });
  } catch (failure) {
    if (ask === asked && state.dialog) set({ dialog: { ...state.dialog, laid: null, error: failure instanceof Error ? failure.message : String(failure) } });
  }
}

export function openPmiDimension(command: PmiCommand): void {
  const refs = pmiRefsOf(store.get().selection, store.get().names, mostRefsOf(command));
  const { tolerance, upper, lower, precision } = pmiPreferences();
  set({ dialog: { ...NO_PLANE_CHOICE, command, editing: null, reassociating: false, refs, method: defaultMethod(command), alternate: 0, tolerance, upper, lower, precision, cursor: null, laid: null, error: "" }, annotation: null, selected: null });
  void relay();
}

/** Opens the dialog of a kept PMI's own type, as Rapid does when one of its dimensions is edited. */
export function editPmi(name: string): void {
  const pmi = kept().find((each) => each.name === name);
  if (!pmi) return;
  // A retained PMI is reassociated: it waits for the objects selected anew.
  const reassociating = isRetained(name);
  if (reassociating) store.set({ selection: [] });
  if (isPmiAnnotation(pmi)) {
    set({
      annotation: {
        ...NO_PLANE_CHOICE,
        kind: pmi.type,
        editing: pmi.name,
        reassociating,
        refs: reassociating ? [] : pmi.refs,
        dimension: reassociating ? null : (pmi.dimension ?? null),
        alternate: 0,
        letter: pmi.letter ?? "",
        characteristic: pmi.characteristic ?? "position",
        zone: pmi.zone ?? "",
        tolerance: pmi.tolerance ?? "",
        material: pmi.material ?? "",
        datums: [0, 1, 2].map((k) => pmi.datums?.[k] ?? { letter: "" }),
        ...surfaceDefaults,
        text: pmi.text ?? "",
        screen: pmi.screen ?? false,
        ...(pmi.symbol ? { symbol: pmi.symbol } : {}),
        ra: pmi.ra ?? "",
        allAround: pmi.allAround ?? false,
        lay: pmi.lay ?? "",
        process: pmi.process ?? "",
        standing: pmi.standing ?? false,
        extra: extraOf(pmi),
        at: reassociating ? null : (pmi.at ?? null),
        cursor: null,
        laid: null,
        error: "",
      },
      dialog: null,
      selected: name,
    });
    void relayAnnotation();
    return;
  }
  const tolerance = pmi.tolerance;
  set({
    // A kept PMI without decimals of its own has the factory two: the preference is for new ones only.
    dialog: { ...NO_PLANE_CHOICE, command: pmi.type, editing: pmi.name, reassociating, refs: reassociating ? [] : pmi.refs, method: pmi.method, alternate: 0, tolerance: tolerance?.type ?? "none", upper: tolerance?.upper ?? 0.1, lower: tolerance?.lower ?? -0.1, precision: pmi.precision ?? 2, cursor: null, laid: null, error: "" },
    annotation: null,
    selected: name,
  });
  void relay();
}

export function setPmiDialog(patch: Partial<Pick<PmiDialog, "method" | "tolerance" | "upper" | "lower" | "precision">>): void {
  if (!state.dialog) return;
  set({ dialog: { ...state.dialog, ...patch } });
  void relay();
}

/** Alternate Plane: the next candidate plane of what is dimensioned, or of the face a symbol or a frame is on. */
export function alternatePlane(): void {
  if (state.lockedPlane) return;
  const { dialog, annotation } = state;
  if (dialog) {
    // From a plane specified, the walk starts again at the first candidate.
    const chosen = dialog.specified !== null || dialog.planeOn !== null;
    set({ dialog: { ...dialog, ...NO_CHOICE, alternate: chosen ? 0 : dialog.alternate + 1, cursor: null } });
    void relay();
  } else if (annotation && annotation.dimension === null) {
    const chosen = annotation.specified !== null || annotation.planeOn !== null;
    set({ annotation: { ...annotation, ...NO_CHOICE, alternate: chosen ? 0 : annotation.alternate + 1, cursor: null } });
    void relayAnnotation();
  }
}

/** Lock Plane: the plane of the dimension shown is kept for the following ones, until unlocked. */
export function togglePlaneLock(): void {
  if (state.lockedPlane) {
    set({ lockedPlane: null });
  } else {
    const plane = state.dialog?.laid?.plane ?? state.annotation?.laid?.plane;
    if (!plane) return;
    set({ lockedPlane: { origin: plane.origin, normal: plane.normal, xAxis: plane.xAxis } });
  }
  if (state.dialog) set({ dialog: { ...state.dialog, ...NO_CHOICE, alternate: 0, cursor: null } });
  if (state.annotation) set({ annotation: { ...state.annotation, ...NO_CHOICE, alternate: 0, cursor: null } });
  void relay();
  void relayAnnotation();
}

/** Specify Plane: the next planar face clicked in the graphics window gives the plane; again, it is disarmed. */
export function toggleSpecifyPlane(): void {
  if (state.lockedPlane) return;
  if (state.dialog) set({ dialog: { ...state.dialog, specifying: !state.dialog.specifying } });
  else if (state.annotation && state.annotation.dimension === null) set({ annotation: { ...state.annotation, specifying: !state.annotation.specifying } });
}

/** The plane chosen for the open dialog's PMI: a candidate clicked, or the plane of a face. */
function choosePlane(choice: Pick<PlaneChoice, "specified" | "planeOn">): void {
  if (state.dialog) {
    set({ dialog: { ...state.dialog, ...NO_CHOICE, ...choice, cursor: null } });
    void relay();
  } else if (state.annotation) {
    set({ annotation: { ...state.annotation, ...NO_CHOICE, ...choice, cursor: null } });
    void relayAnnotation();
  }
}

/** Which candidate the open dialog's PMI is on, -1 for a plane specified otherwise, null before it is laid out. */
export function activePlaneOf(laid: { plane: Required<PmiPlane>; planes?: Required<PmiPlane>[] } | null): number | null {
  return laid?.planes ? activePlaneIndex(laid.planes, laid.plane) : null;
}

/**
 * Edit Annotation Plane: the dialog of a kept PMI reduced to its plane; OK keeps it on the plane chosen
 * with its references, so that it stays associated. Not for a retained PMI, whose references are gone,
 * nor for a symbol or a frame stacked on a dimension, which takes the plane of the dimension, nor for a
 * hole callout, which takes the plane of its hole.
 */
export function editAnnotationPlane(name: string): void {
  if (!planeEditable(name)) return;
  editPmi(name);
  if (state.dialog) set({ dialog: { ...state.dialog, planeOnly: true } });
  if (state.annotation) set({ annotation: { ...state.annotation, planeOnly: true } });
}

export function planeEditable(name: string): boolean {
  const pmi = kept().find((each) => each.name === name);
  return pmi !== undefined && !isRetained(name) && !(isPmiAnnotation(pmi) && (pmi.dimension !== undefined || pmi.type === "holeCallout"));
}

/** Closes the dialog of a dimension, a symbol or a frame. */
export function closePmiDialog(): void {
  set({ dialog: null, annotation: null });
}

/** Keeps the dimension shown with the part, one step of undo; a new one leaves the dialog ready for the next. */
export async function applyPmi(): Promise<boolean> {
  const dialog = state.dialog;
  const laid = dialog?.laid;
  if (!dialog || !laid || dialog.error) return false;
  const previous = dialog.editing === null ? undefined : kept().find((each) => each.name === dialog.editing);
  const name = previous?.name ?? nextPmiName(laid.type, kept().map((each) => each.name));
  const pmi = storedOf(laid, name, previous?.views ?? [recordedView(state.workView)], previous?.allViews ?? false);
  const done = await changeViews((doc) => engine.savePmi(doc, pmi), `${name} kept on ${pmi.allViews ? "every view" : pmi.views.join(", ")}`, {});
  if (done && state.dialog && dialog.editing === null) {
    set({ dialog: { ...state.dialog, ...NO_CHOICE, refs: [], laid: null, alternate: 0, cursor: null } });
    store.set({ selection: [] });
  }
  return done;
}

// --- the symbol and frame dialog -----------------------------------------------------------------

/** The letters of the datum feature symbols of the part, which a frame's datums are offered from. */
export const datumLetters = (): string[] => kept().flatMap((pmi) => (pmi.type === "datumFeature" && pmi.letter ? [pmi.letter] : []));

/** The PMI dimensions of the part, which a symbol or a frame may be attached to. */
export const pmiDimensionNames = (): string[] => kept().flatMap((pmi) => (isPmiAnnotation(pmi) ? [] : [pmi.name]));

/** The view's right and up directions. */
function viewAxes(): [Vec3, Vec3] {
  const { direction: d, up } = looking();
  return [[d[1] * up[2] - d[2] * up[1], d[2] * up[0] - d[0] * up[2], d[0] * up[1] - d[1] * up[0]], up];
}

/** The plane a kept PMI is laid on again: a note Parallel to Screen turned first to face the view, about the point it turns about. */
function facedPlaneOf(pmi: StoredPmi): Required<PmiPlane> | null {
  if (!isPmiAnnotation(pmi) || !pmi.screen) return null;
  const listed = state.listed.find((each) => each.name === pmi.name);
  if (!listed || !("laid" in listed) || listed.error !== undefined || !("items" in listed.laid) || !listed.laid.pivot) return null;
  return facingPlane(listed.plane, listed.laid.pivot, ...viewAxes());
}

const keptPlaneOf = (pmi: StoredPmi): PmiPlane => facedPlaneOf(pmi) ?? pmi.plane;

function annotationFieldsOf(dialog: PmiAnnotationDialog): Partial<PmiAnnotationRequest> {
  switch (dialog.kind) {
    case "datumFeature":
      return { letter: dialog.letter.trim(), ...pickedOf(dialog.extra, ["filled"]) };
    case "datumTarget":
      return { letter: dialog.letter.trim(), ...pickedOf(dialog.extra, TARGET_KEYS), ...(dialog.at ? { at: dialog.at } : {}) };
    case "holeCallout":
      return {};
    case "featureControlFrame": {
      const datums = FORM_CHARACTERISTICS.includes(dialog.characteristic)
        ? []
        : dialog.datums.flatMap((datum) => (datum.letter.trim() ? [{ letter: datum.letter.trim(), ...(datum.modifier ? { modifier: datum.modifier } : {}) }] : []));
      return {
        characteristic: dialog.characteristic,
        ...(dialog.zone ? { zone: dialog.zone } : {}),
        tolerance: dialog.tolerance.trim(),
        ...(dialog.material ? { material: dialog.material } : {}),
        ...(datums.length > 0 ? { datums } : {}),
        ...pickedOf(dialog.extra, dialog.dimension === null ? FRAME_KEYS : FRAME_KEYS.filter((key) => key !== "around")),
        ...(dialog.extra.segments ? { segments: dialog.extra.segments.map((row) => rowToSend(row, dialog.extra.composite === true)) } : {}),
      };
    }
    case "note":
      return { text: dialog.text.trimEnd(), ...(dialog.screen ? { screen: true } : {}) };
    case "surfaceFinish":
      return {
        symbol: dialog.symbol,
        ...(dialog.ra.trim() ? { ra: dialog.ra.trim() } : {}),
        ...(dialog.allAround ? { allAround: true } : {}),
        ...(dialog.lay ? { lay: dialog.lay } : {}),
        ...(dialog.process.trim() ? { process: dialog.process.trim() } : {}),
        ...(dialog.standing ? { standing: true } : {}),
      };
  }
}

function annotationRequestOf(dialog: PmiAnnotationDialog): PmiAnnotationRequest {
  const edited = dialog.editing === null ? undefined : kept().find((each): each is StoredPmiAnnotation => each.name === dialog.editing && isPmiAnnotation(each));
  const attached = dialog.dimension !== null;
  // Turned Parallel to Screen or stood on its face, the PMI edited takes a plane inferred anew.
  const samePlacing = edited !== undefined && (edited.screen ?? false) === dialog.screen && (edited.standing ?? false) === dialog.standing;
  const keptPlane = edited && samePlacing && dialog.alternate === 0 && !dialog.planeOn && edited.dimension === undefined ? keptPlaneOf(edited) : undefined;
  const plane = attached ? undefined : (state.lockedPlane ?? dialog.specified ?? keptPlane);
  return {
    ...annotationFieldsOf(dialog),
    type: dialog.kind,
    refs: dialog.refs,
    ...(edited ? { name: edited.name } : {}),
    ...(attached ? { dimension: dialog.dimension ?? "" } : plane ? { plane } : dialog.planeOn ? { planeOn: dialog.planeOn } : { alternate: dialog.alternate }),
    ...(!attached && dialog.cursor ? { origin: dialog.cursor } : plane && edited && plane === keptPlane ? { origin: edited.origin } : {}),
  };
}

let askedAnnotation = 0;

async function relayAnnotation(): Promise<void> {
  const dialog = state.annotation;
  const { doc } = store.get();
  if (!dialog || doc === null) return;
  // A note needs its text and no leader; the others a face or a dimension.
  const waiting = dialog.kind === "note" ? !dialog.text.trim() : dialog.refs.length === 0 && dialog.dimension === null;
  if (waiting) return set({ annotation: { ...dialog, laid: null, error: "" } });
  const ask = ++askedAnnotation;
  try {
    const laid = await engine.layPmiAnnotation(doc, annotationRequestOf(dialog), looking());
    if (ask === askedAnnotation && state.annotation) set({ annotation: { ...state.annotation, laid, error: "" } });
  } catch (failure) {
    if (ask === askedAnnotation && state.annotation) set({ annotation: { ...state.annotation, laid: null, error: failure instanceof Error ? failure.message : String(failure) } });
  }
}

/** Datum Feature Symbol, Feature Control Frame, Note or Surface Finish Symbol: the faces selected (and edges for a note) are its associated objects. */
export function openPmiAnnotation(kind: PmiAnnotationType): void {
  const refs = pmiAnnotationRefsOf(kind, store.get().selection, store.get().names);
  set({
    annotation: {
      ...NO_PLANE_CHOICE,
      kind,
      editing: null,
      reassociating: false,
      refs,
      dimension: null,
      alternate: 0,
      letter: nextDatumLetter(datumLetters(), pmiPreferences().datumStart),
      characteristic: "position",
      zone: "",
      tolerance: "0.1",
      material: "",
      datums: [{ letter: "" }, { letter: "" }, { letter: "" }],
      ...surfaceDefaults,
      ...(kind === "datumTarget" ? targetDefaults() : { extra: {} }),
      at: null,
      cursor: null,
      laid: null,
      error: "",
    },
    dialog: null,
    selected: null,
  });
  void relayAnnotation();
}

export function setPmiAnnotation(patch: Partial<Pick<PmiAnnotationDialog, "dimension" | "letter" | "characteristic" | "zone" | "tolerance" | "material" | "datums" | "text" | "screen" | "symbol" | "ra" | "allAround" | "lay" | "process" | "standing">>): void {
  if (!state.annotation) return;
  const replaced = "dimension" in patch || "screen" in patch || "standing" in patch;
  set({ annotation: { ...state.annotation, ...patch, ...(replaced ? { ...NO_CHOICE, alternate: 0, cursor: null } : {}) } });
  void relayAnnotation();
}

/** Changes the fields of `extra`; an undefined one is dropped. */
export function setPmiExtra(patch: Partial<PmiExtraFields>): void {
  if (!state.annotation) return;
  const extra: Record<string, unknown> = { ...state.annotation.extra, ...patch };
  for (const key of Object.keys(extra)) if (extra[key] === undefined) delete extra[key];
  set({ annotation: { ...state.annotation, extra: extra as PmiExtraFields } });
  void relayAnnotation();
}

/** Takes the leader of a note away: it stands on its own on its plane. */
export function clearPmiLeader(): void {
  if (!state.annotation || state.annotation.kind !== "note") return;
  set({ annotation: { ...state.annotation, refs: [], alternate: 0, cursor: null } });
  store.set({ selection: [] });
  void relayAnnotation();
}

/** Keeps the symbol or frame shown with the part, one step of undo; a new one leaves the dialog ready for the next, a symbol with the next letter. */
export async function applyPmiAnnotation(): Promise<boolean> {
  const dialog = state.annotation;
  const laid = dialog?.laid;
  if (!dialog || !laid || dialog.error) return false;
  const previous = dialog.editing === null ? undefined : kept().find((each) => each.name === dialog.editing);
  const name = previous?.name ?? nextPmiName(laid.type, kept().map((each) => each.name));
  const pmi = storedOfAnnotation(laid, name, previous?.views ?? [recordedView(state.workView)], previous?.allViews ?? false);
  const done = await changeViews((doc) => engine.savePmi(doc, pmi), `${name} kept on ${pmi.allViews ? "every view" : pmi.views.join(", ")}`, {});
  if (done && state.annotation && dialog.editing === null) {
    const next = dialog.kind === "datumTarget" ? targetDefaults() : { letter: nextDatumLetter(datumLetters(), pmiPreferences().datumStart) };
    set({ annotation: { ...state.annotation, ...NO_CHOICE, refs: [], dimension: null, laid: null, alternate: 0, cursor: null, at: null, ...next } });
    store.set({ selection: [] });
  }
  return done;
}

// --- the PMI kept by the part ------------------------------------------------------------------

export function selectPmi(name: string | null): void {
  set({ selected: name });
}

export function deletePmi(name: string): Promise<boolean> {
  if (state.dialog?.editing === name) set({ dialog: null });
  if (state.annotation?.editing === name) set({ annotation: null });
  if (state.selected === name) set({ selected: null });
  return changeViews((doc) => engine.deletePmi(doc, name), `${name} deleted`, {});
}

/** The shortcut menu of a PMI, in the PMI Navigator and the graphics window alike. */
export function pmiMenu(name: string): MenuItem[] {
  const pmi = kept().find((each) => each.name === name);
  if (!pmi) return [];
  return [
    isRetained(name) ? { label: "Reassociate", action: () => editPmi(name) } : { label: "Edit", action: () => editPmi(name) },
    ...(planeEditable(name) ? [{ label: "Edit Annotation Plane", action: () => editAnnotationPlane(name) }] : []),
    { label: "Display in all Views", checked: pmi.allViews, action: () => void displayInAllViews(name, !pmi.allViews) },
    { label: "Display in Work View", disabled: pmi.allViews || pmi.views.includes(recordedView(state.workView)), action: () => void displayInWorkView(name) },
    { label: "Delete", icon: "delete", action: () => void deletePmi(name) },
  ];
}

/** Display in all Views, or only in the views it was given. */
export function displayInAllViews(name: string, all: boolean): Promise<boolean> {
  const pmi = kept().find((each) => each.name === name);
  if (!pmi) return Promise.resolve(false);
  return changeViews((doc) => engine.savePmi(doc, { ...pmi, allViews: all }), all ? `${name} shown in every view` : `${name} shown in ${pmi.views.join(", ")}`, {});
}

/** Display in Work View: the work view shows it too. */
export function displayInWorkView(name: string): Promise<boolean> {
  const pmi = kept().find((each) => each.name === name);
  const view = recordedView(state.workView);
  if (!pmi || pmi.views.includes(view)) return Promise.resolve(false);
  return changeViews((doc) => engine.savePmi(doc, { ...pmi, views: [...pmi.views, view] }), `${name} shown in ${view}`, {});
}

/** Add View: a user model view made from the work view, its orientation and the PMI it shows, named at once and made the work view. */
export async function addModelView(): Promise<boolean> {
  const { namedViews, document } = store.get();
  const taken = new Set(modelViews(namedViews, flatPatterns(document?.features ?? []).map((pattern) => pattern.view)).map((name) => name.toLowerCase()));
  let n = 1;
  while (taken.has(`view ${n}`)) n++;
  const name = `View ${n}`;
  const camera = activeViewport()?.saveView();
  if (!camera) return false;
  const { x, y, z, w } = camera.orientation;
  const view = { name, orientation: [x, y, z, w] as [number, number, number, number], centre: camera.centre.toArray() as Vec3, half: camera.half };
  const from = recordedView(state.workView);
  const done = await changeViews((doc) => engine.saveView(doc, view, from), `${name} added from ${from}`);
  if (done) set({ workView: name });
  return done;
}

/** Save on a user model view that is the work view: it keeps the orientation the window has now. */
export const saveModelView = (name: string): Promise<boolean> => saveNamedView(name);

/** Make Work View: the view takes its orientation, and the PMI that belong to it are drawn. */
export function makeWorkView(name: string): void {
  const standard = STANDARD_VIEWS.find((view) => view.label === name);
  if (standard) setView(standard.view);
  else if (!applyFlatPatternView(name)) applyNamedView(name);
  set({ workView: name });
  store.set({ status: `${name} is the work view` });
}

// --- the cursor in the graphics window -----------------------------------------------------------

let steering: Promise<void> | null = null;
let steerAgain = false;

/** Lays the open dialog's PMI out again, one request at a time so that a moving cursor is not starved by stale answers. */
function steer(): Promise<void> {
  if (steering) {
    steerAgain = true;
    return steering;
  }
  steering = (async () => {
    do {
      steerAgain = false;
      if (state.dialog) await relay();
      else if (state.annotation) await relayAnnotation();
    } while (steerAgain);
  })().finally(() => {
    steering = null;
  });
  return steering;
}

/** The plane the open dialog's PMI is placed on with the cursor; none while it is not laid out or is stacked on a dimension. */
function placing(): Required<PmiPlane> | null {
  const { dialog, annotation } = state;
  if (dialog?.laid && !dialog.error) return dialog.laid.plane;
  if (annotation?.laid && !annotation.error && annotation.dimension === null) return annotation.laid.plane;
  return null;
}

function cursorOn(plane: Required<PmiPlane>, pointer: PointerInfo): Vec2 | null {
  const point = activeViewport()?.planePoint(pointer.x, pointer.y, plane.origin, plane.normal);
  return point ? onPlaneOf(plane, point) : null;
}

function follow(cursor: Vec2 | null): Promise<void> {
  if (state.dialog) set({ dialog: { ...state.dialog, cursor } });
  else if (state.annotation) set({ annotation: { ...state.annotation, cursor } });
  return steer();
}

const busy = (): boolean => {
  const app = store.get();
  return Boolean(state.dialog || state.annotation || app.command || app.measure || app.assemblyDialog);
};

/**
 * The cursor over the graphics window: an open dialog's PMI follows it on its plane, and goes back
 * where the engine puts it when the cursor leaves the window; otherwise the PMI under it is
 * preselected. True when a PMI is under it, which then stands for the model's preselection.
 */
export function hoverPmi(pointer: PointerInfo): boolean {
  if (state.dialog || state.annotation) {
    const plane = placing();
    const following = (state.dialog ?? state.annotation)?.cursor ?? null;
    const cursor = plane && !pointer.left ? cursorOn(plane, pointer) : null;
    if (cursor || (pointer.left && following)) void follow(cursor);
    return false;
  }
  const name = pointer.left || busy() ? null : (activeViewport()?.pmiAt(pointer.x, pointer.y) ?? null);
  if (name !== state.hovered) set({ hovered: name });
  return name !== null;
}

/** Whether the dimension has all its objects, so that a click on the model places it rather than taking another. */
const referencesComplete = (): boolean => state.dialog !== null && pmiRefsComplete(state.dialog.laid?.type ?? state.dialog.command, state.dialog.refs.length);

/** Specify Plane armed, a face clicked gives the plane; otherwise a dashed candidate plane clicked becomes the annotation plane. */
function pickPlane(pick: ViewPick | null, pointer: PointerInfo): boolean {
  const open = state.dialog ?? state.annotation;
  if (!open || state.lockedPlane) return false;
  if (open.specifying) {
    const planeOn = pick?.kind === "face" ? pmiAnnotationRefsOf("datumFeature", [pick], store.get().names)[0] : undefined;
    if (!planeOn) return false;
    choosePlane({ specified: null, planeOn });
    return true;
  }
  const laid = state.dialog?.laid ?? (state.annotation?.dimension === null ? state.annotation.laid : null);
  const index = laid?.planes ? (activeViewport()?.pmiPlaneAt(pointer.x, pointer.y) ?? null) : null;
  const plane = index === null ? undefined : laid?.planes?.[index];
  if (!plane) return false;
  choosePlane({ specified: { origin: plane.origin, normal: plane.normal, xAxis: plane.xAxis }, planeOn: null });
  return true;
}

/** A datum target's face picked in the graphics window: the target goes where it is picked on it. */
function pickTargetPoint(pick: ViewPick | null, pointer: PointerInfo): boolean {
  const annotation = state.annotation;
  if (annotation?.kind !== "datumTarget" || pick?.kind !== "face") return false;
  const at = activeViewport()?.modelPointAt(pointer.x, pointer.y) ?? null;
  const refs = pmiAnnotationRefsOf("datumTarget", [pick], store.get().names);
  if (!at || refs.length === 0) return false;
  set({ annotation: { ...annotation, refs, at, alternate: 0, cursor: null } });
  void relayAnnotation();
  return true;
}

/**
 * A click in the graphics window. With a dialog's PMI following the cursor, a click off the model,
 * or anywhere once a dimension has all its objects, places it there and keeps it: a new one leaves
 * the dialog ready for the next, an edited one closes it. Otherwise a PMI under the cursor is
 * selected. True when the click is taken.
 */
export function clickPmi(pick: ViewPick | null, pointer: PointerInfo): boolean {
  if (state.dialog || state.annotation) {
    if (pickPlane(pick, pointer)) return true;
    if (pickTargetPoint(pick, pointer)) return true;
    const plane = placing();
    const cursor = plane && (!pick || referencesComplete()) ? cursorOn(plane, pointer) : null;
    if (!cursor) return false;
    void place(cursor);
    return true;
  }
  if (busy()) return false;
  const name = activeViewport()?.pmiAt(pointer.x, pointer.y) ?? null;
  if (name === null) {
    if (state.selected !== null) set({ selected: null });
    return false;
  }
  set({ selected: name, hovered: null });
  store.set({ selection: [] });
  return true;
}

async function place(cursor: Vec2): Promise<void> {
  await follow(cursor);
  const editing = state.dialog?.editing ?? state.annotation?.editing ?? null;
  const done = state.dialog ? await applyPmi() : await applyPmiAnnotation();
  if (done && editing !== null) closePmiDialog();
}

/** A double-click on a PMI in the graphics window edits it. */
export function doubleClickPmi(pointer: PointerInfo): boolean {
  const name = busy() ? null : (activeViewport()?.pmiAt(pointer.x, pointer.y) ?? null);
  if (name === null) return false;
  editPmi(name);
  return true;
}

/** A right-click on a PMI in the graphics window selects it and opens its menu. */
export function contextMenuPmi(pointer: PointerInfo, host?: Element): boolean {
  const name = busy() ? null : (activeViewport()?.pmiAt(pointer.x, pointer.y) ?? null);
  if (name === null) return false;
  set({ selected: name, hovered: null });
  store.set({ selection: [], menu: { ...inMain(pointer.x, pointer.y, host), items: pmiMenu(name) } });
  return true;
}

/** The selected PMI deleted, as the Delete key does; false when none is selected or a dialog is open. */
export function deleteSelectedPmi(): boolean {
  const name = state.selected;
  if (name === null || busy()) return false;
  void deletePmi(name);
  return true;
}

// A PMI pressed and dragged on its plane: where it was taken from, as an offset from its origin, so that it does not jump to the cursor.
let grabbed: { name: string; pmi: StoredPmi; plane: Required<PmiPlane>; offset: Vec2; origin: Vec2 | null } | null = null;
let dragLaying: Promise<void> | null = null;
let dragAgain = false;

function layDragged(): Promise<void> {
  if (dragLaying) {
    dragAgain = true;
    return dragLaying;
  }
  dragLaying = (async () => {
    do {
      dragAgain = false;
      const taken = grabbed;
      const { doc } = store.get();
      if (!taken?.origin || doc === null) return;
      const request = { ...taken.pmi, origin: taken.origin };
      try {
        const laid = isPmiAnnotation(request) ? await engine.layPmiAnnotation(doc, request, looking()) : await engine.layPmi(doc, request, looking());
        if (grabbed === taken) set({ dragging: { name: taken.name, laid } });
      } catch {
        // Somewhere it cannot be laid out: it stays where it was last drawn.
      }
    } while (dragAgain);
  })().finally(() => {
    dragLaying = null;
  });
  return dragLaying;
}

async function drop(name: string, pmi: StoredPmi): Promise<void> {
  await layDragged();
  const laid = state.dragging?.name === name ? state.dragging.laid : null;
  if (!laid) return set({ dragging: null });
  // `dragging` stays drawn until the part's PMI are listed again, so that the PMI does not flick back.
  if (!(await changeViews((doc) => engine.savePmi(doc, { ...pmi, origin: laid.origin }), `${name} moved`, {}))) set({ dragging: null });
}

/** Drag on its plane of a PMI kept by the part, when no command is active; one step of undo. A symbol or a frame stacked on a dimension follows it and is not dragged. */
export function dragPmi(phase: "start" | "move" | "end" | "cancel", name: string, pointer: PointerInfo): boolean {
  if (phase === "start") {
    grabbed = null;
    if (busy()) return false;
    const listed = state.listed.find((each) => each.name === name);
    const pmi = kept().find((each) => each.name === name);
    if (!listed || !("laid" in listed) || listed.error !== undefined || listed.retained !== undefined || !pmi || (isPmiAnnotation(pmi) && pmi.dimension !== undefined)) return false;
    // A note Parallel to Screen is dragged on its plane turned to face the view, which it is kept on.
    const faced = facedPlaneOf(pmi);
    const plane = faced ?? listed.plane;
    const at = cursorOn(plane, pointer);
    if (!at) return false;
    grabbed = { name, pmi: faced ? { ...pmi, plane: faced } : pmi, plane, offset: [pmi.origin[0] - at[0], pmi.origin[1] - at[1]], origin: null };
    set({ selected: name, hovered: null });
    store.set({ selection: [] });
    return true;
  }
  const taken = grabbed;
  if (!taken || taken.name !== name) return false;
  if (phase === "move") {
    const at = cursorOn(taken.plane, pointer);
    if (at) {
      taken.origin = [at[0] + taken.offset[0], at[1] + taken.offset[1]];
      void layDragged();
    }
    return true;
  }
  grabbed = null;
  if (phase === "end" && taken.origin) void drop(name, taken.pmi);
  else set({ dragging: null });
  return true;
}

// --- following the part and drawing ------------------------------------------------------------

let following = 0;

async function relist(): Promise<void> {
  const { doc } = store.get();
  const ask = ++following;
  if (doc === null || kept().length === 0) return set({ listed: [] });
  try {
    const listed = await engine.listPmi(doc);
    if (ask === following) set({ listed, ...(grabbed ? {} : { dragging: null }) });
  } catch {
    if (ask === following) set({ listed: kept().map((pmi) => ({ ...pmi, error: "not measured" })) });
  }
}

let watching: (() => void) | null = null;

/** Follows the part: its PMI, its changes of shape, the selection for an open dialog, the window drawn in. */
export function followPmi(): () => void {
  if (watching) return watching;
  let seen = { selection: store.get().selection, mesh: store.get().mesh, doc: store.get().doc, pmi: kept(), scene: activeViewport() };
  const unsubscribe = store.subscribe(() => {
    const next = store.get();
    const scene = activeViewport();
    if (next.doc !== seen.doc) {
      seen = { selection: next.selection, mesh: next.mesh, doc: next.doc, pmi: kept(), scene };
      set({ dialog: null, annotation: null, listed: [], selected: null, hovered: null, dragging: null, lockedPlane: null });
      void relist();
      return;
    }
    if (next.mesh !== seen.mesh || kept() !== seen.pmi) {
      const reshaped = next.mesh !== seen.mesh;
      seen.mesh = next.mesh;
      seen.pmi = kept();
      void relist();
      if (reshaped) {
        void relay();
        void relayAnnotation();
      }
    }
    if (next.selection !== seen.selection) {
      seen.selection = next.selection;
      const dialog = state.dialog;
      if (dialog && (dialog.editing === null || dialog.reassociating) && next.selection.length > 0) {
        set({ dialog: { ...dialog, refs: pmiRefsOf(next.selection, next.names, mostRefsOf(dialog.command)), alternate: 0, cursor: null } });
        void relay();
      }
      const annotation = state.annotation;
      if (annotation && (annotation.editing === null || annotation.reassociating) && next.selection.length > 0) {
        set({ annotation: { ...annotation, refs: pmiAnnotationRefsOf(annotation.kind, next.selection, next.names), at: null, alternate: 0, cursor: null } });
        void relayAnnotation();
      }
    }
    if (scene !== seen.scene) {
      seen.scene = scene;
      draw();
    }
  });
  const unfollowPreferences = onPmiPreferences(draw);
  void relist();
  watching = () => {
    unsubscribe();
    unfollowPreferences();
    watching = null;
  };
  return watching;
}

function draw(): void {
  const scene = activeViewport();
  if (!scene) return;
  const shown: ShownPmi[] = [];
  const editing = state.dialog?.editing ?? state.annotation?.editing ?? null;
  // A retained PMI being reassociated stays drawn until the objects selected lay it out anew.
  const editedShown = (state.dialog?.laid ?? state.annotation?.laid ?? null) !== null;
  for (const pmi of state.listed) {
    if (!("laid" in pmi) || pmi.error !== undefined || !shownIn(pmi, state.workView)) continue;
    if (pmi.name === editing && (editedShown || pmi.retained === undefined)) continue;
    const dragged = state.dragging?.name === pmi.name ? state.dragging.laid : null;
    shown.push(shownOf(pmi.name, dragged ?? pmi, pmiLook(pmi.name === state.selected || dragged !== null, pmi.name === state.hovered, pmi.retained !== undefined)));
  }
  if (state.dialog?.laid) shown.push(shownOf(null, state.dialog.laid, "selected"));
  if (state.annotation?.laid) shown.push(shownOf(null, state.annotation.laid, "selected"));
  scene.setPmi(shown);
  const preferences = pmiPreferences();
  scene.setPmiEdgeOn(preferences.showEdgeOn);
  // A symbol or a frame stacked on a dimension takes its plane: there is none to choose.
  const placed = state.dialog?.laid ?? (state.annotation?.dimension === null ? state.annotation.laid : null);
  const drawn = placed ? shown[shown.length - 1] : undefined;
  scene.setPmiPlanes(placed && drawn ? planeOutlines(placed, preferences.planeDisplay, reachOf(placed.plane, drawn.drawing.lines), state.lockedPlane !== null) : []);
}
