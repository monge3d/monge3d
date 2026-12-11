// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { engine, refresh, run } from "../../app/controller";
import { store } from "../../app/store";
import type { BreakOut, BreakOutDepth, DrawingCurve, DrawingCurveSource, DrawingRendering, DrawingView, DrawingViewComponents, InheritPmi, ShadingTolerance, Vec2, ViewBreak, ViewReference } from "../../engine/types";
import { displayedDrawing, drawingUi, type DrawingCommand } from "../drawing";
import { assemblyChanges, fieldsFrom, listedPath, occurrenceOf, togglePath, type AssemblyPicking, type ViewAssemblyFields } from "../viewAssembly";
import { closesBoundary, defaultDirection, sheetToView, spanOf, viewToSheet, withBreak } from "./break";

/** The view style Settings, as far as Monge3D honours them. */
export interface ViewSettingsDialog {
  kind: "viewSettings";
  view: number;
  hidden: boolean;
  smooth: boolean;
  label: boolean;
  scaleLabel: boolean;
  /** General > Automatic Update. */
  autoUpdate: boolean;
  /** Shading: Rendering Style, Visible Wire Color (`#rrggbb`), Shading Tolerance. */
  rendering: DrawingRendering;
  wireColor: string;
  shadingTolerance: ShadingTolerance;
  /** PMI > Inherit PMI, offered for a base or projected view only. */
  pmi: InheritPmi;
  /** The type of the view: a detail view shows the settings of its parent and has only its label's Reference to Show. */
  type: DrawingView["type"];
  /** Label > Reference to Show, for a section or detail view. */
  reference: ViewReference;
  /** A view of an assembly: what the Assembly block chooses from; null until the engine lists it, and for a detail view. */
  components: DrawingViewComponents | null;
  assembly: ViewAssemblyFields;
  /** The assembly settings as last read or applied. */
  loadedAssembly: ViewAssemblyFields;
  /** The list a curve picked in the view, or a row of the Assembly Navigator, adds to or takes from. */
  picking: AssemblyPicking;
  error: string;
}

/**
 * Break-Out Section: the view picked, a closed boundary drawn on it by clicks (closed on its
 * first point or by Close Boundary), then the base point of the depth, snapped to an arc centre or
 * a vertex of any view. `editing` is the index of the break-out changed, null for a new one.
 */
export interface BreakOutCommand {
  kind: "breakOut";
  view: number | null;
  /** In millimetres of the view at full scale. */
  points: Vec2[];
  closed: boolean;
  spline: boolean;
  /** The curves of the view's sketch the boundary is the loop of, null for one drawn by clicks. */
  sketch: number[] | null;
  depth: BreakOutDepth | null;
  /** Where the depth point was picked, on the sheet, for the preview. */
  depthAt: Vec2 | null;
  reversed: boolean;
  editing: number | null;
  error: string;
}

/** View Break, Regular: the view picked, then the two break lines by two clicks; the command stays for the next. */
export interface ViewBreakCommand {
  kind: "viewBreak";
  view: number | null;
  direction: ViewBreak["direction"];
  style: ViewBreak["style"];
  /** As typed, in millimetres of the sheet. */
  gap: string;
  /** The first break line, in millimetres of the view at full scale. */
  first: Vec2 | null;
  error: string;
}

export type BreakCommand = ViewSettingsDialog | BreakOutCommand | ViewBreakCommand;

const command = (): DrawingCommand | null => drawingUi.get().command;
const viewOf = (id: number | null): DrawingView | undefined => (id === null ? undefined : displayedDrawing()?.drawing.views.find((view) => view.id === id));
const update = (patch: Partial<BreakCommand>): void => {
  const current = command();
  if (current) drawingUi.set({ command: { ...current, ...patch } as DrawingCommand });
};
const message = (error: unknown): string => (error instanceof Error ? error.message : String(error));

// --- Settings ---------------------------------------------------------------------------------

