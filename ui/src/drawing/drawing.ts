// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { useSyncExternalStore } from "react";

import type { AnnotationList, DualPlacement, DrawingSketchList, SheetBorders, SheetFrameList, TitleBlockField, DimensionChanges, DimensionList, DimensionReference, DimensionStyle, DrawingProjection, DrawingSheet, DrawingState, DrawingView, DrawingViewChanges, DrawingViewCurves, DrawingOutOfDate, PartDocumentState, SectionLine, ProjectionAngle, SheetFields, StandardSheetSize, Vec2, ViewOrientation, ViewSide, LaidDimension } from "../engine/types";
import type { DragAsk, DragLayout } from "./dragPreview";
import { download, engine, openNewFile, refresh, run, sketchInProgress } from "../app/controller";
import { rememberLabel, sessionParts } from "../app/assembly";
import { displayPart } from "../app/partWindows";
import { store } from "../app/store";
import { allExtensionLines, alreadyPicked, COMMAND_METHODS, setPointOf, measuredAtMarker, METHOD_TYPES, nextPickPrompt, otherEnd, picksOf, referenceOf, SET_LINEAR_METHODS, type CurvePick, type DimensionCommandName, type MeasurementMethod, type SetMethod } from "./dimension";
import { flatPatternBounds, flatPatterns } from "../app/flatPattern";
import { baseChoices, baseViewSource, defaultBaseChoice, type BaseChoice, type LoadedPart } from "./basePart";
import { acrossHinge, auxiliaryOrientation, canCopyView, copyOrigin, sideOfDirection, inferSide, originForCentre, otherSheets, parseScale, projectedOrientation, sheetFileName, drawingFileName, sideOrigin, snappedDirection, titleBlockChanges, titleBlockRect } from "./sheet";
import type { AnnotationCommand, DimensionEditDialog } from "./annotations/annotation";
import { enlargedScale, segmentRemoved, steppedMethod, toView } from "./section";
import type { BreakCommand } from "./breaks/commands";
import type { ReassociateCommand } from "./reassociate";
import type { ViewAlignCommand } from "./viewArrange";

export interface SheetDialog {
  kind: "sheet";
  /** The sheet edited; null for New Sheet. */
  id: number | null;
  name: string;
  size: StandardSheetSize | "custom";
  width: string;
  height: string;
  orientation: "landscape" | "portrait";
  scale: string;
  projection: ProjectionAngle;
  units: "mm" | "in";
  dual: DualPlacement | "none";
  /** New Sheet: a title block the drawing defines, placed in place of the standard one; empty for the standard. */
  titleBlock: string;
  error: string;
}

/** Base View: the orientation and scale chosen, then a click on the sheet places it while the preview follows the cursor. */
export interface BaseViewCommand {
  kind: "base";
  /** The components of the drawing, then the loaded parts that are not drawings. */
  choices: BaseChoice[];
  /** The `key` of the choice shown. */
  chosen: string | null;
  /** A standard view, or a flat pattern of the part, FLAT-PATTERN#n. */
  orientation: string;
  /** The flat patterns of each part a choice shows, by document: their model views and their boxes in their own frames. */
  flatPatterns: Record<number, { view: string; bounds: { min: Vec2; max: Vec2 } }[]>;
  /** Empty: the scale of the sheet. */
  scale: string;
  /** Settings: hidden lines dashed, smooth edges shown. */
  hidden: boolean;
  smooth: boolean;
  at: Vec2 | null;
  error: string;
}

/**
 * Projected View: the parent picked, the hinge inferred from the cursor in steps of 45 degrees (an
 * oblique one makes an auxiliary view) or defined by its angle or an edge of the parent; a click places
 * it; the command stays for the next one. Reopened on an auxiliary view, OK gives it its hinge.
 */
export interface ProjectedViewCommand {
  kind: "projected";
  parent: number | null;
  hinge?: "inferred" | "defined";
  /** The defined hinge line, in degrees from the x axis of the parent. */
  angle?: number;
  editing?: number | null;
  at: Vec2 | null;
  error: string;
}

/** Rapid Dimension and its siblings: a first object, an optional second, then a click places the text; the command stays for the next one. */
export interface DimensionCommand {
  kind: "dimension";
  name: DimensionCommandName;
  method: MeasurementMethod;
  /** Linear's Dimension Set method, or Ordinate's set: then every object picked is a point of the set until a click places it. */
  set: SetMethod;
  picks: CurvePick[];
  references: DimensionReference[];
  /** Whether the end each point reference names was checked against the dimension laid out. */
  checked: boolean[];
  at: Vec2 | null;
  /** Thickness: where the first curve was picked, the point it is measured from. */
  pickedAt?: Vec2;
  preview: LaidDimension | null;
  style: DimensionStyle | null;
  error: string;
}

/** Borders and Zones, for one sheet. */
export interface BordersDialog {
  kind: "borders";
  sheet: number;
  settings: SheetBorders;
  /** As typed. */
  zoneSize: string;
  error: string;
}

/** Populate Title Block: every field, the typed ones editable. */
export interface TitleBlockDialog {
  kind: "titleBlock";
  fields: TitleBlockField[];
  /** What the dialog shows for each editable field. */
  values: Record<string, string>;
  error: string;
}

/**
 * Section View, Simple/Stepped with a dynamic section line: the parent picked, then a cut point
 * (snapped to centres, middles and ends); Stepped takes more points on the parent, each a cut segment.
 * The hinge is inferred from the cursor, horizontal or vertical, and a click away from the parent
 * places the view, aligned with it. The command stays for the next section until Close.
 */
export interface SectionViewCommand {
  kind: "section";
  parent: number | null;
  /** Half: one cut point, the bend through it; Revolved: the rotation point, then a point of the second leg. */
  method: "simple" | "stepped" | "half" | "revolved" | "pointToPoint";
  /** Half: the side of the bend that is cut, lower or higher along the line. */
  half: "low" | "high";
  /** The section view the dialog edits, reopened from it; null when making one. */
  editing: number | null;
  /** Editing: the points shown are the view's, and the first pick starts them again. */
  stored?: boolean;
  /** Editing a simple or stepped line by its handles: what a click on the parent does, pick the line again, add a segment or delete the one clicked. */
  segment?: "move" | "add" | "remove";
  /** Editing: the line and direction the view had when the dialog opened, put back by Cancel once a handle changed them. */
  original?: { line: SectionLine; reversed: boolean };
  applied?: boolean;
  /** In millimetres of the parent at full scale. */
  points: Vec2[];
  reversed: boolean;
  at: Vec2 | null;
  error: string;
}

/**
 * Detail View: Circular (a centre, a point of the boundary), Rectangle by Center and Corner, or
 * Rectangle by Corners (the first click held in `center` until the second), then a click places it,
 * at a scale one ISO step larger than its parent's unless chosen.
 */
export interface DetailViewCommand {
  kind: "detail";
  parent: number | null;
  type: "circular" | "centerCorner" | "corners";
  /** On the sheet. */
  center: Vec2 | null;
  radius: number | null;
  /** A rectangle: its width and height on the sheet. */
  size: Vec2 | null;
  /** The detail view the dialog edits; its boundary is picked again on its parent, its place kept. */
  editing: number | null;
  /** Empty: one step larger than the parent's. */
  scale: string;
  at: Vec2 | null;
  error: string;
}

/** Move/Copy View with its method To Another Drawing and its Copy check box. */
export interface MoveViewDialog {
  kind: "moveView";
  view: number;
  /** The destination sheet. */
  sheet: number | null;
  /** Copy instead of move: the destination may then be the sheet of the view. */
  copy: boolean;
  error: string;
}

export type DrawingCommand = ViewAlignCommand | ReassociateCommand | BreakCommand | MoveViewDialog | SheetDialog | BaseViewCommand | ProjectedViewCommand | SectionViewCommand | DetailViewCommand | DimensionCommand | BordersDialog | TitleBlockDialog | AnnotationCommand | DimensionEditDialog;

export interface DrawingUi {
  /** The sheet each drawing document shows. */
  sheetOf: Record<number, number>;
  selected: { kind: "view" | "sheet" | "dimension" | "annotation"; id: number } | null;
  /** The views selected with the view `selected` by a click with Ctrl or Shift, `selected` itself left out. */
  alsoViews: number[];
  /** The views Cut or Copy took, for Paste on a sheet of the same drawing; a cut is pasted once. */
  viewClipboard: { doc: number; views: number[]; cut: boolean } | null;
  hover: number | null;
  command: DrawingCommand | null;
  renaming: { kind: "view" | "sheet"; id: number } | null;
  /** The last drawing seen of each document, for its windows while another part is displayed. */
  kept: Record<number, { drawing: DrawingState; revision: number }>;
  /** Curves of each view by `doc:view:revision`. */
  curves: Record<string, DrawingViewCurves>;
  /** Projections at full scale for the previews, by `doc:revision:orientation`. */
  previews: Record<string, DrawingProjection>;
  /** Dimensions of each sheet laid out, by `doc:sheet:revision`. */
  dimensions: Record<string, DimensionList>;
  /** The dimension whose text is being typed over. */
  editingText: number | null;
  /** Which member of a set `editingText` is, when it is a set. */
  editingMember?: number | null;
  /** The frame of each sheet as the engine draws it, by `doc:sheet:revision`. */
  frames: Record<string, SheetFrameList>;
  /** Annotations of each sheet laid out, by `doc:sheet:revision`. */
  annotations: Record<string, AnnotationList>;
  /** The views and sheets out of date, by `doc:revision`. */
  outOfDate: Record<string, DrawingOutOfDate>;
  /** Sketches of each sheet laid out, by `doc:sheet:revision`. */
  sketches: Record<string, DrawingSketchList>;
  /** The view each drawing sketches in (Active Sketch View); absent, its sheet. */
  sketchView: Record<number, number>;
}

let state: DrawingUi = { sheetOf: {}, selected: null, alsoViews: [], viewClipboard: null, hover: null, command: null, renaming: null, kept: {}, curves: {}, previews: {}, dimensions: {}, editingText: null, frames: {}, annotations: {}, outOfDate: {}, sketches: {}, sketchView: {} };
const listeners = new Set<() => void>();

