// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Vec2 } from "../engine/types";
import { engine, refresh, run } from "../app/controller";
import { store, type MenuItem } from "../app/store";
import { dimensionsKey, displayedDrawing, drawingUi, shownSheet } from "./drawing";
import type { CurvePick } from "./dimension";
import { reassociableMode, reassociateRequest, reassociateTitle, startReassociate, withPick, type ReassociateCommand } from "./reassociate";

const current = (): ReassociateCommand | null => {
  const command = drawingUi.get().command;
  return command?.kind === "reassociate" ? command : null;
};

const prompt = (command: ReassociateCommand): string => {
  const slot = command.slots[command.active];
  if (!slot) return reassociateTitle(command);
  return `${reassociateTitle(command)}: ${slot.wants === "region" ? "click inside the region the boundary is to follow" : `select the new ${slot.wants === "point" ? "end or centre" : "object"} for ${slot.label}`}, then OK`;
};

export function setReassociate(command: ReassociateCommand): void {
  drawingUi.set({ command });
  store.set({ status: prompt(command) });
}

export function openReassociate(target: ReassociateCommand["target"], id: number): void {
  const shown = displayedDrawing();
  if (!shown) return;
  const result = startReassociate(shown.drawing, target, id);
  if (typeof result === "string") return void store.set({ status: result });
  drawingUi.set({ selected: { kind: target, id }, editingText: null });
  setReassociate(result);
}

export function reassociateClick(pick: CurvePick | null, at: Vec2): void {
  const command = current();
  if (command) setReassociate(withPick(command, pick, at));
}

/** OK: what the engine refuses stays in the dialog, which stays open. */
export function applyReassociate(command: ReassociateCommand): void {
  const shown = displayedDrawing();
  if (!shown) return;
  const request = reassociateRequest(command);
  if ("error" in request) return void drawingUi.set({ command: { ...command, error: request.error } });
  void run(async () => {
    try {
      if ("dimension" in request) await engine.reassociateDrawingDimension(shown.doc, command.id, request.dimension);
      else await engine.reassociateDrawingAnnotation(shown.doc, command.id, request.annotation);
    } catch (error) {
      if (current()) drawingUi.set({ command: { ...command, error: error instanceof Error ? error.message : String(error) } });
      return;
    }
    await refresh();
    if (current()) drawingUi.set({ command: null });
    store.set({ status: `${reassociateTitle(command)}: done` });
  });
}

/** Delete Retained Annotations, of the sheet shown or of the whole drawing. */
export function removeRetained(wholeDrawing: boolean): void {
  const shown = displayedDrawing();
  const sheet = shown && shownSheet(shown.doc, shown.drawing);
  if (!shown || !sheet) return;
  void run(async () => {
    const removed = await engine.removeRetained(shown.doc, wholeDrawing ? undefined : sheet.id);
    const selected = drawingUi.get().selected;
    if ((selected?.kind === "dimension" && removed.dimensions.includes(selected.id)) || (selected?.kind === "annotation" && removed.annotations.includes(selected.id))) {
      drawingUi.set({ selected: null });
    }
    await refresh();
    const count = removed.dimensions.length + removed.annotations.length;
    store.set({ status: count === 0 ? `No retained annotation on the ${wholeDrawing ? "drawing" : "sheet"}` : `${count} retained annotation${count === 1 ? "" : "s"} deleted` });
  });
}

/** Whether a laid out item of the sheet shown is retained and offers Reassociate. */
export function canReassociate(target: ReassociateCommand["target"], id: number): boolean {
  const shown = displayedDrawing();
  const sheet = shown && shownSheet(shown.doc, shown.drawing);
  if (!shown || !sheet) return false;
  const key = dimensionsKey(shown.doc, sheet.id, shown.revision);
  if (target === "dimension") return (drawingUi.get().dimensions[key]?.dimensions ?? []).some((each) => each.id === id && each.state === "retained");
  const laid = drawingUi.get().annotations[key]?.annotations.find((each) => each.id === id);
  return laid?.state === "retained" && reassociableMode(laid.kind, laid.attachedTo !== undefined) !== null;
}

/** Edit menu entries of retained annotations: Reassociate of the selection, Delete Retained Annotations of the sheet or the drawing. */
export function retainedMenu(): MenuItem[] {
  const selected = drawingUi.get().selected;
  const target = selected?.kind === "dimension" || selected?.kind === "annotation" ? { kind: selected.kind, id: selected.id } : null;
  return [
    { label: "Reassociate…", disabled: !target || !canReassociate(target.kind, target.id), action: () => target && openReassociate(target.kind, target.id) },
    { label: "Delete Retained Annotations on Sheet", action: () => removeRetained(false) },
    { label: "Delete Retained Annotations in Drawing", action: () => removeRetained(true) },
  ];
}
