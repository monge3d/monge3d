// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import type { DrawingView, Vec2 } from "../engine/types";
import { engine } from "../app/controller";
import { store } from "../app/store";
import { changedTogether, curvesForView, displayedDrawing, drawingUi, openSheet, shownSheet } from "./drawing";
import { alignedViews, alignShift, boundsCentre, canCopyView, copyOrigin, movingViews, pasteOrder, takesShift, toggledViews, viewRange, type AlignMethod } from "./sheet";

/** View Alignment: the views to align, the method, and what the next click on the sheet picks. */
export interface ViewAlignCommand {
  kind: "align";
  method: AlignMethod;
  /** To View aligns the centres of the views; Point to Point a point picked on each. */
  alignment: "toView" | "pointToPoint";
  views: number[];
  step: "views" | "line" | "stationary" | "moving";
  /** The straight edge Perpendicular to Line is square to, in sheet coordinates. */
  line: [Vec2, Vec2] | null;
  stationary: { view: number; at: Vec2 } | null;
  error: string;
}

/** Every view selected: those of a Ctrl or Shift click, then the view last clicked. */
export function selectedViews(): number[] {
  const { selected, alsoViews } = drawingUi.get();
  return selected?.kind === "view" ? [...alsoViews, selected.id] : [];
}

function selectViews(views: readonly number[], anchor: number | undefined = views[views.length - 1]): void {
  drawingUi.set(anchor === undefined ? { selected: null, alsoViews: [] } : { selected: { kind: "view", id: anchor }, alsoViews: views.filter((id) => id !== anchor) });
}

/** A plain click on a view in the graphics window: it joins the selection, which only an empty click or a Shift click lets go of. */
export function addViewToSelection(id: number): void {
  const chosen = selectedViews();
  if (!chosen.includes(id)) selectViews([...chosen, id]);
}

/** A Shift click on a view in the graphics window: taken out of the selection. */
export function removeViewFromSelection(id: number): void {
  const chosen = selectedViews();
  if (chosen.includes(id)) selectViews(toggledViews(chosen, id));
}

/**
 * A click on a view node of the navigator: Ctrl toggles it, Shift selects the range from the view first selected,
 * a plain click selects it alone. A selection stays on one sheet: a view of another starts it again, on that sheet.
 */
export function clickViewNode(id: number, how: "replace" | "toggle" | "range"): void {
  const shown = displayedDrawing();
  const view = shown?.drawing.views.find((each) => each.id === id);
  if (!shown || !view) return;
  const sheet = shownSheet(shown.doc, shown.drawing);
  const chosen = selectedViews();
  if (how === "toggle" && sheet?.id === view.sheet && chosen.length > 0) return selectViews(toggledViews(chosen, id));
  if (how === "range" && sheet?.id === view.sheet && chosen.length > 0) {
    const anchor = drawingUi.get().selected!.id;
    return selectViews(viewRange(shown.drawing.views.filter((each) => each.sheet === view.sheet).map((each) => each.id), anchor, id), anchor);
  }
  if (sheet?.id !== view.sheet) openSheet(view.sheet);
  drawingUi.set({ selected: { kind: "view", id } });
}

/** The views right-click acts on: the selection when the view is part of it, else that view alone, which becomes the selection. */
export function viewsForMenu(id: number): number[] {
  const chosen = selectedViews();
  if (chosen.includes(id)) return chosen;
  drawingUi.set({ selected: { kind: "view", id } });
  return [id];
}

export const canCopyAll = (views: readonly DrawingView[], ids: readonly number[]): boolean => ids.every((id) => views.some((view) => view.id === id && canCopyView(view)));

export function removeViews(ids: readonly number[]): void {
  const shown = displayedDrawing();
  if (!shown) return;
  // Children first: a view removed takes its section and detail views with it, which would then be gone.
  const order = pasteOrder(shown.drawing.views, ids).reverse();
  void changedTogether(async (doc) => {
    for (const id of order) await engine.removeDrawingView(doc, id);
  });
}

const plural = (count: number) => (count === 1 ? "1 view" : `${count} views`);

/** Copy: the views selected, for Paste on any sheet of this drawing; a section or detail view is copied only with its parent, which is not offered. */
export function copyViews(ids: readonly number[] = selectedViews()): void {
  const shown = displayedDrawing();
  if (!shown || ids.length === 0) return store.set({ status: "Select the views to copy" });
  const refused = ids.map((id) => shown.drawing.views.find((view) => view.id === id)).find((view) => view && !canCopyView(view));
  if (refused) return store.set({ status: "A section or detail view is not copied alone: copy its parent view, then add the view to the copy" });
  drawingUi.set({ viewClipboard: { doc: shown.doc, views: [...ids], cut: false } });
  store.set({ status: `${plural(ids.length)} copied: Paste puts the copy on the sheet shown` });
}