export const drawingUi = {
  get: (): DrawingUi => state,
  set(patch: Partial<DrawingUi>): void {
    // A selection set alone is a single one: only a toggle with Ctrl or Shift keeps the others.
    state = { ...state, ...("selected" in patch && !("alsoViews" in patch) ? { alsoViews: [] } : {}), ...patch };
    for (const listener of listeners) listener();
  },
  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
};

export function useDrawingUi<K extends keyof DrawingUi>(key: K): DrawingUi[K] {
  return useSyncExternalStore(drawingUi.subscribe, () => state[key]);
}

/** The document last seen and the part that was displayed when it arrived. */
let seen: { document: unknown; doc: number | null } = { document: undefined, doc: null };

/** The drawing of the displayed part, when it holds one. */
export function displayedDrawing(): { doc: number; drawing: DrawingState; revision: number } | null {
  const { doc, document } = store.get();
  const part = document as Partial<PartDocumentState> | null;
  // `displayPart` sets the new `doc` before `refresh` brings its `document`: in between, the document of the part left must not be taken for the new one's, which would mark a model as a drawing in `kept`.
  if (part !== seen.document) seen = { document: part, doc };
  if (doc === null || !part?.drawing || seen.doc !== doc) return null;
  // The revision of a document grows with its own changes only: those of the parts it shows are added, so that views and dimensions are laid out again after a change of the master part.
  return { doc, drawing: part.drawing, revision: (part.revision ?? 0) + modelsRevision(doc) };
}

/** The revisions of the parts a drawing shows, added: it grows with every change of the model. */
export const modelsRevision = (doc: number): number => (store.get().assembly?.parts ?? []).reduce((sum, each) => sum + (each.doc === doc ? 0 : each.revision), 0);

/** Whether a document holds a drawing, from the last `doc.state` seen of it. */
export const isDrawingDoc = (doc: number | null): boolean => doc !== null && state.kept[doc] !== undefined;

export function useIsDrawing(doc: number | null): boolean {
  return useSyncExternalStore(drawingUi.subscribe, () => isDrawingDoc(doc));
}

const probed = new Set<number>();

/** Asks once for the state of each open part never displayed, so that a drawing reopened or restored is known as one before it is shown. */
function probeOpenParts(): void {
  for (const { doc } of store.get().openParts) {
    if (probed.has(doc)) continue;
    probed.add(doc);
    if (doc === store.get().doc) continue;
    engine.documentState(doc).then(
      (found) => {
        const part = found as Partial<PartDocumentState>;
        if (part.drawing && !state.kept[doc]) drawingUi.set({ kept: { ...state.kept, [doc]: { drawing: part.drawing, revision: part.revision ?? 0 } } });
      },
      () => probed.delete(doc),
    );
  }
}

let lastDoc: number | null = null;
store.subscribe(() => {
  probeOpenParts();
  const shown = displayedDrawing();
  const { doc } = store.get();
  const patch: Partial<DrawingUi> = {};
  if (shown && state.kept[shown.doc]?.revision !== shown.revision) patch.kept = { ...state.kept, [shown.doc]: { drawing: shown.drawing, revision: shown.revision } };
  if (doc !== lastDoc) {
    lastDoc = doc;
    Object.assign(patch, { selected: null, alsoViews: [], hover: null, command: null, renaming: null, editingText: null });
  } else if (shown && state.selected) {
    const { kind, id } = state.selected;
    const alive =
      kind === "view" ? shown.drawing.views.some((view) => view.id === id) : kind === "sheet" ? shown.drawing.sheets.some((sheet) => sheet.id === id) : (shown.drawing.dimensions ?? []).some((each) => each.id === id);
    if (!alive) patch.selected = null;
  }
  if (shown && state.alsoViews.length > 0) {
    const alive = state.selected?.kind === "view" && patch.selected !== null ? state.alsoViews.filter((id) => shown.drawing.views.some((view) => view.id === id)) : [];
    if (alive.length !== state.alsoViews.length) patch.alsoViews = alive;
  }
  if (Object.keys(patch).length > 0) drawingUi.set(patch);
});

/** The sheet a drawing shows: the one opened last, else its first. */
export function shownSheet(doc: number, drawing: DrawingState): DrawingSheet | undefined {
  const chosen = state.sheetOf[doc];
  return drawing.sheets.find((sheet) => sheet.id === chosen) ?? drawing.sheets[0];
}

const EXPORT_TYPES = { pdf: "application/pdf", svg: "image/svg+xml", dxf: "image/vnd.dxf" } as const;

/**
 * File > Export, written by the engine. A PDF holds every sheet, a page each, as Export PDF of all
 * the sheets of a drawing: `<drawing>.pdf`. SVG and DXF hold the sheet displayed: `<drawing>_<sheet>.<ext>`.
 */
export function exportSheet(format: keyof typeof EXPORT_TYPES): Promise<void> {
  return run(async () => {
    const shown = displayedDrawing();
    const sheet = shown && shownSheet(shown.doc, shown.drawing);
    if (!shown) return;
    if (!sheet) return void store.set({ status: "The drawing has no sheet to export: New Sheet adds one" });
    const whole = format === "pdf";
    const name = whole ? drawingFileName(store.get().fileName, format) : sheetFileName(store.get().fileName, sheet.name, format);
    download(name, await engine.exportDrawing(shown.doc, whole ? 0 : sheet.id, format), EXPORT_TYPES[format]);
    const count = shown.drawing.sheets.length;
    store.set({ status: whole ? `Drawing exported as ${name}, ${count} sheet${count === 1 ? "" : "s"}` : `Sheet exported as ${name}` });
  });
}

export const curvesKey = (doc: number, view: number, revision: number): string => `${doc}:${view}:${revision}`;

const fetching = new Set<string>();
/** What each view was, and the model it showed, when the curves kept under a key were asked for. */
const fetchedAs = new Map<string, string>();
const viewSignature = (doc: number, view: DrawingView): string => `${modelsRevision(doc)}|${JSON.stringify(view)}`;

/**
 * The curves a view is drawn and picked with: those of this revision, else, while they are fetched, those last given
 * if the view and the model are what they were then (a note or a dimension added changes neither). A view moved,
 * scaled, broken or set otherwise, or a part edited, shows nothing until its new curves come: old ones would be drawn
 * at the old place, or name edges that are gone.
 */
export function curvesForView(all: Record<string, DrawingViewCurves>, doc: number, view: DrawingView, revision: number): DrawingViewCurves | undefined {
  const current = all[curvesKey(doc, view.id, revision)];
  if (current) return current;
  const prefix = `${doc}:${view.id}:`;
  const last = Object.keys(all).find((key) => key.startsWith(prefix));
  return last !== undefined && fetchedAs.get(last) === viewSignature(doc, view) ? all[last] : undefined;
}

/** Asks the engine for the curves of the views of a sheet it has not given yet at this revision. */
export function fetchCurves(doc: number, views: readonly DrawingView[], revision: number): void {
  for (const view of views) {
    const key = curvesKey(doc, view.id, revision);
    if (state.curves[key] || fetching.has(key)) continue;
    fetching.add(key);
    const signature = viewSignature(doc, view);
    // Only the current revision of each view is kept.
    const stale = `${doc}:${view.id}:`;
    const others = () => Object.fromEntries(Object.entries(state.curves).filter(([name]) => !name.startsWith(stale)));
    const last = Object.entries(state.curves).find(([name]) => name.startsWith(stale))?.[1];
    const known = last?.shading && last.shadingStamp !== undefined ? last : undefined;
    engine.drawingViewCurves(doc, view.id, known?.shadingStamp).then(
      (given) => {
        fetching.delete(key);
        // The polygons kept as they were, so that the sheet does not draw them again.
        const curves = given.shadingUnchanged && known ? { ...given, shading: known.shading } : given;
        for (const name of fetchedAs.keys()) if (name.startsWith(stale)) fetchedAs.delete(name);
        fetchedAs.set(key, signature);
        drawingUi.set({ curves: { ...others(), [key]: curves } });
      },
      (error: unknown) => {
        fetching.delete(key);
        // Failed, the view shows nothing rather than curves of another revision for good.
        drawingUi.set({ curves: others() });
        store.set({ status: `The curves of ${view.name} could not be computed: ${error instanceof Error ? error.message : String(error)}` });
      },
    );
  }
}

/** The part the drawing shows: the part of its first component. */
function masterDoc(): number | null {
  const component = store.get().assembly?.components.find((each) => each.path.length === 1 && each.loaded);
  return component?.doc ?? null;
}

const orientationKey = (orientation: ViewOrientation) => (typeof orientation === "string" ? orientation : JSON.stringify(orientation));

/** A projection of the master part at full scale for a preview, asked once per orientation and revision. */
export function previewProjection(orientation: ViewOrientation, part: number | null = null): DrawingProjection | null {
  const master = part ?? masterDoc();
  const shown = displayedDrawing();
  if (master === null || !shown) return null;
  const key = `${master}:${shown.revision}:${orientationKey(orientation)}`;
  const held = state.previews[key];
  if (held) return held;
  if (!fetching.has(key)) {
    fetching.add(key);
    engine.projectDrawing(master, orientation).then(
      (projection) => {
        fetching.delete(key);
        drawingUi.set({ previews: { ...state.previews, [key]: projection } });
      },
      () => fetching.delete(key),
    );
  }
  return null;
}

// --- documents and sheets -------------------------------------------------------------------

/** File > New, Drawing tab, Reference Existing Part: a drawing of `part` on a sheet of the template's size, in a window of its own. */
export function newDrawing(part: number, name: string, sheet: SheetFields): void {
  const master = store.get().openParts.find((each) => each.doc === part);
  if (!master || isDrawingDoc(part)) return store.set({ alert: "A drawing shows a part of the session that is not itself a drawing" });
  void run(async () => {
    // An unsaved part is named in its tab only: the title block takes that name.
    const made = await engine.createDrawing(part, { name, partName: master.name, sheet });
    await displayPart(made.doc, { name, dirty: true });
    drawingUi.set({ sheetOf: { ...state.sheetOf, [made.doc]: made.sheet } });
    store.set({ tab: "home", navigatorTab: "part", status: `New drawing ${name} of ${master.name}: Base View places a first view` });
  });
}

/** The open drawing whose master is `part`, if any: its first component shows that part. */
async function drawingOf(part: number): Promise<number | null> {
  for (const { doc } of store.get().openParts) {
    if (!isDrawingDoc(doc)) continue;
    const { components } = await engine.assemblyState(doc);
    if (components.some((each) => each.path.length === 1 && each.doc === part)) return doc;
  }
  return null;
}

