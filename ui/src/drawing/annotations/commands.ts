// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import type { AnnotationChanges, AnnotationFields, AnnotationKind, DualPlacement, DimensionTolerance, LaidAnnotation, LaidDimension, ToleranceType, Vec2 } from "../../engine/types";
import { engine, refresh, run } from "../../app/controller";
import { store } from "../../app/store";
import { change, changed, dimensionsKey, displayedDrawing, drawingUi, shownSheet } from "../drawing";
import { referenceOf, type CurvePick } from "../dimension";
import { centrePick, centreReference, isCentreKind, isCircularKind } from "./centerlines";
import { calloutPick, holeTableRequest } from "../holes/holes";
import { descriptionsToSend, isTableKind, revisionsToSend } from "../tables/tables";
import {
  annotationPrompt,
  annotationRequest,
  defaultFields,
  editCommand,
  fieldsFor,
  hatchRequest,
  isHatchKind,
  KIND_TITLES,
  leaderOf,
  takesLeader,
  toleranceForm,
  withDeviations,
  toleranceFrom,
  type AnnotationCommand,
  type DimensionEditDialog,
  rowsProblem,
} from "./annotation";

const message = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/** The view an annotation of the drawing shown is in. */
const laidView = (id: number): number | undefined => (displayedDrawing()?.drawing.annotations as { id: number; view?: number }[] | undefined)?.find((each) => each.id === id)?.view;

const fetching = new Set<string>();

/** Asks the engine for the annotations of a sheet, once per revision of the drawing: a change of the master part is one. */
export function fetchAnnotations(doc: number, sheet: number, revision: number): void {
  const key = dimensionsKey(doc, sheet, revision);
  if (drawingUi.get().annotations[key] || fetching.has(key)) return;
  fetching.add(key);
  engine.listDrawingAnnotations(doc, sheet).then(
    (list) => {
      fetching.delete(key);
      const stale = `${doc}:${sheet}:`;
      const kept = Object.fromEntries(Object.entries(drawingUi.get().annotations).filter(([name]) => !name.startsWith(stale)));
      drawingUi.set({ annotations: { ...kept, [key]: list } });
    },
    (error: unknown) => {
      fetching.delete(key);
      store.set({ status: `The annotations could not be laid out: ${message(error)}` });
    },
  );
}

const annotationCommand = (): AnnotationCommand | null => {
  const command = drawingUi.get().command;
  return command?.kind === "annotation" ? command : null;
};

function setCommand(command: AnnotationCommand): void {
  drawingUi.set({ command });
  store.set({ status: annotationPrompt(command) });
}

/** The fields the last annotation of each kind was placed with, which the next one starts from, as dialogs keep their values. */
const lastFields = new Map<AnnotationKind, AnnotationFields>();
let lastHatchMode: "point" | "curves" = "point";

/** Point in Region or Boundary Curves: the curves picked so far are forgotten. */
export function setHatchMode(hatchMode: "point" | "curves"): void {
  const command = annotationCommand();
  if (!command) return;
  lastHatchMode = hatchMode;
  setCommand({ ...command, hatchMode, references: [], boundary: undefined, error: "" });
}

/** Create of a crosshatch or an area fill inside the boundary curves picked. */
/** Bolt Circle and Circular Centerline: the centres picked make it, as OK does. */
export function createCircularCenterline(): void {
  const shown = displayedDrawing();
  const command = annotationCommand();
  if (!shown || !command || command.id !== null || !isCircularKind(command.annotation)) return;
  const kind = command.annotation;
  if (command.references.length < 3) return drawingUi.set({ command: { ...command, error: "Select 3 holes or points at least" } });
  place(command, shown.doc, { kind, view: command.references[0]!.view, references: command.references.map((one) => centreReference(kind, one)), ...(fieldsFor(kind, command.fields, false) as AnnotationFields) });
}

/** Automatic Centerline on views: center marks and 3D centrelines the engine adds as ordinary annotations. */
export function automaticCenterlines(views: number[]): void {
  const shown = displayedDrawing();
  if (!shown || views.length === 0) return;
  void run(async () => {
    const ids = await engine.automaticCenterlines(shown.doc, views);
    await refresh();
    store.set({ status: `Automatic Centerline: ${ids.length === 0 ? "nothing to add" : `${ids.length} centerline${ids.length === 1 ? "" : "s"} added`}` });
  });
}

