// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later

import type { DrawingSketchConstraint, DrawingSketchEntity, DrawingSketchKept, DrawingViewFrame, LaidDrawingSketch, Vec2 } from "../engine/types";
import { adoptSketchEntities, engine, enterSurfaceSketch, refresh, run, sketchItemUnder, sketchSurface, type SketchSurface } from "../app/controller";
import { store } from "../app/store";
import { curvesForView, dimensionsKey, displayedDrawing, drawingUi, shownSheet } from "./drawing";
import { referenceOf, type CurvePick } from "./dimension";
import { toSheet, toView } from "./section";
import { keptSketch, movedLabel, openedSketch, referenceEntities, referenceEntity, solveHeld, viewSnapPoints, withConstraintSymbols } from "./sketchModel";

const fetching = new Set<string>();
const message = (error: unknown): string => (error instanceof Error ? error.message : String(error));

export function fetchSketches(doc: number, sheet: number, revision: number): void {
  const key = dimensionsKey(doc, sheet, revision);
  if (drawingUi.get().sketches[key] || fetching.has(key)) return;
  fetching.add(key);
  engine.listDrawingSketches(doc, sheet).then(
    (list) => {
      fetching.delete(key);
      const stale = `${doc}:${sheet}:`;
      const kept = Object.fromEntries(Object.entries(drawingUi.get().sketches).filter(([name]) => !name.startsWith(stale)));
      drawingUi.set({ sketches: { ...kept, [key]: list } });
    },
    (error: unknown) => {
      fetching.delete(key);
      store.set({ status: `The sketches could not be laid out: ${message(error)}` });
    },
  );
}

/** The view a drawing sketches in, when it is still on the sheet shown; null for the sheet. */
export function activeSketchView(doc: number): number | null {
  const shown = displayedDrawing();
  const view = drawingUi.get().sketchView[doc];
  if (!shown || shown.doc !== doc || view === undefined) return null;
  const sheet = shownSheet(doc, shown.drawing);
  return shown.drawing.views.some((each) => each.id === view && each.sheet === sheet?.id) ? view : null;
}

/** Active Sketch View: `view`, or the sheet for null. Not while a sketch is open: it is that of its own sheet or view. */
export function setActiveSketchView(doc: number, view: number | null): void {
  if (sketchSurface()) return store.set({ status: "Finish the sketch before choosing another Active Sketch View" });
  const others = { ...drawingUi.get().sketchView };
  delete others[doc];
  drawingUi.set({ sketchView: view === null ? others : { ...others, [doc]: view } });
  store.set({ status: view === null ? "Active Sketch View: the sheet" : `Active Sketch View: view ${view}` });
}

/** What the sheet window gives a sketch to draw and point in: its svg, the element the overlay covers, the height of the sheet. */
interface SheetWindow {
  svg: SVGSVGElement;
  area: HTMLElement;
  height: number;
}

let sheetWindow: SheetWindow | null = null;
const viewListeners = new Set<() => void>();

/** The sheet window of the displayed drawing, or null once it goes. */
export function attachSheetWindow(next: SheetWindow | null): void {
  sheetWindow = next;
}

/** Zoom, pan or a resize of the sheet window: what is written over the sketch follows. */
export function sheetViewChanged(): void {
  for (const listener of [...viewListeners]) listener();
}

/** The sheet or view sketched in, while the sketch environment is open on a drawing. */
export interface SketchOwner {
  doc: number;
  sheet: number;
  /** Null for the sheet. */
  view: number | null;
  /** The frame of the view: sheet = origin + scale x point, its breaks shifting what lies past them. */
  frame: DrawingViewFrame | null;
  /** Display Constraint Symbols of the sketch, which Finish keeps. */
  constraintSymbols?: boolean;
}

let owner: SketchOwner | null = null;

/** The sheet or view sketched in, null when no sketch of a drawing is open. */
export const sketchOwner = (): SketchOwner | null => (sketchSurface() ? owner : null);

/** Millimetres of the sheet of a point of the sketch: those of the view at full scale map through its frame. */
export const ownerToSheet = (on: SketchOwner, at: Vec2): Vec2 => (on.frame ? toSheet(on.frame, at) : at);

function surfaceOn(on: SketchOwner): SketchSurface {
  const matrix = () => sheetWindow?.svg.getScreenCTM() ?? null;
  return {
    toSketch(x, y) {
      const ctm = matrix();
      if (!sheetWindow || !ctm) return null;
      const area = sheetWindow.area.getBoundingClientRect();
      const point = new DOMPoint(area.left + x, area.top + y).matrixTransform(ctm.inverse());
      const sheetAt: Vec2 = [point.x, sheetWindow.height - point.y];
      return on.frame ? toView(on.frame, sheetAt) : sheetAt;
    },
    toScreen(at) {
      const ctm = matrix();
      if (!sheetWindow || !ctm) return null;
      const [x, y] = ownerToSheet(on, at);
      const area = sheetWindow.area.getBoundingClientRect();
      const point = new DOMPoint(x, sheetWindow.height - y).matrixTransform(ctm);
      return [point.x - area.left, point.y - area.top];
    },
    unitsPerPixel() {
      const ctm = matrix();
      const pixelsPerMm = ctm ? Math.hypot(ctm.a, ctm.b) : 1;
      return 1 / (pixelsPerMm || 1) / (on.frame?.scale ?? 1);
    },
    onChange(listener) {
      viewListeners.add(listener);
      return () => viewListeners.delete(listener);
    },
    async keep(sketch, empty) {
      const kept = keptSketch(sketch, empty);
      if (typeof kept === "string") {
        store.set({ status: kept });
        return false;
      }
      try {
        const outcome = await engine.setDrawingSketch(on.doc, on.view === null ? { sheet: on.sheet } : { view: on.view }, kept.entities, kept.constraints, {
          ...kept.kept,
          ...(on.constraintSymbols && !empty ? { constraintSymbols: true } : {}),
        });
        await refresh();
        store.set({ status: empty ? "The empty sketch was not kept" : outcome.solved ? "Sketch finished" : "Sketch finished: its constraints conflict, its curves stay where they were" });
        return true;
      } catch (error) {
        store.set({ status: `The sketch could not be kept: ${message(error)}` });
        return false;
      }
    },
  };
}