/**
 * Application > Drafting (Ctrl+Shift+D). A drawing is current already; from a part, its open drawing
 * is displayed, else New opens on the Drawing tab with the part chosen, instead of the
 * Sheet dialog to add a drawing inside the part (see DECISIONS, the drawing document).
 */
export function startDrafting(): void {
  const { doc } = store.get();
  if (doc === null || displayedDrawing()) return;
  void run(async () => {
    const found = await drawingOf(doc);
    if (found !== null) await displayPart(found);
    else openNewFile("drawing", doc);
  });
}

/** Application > Modeling (Ctrl+M): from a drawing, its master part is displayed, the drawing holding no model of its own. */
export function startModeling(): void {
  const shown = displayedDrawing();
  if (!shown) return;
  void run(async () => {
    const { components } = await engine.assemblyState(shown.doc);
    const master = components.find((each) => each.path.length === 1 && each.loaded);
    if (!master) return store.set({ status: "The part of this drawing is not loaded" });
    await displayPart(master.doc);
  });
}

export function openSheet(id: number): void {
  const shown = displayedDrawing();
  if (!shown) return;
  // A sketch is edited on the sheet shown: another sheet would hide it while it stays open.
  if (sketchInProgress() && shownSheet(shown.doc, shown.drawing)?.id !== id) return store.set({ status: "Finish or exit the sketch before opening another sheet" });
  // A reassociation picks on the sheet of its item: another sheet ends it.
  drawingUi.set({ sheetOf: { ...state.sheetOf, [shown.doc]: id }, selected: { kind: "sheet", id }, ...(state.command?.kind === "reassociate" ? { command: null } : {}) });
}

export function openSheetDialog(id: number | null): void {
  const shown = displayedDrawing();
  if (!shown) return;
  const sheet = id === null ? undefined : shown.drawing.sheets.find((each) => each.id === id);
  const size = sheet ? (typeof sheet.size === "string" ? sheet.size : "custom") : "A3";
  drawingUi.set({
    command: {
      kind: "sheet",
      id: sheet?.id ?? null,
      name: sheet?.name ?? "",
      size,
      width: String(sheet?.width ?? 420),
      height: String(sheet?.height ?? 297),
      orientation: sheet?.orientation ?? "landscape",
      scale: sheet ? String(Number(sheet.scale.toFixed(6))) : "1",
      projection: sheet?.projection ?? "first",
      // A sheet without `units` is in millimetres; a new one starts in the units of its drawing, as the engine adds it.
      titleBlock: "",
      units: sheet ? (sheet.units ?? "mm") : (store.get().document as Partial<PartDocumentState> | null)?.units === "in" ? "in" : "mm",
      dual: sheet?.dual ?? "none",
      error: "",
    },
  });
}

export function applySheet(dialog: SheetDialog, close: boolean): void {
  const shown = displayedDrawing();
  if (!shown) return;
  const scale = parseScale(dialog.scale);
  if (scale === null) return drawingUi.set({ command: { ...dialog, error: "The scale is a positive number or a ratio such as 1:2" } });
  const fields: SheetFields = { scale, projection: dialog.projection, units: dialog.units, dual: dialog.dual };
  if (dialog.size === "custom") fields.size = { width: Number(dialog.width), height: Number(dialog.height) };
  else Object.assign(fields, { size: dialog.size, orientation: dialog.orientation });
  if (dialog.name.trim() !== "") fields.name = dialog.name.trim();
  void run(async () => {
    try {
      let id = dialog.id;
      if (id === null) {
        id = await engine.addSheet(shown.doc, fields);
        if (dialog.titleBlock) await engine.placeTitleBlock(shown.doc, id, dialog.titleBlock);
      }
      else await engine.updateSheet(shown.doc, id, fields);
      await refresh();
      drawingUi.set({ sheetOf: { ...state.sheetOf, [shown.doc]: id }, command: close ? null : { ...dialog, id, error: "" } });
      // What the status line said belonged to the sheet left.
      if (dialog.id === null) store.set({ status: `${displayedDrawing()?.drawing.sheets.find((each) => each.id === id)?.name ?? "Sheet"} added` });
    } catch (error) {
      drawingUi.set({ command: { ...dialog, error: error instanceof Error ? error.message : String(error) } });
    }
  });
}

/** One change of the drawing, one step of undo; what the engine refuses is shown. */
export function change(action: (doc: number) => Promise<void>): void {
  void changed(action);
}

/** `change`, telling whether the engine took it (and the lists were read again) or refused it. */
export async function changed(action: (doc: number) => Promise<void>): Promise<boolean> {
  const shown = displayedDrawing();
  if (!shown) return false;
  let done = false;
  await run(async () => {
    await action(shown.doc);
    await refresh();
    done = true;
  });
  return done;
}

/** `changed` for several engine calls made as one action: one step of undo, and none left behind when a call is refused. */
export async function changedTogether(action: (doc: number) => Promise<void>): Promise<boolean> {
  const shown = displayedDrawing();
  if (!shown) return false;
  let done = false;
  await run(async () => {
    const mark = await engine.steps(shown.doc);
    try {
      await action(shown.doc);
    } catch (error) {
      await engine.revert(shown.doc, mark);
      await refresh();
      throw error;
    }
    if ((await engine.steps(shown.doc)) > mark + 1) await engine.joinSteps(shown.doc, mark);
    await refresh();
    done = true;
  });
  return done;
}

export const removeSheet = (id: number): void => change((doc) => engine.removeSheet(doc, id));
export const renameSheet = (id: number, name: string): void => change((doc) => engine.updateSheet(doc, id, { name }));
export const renameView = (id: number, name: string): void => change((doc) => engine.updateDrawingView(doc, id, { name }));
export const removeView = (id: number): void => change((doc) => engine.removeDrawingView(doc, id));
export const moveView = (id: number, origin: Vec2): void => change((doc) => engine.updateDrawingView(doc, id, { origin }));
export const moveSheet = (id: number, to: number): void => change((doc) => engine.moveSheet(doc, id, to));

/** Move/Copy View, method To Another Drawing: the view, with what is drawn in it, goes to the sheet chosen and that sheet is opened. */
export function moveViewToSheet(id: number, sheet: number, dialog?: MoveViewDialog): void {
  const shown = displayedDrawing();
  if (!shown) return;
  const view = shown.drawing.views.find((each) => each.id === id);
  if (!view) return dialog ? drawingUi.set({ command: null }) : undefined;
  if (view.sheet === sheet || !shown.drawing.sheets.some((each) => each.id === sheet)) {
    const message = "Select the destination sheet: another sheet than the one the view is on";
    return dialog ? drawingUi.set({ command: { ...dialog, error: message } }) : store.set({ status: message });
  }
  void run(async () => {
    try {
      await engine.updateDrawingView(shown.doc, id, { sheet });
      await refresh();
      drawingUi.set({ sheetOf: { ...state.sheetOf, [shown.doc]: sheet }, selected: { kind: "view", id }, ...(dialog ? { command: null } : {}) });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (dialog) drawingUi.set({ command: { ...dialog, error: message } });
      else store.set({ status: message });
    }
  });
}

export function openMoveViewDialog(view: number, copy = false): void {
  const shown = displayedDrawing();
  const sheet = shown?.drawing.views.find((each) => each.id === view)?.sheet;
  if (!shown || sheet === undefined) return;
  drawingUi.set({ command: { kind: "moveView", view, copy, sheet: copy ? sheet : (otherSheets(shown.drawing.sheets, { sheet })[0]?.id ?? null), error: "" } });
}

/**
 * Move/Copy View with Copy: a base or projected view copied as a base view, with its dimensions
 * and annotations, to the sheet chosen, which is opened with the copy selected. On its own sheet the
 * copy goes beside the view.
 */
export function copyViewToSheet(id: number, sheet: number, dialog?: MoveViewDialog): void {
  const shown = displayedDrawing();
  if (!shown) return;
  const view = shown.drawing.views.find((each) => each.id === id);
  if (!view) return dialog ? drawingUi.set({ command: null }) : undefined;
  const fail = (message: string) => (dialog ? drawingUi.set({ command: { ...dialog, error: message } }) : store.set({ status: message }));
  if (!canCopyView(view)) return fail("A section or detail view is not copied alone: copy its parent view, then add the view to the copy");
  if (!shown.drawing.sheets.some((each) => each.id === sheet)) return fail("Select the destination sheet");
  const sheetSize = shown.drawing.sheets.find((each) => each.id === sheet)!;
  const origin = copyOrigin(state.curves[curvesKey(shown.doc, id, shown.revision)], view.frame.origin, view.sheet === sheet, sheetSize);
  void run(async () => {
    try {
      const copy = await engine.copyDrawingView(shown.doc, id, { ...(sheet !== view.sheet ? { sheet } : {}), ...(origin ? { origin } : {}) });
      await refresh();
      drawingUi.set({ sheetOf: { ...state.sheetOf, [shown.doc]: sheet }, selected: { kind: "view", id: copy }, ...(dialog ? { command: null } : {}) });
    } catch (error) {
      fail(error instanceof Error ? error.message : String(error));
    }
  });
}

// --- view commands ---------------------------------------------------------------------------

/** The choice a Base View last placed, which the next one starts on. */
let lastBaseChoice: string | null = null;

const drawingComponents = () => (store.get().assembly?.components ?? []).filter((each) => each.path.length === 1);

/** The loaded parts a drawing can show: the session's, drawings left out. */
async function drawableSessionParts(): Promise<LoadedPart[]> {
  const loaded = await sessionParts();
  const states = await Promise.all(loaded.map((each) => engine.partDocumentState(each.doc, false).catch(() => null)));
  return loaded.filter((_, k) => states[k] && !(states[k] as Partial<PartDocumentState>).drawing);
}

export const chosenBase = (command: BaseViewCommand): BaseChoice | undefined => command.choices.find((each) => each.key === command.chosen);