export function openViewSettings(id: number): void {
  const view = viewOf(id);
  if (!view) return;
  const options = view.options;
  drawingUi.set({
    command: {
      kind: "viewSettings",
      view: id,
      hidden: options.hidden,
      smooth: options.smooth,
      label: options.label ?? view.type === "section",
      scaleLabel: options.scaleLabel ?? false,
      autoUpdate: options.autoUpdate ?? true,
      rendering: options.rendering ?? "wireframe",
      wireColor: options.wireColor ?? "#000000",
      shadingTolerance: options.shadingTolerance ?? "standard",
      pmi: options.pmi ?? "none",
      type: view.type,
      reference: view.reference ?? "sheetAndZone",
      components: null,
      assembly: NO_ASSEMBLY,
      loadedAssembly: NO_ASSEMBLY,
      picking: null,
      error: "",
    },
  });
  const shown = displayedDrawing();
  if (shown && view.type !== "detail") {
    void engine.drawingViewComponents(shown.doc, id).then(
      (components) => {
        const now = command();
        if (now?.kind !== "viewSettings" || now.view !== id) return;
        const fields = fieldsFrom(components);
        update({ components, assembly: fields, loadedAssembly: fields });
      },
      // A view whose component is gone has no assembly settings to offer.
      () => undefined,
    );
  }
  store.set({
    status:
      view.type === "detail"
        ? "View Settings: a detail view takes the hidden lines, smooth edges and shading of its parent"
        : "View Settings: the views made from this one follow its hidden lines, smooth edges and shading unless set otherwise",
  });
}

/** The views PMI is inherited into; section and detail views are not yet. */
export const inheritsPmi = (type: DrawingView["type"]): boolean => type === "base" || type === "projected";

export const updateViewSettings = (patch: Partial<ViewSettingsDialog>): void => update(patch);

const NO_ASSEMBLY: ViewAssemblyFields = { explosion: null, arrangement: null, hidden: [], nonSectioned: [] };

/** Whether the dialog lists components of an assembly, so that the view has assembly settings. */
export const showsAssembly = (dialog: ViewSettingsDialog): boolean => (dialog.components?.components.length ?? 0) > 0;

/** Adds the component of `path` to the list being picked for, or takes it away; false when nothing is being picked or it is not listed. */
export function pickAssemblyPath(path: readonly number[]): boolean {
  const dialog = command();
  if (dialog?.kind !== "viewSettings" || dialog.picking === null || !dialog.components) return false;
  const listed = listedPath(dialog.components, path);
  if (!listed) return false;
  const key = dialog.picking;
  update({ assembly: { ...dialog.assembly, [key]: togglePath(dialog.assembly[key], listed) } });
  return true;
}

/** A curve picked on the sheet while the dialog picks components: the component it is seen through. */
export function pickAssemblyCurve(source: DrawingCurveSource | null): void {
  const path = occurrenceOf(source);
  if (path) pickAssemblyPath(path);
}

export function applyViewSettings(dialog: ViewSettingsDialog, close: boolean): void {
  const shown = displayedDrawing();
  if (!shown) return;
  void run(async () => {
    try {
      const options = {
        hidden: dialog.hidden,
        smooth: dialog.smooth,
        label: dialog.label,
        scaleLabel: dialog.scaleLabel,
        autoUpdate: dialog.autoUpdate,
        rendering: dialog.rendering,
        wireColor: dialog.wireColor === "#000000" ? null : dialog.wireColor,
        shadingTolerance: dialog.shadingTolerance,
        ...(inheritsPmi(dialog.type) ? { pmi: dialog.pmi } : {}),
      };
      const assembly = dialog.type === "detail" ? null : assemblyChanges(dialog.assembly, dialog.loadedAssembly, dialog.type === "section");
      const withAssembly = assembly ? { assembly } : {};
      await engine.updateDrawingView(
        shown.doc,
        dialog.view,
        dialog.type === "detail" ? { reference: dialog.reference } : dialog.type === "section" ? { options, reference: dialog.reference, ...withAssembly } : { options, ...withAssembly },
      );
      await refresh();
      if (close) drawingUi.set({ command: null });
      else update({ error: "", loadedAssembly: dialog.assembly });
    } catch (error) {
      update({ error: message(error) });
    }
  });
}

// --- Break-Out Section ------------------------------------------------------------------------

const canBreakOut = (view: DrawingView | undefined): boolean => view !== undefined && (view.type === "base" || view.type === "projected");