export function createHatchFromCurves(): void {
  const shown = displayedDrawing();
  const command = annotationCommand();
  if (!shown || !command || command.id !== null) return;
  const request = hatchRequest(command, null, null);
  if (typeof request === "string") return drawingUi.set({ command: { ...command, error: request } });
  place(command, shown.doc, request);
}

export function startAnnotation(annotation: AnnotationKind): void {
  if (!displayedDrawing()) return;
  const fields = structuredClone(lastFields.get(annotation) ?? defaultFields(annotation));
  setCommand({ kind: "annotation", annotation, id: null, fields, arrow: "arrow", stub: true, leaders: [], references: [], at: null, preview: null, error: "", ...(isHatchKind(annotation) ? { hatchMode: lastHatchMode } : {}) });
  drawingUi.set({ selected: null, editingText: null });
}

export function openAnnotationEdit(laid: LaidAnnotation & { id: number }): void {
  setCommand(editCommand(laid));
  drawingUi.set({ selected: { kind: "annotation", id: laid.id } });
}

export function setBalloonStacking(stacking: boolean): void {
  const command = annotationCommand();
  if (command) setCommand({ ...command, stacking, preview: null, error: "" });
}

export function setAnnotationFields(patch: Partial<AnnotationFields>): void {
  const command = annotationCommand();
  if (!command) return;
  drawingUi.set({ command: { ...command, fields: { ...command.fields, ...patch }, error: "" } });
  requestPreview();
}

export function setLeaderStyle(patch: Partial<Pick<AnnotationCommand, "arrow" | "stub">>): void {
  const command = annotationCommand();
  if (!command) return;
  drawingUi.set({ command: { ...command, ...patch, error: "" } });
  requestPreview();
}

/** Esc forgets the objects picked first, then closes the command. */
export function resetAnnotationPicks(): boolean {
  const command = annotationCommand();
  if (!command || (command.leaders.length === 0 && command.references.length === 0)) return false;
  setCommand({ ...command, leaders: [], references: [], preview: null, error: "" });
  return true;
}

let previewing = false;
let previewAgain = false;
/** The view under the cursor, kept for the preview requested after a change of the dialog. */
let lastViewUnder: number | null = null;

/** The annotation the command would place at the cursor, one request in flight as for the dimension previews. */
export function requestPreview(): void {
  const shown = displayedDrawing();
  const command = annotationCommand();
  if (!shown || !command || !command.at || command.id !== null || isHatchKind(command.annotation) || isCentreKind(command.annotation) || command.annotation === "holeTable" || isTableKind(command.annotation)) return;
  if ((command.annotation === "datumFeature" || command.annotation === "datumTarget" || command.annotation === "weld" || command.annotation === "holeCallout" || command.annotation === "balloon") && command.leaders.length === 0) return;
  const sheet = shownSheet(shown.doc, shown.drawing);
  if (!sheet) return;
  if (previewing) {
    previewAgain = true;
    return;
  }
  const request = annotationRequest(command, command.at, sheet.id, lastViewUnder);
  if (typeof request === "string") return;
  previewing = true;
  const asked = command;
  const settle = (preview: LaidAnnotation | null) => {
    previewing = false;
    const now = annotationCommand();
    if (now && now.leaders === asked.leaders && now.fields === asked.fields) drawingUi.set({ command: { ...now, preview } });
    if (previewAgain) {
      previewAgain = false;
      requestPreview();
    }
  };
  engine.previewDrawingAnnotation(shown.doc, request).then(settle, () => settle(null));
}

export function annotationMove(at: Vec2, viewUnder: number | null): void {
  const command = annotationCommand();
  if (!command) return;
  lastViewUnder = viewUnder;
  drawingUi.set({ command: { ...command, at } });
  requestPreview();
}

function place(command: AnnotationCommand, doc: number, request: Parameters<typeof engine.addDrawingAnnotation>[1]): void {
  void run(async () => {
    try {
      await engine.addDrawingAnnotation(doc, request);
      lastFields.set(command.annotation, structuredClone(command.fields));
      await refresh();
      const now = annotationCommand();
      if (now) setCommand({ ...now, leaders: [], references: [], preview: null, error: "" });
    } catch (error) {
      const now = annotationCommand();
      if (now) drawingUi.set({ command: { ...now, error: message(error) } });
    }
  });
}