/** Lists the choices again into the Base View command, choosing the first of the part `doc` when given, else keeping the choice made. */
export async function listBaseParts(doc?: number): Promise<void> {
  const choices = baseChoices(await drawableSessionParts(), drawingComponents());
  const command = state.command;
  if (command?.kind !== "base") return;
  const wanted = doc === undefined ? command.chosen : (choices.find((each) => each.doc === doc)?.key ?? null);
  const patterns: BaseViewCommand["flatPatterns"] = {};
  await Promise.all(
    choices.map(async (choice) => {
      const part = await engine.partDocumentState(choice.doc).catch(() => null);
      patterns[choice.doc] = flatPatterns(part?.features ?? []).map((pattern) => ({ view: pattern.view, bounds: flatPatternBounds(pattern) }));
    }),
  );
  const now = state.command;
  if (now?.kind !== "base") return;
  drawingUi.set({ command: { ...now, choices, flatPatterns: patterns, chosen: defaultBaseChoice(choices, wanted ?? lastBaseChoice) } });
}

export function startBaseView(): void {
  if (!displayedDrawing()) return;
  drawingUi.set({ command: { kind: "base", choices: [], chosen: null, orientation: "front", flatPatterns: {}, scale: "", hidden: false, smooth: false, at: null, error: "" }, selected: null });
  store.set({ status: "Base View: choose the part, the model view and the scale, then click on the sheet to place it" });
  void listBaseParts().catch(() => {});
}

/** Open in the Part block: each file is loaded into the session and the last one is chosen. */
export async function openBaseViewFiles(files: readonly { name: string; content: string }[]): Promise<void> {
  try {
    let last: number | undefined;
    for (const file of files) {
      last = await engine.loadDocument(file.content, { file: true });
      rememberLabel(last, file.name);
    }
    await listBaseParts(last);
  } catch (error) {
    updateCommand({ error: error instanceof Error ? error.message : String(error) });
  }
}

export function startProjectedView(parent: number | null = null): void {
  const shown = displayedDrawing();
  if (!shown) return;
  const selected = state.selected?.kind === "view" ? state.selected.id : null;
  const chosen = parent ?? selected;
  drawingUi.set({ command: { kind: "projected", parent: chosen, hinge: "inferred", angle: 45, editing: null, at: null, error: "" } });
  store.set({ status: chosen === null ? "Projected View: select the parent view" : "Projected View: move the cursor to a side of the parent view and click to place it" });
}

export function closeCommand(): void {
  if (state.command) drawingUi.set({ command: null });
  store.set({ status: "" });
}

export const updateCommand = (patch: Partial<ViewAlignCommand> | Partial<MoveViewDialog> | Partial<BaseViewCommand> | Partial<ProjectedViewCommand> | Partial<SectionViewCommand> | Partial<DetailViewCommand> | Partial<SheetDialog> | Partial<BordersDialog> | Partial<TitleBlockDialog> | Partial<AnnotationCommand> | Partial<DimensionEditDialog>): void => {
  if (state.command) drawingUi.set({ command: { ...state.command, ...patch } as DrawingCommand });
};

/** The scale a base view would take: its own, else the sheet's. */
export function baseScale(command: BaseViewCommand, sheet: DrawingSheet): number {
  return (command.scale === "" ? null : parseScale(command.scale)) ?? sheet.scale;
}

/** The flat pattern the Base View command would show, when its model view is one. */
export function baseFlatPattern(command: BaseViewCommand): { view: string; bounds: { min: Vec2; max: Vec2 } } | undefined {
  const doc = chosenBase(command)?.doc;
  return doc === undefined ? undefined : command.flatPatterns[doc]?.find((each) => each.view === command.orientation);
}

/** Where a base view goes for the cursor at `at`: centred on it. */
export function basePlacement(command: BaseViewCommand, sheet: DrawingSheet, at: Vec2): { origin: Vec2; scale: number; projection: DrawingProjection | null } {
  const scale = baseScale(command, sheet);
  const pattern = baseFlatPattern(command);
  if (pattern) return { origin: originForCentre(at, pattern.bounds, scale), scale, projection: null };
  const projection = previewProjection(command.orientation, chosenBase(command)?.doc ?? null);
  return { origin: projection ? originForCentre(at, projection.bounds, scale) : at, scale, projection };
}

export function placeBaseView(command: BaseViewCommand, sheet: DrawingSheet, at: Vec2): void {
  const shown = displayedDrawing();
  if (!shown) return;
  const { origin } = basePlacement(command, sheet, at);
  const scale = command.scale === "" ? undefined : parseScale(command.scale);
  if (scale === null) return updateCommand({ error: "The scale is a positive number or a ratio such as 1:2" });
  const choice = chosenBase(command);
  if (!choice) return updateCommand({ error: "Choose the part the view shows" });
  void run(async () => {
    let source = baseViewSource(choice);
    if (source === null && choice.kind === "part") {
      if (!choice.named) await engine.renamePart(choice.doc, choice.name);
      const added = await engine.addComponent(shown.doc, choice.doc, { name: choice.name, transform: { origin: [0, 0, 0], x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] } });
      source = [added.id];
    }
    lastBaseChoice = choice.kind === "part" ? `c${source![0]}` : choice.key;
    const flat = baseFlatPattern(command);
    const id = await engine.addDrawingView(shown.doc, {
      sheet: sheet.id,
      origin,
      ...(flat ? { flatPattern: flat.view } : { orientation: command.orientation }),
      source: source!,
      options: { hidden: command.hidden, smooth: command.smooth },
      ...(scale !== undefined ? { scale } : {}),
    });
    await refresh();
    // A flat pattern view has no projected view.
    if (flat) {
      drawingUi.set({ selected: { kind: "view", id } });
      return;
    }
    // Always Start Projected View Command: placing a base view chains into Projected View from it.
    drawingUi.set({ selected: { kind: "view", id } });
    startProjectedView(id);
  });
}

/** Bend Table: shown beside the flat pattern view selected, else the first of the drawing, or taken away when it is there. */
export function toggleBendTable(): void {
  const shown = displayedDrawing();
  if (!shown) return;
  const flat = shown.drawing.views.filter((view) => view.flatPattern !== undefined);
  const selected = state.selected?.kind === "view" ? state.selected.id : null;
  const view = flat.find((each) => each.id === selected) ?? flat[0];
  if (!view) return store.set({ status: "Bend Table: place a Base View of a flat pattern first (Model View to Use FLAT-PATTERN#n)" });
  void run(async () => {
    await engine.updateDrawingView(shown.doc, view.id, { bendTable: !view.bendTable });
    await refresh();
    store.set({ status: view.bendTable ? `Bend Table of ${view.name} removed` : `Bend Table of ${view.name} placed beside it` });
  });
}

/** The middle of what a view shows on the sheet, from its curves when they are known, else its origin. */
export function viewCentre(doc: number, view: DrawingView, revision: number): Vec2 {
  const curves = state.curves[curvesKey(doc, view.id, revision)];
  if (!curves) return view.frame.origin;
  return [(curves.bounds.min[0] + curves.bounds.max[0]) / 2, (curves.bounds.min[1] + curves.bounds.max[1]) / 2];
}

/** The side, distance and preview of a projected view for the cursor at `at`, the side inferred about the middle of the parent. */
export function projectedPlacement(doc: number, parent: DrawingView, sheet: DrawingSheet, revision: number, at: Vec2): { side: ViewSide; distance: number; origin: Vec2; projection: DrawingProjection | null } | null {
  const { side } = inferSide(viewCentre(doc, parent, revision), at);
  const projection = previewProjection(projectedOrientation(parent.frame, side, sheet.projection));
  const scale = parent.frame.scale;
  const centred = projection ? originForCentre(at, projection.bounds, scale) : at;
  const parentOrigin = parent.frame.origin;
  const horizontal = side === "right" || side === "left";
  const signed = horizontal ? centred[0] - parentOrigin[0] : centred[1] - parentOrigin[1];
  const distance = side === "right" || side === "above" ? signed : -signed;
  if (distance <= 0) return null;
  return { side, distance, origin: sideOrigin(parentOrigin, side, distance), projection };
}

type Placement = { side?: ViewSide; direction?: Vec2; distance: number; origin: Vec2; projection: DrawingProjection | null };

const hingeVector = (degrees: number): Vec2 => [Math.cos((degrees * Math.PI) / 180), Math.sin((degrees * Math.PI) / 180)];

/**
 * The placement of a projected view along a hinge line: `hinge` given (a direction in the parent), the
 * view goes across it on the cursor's side; otherwise the direction towards the cursor snaps to 45 degree
 * steps. Square to the parent, it is the orthographic placement.
 */
export function hingedPlacement(doc: number, parent: DrawingView, sheet: DrawingSheet, revision: number, at: Vec2, hinge: Vec2 | null, reversed = false): Placement | null {
  const centre = viewCentre(doc, parent, revision);
  const found = hinge ? acrossHinge(hinge, centre, at) : snappedDirection(centre, at);
  if (!found) return null;
  // A hinge along an axis gives the orthographic view, on the side the direction says, not the cursor.
  const square = Math.abs(found[0]) < 1e-6 || Math.abs(found[1]) < 1e-6;
  const side = square ? sideOfDirection(found) : undefined;
  const direction: Vec2 = side ? (side === "right" ? [1, 0] : side === "left" ? [-1, 0] : side === "above" ? [0, 1] : [0, -1]) : found;
  const orientation = side ? projectedOrientation(parent.frame, side, sheet.projection) : auxiliaryOrientation(parent.frame, direction, sheet.projection, reversed);
  const projection = previewProjection(orientation);
  const centred = projection ? originForCentre(at, projection.bounds, parent.frame.scale) : at;
  const parentOrigin = parent.frame.origin;
  const distance = (centred[0] - parentOrigin[0]) * direction[0] + (centred[1] - parentOrigin[1]) * direction[1];
  if (distance <= 0) return null;
  const origin: Vec2 = [parentOrigin[0] + distance * direction[0], parentOrigin[1] + distance * direction[1]];
  return side ? { side, distance, origin, projection } : { direction, distance, origin, projection };
}

type Box = { min: Vec2; max: Vec2 };

/** The box a placement covers on the sheet, when its preview is known. */
const placedBox = (placement: Placement, scale: number): Box | null =>
  placement.projection
    ? {
        min: [placement.origin[0] + scale * placement.projection.bounds.min[0], placement.origin[1] + scale * placement.projection.bounds.min[1]],
        max: [placement.origin[0] + scale * placement.projection.bounds.max[0], placement.origin[1] + scale * placement.projection.bounds.max[1]],
      }
    : null;

