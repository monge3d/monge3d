// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import type { AnnotationKind } from "../../engine/types";
import { engine, refresh, run } from "../../app/controller";
import { store } from "../../app/store";
import { change, displayedDrawing, drawingUi, shownSheet } from "../drawing";
import { newTable } from "./tables";

/** The table of a kind the drawing holds, one at most. */
export function tableOf(kind: AnnotationKind): number | null {
  return displayedDrawing()?.drawing.annotations?.find((each) => each.kind === kind)?.id ?? null;
}

/**
 * Parts List and Revision Table: placed at once on the sheet shown, stacked above the title block
 * (ISO 7573), then dragged anywhere; Monge3D places a table at the cursor, which is left to the drag.
 */
export function addTable(kind: "partsList" | "revisionTable"): void {
  const shown = displayedDrawing();
  const sheet = shown && shownSheet(shown.doc, shown.drawing);
  if (!shown || !sheet) return;
  void run(async () => {
    const id = await engine.addDrawingAnnotation(shown.doc, { kind, sheet: sheet.id });
    await refresh();
    drawingUi.set({ selected: { kind: "annotation", id } });
    store.set({ status: kind === "partsList" ? "Parts List: drag it to move it; double-click it to change its scope or descriptions" : "Revision Table: Add Revision adds a row; double-click it to edit the rows" });
  });
}

/** Add Revision: a row with the next letter and today's date, on the revision table, made first when there is none. */
export function addRevision(description = ""): void {
  const shown = displayedDrawing();
  const sheet = shown && shownSheet(shown.doc, shown.drawing);
  if (!shown || !sheet) return;
  void run(async () => {
    const addRevision = description.trim() ? { description: description.trim() } : {};
    // One request, one step of undo: the table made with its first revision when there is none.
    const held = tableOf("revisionTable");
    const id = held ?? (await engine.addDrawingAnnotation(shown.doc, { kind: "revisionTable", sheet: sheet.id, addRevision }));
    if (held !== null) await engine.updateDrawingAnnotation(shown.doc, held, { addRevision });
    await refresh();
    // The dialog of the table, open, shows the row added; what was typed in it and not applied is dropped.
    const command = drawingUi.get().command;
    if (command?.kind === "annotation" && command.id === id) {
      const revisions = displayedDrawing()?.drawing.annotations?.find((each) => each.id === id)?.revisions ?? [];
      drawingUi.set({ command: { ...command, fields: { ...command.fields, revisions: structuredClone(revisions) } } });
    }
  });
}

/**
 * Tabular Note: a table of 5 x 5 empty cells placed at once near the upper left corner of the frame, then
 * dragged; double-click it to type its cells, merge them or change its size.
 */
export function addTabularNote(): void {
  const shown = displayedDrawing();
  const sheet = shown && shownSheet(shown.doc, shown.drawing);
  if (!shown || !sheet) return;
  void run(async () => {
    const height = typeof sheet.height === "number" ? sheet.height : 297;
    const id = await engine.addDrawingAnnotation(shown.doc, { kind: "tabularNote", sheet: sheet.id, origin: [30, height - 30], table: newTable() });
    await refresh();
    drawingUi.set({ selected: { kind: "annotation", id } });
    store.set({ status: "Tabular Note: drag it to move it; double-click it to type its cells" });
  });
}

/** Define Title Block: the table of a tabular note kept by the drawing under `name`, offered by New Sheet. */
export function defineTitleBlock(id: number, name: string): void {
  void change(async (doc) => {
    await engine.defineTitleBlock(doc, id, name.trim());
    store.set({ status: `Title block ${name.trim()} defined: New Sheet offers it` });
  });
}

/** A table dragged away goes back to its place above the title block, stacked with the other. */
export const returnTable = (id: number): void => change((doc) => engine.updateDrawingAnnotation(doc, id, { origin: null }));

/** Show Balloon on a view: a balloon for each component of the parts list it shows that has none yet. */
export function autoBalloon(view: number): void {
  const shown = displayedDrawing();
  if (!shown) return;
  void run(async () => {
    const ids = await engine.autoBalloon(shown.doc, view);
    await refresh();
    store.set({ status: `Auto Balloon: ${ids.length} balloon${ids.length === 1 ? "" : "s"} added` });
  });
}