/** The component picked for a new balloon goes at the end of the stack of `target`, which takes the direction and spacing of the dialog. */
function stackOn(command: AnnotationCommand, doc: number, target: number): void {
  const leader = command.leaders[0]?.leader;
  if (!leader || !("reference" in leader)) return drawingUi.set({ command: { ...command, error: "Select an edge of a component" } });
  const stored = (displayedDrawing()?.drawing.annotations as { id: number; stack?: number[][] }[] | undefined)?.find((each) => each.id === target);
  const changes: AnnotationChanges = {
    ...(fieldsFor("balloon", { stackDirection: command.fields.stackDirection, stackSpacing: command.fields.stackSpacing }, false) as AnnotationChanges),
    stack: [...(stored?.stack ?? []), { reference: leader.reference }],
  };
  void run(async () => {
    try {
      await engine.updateDrawingAnnotation(doc, target, changes);
      lastFields.set("balloon", structuredClone(command.fields));
      await refresh();
      const now = annotationCommand();
      if (now) setCommand({ ...now, leaders: [], preview: null, error: "" });
    } catch (error) {
      const now = annotationCommand();
      if (now) drawingUi.set({ command: { ...now, error: message(error) } });
    }
  });
}

/**
 * A click in an annotation command: on an object it is a terminating object for a leader, or the
 * curve a centre line is made on; on a dimension, for a feature control frame, it attaches the frame;
 * elsewhere it places the annotation, in the view under the cursor when there is one.
 */