const overlaps = (a: Box, b: Box): boolean => a.min[0] < b.max[0] && b.min[0] < a.max[0] && a.min[1] < b.max[1] && b.min[1] < a.max[1];
const inside = (at: Vec2, box: Box): boolean => at[0] >= box.min[0] && at[0] <= box.max[0] && at[1] >= box.min[1] && at[1] <= box.max[1];

/**
 * Why a new view centred at `at`, covering `box` when known, cannot be placed there: on another view
 * of the sheet (its middle inside it), or over the title block. Null when it can.
 */
export function placementClash(doc: number, sheet: DrawingSheet, revision: number, at: Vec2, box: Box | null): string | null {
  const views = displayedDrawing()?.drawing.views.filter((view) => view.sheet === sheet.id) ?? [];
  for (const view of views) {
    const curves = state.curves[curvesKey(doc, view.id, revision)];
    if (curves && inside(at, curves.bounds)) return `This place is on ${view.name}: move the cursor to free space on the sheet`;
  }
  if ({ ...DEFAULT_BORDERS, ...sheet.borders }.titleBlock) {
    const block = titleBlockRect(sheet.width);
    const area: Box = { min: [block.x, block.y], max: [block.x + block.width, block.y + block.height] };
    if (inside(at, area) || (box && overlaps(box, area))) return "This place is on the title block: move the cursor to free space on the sheet";
  }
  return null;
}

/** The placement of the view a Projected View command places at `at`. */
export function projectedCommandPlacement(command: ProjectedViewCommand, doc: number, parent: DrawingView, sheet: DrawingSheet, revision: number, at: Vec2): Placement | null {
  return hingedPlacement(doc, parent, sheet, revision, at, command.hinge === "defined" ? hingeVector(command.angle ?? 45) : null);
}

/** What the engine is given to place a view: its side and distance, or a hinge line and its origin. */
const placementFields = (placement: Placement) =>
  placement.direction ? { hinge: [placement.direction[1], -placement.direction[0]] as Vec2, origin: placement.origin } : { side: placement.side, distance: Number(placement.distance.toFixed(3)) };

export function placeProjectedView(command: ProjectedViewCommand, sheet: DrawingSheet, at: Vec2): void {
  const shown = displayedDrawing();
  const parent = shown?.drawing.views.find((view) => view.id === command.parent);
  if (!shown || !parent || (command.editing ?? null) !== null) return;
  const placement = projectedCommandPlacement(command, shown.doc, parent, sheet, shown.revision, at);
  if (!placement) return updateCommand({ error: "Too close to the parent view or on its hinge line: move the cursor further from it" });
  const clash = placementClash(shown.doc, sheet, shown.revision, at, placedBox(placement, parent.frame.scale));
  if (clash) return updateCommand({ error: clash });
  void run(async () => {
    try {
      await engine.addDrawingView(shown.doc, { type: "projected", parent: parent.id, ...placementFields(placement) });
      await refresh();
      updateCommand({ error: "" });
    } catch (error) {
      updateCommand({ error: error instanceof Error ? error.message : String(error) });
    }
  });
}

/** A Defined hinge taken from the straight edge of the parent nearest a click, within 2 mm of the sheet. */
export function pickHinge(sheetPoint: Vec2): void {
  const shown = displayedDrawing();
  const command = state.command;
  if (!shown || command?.kind !== "projected" || command.parent === null) return;
  const curves = state.curves[curvesKey(shown.doc, command.parent, shown.revision)];
  let best: { gap: number; angle: number } | null = null;
  for (const list of Object.values(curves?.curves ?? {})) {
    for (const curve of list) {
      if (curve.type !== "line") continue;
      const [ax, ay] = curve.start;
      const dx = curve.end[0] - ax;
      const dy = curve.end[1] - ay;
      const length2 = dx * dx + dy * dy;
      if (length2 < 1e-12) continue;
      const t = Math.max(0, Math.min(1, ((sheetPoint[0] - ax) * dx + (sheetPoint[1] - ay) * dy) / length2));
      const gap = Math.hypot(sheetPoint[0] - ax - t * dx, sheetPoint[1] - ay - t * dy);
      if (gap < 2 && (!best || gap < best.gap)) best = { gap, angle: (Math.atan2(dy, dx) * 180) / Math.PI };
    }
  }
  if (!best) return updateCommand({ error: "No straight edge there: click a line of the parent view to take its direction" });
  updateCommand({ hinge: "defined", angle: Number((((best.angle % 180) + 180) % 180).toFixed(6)), error: "" });
  store.set({ status: "Projected View: hinge line taken from the edge; move the cursor across it and click to place the view" });
}

/** Projected View reopened on an auxiliary view: its hinge line, changed by an angle or an edge, applied by OK. */
export function editProjectedView(id: number): void {
  const view = displayedDrawing()?.drawing.views.find((each) => each.id === id);
  if (view?.type !== "projected" || !view.direction || view.parent === undefined) return;
  const angle = (Math.atan2(-view.direction[0], view.direction[1]) * 180) / Math.PI;
  drawingUi.set({ command: { kind: "projected", parent: view.parent, hinge: "defined", angle: Number((((angle % 180) + 180) % 180).toFixed(6)), editing: id, at: null, error: "" } });
  store.set({ status: "Projected View: type the angle of the hinge line or click an edge of the parent, then OK" });
}

export function applyProjectedEdit(command: ProjectedViewCommand): void {
  const shown = displayedDrawing();
  const editing = command.editing ?? null;
  if (!shown || editing === null) return;
  void run(async () => {
    try {
      await engine.updateDrawingView(shown.doc, editing, { hinge: hingeVector(command.angle ?? 45) });
      await refresh();
      closeCommand();
    } catch (error) {
      updateCommand({ error: error instanceof Error ? error.message : String(error) });
    }
  });
}

// --- section and detail views ----------------------------------------------------------------

/** Whether a view can be cut or enlarged: a detail view is neither (the engine refuses it too). */
const canParent = (view: DrawingView | undefined): view is DrawingView => view !== undefined && view.type !== "detail";

export function startSectionView(parent: number | null = null, method: SectionViewCommand["method"] = "simple"): void {
  const shown = displayedDrawing();
  if (!shown) return;
  const selected = state.selected?.kind === "view" ? state.selected.id : null;
  const chosen = parent ?? selected;
  const valid = canParent(shown.drawing.views.find((view) => view.id === chosen)) ? chosen : null;
  drawingUi.set({ command: { kind: "section", parent: valid, method, half: "high", editing: null, points: [], reversed: false, at: null, error: "" } });
  store.set({ status: valid === null ? "Section View: select the parent view" : "Section View: pick the cut point on the parent view" });
}

export function setSectionParent(parent: number): void {
  const shown = displayedDrawing();
  const command = state.command;
  if (!shown || command?.kind !== "section") return;
  if (!canParent(shown.drawing.views.find((view) => view.id === parent))) return updateCommand({ error: "A detail view is not cut: pick a base, projected or section view" });
  drawingUi.set({ command: { ...command, parent, points: [], error: "" } });
  store.set({ status: "Section View: pick the cut point on the parent view" });
}

/** The points a method change keeps: the cut points of Simple, Stepped and Half mean the same, those of Revolved do not. */
export function pointsForMethod(command: SectionViewCommand, method: SectionViewCommand["method"]): Vec2[] {
  if ((method === "revolved") !== (command.method === "revolved")) return [];
  return method === "stepped" || method === "revolved" || method === "pointToPoint" ? command.points : command.points.slice(0, 1);
}

/** How many cut points a method takes before the view can be placed; Stepped and Point to Point take more as given. */
export const pointsNeeded = (method: SectionViewCommand["method"]): number => (method === "revolved" || method === "pointToPoint" ? 2 : 1);

/** Whether a click on the parent adds a point rather than placing the view. */
export const takesPoint = (command: SectionViewCommand): boolean =>
  command.method === "stepped" || command.method === "pointToPoint" || command.points.length < pointsNeeded(command.method) || (command.method === "half" && command.points.length < 2);

const POINT_CHORD_MESSAGE = "The first and last points are the same: a point to point section unfolds along the line from its first point to its last";

/** Whether a Point to Point line has a chord to unfold along. */
const hasChord = (command: Pick<SectionViewCommand, "method" | "points">): boolean => {
  const hinge = pointHinge(command);
  return hinge === null || Math.hypot(hinge[0], hinge[1]) > 1e-9;
};

/** The hinge line of a Point to Point section: from its first point to its last, so that its legs unfold along it. */
export function pointHinge(command: Pick<SectionViewCommand, "method" | "points">): Vec2 | null {
  if (command.method !== "pointToPoint" || command.points.length < 2) return null;
  const first = command.points[0]!;
  const last = command.points[command.points.length - 1]!;
  return [last[0] - first[0], last[1] - first[1]];
}

/** Where the section view of a command goes for the cursor at `at`. */
export function sectionPlacement(command: SectionViewCommand, doc: number, parent: DrawingView, sheet: DrawingSheet, revision: number, at: Vec2): Placement | null {
  const hinge = pointHinge(command);
  return hinge ? hingedPlacement(doc, parent, sheet, revision, at, hinge, command.reversed) : projectedPlacement(doc, parent, sheet, revision, at);
}

/** The line sent to the engine. */
export function sectionLineOf(command: SectionViewCommand): SectionLine {
  if (command.method === "half") return { method: "half", points: command.points, half: command.half };
  if (command.method === "revolved") return { method: "revolved", points: command.points };
  if (command.method === "pointToPoint") return { method: "pointToPoint", points: command.points };
  return { points: command.points };
}

/** Section View reopened on a section view: its method, points and direction, applied to it by OK. */
export function editSectionView(id: number): void {
  const view = displayedDrawing()?.drawing.views.find((each) => each.id === id);
  if (view?.type !== "section" || !view.line || view.parent === undefined) return;
  const method = view.line.method ?? (view.line.points.length > 1 ? "stepped" : "simple");
  drawingUi.set({
    command: { kind: "section", parent: view.parent, method, half: view.line.half ?? "high", editing: id, stored: true, points: view.line.points, reversed: view.reversed ?? false, at: null, error: "", segment: "move", original: { line: view.line, reversed: view.reversed ?? false } },
  });
  store.set({ status: lineHandles({ method, editing: id }) ? "Section View: drag a segment or the arrows of the line, or pick the cut points again, then OK" : "Section View: pick the cut points again on the parent, or change the method, then OK" });
}