async function storeLaid(doc: number, laid: LaidDrawingSketch, stored: { entities: DrawingSketchEntity[]; constraints: DrawingSketchConstraint[]; kept: DrawingSketchKept }, failure: string): Promise<boolean> {
  try {
    await engine.setDrawingSketch(doc, laid.view === undefined ? { sheet: laid.sheet } : { view: laid.view }, stored.entities, stored.constraints, stored.kept);
    await refresh();
    return true;
  } catch (error) {
    store.set({ status: `${failure}: ${message(error)}` });
    return false;
  }
}

/** Moves the text of a dimension of a finished sketch by `delta` mm of the sheet. */
export function moveSketchDimension(doc: number, laid: LaidDrawingSketch, constraint: number, delta: Vec2): Promise<boolean> {
  const moved = movedLabel(laid, constraint, delta);
  return moved ? storeLaid(doc, laid, moved, "The dimension could not be moved") : Promise.resolve(false);
}

export function setConstraintSymbols(doc: number, laid: LaidDrawingSketch, on: boolean): Promise<boolean> {
  return storeLaid(doc, laid, withConstraintSymbols(laid, on), "The sketch could not be changed");
}

/**
 * Home > Sketch: the sketch environment of a part, its ribbon, dialogs, symbols and dimensions, on
 * the sheet shown or on its Active Sketch View, with the sketch the drawing holds there.
 */
export function startDrawingSketch(): void {
  const shown = displayedDrawing();
  if (!shown || store.get().sketch || store.get().busy) return;
  const sheet = shownSheet(shown.doc, shown.drawing);
  if (!sheet) return;
  const viewId = activeSketchView(shown.doc);
  const view = viewId === null ? undefined : shown.drawing.views.find((each) => each.id === viewId);
  const on: SketchOwner = { doc: shown.doc, sheet: sheet.id, view: view ? view.id : null, frame: view ? view.frame : null };
  const revision = drawingUi.get().kept[shown.doc]?.revision ?? 0;
  const curves = view ? curvesForView(drawingUi.get().curves, shown.doc, view, revision) : undefined;
  const toViewOf = (at: Vec2): Vec2 => (on.frame ? toView(on.frame, at) : at);
  const snaps = curves ? viewSnapPoints(Object.values(curves.curves).flat(), toViewOf) : [];
  void run(async () => {
    // Read anew: the sketch opened must be the one stored, whatever the sheet has laid out so far.
    const list = await engine.listDrawingSketches(on.doc, on.sheet);
    const laid = list.sketches.find((each) => (on.view === null ? each.view === undefined : each.view === on.view));
    drawingUi.set({ command: null, selected: null, alsoViews: [], hover: null });
    if (laid?.constraintSymbols) on.constraintSymbols = true;
    owner = on;
    enterSurfaceSketch(
      surfaceOn(on),
      {
        solve: (sketch, drag) => solveHeld((held) => engine.solveSketch(held, drag), sketch),
        solveFound: (sketch) => solveHeld((held) => engine.solveSketch(held), sketch),
        modelPoints: () => snaps,
      },
      openedSketch(laid),
    );
  });
}

/**
 * Whether a press here would take in an edge of the view sketched in: one the sketch does not hold
 * yet, under the cursor where the sketch has nothing of its own but its axes, while a command that
 * selects is on.
 */
export function takesEdge(pick: CurvePick | null, x: number, y: number): pick is CurvePick {
  const on = sketchOwner();
  const session = store.get().sketch;
  if (!on || !session || on.view === null || !pick || pick.view !== on.view) return false;
  if (session.tool !== "select" && session.tool !== "dimension" && session.tool !== "constraint") return false;
  const under = sketchItemUnder(x, y);
  const { csys } = session.data;
  if (under && !(under.kind === "entity" && [csys.x, csys.y, csys.origin].includes(under.id))) return false;
  return referenceEntity(session.data.entities, pick.curve.source) === undefined;
}

/**
 * A press on an edge of the view sketched in, as `takesEdge` says: the edge becomes a reference of
 * the sketch, held where the view draws it, which the press then takes as any curve. Returns
 * whether an edge was taken in.
 */
export function referenceEdge(pick: CurvePick | null, x: number, y: number): boolean {
  const frame = sketchOwner()?.frame;
  if (!frame || !takesEdge(pick, x, y)) return false;
  const added = referenceEntities(pick.curve, referenceOf(pick), (at) => toView(frame, at), frame.scale);
  if (!added) {
    store.set({ status: "A sketch references a line, a circle or an arc of the view" });
    return false;
  }
  return adoptSketchEntities(added) !== null;
}