export function annotationClick(pick: CurvePick | null, at: Vec2, dimension: number | null, viewUnder: number | null, balloonUnder: number | null = null): void {
  const shown = displayedDrawing();
  const command = annotationCommand();
  const sheet = shown && shownSheet(shown.doc, shown.drawing);
  if (!shown || !command || !sheet) return;
  if (isHatchKind(command.annotation)) {
    if (command.hatchMode === "curves") {
      if (!pick) return drawingUi.set({ command: { ...command, error: "Select a curve of the view around the region" } });
      if (command.references.length > 0 && command.references[0]?.view !== pick.view) return drawingUi.set({ command: { ...command, error: "The boundary curves are in one view" } });
      const curvePick: CurvePick = { ...pick, snap: null };
      const source = JSON.stringify(curvePick.curve.source);
      // A curve picked again is taken away.
      const references = command.references.some((each) => JSON.stringify(each.curve.source) === source) ? command.references.filter((each) => JSON.stringify(each.curve.source) !== source) : [...command.references, curvePick];
      const boundary = command.id !== null && references.length > 0 ? { curves: references.map((each) => referenceOf(each).source) } : undefined;
      return setCommand({ ...command, references, boundary, error: "" });
    }
    const request = hatchRequest(command, at, viewUnder);
    if (typeof request === "string") return drawingUi.set({ command: { ...command, error: request } });
    if (command.id !== null) {
      if (request.view !== laidView(command.id)) return drawingUi.set({ command: { ...command, error: "Click inside a region of the view of the crosshatch" } });
      return setCommand({ ...command, boundary: request.boundary, error: "" });
    }
    return place(command, shown.doc, request);
  }
  if (isCentreKind(command.annotation)) {
    if (!pick || command.id !== null) return;
    const kind = command.annotation;
    // A centre mark, a 2D or 3D centreline take whole curves: the centre snapped to stands for its circle.
    const taken: CurvePick = kind === "symmetricalCenterline" || isCircularKind(kind) ? pick : { ...pick, snap: null };
    const result = centrePick(kind, command.references, taken);
    if (typeof result === "string") return drawingUi.set({ command: { ...command, error: result } });
    if (!result.place) return setCommand({ ...command, references: result.picks, error: "" });
    return place(command, shown.doc, { kind, view: pick.view, references: result.picks.map((one) => centreReference(kind, one)), ...(fieldsFor(kind, command.fields, false) as AnnotationFields) });
  }
  if (command.annotation === "holeTable") {
    if (command.id !== null && !pick) return;
    const request = pick ? holeTableRequest(pick) : "Select a vertex, an end or the centre of an arc of a view as the origin";
    if (typeof request === "string") return drawingUi.set({ command: { ...command, error: request } });
    if (command.id === null) return place(command, shown.doc, request);
    // Edited, the new origin waits for OK or Apply, as Specify Location does; it stays in the view the table lists.
    if (request.view !== laidView(command.id)) return drawingUi.set({ command: { ...command, error: "The origin of a hole table is a point of the view whose holes it lists" } });
    return setCommand({ ...command, references: pick ? [pick] : [], error: "" });
  }
  if (command.id === null && command.annotation === "featureControlFrame" && dimension !== null && !pick) {
    return place(command, shown.doc, { kind: "featureControlFrame", attach: { dimension }, ...(fieldsFor("featureControlFrame", command.fields, false) as AnnotationFields) });
  }
  if (pick && takesLeader(command)) {
    const picked = command.annotation === "holeCallout" ? calloutPick(pick) : pick;
    setCommand({ ...command, leaders: [...command.leaders, { pick: picked, leader: leaderOf(picked) }], at, preview: null, error: "" });
    requestPreview();
    return;
  }
  // A weld on a sheet may point at a joint drawn by nothing, a datum target area lie inside a face: the first click is then the end of the leader.
  if ((command.annotation === "weld" || command.annotation === "datumTarget") && command.leaders.length === 0) {
    setCommand({ ...command, leaders: [{ pick: null, leader: { point: [Math.round(at[0] * 1000) / 1000, Math.round(at[1] * 1000) / 1000] } }], at, error: "" });
    return;
  }
  if (command.annotation === "datumFeature" && command.leaders.length === 0) return drawingUi.set({ command: { ...command, error: "Select the edge the datum triangle stands on" } });
  if (command.annotation === "holeCallout" && command.leaders.length === 0) return drawingUi.set({ command: { ...command, error: "Select the circle or the outline of a hole" } });
  if (command.annotation === "balloon" && command.leaders.length === 0) return drawingUi.set({ command: { ...command, error: "Select an edge of a component" } });
  if (command.annotation === "balloon" && command.stacking && command.id === null) {
    if (balloonUnder === null) return drawingUi.set({ command: { ...command, error: "Select the balloon to stack on" } });
    return stackOn(command, shown.doc, balloonUnder);
  }
  if (isTableKind(command.annotation)) return;
  if (command.id !== null) return;
  const request = annotationRequest(command, at, sheet.id, viewUnder);
  if (typeof request === "string") return drawingUi.set({ command: { ...command, error: request } });
  if (command.annotation === "note" && !(command.fields.text ?? "").trim()) return drawingUi.set({ command: { ...command, error: "Type the text of the note first" } });
  place(command, shown.doc, request);
}

/** OK or Apply of the dialog of an annotation being edited: its fields, its leader style, and the leaders picked again if any. */
export function applyAnnotation(command: AnnotationCommand, close: boolean): void {
  const shown = displayedDrawing();
  if (!shown || command.id === null) return;
  const id = command.id;
  const rows = rowsProblem(command.fields);
  if (command.annotation === "featureControlFrame" && rows) return drawingUi.set({ command: { ...command, error: rows } });
  const changes: AnnotationChanges = { ...(fieldsFor(command.annotation, command.fields, true) as AnnotationChanges) };
  if (command.annotation === "partsList") {
    const descriptions = descriptionsToSend(command.fields.descriptions ?? {});
    if (Object.keys(descriptions).length > 0) (changes as Record<string, unknown>).descriptions = descriptions;
    // Sent whole, null for the default, so that a column taken away or a sort undone is taken away.
    Object.assign(changes, { columns: command.fields.columns ?? null, sort: command.fields.sort ?? null });
  } else if (command.annotation === "tabularNote") {
    if (command.fields.table) changes.table = command.fields.table;
  } else if (command.annotation === "revisionTable") {
    const revisions = revisionsToSend(command.fields.revisions ?? []);
    if (typeof revisions === "string") return drawingUi.set({ command: { ...command, error: revisions } });
    changes.revisions = revisions;
  } else if (command.annotation === "balloon") {
    changes.arrow = command.arrow;
  } else if (isHatchKind(command.annotation)) {
    if (command.boundary) changes.boundary = command.boundary;
  } else if (command.annotation === "holeTable") {
    if (command.references.length > 0) changes.references = command.references.map(referenceOf);
  } else if (!isCentreKind(command.annotation) && command.annotation !== "datumTarget") {
    changes.arrow = command.arrow;
    changes.stub = command.stub;
  }
  if (command.leaders.length > 0) {
    changes.leaders = command.leaders.map((each) => each.leader);
    const views = new Set(command.leaders.flatMap((each) => (each.pick ? [each.pick.view] : [])));
    if (views.size > 1) return drawingUi.set({ command: { ...command, error: "The leaders of one annotation end in one view" } });
    if (views.size === 1) changes.view = [...views][0];
  }
  void run(async () => {
    try {
      await engine.updateDrawingAnnotation(shown.doc, id, changes);
      await refresh();
      drawingUi.set({ command: close ? null : { ...command, leaders: [], references: [], boundary: undefined, error: "" } });
      if (close) store.set({ status: "" });
    } catch (error) {
      drawingUi.set({ command: { ...command, error: message(error) } });
    }
  });
}