/** A simple or stepped section edited shows handles on its line: each cut segment and the arrows. */
export const lineHandles = (command: Pick<SectionViewCommand, "method" | "editing">): boolean => command.editing !== null && (command.method === "simple" || command.method === "stepped");

/** The line of the section edited sent at once, the dialog left open: the section view follows each handle let go. */
export function commitSectionLine(command: SectionViewCommand): void {
  const shown = displayedDrawing();
  if (!shown || command.editing === null || command.points.length === 0) return;
  const editing = command.editing;
  void run(async () => {
    try {
      await engine.updateDrawingView(shown.doc, editing, { line: sectionLineOf(command), reversed: command.reversed });
      await refresh();
      updateCommand({ applied: true, error: "" });
    } catch (error) {
      updateCommand({ error: error instanceof Error ? error.message : String(error) });
    }
  });
}

/** A cut segment of the line edited dragged to a point of the sheet, shown until it is let go. */
export function moveSectionPoint(index: number, sheetPoint: Vec2): void {
  const shown = displayedDrawing();
  const command = state.command;
  if (!shown || command?.kind !== "section" || command.parent === null) return;
  const parent = shown.drawing.views.find((view) => view.id === command.parent);
  if (!parent || index >= command.points.length) return;
  const point = toView(parent.frame, sheetPoint);
  drawingUi.set({ command: { ...command, points: command.points.map((each, at) => (at === index ? point : each)), stored: true, error: "" } });
}

/** Delete Segment: the cut segment clicked taken away, the view updated; the last one stays. */
export function removeSectionSegment(index: number): void {
  const command = state.command;
  if (command?.kind !== "section" || !lineHandles(command)) return;
  if (command.points.length < 2) return updateCommand({ error: "A section line keeps at least one segment" });
  const points = segmentRemoved(command.points, index);
  const next: SectionViewCommand = { ...command, points, method: steppedMethod(points), stored: true, error: "" };
  drawingUi.set({ command: next });
  commitSectionLine(next);
}

/** The arrows dragged across the line turn the cut direction over, the view updated. */
export function setSectionArrows(reversed: boolean): void {
  const command = state.command;
  if (command?.kind !== "section" || command.reversed === reversed) return;
  const next: SectionViewCommand = { ...command, reversed, error: "" };
  drawingUi.set({ command: next });
  if (lineHandles(next)) commitSectionLine(next);
}

/** Cancel of the dialog opened on a section view: what its handles applied is put back. */
export function cancelSectionEdit(command: SectionViewCommand): void {
  const shown = displayedDrawing();
  const original = command.original;
  if (!shown || command.editing === null || !command.applied || !original) return closeCommand();
  const editing = command.editing;
  void run(async () => {
    try {
      await engine.updateDrawingView(shown.doc, editing, { line: original.line, reversed: original.reversed });
      await refresh();
    } finally {
      closeCommand();
    }
  });
}

export function applySectionEdit(command: SectionViewCommand): void {
  const shown = displayedDrawing();
  if (!shown || command.editing === null) return;
  if (command.points.length < pointsNeeded(command.method)) return updateCommand({ error: command.method === "revolved" ? "Pick the rotation point, then a point of the second leg" : "Pick the cut point on the parent view" });
  if (!hasChord(command)) return updateCommand({ error: POINT_CHORD_MESSAGE });
  const editing = command.editing;
  const view = shown.drawing.views.find((each) => each.id === editing);
  // Point to Point unfolds along its chord; Half and Revolved stand square to their parent, so an
  // inclined view is given the hinge of the axis it mostly lies along, which the engine turns into a side.
  const hinge =
    command.method === "pointToPoint"
      ? pointHinge(command)
      : (command.method === "half" || command.method === "revolved") && view?.direction
        ? ((side) => (side === "right" || side === "left" ? [0, 1] : [1, 0]))(sideOfDirection(view.direction))
        : null;
  void run(async () => {
    try {
      await engine.updateDrawingView(shown.doc, editing, { line: sectionLineOf(command), reversed: command.reversed, ...(hinge ? { hinge: hinge as Vec2 } : {}) });
      await refresh();
      closeCommand();
    } catch (error) {
      updateCommand({ error: error instanceof Error ? error.message : String(error) });
    }
  });
}

/** A cut point on the parent, in sheet millimetres: Simple and Half take one, Revolved two, Stepped one per cut segment. */
export function addSectionPoint(sheetPoint: Vec2): void {
  const shown = displayedDrawing();
  const command = state.command;
  if (!shown || command?.kind !== "section" || command.parent === null) return;
  const parent = shown.drawing.views.find((view) => view.id === command.parent);
  if (!parent) return;
  const point = toView(parent.frame, sheetPoint);
  if (command.segment === "add" && lineHandles(command)) {
    const points = [...command.points, point];
    const next: SectionViewCommand = { ...command, points, method: steppedMethod(points), stored: true, error: "" };
    drawingUi.set({ command: next });
    commitSectionLine(next);
    store.set({ status: "Section View: segment added; pick another, or OK" });
    return;
  }
  if (command.segment === "remove" && lineHandles(command)) return updateCommand({ error: "Delete Segment: click the handle of the segment to delete" });
  // Half takes its cut point, then a bend point (optional: at the cut point when the view is placed first).
  const most = command.method === "half" ? 2 : pointsNeeded(command.method);
  const restart = command.stored === true || (command.method !== "stepped" && command.method !== "pointToPoint" && command.points.length >= most);
  const points = restart ? [point] : [...command.points, point];
  drawingUi.set({ command: { ...command, points, stored: false, error: "" } });
  const next =
    command.method === "stepped" || (command.method === "pointToPoint" && points.length >= 2)
      ? "pick another cut point, or click away from the parent to place the view"
      : points.length < pointsNeeded(command.method)
        ? "pick a point of the second leg on the parent"
        : command.method === "half" && points.length === 1
          ? "pick the bend point on the parent, or click beside the parent to place the view"
          : command.editing !== null
          ? "OK applies the line to the view"
          : "move the cursor to a side of the parent and click to place the view";
  store.set({ status: `Section View: ${next}` });
}

export function placeSectionView(command: SectionViewCommand, sheet: DrawingSheet, at: Vec2): void {
  const shown = displayedDrawing();
  const parent = shown?.drawing.views.find((view) => view.id === command.parent);
  if (!shown || !parent || command.points.length < pointsNeeded(command.method) || command.editing !== null) return;
  if (!hasChord(command)) return updateCommand({ error: POINT_CHORD_MESSAGE });
  const placement = sectionPlacement(command, shown.doc, parent, sheet, shown.revision, at);
  if (!placement) return updateCommand({ error: "Too close to the parent view: move the cursor further to a side" });
  const clash = placementClash(shown.doc, sheet, shown.revision, at, placedBox(placement, parent.frame.scale));
  if (clash) return updateCommand({ error: clash });
  void run(async () => {
    try {
      const id = await engine.addDrawingView(shown.doc, {
        type: "section",
        parent: parent.id,
        ...placementFields(placement),
        line: sectionLineOf(command),
        reversed: command.reversed,
      });
      await refresh();
      const made = displayedDrawing()?.drawing.views.find((view) => view.id === id);
      updateCommand({ points: [], error: "" });
      store.set({ status: `Section View: ${made ? `SECTION ${made.label}-${made.label} placed` : "placed"}; pick the cut point of the next one, or Close` });
    } catch (error) {
      updateCommand({ error: error instanceof Error ? error.message : String(error) });
    }
  });
}

export function startDetailView(parent: number | null = null): void {
  const shown = displayedDrawing();
  if (!shown) return;
  const valid = parent !== null && canParent(shown.drawing.views.find((view) => view.id === parent)) ? parent : null;
  drawingUi.set({ command: { kind: "detail", parent: valid, type: "circular", center: null, radius: null, size: null, editing: null, scale: "", at: null, error: "" } });
  store.set({ status: "Detail View: pick the centre of the boundary on a view" });
}

/** Detail View reopened on a detail view: its type and scale; its boundary is picked again on its parent, then OK. */
export function editDetailView(id: number): void {
  const view = displayedDrawing()?.drawing.views.find((each) => each.id === id);
  if (view?.type !== "detail" || view.parent === undefined) return;
  drawingUi.set({
    command: { kind: "detail", parent: view.parent, type: view.boundary === "rectangular" ? "centerCorner" : "circular", center: null, radius: null, size: null, editing: id, scale: view.scale ? scaleText(view.scale) : "", at: null, error: "" },
  });
  store.set({ status: "Detail View: pick the boundary again on the parent, or change the scale, then OK" });
}

const scaleText = (scale: number): string => (scale >= 1 ? `${Number(scale.toFixed(4))}:1` : `1:${Number((1 / scale).toFixed(4))}`);

/** The boundary and scale of a detail command, in millimetres of its parent at full scale; the message when not ready. */
function detailFields(command: DetailViewCommand, parent: DrawingView): { fields: DrawingViewChanges } | { error: string } {
  const scale = command.scale === "" ? undefined : parseScale(command.scale);
  if (scale === null) return { error: "The scale is a positive number or a ratio such as 2:1" };
  const fields: DrawingViewChanges = scale !== undefined ? { scale } : {};
  const ready = command.center !== null && (command.type === "circular" ? command.radius !== null : command.size !== null);
  if (!ready || !command.center) return command.editing !== null && command.center === null ? { fields } : { error: "Pick the boundary on the parent view" };
  fields.center = toView(parent.frame, command.center);
  if (command.type === "circular") Object.assign(fields, { boundary: "circular", radius: Number(((command.radius ?? 0) / parent.frame.scale).toFixed(4)) });
  else Object.assign(fields, { boundary: "rectangular", size: (command.size ?? [0, 0]).map((value) => Number((value / parent.frame.scale).toFixed(4))) as Vec2 });
  return { fields };
}