export function startBreakOut(view: number | null = null, editing: number | null = null): void {
  const shown = displayedDrawing();
  if (!shown) return;
  const selected = drawingUi.get().selected;
  const chosen = view ?? (selected?.kind === "view" ? selected.id : null);
  const valid = canBreakOut(viewOf(chosen)) ? chosen : null;
  const existing = editing !== null && valid !== null ? viewOf(valid)?.breakOuts?.[editing] : undefined;
  drawingUi.set({
    command: {
      kind: "breakOut",
      view: valid,
      points: existing ? existing.boundary : [],
      closed: existing !== undefined,
      spline: existing?.spline ?? true,
      sketch: existing?.sketch ?? null,
      depth: existing?.depth ?? null,
      depthAt: null,
      reversed: existing?.reversed ?? false,
      editing: existing ? editing : null,
      error: "",
    },
  });
  store.set({ status: valid === null ? "Break-Out Section: select a base or projected view" : existing ? "Break-Out Section: change the depth or the direction, or draw the boundary again" : "Break-Out Section: click the points of the boundary on the view" });
}

/** A click of the command: the view, a point of the boundary, then the depth point `depth` (snapped on any view) when given. */
export function breakOutClick(
  at: Vec2,
  hitView: number | null,
  closeRadius: number,
  depth: { source: DrawingCurveSource; point: "center" | "start" | "end"; at: Vec2 } | null,
  sketchLoopUnder: { ids: number[]; points: Vec2[] } | null = null,
): void {
  const current = command();
  if (current?.kind !== "breakOut") return;
  if (current.view === null) {
    if (!canBreakOut(viewOf(hitView))) return update({ error: "A break-out section is made on a base or projected view" });
    update({ view: hitView, error: "" });
    return void store.set({ status: "Break-Out Section: click the points of the boundary on the view" });
  }
  const view = viewOf(current.view);
  if (!view) return;
  if (!current.closed && current.points.length === 0 && sketchLoopUnder) {
    update({ points: sketchLoopUnder.points, sketch: sketchLoopUnder.ids, spline: false, closed: true, error: "" });
    return void store.set({ status: "Break-Out Section: pick the depth point, an arc centre or an end of an edge in any view" });
  }
  if (!current.closed) {
    const sheetPoints = current.points.map((p) => viewToSheet(view.frame, p));
    if (closesBoundary(sheetPoints, at, closeRadius)) return closeBoundary();
    return update({ points: [...current.points, sheetToView(view.frame, at)], error: "" });
  }
  if (!depth) return update({ error: "Pick the depth point on an arc centre or an end of an edge, in this view or another" });
  update({ depth: { source: depth.source, point: depth.point }, depthAt: depth.at, error: "" });
  store.set({ status: "Break-Out Section: OK takes the material away in front of the depth point" });
}

export function closeBoundary(): void {
  const current = command();
  if (current?.kind !== "breakOut") return;
  if (current.points.length < 3) return update({ error: "A boundary has at least three points" });
  update({ closed: true, error: "" });
  store.set({ status: "Break-Out Section: pick the depth point, an arc centre or an end of an edge in any view" });
}

export const updateBreakOut = (patch: Partial<BreakOutCommand>): void => update(patch);

const keptBreakOut = ({ boundary, spline, depth, reversed, sketch }: BreakOut): BreakOut => ({ boundary, spline, depth, reversed, ...(sketch ? { sketch } : {}) });

export function applyBreakOut(current: BreakOutCommand, close: boolean): void {
  const shown = displayedDrawing();
  const view = viewOf(current.view);
  if (!shown || !view || !current.closed || current.depth === null) return update({ error: "Close the boundary and pick the depth point first" });
  const made: BreakOut = current.sketch
    ? { boundary: current.points, spline: false, sketch: current.sketch, depth: current.depth, reversed: current.reversed }
    : { boundary: current.points, spline: current.spline, depth: current.depth, reversed: current.reversed };
  const list = (view.breakOuts ?? []).map(keptBreakOut);
  if (current.editing !== null) list[current.editing] = made;
  else list.push(made);
  void run(async () => {
    try {
      await engine.updateDrawingView(shown.doc, view.id, { breakOuts: list });
      await refresh();
      if (close) drawingUi.set({ command: null });
      else update({ points: [], closed: false, sketch: null, depth: null, depthAt: null, editing: null, error: "" });
      store.set({ status: close ? "" : "Break-Out Section: made; draw the boundary of the next one, or Close" });
    } catch (error) {
      update({ error: message(error) });
    }
  });
}

export function removeBreakOut(viewId: number, index: number): void {
  const shown = displayedDrawing();
  const view = viewOf(viewId);
  if (!shown || !view?.breakOuts) return;
  const breakOuts = view.breakOuts.filter((_, k) => k !== index).map(keptBreakOut);
  void run(async () => {
    await engine.updateDrawingView(shown.doc, viewId, { breakOuts });
    await refresh();
  });
}