/** Cut: the views stay where they are until Paste moves them, with what is drawn in them, to the sheet shown. */
export function cutViews(ids: readonly number[] = selectedViews()): void {
  const shown = displayedDrawing();
  if (!shown || ids.length === 0) return store.set({ status: "Select the views to cut" });
  drawingUi.set({ viewClipboard: { doc: shown.doc, views: [...ids], cut: true } });
  store.set({ status: `${plural(ids.length)} cut: Paste on another sheet moves them there` });
}

/** Paste on the sheet shown: copies made there, or the views cut moved there; what is pasted is selected. */
export function pasteViews(): void {
  const shown = displayedDrawing();
  const clip = drawingUi.get().viewClipboard;
  if (!shown || !clip) return store.set({ status: "Nothing to paste: cut or copy views first" });
  if (clip.doc !== shown.doc) return store.set({ status: "Views are pasted in the drawing they were cut or copied from" });
  const sheet = shownSheet(shown.doc, shown.drawing);
  if (!sheet) return;
  const order = pasteOrder(shown.drawing.views, clip.views);
  if (order.length === 0) {
    drawingUi.set({ viewClipboard: null });
    return store.set({ status: "The views cut or copied are gone: nothing to paste" });
  }
  if (clip.cut && order.every((id) => shown.drawing.views.find((view) => view.id === id)?.sheet === sheet.id)) return store.set({ status: "The views cut are on this sheet already: paste them on another sheet" });
  const pasted: number[] = [];
  let moved = 0;
  void changedTogether(async (doc) => {
    pasted.length = 0;
    moved = 0;
    for (const id of order) {
      const view = shown.drawing.views.find((each) => each.id === id)!;
      try {
        if (clip.cut) {
          if (view.sheet !== sheet.id) {
            await engine.updateDrawingView(doc, id, { sheet: sheet.id });
            moved += 1;
          }
          pasted.push(id);
        } else {
          const curves = curvesForView(drawingUi.get().curves, doc, view, shown.revision);
          const origin = copyOrigin(curves, view.frame.origin, view.sheet === sheet.id, sheet);
          pasted.push(await engine.copyDrawingView(doc, id, { ...(view.sheet !== sheet.id ? { sheet: sheet.id } : {}), ...(origin ? { origin } : {}) }));
          moved += 1;
        }
      } catch (error) {
        throw new Error(`Nothing pasted, ${view.name} was refused: ${error instanceof Error ? error.message : String(error)}`, { cause: error });
      }
    }
  }).then((done) => {
    if (!done) return;
    selectViews(pasted);
    if (clip.cut) drawingUi.set({ viewClipboard: null });
    store.set({ status: `${plural(moved)} pasted` });
  });
}

// --- View Alignment ---------------------------------------------------------------------------

const PROMPTS: Record<ViewAlignCommand["step"], string> = {
  views: "View Alignment: click the views to align, then press Enter or pick the stationary view in the dialog",
  line: "View Alignment: pick a straight edge the views are aligned square to",
  stationary: "View Alignment: pick the stationary view",
  moving: "View Alignment: pick the point of the view to align",
};

const promptFor = (command: ViewAlignCommand): string => (command.step === "stationary" && command.alignment === "pointToPoint" ? "View Alignment: pick a point of the stationary view" : PROMPTS[command.step]);

/** The step after the views: the line when Perpendicular to Line has none yet. */
const firstPick = (method: AlignMethod, line: ViewAlignCommand["line"]): ViewAlignCommand["step"] => (method === "perpendicular" && !line ? "line" : "stationary");

export function startViewAlignment(views: readonly number[] = selectedViews()): void {
  if (!displayedDrawing()) return;
  const command: ViewAlignCommand = { kind: "align", method: "horizontal", alignment: "toView", views: [...views], step: views.length > 0 ? "stationary" : "views", line: null, stationary: null, error: "" };
  drawingUi.set({ command });
  store.set({ status: promptFor(command) });
}

/** A change made in the dialog; the picks that depend on it start again. */
export function setAlignment(patch: Partial<Pick<ViewAlignCommand, "method" | "alignment" | "step">>): void {
  const command = drawingUi.get().command;
  if (command?.kind !== "align") return;
  const method = patch.method ?? command.method;
  const next: ViewAlignCommand = { ...command, ...patch, stationary: null, error: "", ...(method !== "perpendicular" ? { line: null } : {}) };
  if (!patch.step) next.step = command.views.length > 0 ? firstPick(method, command.line) : "views";
  drawingUi.set({ command: next });
  store.set({ status: promptFor(next) });
}