/** The second click of a detail boundary: a point of the circle, or the corner of the rectangle. */
export function setDetailExtent(command: DetailViewCommand, at: Vec2): void {
  if (!command.center) return;
  const dx = at[0] - command.center[0];
  const dy = at[1] - command.center[1];
  if (command.type === "circular") {
    const radius = Math.hypot(dx, dy);
    if (radius < 0.5) return;
    updateCommand({ radius, error: "" });
  } else {
    const size: Vec2 = command.type === "corners" ? [Math.abs(dx), Math.abs(dy)] : [2 * Math.abs(dx), 2 * Math.abs(dy)];
    if (size[0] < 0.5 || size[1] < 0.5) return updateCommand({ error: "The rectangle has a width and a height: pick a corner off its sides" });
    const center: Vec2 = command.type === "corners" ? [(at[0] + command.center[0]) / 2, (at[1] + command.center[1]) / 2] : command.center;
    updateCommand({ center, size, error: "" });
  }
  store.set({ status: command.editing !== null ? "Detail View: OK applies the boundary" : "Detail View: click where the view goes" });
}

export function applyDetailEdit(command: DetailViewCommand): void {
  const shown = displayedDrawing();
  const parent = shown?.drawing.views.find((view) => view.id === command.parent);
  if (!shown || !parent || command.editing === null) return;
  const made = detailFields(command, parent);
  if ("error" in made) return updateCommand({ error: made.error });
  const editing = command.editing;
  void run(async () => {
    try {
      await engine.updateDrawingView(shown.doc, editing, made.fields);
      await refresh();
      closeCommand();
    } catch (error) {
      updateCommand({ error: error instanceof Error ? error.message : String(error) });
    }
  });
}

/** The scale a detail view takes: the one chosen, else one ISO step above its parent's. */
export function detailScale(command: DetailViewCommand, parent: DrawingView): number {
  return (command.scale === "" ? null : parseScale(command.scale)) ?? enlargedScale(parent.frame.scale);
}

export function placeDetailView(command: DetailViewCommand, sheet: DrawingSheet, at: Vec2): void {
  const shown = displayedDrawing();
  const parent = shown?.drawing.views.find((view) => view.id === command.parent);
  if (!shown || !parent || command.editing !== null) return;
  const made = detailFields(command, parent);
  if ("error" in made) return updateCommand({ error: made.error });
  const { center, radius, size, scale } = made.fields;
  if (!center) return;
  const grown = (typeof scale === "number" ? scale : enlargedScale(parent.frame.scale)) / parent.frame.scale;
  const half: Vec2 = size ? [(size[0] * parent.frame.scale * grown) / 2, (size[1] * parent.frame.scale * grown) / 2] : [(radius ?? 0) * parent.frame.scale * grown, (radius ?? 0) * parent.frame.scale * grown];
  const clash = placementClash(shown.doc, sheet, shown.revision, at, { min: [at[0] - half[0], at[1] - half[1]], max: [at[0] + half[0], at[1] + half[1]] });
  if (clash) return updateCommand({ error: clash });
  void run(async () => {
    try {
      const origin: Vec2 = [Number(at[0].toFixed(3)), Number(at[1].toFixed(3))];
      const scaled = scale !== undefined && scale !== null ? { scale } : {};
      await engine.addDrawingView(
        shown.doc,
        size ? { type: "detail", parent: parent.id, boundary: "rectangular", center, size, origin, ...scaled } : { type: "detail", parent: parent.id, center, radius: radius ?? 0, origin, ...scaled },
      );
      await refresh();
      updateCommand({ parent: null, center: null, radius: null, size: null, error: "" });
      store.set({ status: "Detail View: placed; pick the centre of the next one, or Close" });
    } catch (error) {
      updateCommand({ error: error instanceof Error ? error.message : String(error) });
    }
  });
}

// --- dimensions ------------------------------------------------------------------------------

export const dimensionsKey = (doc: number, sheet: number, revision: number): string => `${doc}:${sheet}:${revision}`;

/** Asks the engine for the dimensions of a sheet, measured again, once per revision of the drawing: a change of the master part is one. */
export function fetchDimensions(doc: number, sheet: number, revision: number): void {
  const key = dimensionsKey(doc, sheet, revision);
  if (state.dimensions[key] || fetching.has(`d${key}`)) return;
  fetching.add(`d${key}`);
  engine.listDrawingDimensions(doc, sheet).then(
    (list) => {
      fetching.delete(`d${key}`);
      const stale = `${doc}:${sheet}:`;
      const kept = Object.fromEntries(Object.entries(state.dimensions).filter(([name]) => !name.startsWith(stale)));
      drawingUi.set({ dimensions: { ...kept, [key]: list } });
    },
    (error: unknown) => {
      fetching.delete(`d${key}`);
      store.set({ status: `The dimensions could not be laid out: ${error instanceof Error ? error.message : String(error)}` });
    },
  );
}

const DIMENSION_PROMPT = "select the first object, an optional second, then click to place the text";
const SET_PROMPTS: Record<SetMethod, string> = {
  none: DIMENSION_PROMPT,
  chain: "select the points or edges of the chain in order, then click to place the dimension line",
  baseline: "select the base point or edge, then each point or edge measured from it, then click to place the first dimension line",
  ordinate: "select the origin, then each point, then click to place the margin of the values",
};
const OWN_PROMPTS: Partial<Record<DimensionCommandName, string>> = {
  chamfer: "select the line of a 45° chamfer, an optional reference line, then click to place the text",
  thickness: "select the first curve where it is measured from, then the second curve, then click to place the text",
  arcLength: "select an arc, then click to place the text",
};
const promptOf = (command: Pick<DimensionCommand, "name" | "set">): string => `${COMMAND_METHODS[command.name].title}: ${OWN_PROMPTS[command.name] ?? SET_PROMPTS[command.set]}`;

export function startDimension(name: DimensionCommandName): void {
  if (!displayedDrawing()) return;
  const method = COMMAND_METHODS[name].methods[0] ?? "inferred";
  const set: SetMethod = name === "ordinate" ? "ordinate" : "none";
  drawingUi.set({ command: { kind: "dimension", name, method, set, picks: [], references: [], checked: [], at: null, preview: null, style: null, error: "" }, selected: null, editingText: null });
  store.set({ status: promptOf({ name, set }) });
}

/** Linear's Dimension Set: Chain or Baseline measure horizontally or vertically only. */
export function setDimensionSet(set: SetMethod): void {
  const command = dimensionCommand();
  if (!command || command.name !== "linear") return;
  const method = set !== "none" && !SET_LINEAR_METHODS.includes(command.method) ? "horizontal" : command.method;
  const picks = set === "none" ? command.picks.slice(0, 2) : command.picks;
  drawingUi.set({ command: { ...command, set, method, picks, references: command.references.slice(0, picks.length), checked: command.checked.slice(0, picks.length), preview: null, error: "" } });
  store.set({ status: promptOf({ name: command.name, set }) });
  requestInfer();
}

const dimensionCommand = (): DimensionCommand | null => (state.command?.kind === "dimension" ? state.command : null);

/** Esc in a dimension command forgets the objects picked first, then closes it. */
export function resetDimensionPicks(): boolean {
  const command = dimensionCommand();
  if (!command || command.picks.length === 0) return false;
  drawingUi.set({ command: { ...command, picks: [], references: [], checked: [], preview: null, error: "" } });
  return true;
}

export function setDimensionMethod(method: MeasurementMethod): void {
  const command = dimensionCommand();
  if (!command) return;
  drawingUi.set({ command: { ...command, method, preview: null, error: "" } });
  requestInfer();
}

function request(command: DimensionCommand, at: Vec2) {
  const round = (point: Vec2): Vec2 => [Number(point[0].toFixed(3)), Number(point[1].toFixed(3))];
  const asked = { view: command.picks[0]?.view ?? 0, references: command.references, position: round(at), type: METHOD_TYPES[command.method] };
  if (command.name === "thickness" && command.pickedAt) return { ...asked, at: round(command.pickedAt) };
  return command.set === "none" ? asked : { ...asked, set: command.set };
}

let inferring = false;
let inferAgain = false;

/** The preview of the dimension for the cursor, one request in flight: moves made meanwhile are answered by one more request for the last of them. */
export function requestInfer(): void {
  const shown = displayedDrawing();
  const command = dimensionCommand();
  if (!shown || !command || command.picks.length === 0 || !command.at) return;
  if (inferring) {
    inferAgain = true;
    return;
  }
  inferring = true;
  const asked = command.references;
  const method = command.method;
  engine.inferDrawingDimension(shown.doc, request(command, command.at)).then(
    (laid) => settleInfer(asked, method, laid),
    (error: unknown) => settleInfer(asked, method, null, error instanceof Error ? error.message : String(error)),
  );
}

function settleInfer(asked: DimensionReference[], method: MeasurementMethod, laid: (LaidDimension & { style: DimensionStyle }) | null, error = ""): void {
  inferring = false;
  const command = dimensionCommand();
  if (command && command.references === asked && command.method === method) {
    const fixed = laid ? checkedEnds(command, laid) : null;
    if (fixed) {
      drawingUi.set({ command: fixed });
      inferAgain = true;
    } else {
      // One object that cannot be dimensioned alone, as a point, or the first point of a set, waits for the next without a complaint.
      const quiet = command.picks.length === 1 && !laid;
      drawingUi.set({ command: { ...(dimensionCommand() ?? command), preview: laid, style: laid?.style ?? command.style, error: quiet ? "" : error } });
    }
  }
  if (inferAgain) {
    inferAgain = false;
    requestInfer();
  }
}

/** The command with each end reference turned to the other end of its edge when the engine measured that one (see `measuredAtMarker`); null when none is turned. */
function checkedEnds(command: DimensionCommand, laid: LaidDimension & { style: DimensionStyle }): DimensionCommand | null {
  // A set: every member's extension lines, since each new point is measured by a later member than the first.
  const lines = { extensionLines: allExtensionLines(laid) };
  if (lines.extensionLines.length === 0 || command.checked.every(Boolean)) return null;
  let changed = false;
  const references = command.references.map((reference, index) => {
    const pick = command.picks[index];
    if (!pick || command.checked[index] || !pick.snap || pick.snap.kind !== "end" || (reference.point !== "start" && reference.point !== "end")) return reference;
    const other = pick.snap.point === "start" ? pick.curve.end : pick.curve.start;
    if (measuredAtMarker(lines, pick.snap.at, laid.style.extensionGap) || !measuredAtMarker(lines, other, laid.style.extensionGap)) return reference;
    changed = true;
    return { ...reference, point: otherEnd(reference.point) };
  });
  if (!changed) {
    drawingUi.set({ command: { ...command, checked: command.references.map(() => true) } });
    return null;
  }
  return { ...command, references, checked: references.map(() => true), preview: null };
}