export const moveAnnotation = (id: number, origin: Vec2): Promise<boolean> => changed((doc) => engine.updateDrawingAnnotation(doc, id, { origin: [Number(origin[0].toFixed(3)), Number(origin[1].toFixed(3))] }));
export const removeAnnotation = (id: number): void => {
  if (drawingUi.get().selected?.kind === "annotation") drawingUi.set({ selected: null });
  change((doc) => engine.removeDrawingAnnotation(doc, id));
};

// --- tolerances of dimensions ------------------------------------------------------------------

export function openDimensionEdit(laid: LaidDimension & { id: number }, type?: ToleranceType | "none"): void {
  const stored = displayedDrawing()?.drawing.dimensions?.find((each) => each.id === laid.id) as { text?: string; precision?: number; before?: string; after?: string; dual?: DualPlacement | "none" } | undefined;
  const kept = toleranceForm(laid.tolerance);
  const tolerance = type !== undefined ? withDeviations({ ...kept, type }) : kept;
  const dialog: DimensionEditDialog = {
    kind: "dimensionEdit",
    dimensionType: laid.type,
    id: laid.id,
    text: stored?.text ?? "",
    measuredText: laid.measuredText,
    precision: stored?.precision !== undefined ? String(stored.precision) : "",
    before: stored?.before ?? "",
    after: stored?.after ?? "",
    dual: stored?.dual ?? "",
    tolerance,
    error: "",
  };
  drawingUi.set({ command: dialog, selected: { kind: "dimension", id: laid.id }, editingText: null });
}

export function applyDimensionEdit(dialog: DimensionEditDialog, close: boolean): void {
  const tolerance = toleranceFrom(dialog.tolerance);
  if (tolerance && "error" in tolerance) return drawingUi.set({ command: { ...dialog, error: tolerance.error } });
  const precision = dialog.precision.trim() === "" ? null : Number(dialog.precision);
  if (precision !== null && !(Number.isInteger(precision) && precision >= 0 && precision <= 6)) return drawingUi.set({ command: { ...dialog, error: "The precision is 0 to 6 decimals" } });
  const shown = displayedDrawing();
  if (!shown) return;
  const text = (value: string) => (value.trim() === "" ? null : value.trim());
  void run(async () => {
    try {
      await engine.updateDrawingDimension(shown.doc, dialog.id, { text: text(dialog.text), precision, before: text(dialog.before), after: text(dialog.after), dual: dialog.dual === "" ? null : dialog.dual, tolerance: tolerance as DimensionTolerance | null });
      await refresh();
      drawingUi.set({ command: close ? null : { ...dialog, error: "" } });
    } catch (error) {
      drawingUi.set({ command: { ...dialog, error: message(error) } });
    }
  });
}

/** Right-click > Tolerance: the types that need no value are set at once, the others open the dialog on them. */
export function chooseTolerance(laid: LaidDimension & { id: number }, type: ToleranceType | "none"): void {
  if (type === "none" || type === "basic" || type === "reference") {
    change((doc) => engine.updateDrawingDimension(doc, laid.id, { tolerance: type === "none" ? null : { type } }));
    return;
  }
  openDimensionEdit(laid, type);
}

export const annotationTitle = (kind: AnnotationKind): string => KIND_TITLES[kind];