/** Enter at the step of the views: on to the line or the stationary view. */
export function endViewPicks(): void {
  const command = drawingUi.get().command;
  if (command?.kind !== "align" || command.step !== "views") return;
  if (command.views.length === 0) return drawingUi.set({ command: { ...command, error: "Select the views to align first" } });
  setAlignment({ step: firstPick(command.method, command.line) });
}

export interface AlignPick {
  view: number | null;
  at: Vec2;
  /** The straight edge under the cursor, for Perpendicular to Line. */
  line: [Vec2, Vec2] | null;
}

/** A click on the sheet while View Alignment is open. */
export function alignClick(pick: AlignPick): void {
  const shown = displayedDrawing();
  const command = drawingUi.get().command;
  if (!shown || command?.kind !== "align") return;
  const update = (patch: Partial<ViewAlignCommand>) => {
    const next = { ...command, ...patch };
    drawingUi.set({ command: next });
    store.set({ status: promptFor(next) });
  };
  if (command.step === "views") {
    if (pick.view === null) return;
    return update({ views: toggledViews(command.views, pick.view), error: "" });
  }
  if (command.step === "line") {
    if (!pick.line) return update({ error: "Pick a straight edge of a view" });
    return update({ line: pick.line, step: "stationary", error: "" });
  }
  if (command.views.length === 0) return update({ step: "views", error: "Select the views to align first" });
  if (command.step === "stationary") {
    if (pick.view === null) return;
    if (command.views.includes(pick.view)) return update({ error: "The stationary view is not one of the views to align" });
    if (command.views.some((id) => movingViews(shown.drawing.views, id).has(pick.view!))) return update({ error: "The stationary view follows a view to align: it would move with it" });
    if (command.alignment === "pointToPoint") {
      if (command.views.length > 1) return update({ error: "Point to Point aligns one view at a time" });
      return update({ stationary: { view: pick.view, at: pick.at }, step: "moving", error: "" });
    }
    const fixed = centreOf(shown.doc, shown.drawing.views, shown.revision, pick.view);
    if (!fixed) return update({ error: "The stationary view is not laid out yet" });
    return alignViews(command, (id) => centreOf(shown.doc, shown.drawing.views, shown.revision, id), fixed);
  }
  if (pick.view === null || !command.views.includes(pick.view) || !command.stationary) return update({ error: "Pick the point on the view to align" });
  alignViews(command, () => pick.at, command.stationary.at);
}

function centreOf(doc: number, views: readonly DrawingView[], revision: number, id: number): Vec2 | null {
  const view = views.find((each) => each.id === id);
  const curves = view && curvesForView(drawingUi.get().curves, doc, view, revision);
  return curves ? boundsCentre(curves.bounds) : null;
}

/** Each view to align moved by the shift that brings its point to the stationary one, as one step of undo; refused whole when one cannot move so. */
function alignViews(command: ViewAlignCommand, pointOf: (id: number) => Vec2 | null, fixed: Vec2): void {
  const shown = displayedDrawing();
  if (!shown) return;
  const fail = (error: string) => drawingUi.set({ command: { ...command, error } });
  const { moved } = alignedViews(shown.drawing.views, command.views);
  const moves: { view: DrawingView; origin: Vec2 }[] = [];
  for (const id of moved) {
    const view = shown.drawing.views.find((each) => each.id === id);
    const point = pointOf(id);
    if (!view || !point) return fail("A view to align is not laid out yet");
    const shift = alignShift(command.method, point, fixed, command.line);
    if (!shift) return fail("Pick a straight edge of some length");
    if (!takesShift(view, shift)) return fail(`${view.name} stays aligned with its parent and cannot move that way`);
    const from = view.type === "detail" && view.origin ? view.origin : view.frame.origin;
    if (Math.hypot(shift[0], shift[1]) > 1e-9) moves.push({ view, origin: [from[0] + shift[0], from[1] + shift[1]] });
  }
  void changedTogether(async (doc) => {
    for (const move of moves) await engine.updateDrawingView(doc, move.view.id, { origin: move.origin });
  }).then(() => {
    const next: ViewAlignCommand = { ...command, stationary: null, step: "stationary", error: "" };
    if (drawingUi.get().command?.kind === "align") drawingUi.set({ command: next });
    store.set({ status: promptFor(next) });
  });
}