export function dimensionMove(at: Vec2): void {
  const command = dimensionCommand();
  if (!command) return;
  drawingUi.set({ command: { ...command, at } });
  requestInfer();
}

/** A click in a dimension command: on an object while fewer than two are picked, it picks it; elsewhere it places the dimension. */
export function dimensionClick(picked: CurvePick | null, at: Vec2): void {
  const shown = displayedDrawing();
  const command = dimensionCommand();
  if (!shown || !command) return;
  const { least, most } = picksOf(command.name, command.set);
  if (picked && command.picks.length < most) {
    const pick = command.set === "none" ? picked : setPointOf(picked);
    if (command.picks.length >= 1 && command.picks[0]?.view !== pick.view) return drawingUi.set({ command: { ...command, error: "Every object must be in the view of the first" } });
    if (command.set !== "none" && !pick.snap) return drawingUi.set({ command: { ...command, error: "A set takes points: pick an end, a centre, a line or a circle" } });
    const reference = referenceOf(pick);
    if (command.set !== "none" && alreadyPicked(command.references, reference)) return drawingUi.set({ command: { ...command, error: "This point is already in the set" } });
    const picks = [...command.picks, pick];
    const references = [...command.references, reference];
    const pickedAt = picks.length === 1 ? at : command.pickedAt;
    drawingUi.set({ command: { ...command, picks, references, checked: [...command.checked, false], at, ...(pickedAt ? { pickedAt } : {}), preview: null, error: "" } });
    const next = nextPickPrompt(command.name, command.set, picks.length);
    store.set({ status: `${COMMAND_METHODS[command.name].title}: ${next}` });
    requestInfer();
    return;
  }
  if (command.picks.length < least) return drawingUi.set({ command: { ...command, error: command.picks.length === 0 ? "Nothing under the cursor to dimension: click on a curve, an end or a centre of a view" : "Select another point before placing the set" } });
  const asked = request(command, at);
  void run(async () => {
    try {
      await engine.addDrawingDimension(shown.doc, asked);
      await refresh();
      const now = dimensionCommand();
      if (now) drawingUi.set({ command: { ...now, picks: [], references: [], checked: [], preview: null, error: "" } });
      store.set({ status: promptOf(command) });
    } catch (error) {
      const now = dimensionCommand();
      if (now) drawingUi.set({ command: { ...now, error: error instanceof Error ? error.message : String(error) } });
    }
  });
}

/** Enter in a set command: places the set where the cursor is, whatever lies under it. */
export function placeDimensionHere(): void {
  const command = dimensionCommand();
  if (command?.at) dimensionClick(null, command.at);
}

const toMicrons = (at: Vec2): Vec2 => [Number(at[0].toFixed(3)), Number(at[1].toFixed(3))];

/** `member`: the member of a set whose text was dragged; the set moves by as much. */
export const moveDimension = (id: number, position: Vec2, member?: number): Promise<boolean> =>
  changed((doc) => engine.updateDrawingDimension(doc, id, { position: toMicrons(position), ...(member !== undefined ? { member } : {}) }));

/** What a drag lays out, as the move ending it would, stored nowhere and making no step of undo. */
export async function layDragged(asked: DragAsk): Promise<DragLayout> {
  const base = { kind: asked.kind, id: asked.id, asked: asked.delta };
  if (asked.kind === "dimension") {
    const laid = await engine.previewMoveDrawingDimension(asked.doc, asked.id, toMicrons(asked.to), asked.member);
    return { ...base, dimensions: laid.dimensions, annotations: laid.annotations };
  }
  return { ...base, dimensions: [], annotations: [await engine.previewMoveDrawingAnnotation(asked.doc, asked.id, toMicrons(asked.to))] };
}
/** An empty text writes the value again. In a set, the text of one member. */
export const setDimensionText = (id: number, text: string, member?: number): void =>
  change((doc) => engine.updateDrawingDimension(doc, id, { text: text.trim() === "" ? null : text, ...(member !== undefined ? { member } : {}) } satisfies DimensionChanges));
/** A chain set and a baseline set convert to one another. */
export const convertDimensionSet = (id: number, set: "chain" | "baseline"): void => change((doc) => engine.updateDrawingDimension(doc, id, { set }));
export const removeDimension = (id: number): void => change((doc) => engine.removeDrawingDimension(doc, id));

const NONE_LATE: DrawingOutOfDate = { views: [], sheets: [] };

/** The views and sheets out of date at a revision; none until the engine has said. */
export const outOfDateOf = (doc: number, revision: number): DrawingOutOfDate => state.outOfDate[`${doc}:${revision}`] ?? NONE_LATE;

/** Asks the engine which views are out of date, once per revision of the drawing and of the parts it shows. */
export function fetchOutOfDate(doc: number, revision: number): void {
  const key = `${doc}:${revision}`;
  if (state.outOfDate[key] || fetching.has(`o${key}`)) return;
  fetching.add(`o${key}`);
  engine.drawingOutOfDate(doc).then(
    (late) => {
      fetching.delete(`o${key}`);
      const kept = Object.fromEntries(Object.entries(state.outOfDate).filter(([name]) => !name.startsWith(`${doc}:`)));
      drawingUi.set({ outOfDate: { ...kept, [key]: late } });
    },
    (error: unknown) => {
      fetching.delete(`o${key}`);
      store.set({ status: `Whether the views are out of date could not be told: ${error instanceof Error ? error.message : String(error)}` });
    },
  );
}

/** Update Views: those given, else every view out of date. Says so when there is nothing to update. */
export function updateViews(views?: number[]): void {
  const shown = displayedDrawing();
  if (!shown) return;
  if (views?.length === 0) return void store.set({ status: "No view to update: the sheet holds no view" });
  void run(async () => {
    const updated = await engine.updateDrawingViews(shown.doc, views);
    await refresh();
    store.set({ status: updated.length === 0 ? "No view to update: the views are up to date" : `${updated.length} view${updated.length === 1 ? "" : "s"} updated` });
  });
}

/** Update Views of the ribbon: the view selected when it is out of date, else every view out of date. */
export function updateSelectedOrAll(): void {
  const shown = displayedDrawing();
  if (!shown) return;
  const late = outOfDateOf(shown.doc, shown.revision);
  const chosen = state.selected?.kind === "view" ? state.selected.id : null;
  updateViews(chosen !== null && late.views.includes(chosen) ? [chosen] : undefined);
}

/** Asks the engine for the frame and title block of a sheet, once per revision of the drawing. */
export function fetchFrame(doc: number, sheet: number, revision: number): void {
  const key = dimensionsKey(doc, sheet, revision);
  if (state.frames[key] || fetching.has(`f${key}`)) return;
  fetching.add(`f${key}`);
  engine.sheetFrame(doc, sheet).then(
    (frame) => {
      fetching.delete(`f${key}`);
      const stale = `${doc}:${sheet}:`;
      const kept = Object.fromEntries(Object.entries(state.frames).filter(([name]) => !name.startsWith(stale)));
      drawingUi.set({ frames: { ...kept, [key]: frame } });
    },
    (error: unknown) => {
      fetching.delete(`f${key}`);
      store.set({ status: `The frame of the sheet could not be drawn: ${error instanceof Error ? error.message : String(error)}` });
    },
  );
}

export const DEFAULT_BORDERS: SheetBorders = { zones: true, zoneSize: 50, centringMarks: true, trimmingMarks: false, sizeInBorder: true, titleBlock: true };

export function openBordersDialog(id?: number): void {
  const shown = displayedDrawing();
  if (!shown) return;
  const sheet = id === undefined ? shownSheet(shown.doc, shown.drawing) : shown.drawing.sheets.find((each) => each.id === id);
  if (!sheet) return;
  const settings = { ...DEFAULT_BORDERS, ...sheet.borders };
  drawingUi.set({ command: { kind: "borders", sheet: sheet.id, settings, zoneSize: String(settings.zoneSize), error: "" } });
}

export function applyBorders(dialog: BordersDialog, close: boolean): void {
  const shown = displayedDrawing();
  if (!shown) return;
  const zoneSize = Number(dialog.zoneSize);
  if (!(zoneSize >= 10 && zoneSize <= 500)) return drawingUi.set({ command: { ...dialog, error: "The size of a zone is from 10 to 500 mm" } });
  void run(async () => {
    try {
      await engine.updateSheet(shown.doc, dialog.sheet, { borders: { ...dialog.settings, zoneSize } });
      await refresh();
      drawingUi.set({ command: close ? null : { ...dialog, error: "" } });
    } catch (error) {
      drawingUi.set({ command: { ...dialog, error: error instanceof Error ? error.message : String(error) } });
    }
  });
}

export function openTitleBlockDialog(): void {
  const shown = displayedDrawing();
  if (!shown) return;
  const sheet = shownSheet(shown.doc, shown.drawing);
  void run(async () => {
    try {
      const block = await engine.titleBlock(shown.doc, sheet?.id);
      const values = Object.fromEntries(block.fields.filter((field) => field.editable).map((field) => [field.key, field.value]));
      drawingUi.set({ command: { kind: "titleBlock", fields: block.fields, values, error: "" } });
    } catch (error) {
      store.set({ status: `The title block could not be read: ${error instanceof Error ? error.message : String(error)}` });
    }
  });
}

export function applyTitleBlock(dialog: TitleBlockDialog, close: boolean): void {
  const shown = displayedDrawing();
  if (!shown) return;
  const changes = titleBlockChanges(dialog.fields, dialog.values);
  void run(async () => {
    try {
      if (Object.keys(changes).length > 0) await engine.updateTitleBlock(shown.doc, changes);
      await refresh();
      if (close) return drawingUi.set({ command: null });
      const block = await engine.titleBlock(shown.doc, shownSheet(shown.doc, shown.drawing)?.id);
      const values = Object.fromEntries(block.fields.filter((field) => field.editable).map((field) => [field.key, field.value]));
      drawingUi.set({ command: { kind: "titleBlock", fields: block.fields, values, error: "" } });
    } catch (error) {
      drawingUi.set({ command: { ...dialog, error: error instanceof Error ? error.message : String(error) } });
    }
  });
}