/** The arc centre or edge end nearest `at` within `radius`, in sheet millimetres, as a reference the engine resolves. */
export function depthSnap(curves: readonly DrawingCurve[], at: Vec2, radius: number): { source: DrawingCurveSource; point: "center" | "start" | "end"; at: Vec2 } | null {
  let best: { source: DrawingCurveSource; point: "center" | "start" | "end"; at: Vec2; gap: number } | null = null;
  for (const curve of curves) {
    const source = curve.source;
    // A silhouette has no point the engine can find in the model.
    if (!source || "silhouette" in source) continue;
    const candidates: ["center" | "start" | "end", Vec2][] = curve.type === "circle" ? [["center", curve.center]] : curve.type === "line" ? [["start", curve.start], ["end", curve.end]] : [];
    for (const [point, p] of candidates) {
      const gap = Math.hypot(p[0] - at[0], p[1] - at[1]);
      if (gap <= radius && (!best || gap < best.gap)) best = { source, point, at: p, gap };
    }
  }
  return best ? { source: best.source, point: best.point, at: best.at } : null;
}

// --- View Break -------------------------------------------------------------------------------

const canBreak = (view: DrawingView | undefined): boolean => view !== undefined && view.type !== "detail";

export function startViewBreak(view: number | null = null): void {
  const shown = displayedDrawing();
  if (!shown) return;
  const selected = drawingUi.get().selected;
  const chosen = view ?? (selected?.kind === "view" ? selected.id : null);
  const valid = canBreak(viewOf(chosen)) ? chosen : null;
  drawingUi.set({ command: { kind: "viewBreak", view: valid, direction: "horizontal", style: "zigzag", gap: "10", first: null, error: "" } });
  store.set({ status: valid === null ? "View Break: select the view to break" : "View Break: click where the first break line goes" });
}

/** The first break of a view runs across it when it is wider than high. */
export function setBreakView(id: number, bounds: { min: Vec2; max: Vec2 } | undefined): void {
  if (!canBreak(viewOf(id))) return update({ error: "A detail view is not broken: pick a base, projected or section view" });
  update({ view: id, direction: bounds ? defaultDirection(bounds) : "horizontal", first: null, error: "" });
  store.set({ status: "View Break: click where the first break line goes" });
}

export const updateViewBreak = (patch: Partial<ViewBreakCommand>): void => update(patch);

export function viewBreakClick(at: Vec2): void {
  const current = command();
  if (current?.kind !== "viewBreak" || current.view === null) return;
  const view = viewOf(current.view);
  const shown = displayedDrawing();
  if (!view || !shown) return;
  const point = sheetToView(view.frame, at);
  if (!current.first) {
    update({ first: point, error: "" });
    return void store.set({ status: "View Break: click where the second break line goes" });
  }
  const gap = Number(current.gap);
  if (!(gap >= 1 && gap <= 100)) return update({ error: "The gap is from 1 to 100 mm on the sheet" });
  const added: ViewBreak = { direction: current.direction, ...spanOf(current.direction, current.first, point), style: current.style, gap };
  void run(async () => {
    try {
      await engine.updateDrawingView(shown.doc, view.id, { breaks: withBreak(view.breaks ?? [], added) });
      await refresh();
      update({ first: null, error: "" });
      store.set({ status: "View Break: added; click the first line of another break, or Close" });
    } catch (error) {
      update({ first: null, error: message(error) });
    }
  });
}

export function changeBreak(viewId: number, index: number, patch: Partial<ViewBreak> | null): void {
  const shown = displayedDrawing();
  const view = viewOf(viewId);
  if (!shown || !view?.breaks) return;
  const breaks = view.breaks.flatMap((one, k) => (k !== index ? [one] : patch === null ? [] : [{ ...one, ...patch }]));
  void run(async () => {
    await engine.updateDrawingView(shown.doc, viewId, { breaks });
    await refresh();
  });
}

export function setPropagateBreaks(viewId: number, propagate: boolean): void {
  const shown = displayedDrawing();
  if (!shown) return;
  void run(async () => {
    await engine.updateDrawingView(shown.doc, viewId, { propagateBreaks: propagate });
    await refresh();
  });
}
