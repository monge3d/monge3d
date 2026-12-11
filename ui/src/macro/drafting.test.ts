// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";

import { dispatch, journalApi, type JournalEngine, type JournalHost } from "./api";

const host = (shown: [number, string][] = []): JournalHost => ({ name: "plate", save: async () => {}, createPart: async () => 9, show: async (doc, name) => void shown.push([doc, name]) });

const drawingState = {
  sheets: [{ id: 1, name: "Sheet 1", size: "A3", width: 420, height: 297, scale: 0.5, projection: "first" }],
  views: [
    { id: 1, name: "Top", type: "base", sheet: 1, orientation: "top" },
    { id: 2, name: "Projected", type: "projected", sheet: 1, parent: 1 },
    { id: 3, name: "Detail", type: "detail", sheet: 1, parent: 1, scale: 2, label: "A" },
  ],
  dimensions: [{ id: 1, view: 1 }],
};

function draftingEngine(drawing: unknown = drawingState) {
  const sent: unknown[][] = [];
  const fake = {
    steps: async () => 0,
    partDocumentState: async (doc: number) => (doc === 12 ? { features: [], drawing } : { features: [] }),
    createDrawing: async (...args: unknown[]) => (sent.push(["drawing.create", ...args]), { doc: 12, part: "plate", component: 1, sheet: 1 }),
    addDrawingView: async (...args: unknown[]) => (sent.push(["drawingView.add", ...args]), 4),
    addDrawingDimension: async (...args: unknown[]) => (sent.push(["drawingDimension.add", ...args]), 2),
    listDrawingDimensions: async () => ({
      dimensions: [
        { id: 1, view: 1, type: "horizontal", value: 100.0000001, text: "100" },
        { id: 2, view: 1, type: "diameter", value: 20, text: "Ø20" },
      ],
    }),
    updateSheet: async (...args: unknown[]) => void sent.push(["sheet.update", ...args]),
    drawingViewCurves: async () => ({
      view: 1,
      scale: 0.5,
      origin: [80, 150],
      curves: {
        visibleSharp: [
          { type: "line", start: [80, 150], end: [130, 150], length: 50, source: { type: "edge", name: "edge(a|b)", body: "1" } },
          { type: "circle", start: [130, 165], end: [130, 165], length: 31.4, center: [105, 165], radius: 5, startAngle: 0, endAngle: 360, source: { type: "edge", name: "edge(c)", body: "1" } },
          { type: "line", start: [0, 0], end: [1, 0], length: 1, source: null },
        ],
        visibleSilhouette: [],
        hiddenSharp: [{ type: "line", start: [80, 160], end: [130, 160], length: 50, source: { type: "edge", name: "edge(d)", body: "1" } }],
      },
    }),
  };
  return { sent, fake: fake as unknown as JournalEngine };
}

describe("the drafting methods of the journal API", () => {
  it("makes a drawing of the current part, shows it and acts on it after", async () => {
    const { sent, fake } = draftingEngine();
    const shown: [number, string][] = [];
    const api = journalApi(fake, 4, host(shown));
    expect(await api.newDrawing({ size: "A3", scale: "1:2" })).toEqual({ doc: 12, sheet: 1 });
    expect(shown).toEqual([[12, "plate-drawing"]]);
    expect(await api.currentPart()).toBe(12);
    await api.addView({ orientation: "top", origin: [80, 150] });
    expect(sent).toEqual([
      ["drawing.create", 4, { name: "plate-drawing", partName: "plate", sheet: { size: "A3", scale: "1:2" } }],
      ["drawingView.add", 12, { orientation: "top", origin: [80, 150], type: "base", sheet: 1 }],
    ]);
    await expect(api.newDrawing()).rejects.toThrow("the current document is a drawing: part.usePart(doc) of the part first");
  });

  it("reads sheets, views at the scale they are drawn at, and dimensions with their values", async () => {
    const api = journalApi(draftingEngine().fake, 12, host());
    expect(await api.drawing()).toEqual({
      sheets: [{ id: 1, name: "Sheet 1", size: "A3", width: 420, height: 297, scale: 0.5, projection: "first", views: 3 }],
      views: [
        { id: 1, name: "Top", type: "base", sheet: 1, scale: 0.5, orientation: "top" },
        { id: 2, name: "Projected", type: "projected", sheet: 1, scale: 0.5, parent: 1 },
        { id: 3, name: "Detail", type: "detail", sheet: 1, scale: 2, parent: 1, label: "A" },
      ],
      dimensions: [
        { id: 1, view: 1, type: "horizontal", value: 100, text: "100" },
        { id: 2, view: 1, type: "diameter", value: 20, text: "Ø20" },
      ],
    });
  });

  it("lists the visible curves a dimension takes, and answers a dimension with its value", async () => {
    const { sent, fake } = draftingEngine();
    const api = journalApi(fake, 12, host());
    const { curves } = await api.viewCurves(1);
    expect(curves).toEqual([
      { type: "line", start: [80, 150], end: [130, 150], length: 50, ref: { source: { type: "edge", name: "edge(a|b)", body: "1" } } },
      { type: "circle", start: [130, 165], end: [130, 165], length: 31.4, center: [105, 165], radius: 5, ref: { source: { type: "edge", name: "edge(c)", body: "1" } } },
    ]);
    expect(await api.addDimension({ view: 1, references: [curves[1]!.ref], position: [130, 180] })).toEqual({ id: 2, view: 1, type: "diameter", value: 20, text: "Ø20" });
    expect(sent).toEqual([["drawingDimension.add", 12, { view: 1, references: [curves[1]!.ref], position: [130, 180] }]]);
  });

  it("refuses with what to do: no drawing, an unknown view or sheet, a malformed request", async () => {
    const api = journalApi(draftingEngine().fake, 4, host());
    await expect(api.drawing()).rejects.toThrow("the current document is not a drawing: part.newDrawing() makes one");
    await expect(api.addView({ orientation: "top", origin: [0, 0] })).rejects.toThrow("not a drawing");
    const drawing = journalApi(draftingEngine().fake, 12, host());
    await expect(dispatch(drawing, "addView", [{ orientation: "top" }])).rejects.toThrow("a base view takes origin");
    await expect(dispatch(drawing, "addView", [{ type: "projected", parent: 9, side: "right" }])).rejects.toThrow("takes parent, the id of a view of the drawing: 1 base, 2 projected, 3 detail");
    await expect(dispatch(drawing, "addView", [{ type: "section", parent: 1 }])).rejects.toThrow("a section view takes line: { points");
    await expect(dispatch(drawing, "addView", [{ type: "cutaway", parent: 1 }])).rejects.toThrow("a view type is base, projected, section, detail");
    await expect(dispatch(drawing, "addDimension", [{ view: 1, references: [], position: [0, 0] }])).rejects.toThrow("references are one or two refs of curves from part.viewCurves(view)");
    await expect(dispatch(drawing, "addDimension", [{ view: 7, references: [], position: [0, 0] }])).rejects.toThrow("a dimension takes view, the id of a view of the drawing: 1, 2, 3");
    await expect(dispatch(drawing, "viewCurves", [8])).rejects.toThrow("the drawing has no view 8: its views are 1, 2, 3");
    await expect(dispatch(drawing, "editSheet", [2, { scale: 2 }])).rejects.toThrow("the drawing has no sheet 2: its sheets are 1");
    await expect(dispatch(drawing, "editSheet", [1, { scale: "half" }])).rejects.toThrow('a scale is a number above 0 (0.5) or a ratio "1:2"');
    await expect(dispatch(drawing, "addSheet", [{ size: "A5" }])).rejects.toThrow("a sheet size is A0, A1, A2, A3, A4 or { width, height } in mm");
    await expect(dispatch(drawing, "addSheet", [{ format: "A4" }])).rejects.toThrow("a sheet has no format: it takes name, size, orientation, scale, projection");
  });
});

describe("the annotations, tables and title block of the journal API", () => {
  const note = { id: 5, kind: "note", sheet: 1, state: "upToDate", text: "<W@title>", resolved: "PLATE", origin: [30, 40], box: [30, 35.0000001, 60, 40], items: [] };
  const balloon = { id: 7, kind: "balloon", sheet: 1, view: 1, state: "upToDate", box: [0, 0, 10, 10], items: [{ kind: "text", layer: "", text: "1", at: [5, 5], height: 3.5, fontSize: 5, angle: 0, anchor: "middle" }] };
  const list = { id: 6, kind: "partsList", sheet: 1, state: "upToDate", box: [300, 0, 420, 20], items: [], parts: [{ item: 1, quantity: 1, name: "plate", material: "Steel", description: "", part: "p", cells: [] }] };
  function annotated(annotations: unknown[]) {
    const sent: unknown[][] = [];
    const fields = [
      { key: "title", label: "Title", value: "plate", origin: "model", default: "model", editable: true },
      { key: "scale", label: "Scale", value: "1:2", origin: "sheet", default: "sheet", editable: false },
    ];
    const fake = {
      ...(draftingEngine().fake as unknown as Record<string, unknown>),
      listDrawingAnnotations: async () => ({ annotations }),
      addDrawingAnnotation: async (...args: unknown[]) => (sent.push(["drawingAnnotation.add", ...args]), 5),
      automaticCenterlines: async (...args: unknown[]) => (sent.push(["drawingAnnotation.automatic", ...args]), [5]),
      autoBalloon: async (...args: unknown[]) => (sent.push(["drawingAnnotation.autoBalloon", ...args]), [7]),
      titleBlock: async () => ({ language: "en", fields }),
      updateTitleBlock: async (...args: unknown[]) => void sent.push(["drawing.updateTitleBlock", ...args]),
      updateDrawingDimension: async (...args: unknown[]) => void sent.push(["drawingDimension.update", ...args]),
    };
    return { sent, api: journalApi(fake as unknown as JournalEngine, 12, host()) };
  }

  it("adds a note on the first sheet and reads it with its references read", async () => {
    const { sent, api } = annotated([note]);
    expect(await api.addAnnotation("note", { text: "<W@title>", origin: [30, 40] })).toEqual({ id: 5, kind: "note", sheet: 1, state: "upToDate", box: [30, 35, 60, 40], text: "PLATE" });
    expect(sent).toEqual([["drawingAnnotation.add", 12, { text: "<W@title>", origin: [30, 40], kind: "note", sheet: 1 }]]);
  });

  it("adds centre lines to every view, and balloons once the sheet has a parts list", async () => {
    const { sent, api } = annotated([note, list, balloon]);
    await api.addCenterlines();
    expect(await api.addBalloons(1)).toEqual([{ id: 7, kind: "balloon", sheet: 1, view: 1, state: "upToDate", box: [0, 0, 10, 10], item: "1" }]);
    expect(sent).toEqual([
      ["drawingAnnotation.automatic", 12, [1, 2, 3]],
      ["drawingAnnotation.autoBalloon", 12, 1],
    ]);
    expect((await api.annotations()).find((each) => each.kind === "partsList")?.parts).toEqual([{ item: 1, quantity: 1, name: "plate", material: "Steel", description: "" }]);
    await expect(annotated([note]).api.addBalloons(1)).rejects.toThrow('the sheet has no parts list: part.addAnnotation("partsList", {}) adds one');
  });

  it("fills the typed fields of the title block and refuses those the drawing fills", async () => {
    const { sent, api } = annotated([]);
    expect((await api.setTitleBlock({ title: "Plate" }))[0]).toEqual({ key: "title", label: "Title", value: "plate", editable: true });
    expect(sent).toEqual([["drawing.updateTitleBlock", 12, { title: "Plate" }]]);
    await expect(api.setTitleBlock({ scale: "1:1" })).rejects.toThrow("scale is filled by the drawing (Scale: 1:2); the fields typed are title");
    await expect(api.setTitleBlock({ author: "me" })).rejects.toThrow("the title block has no field author: its fields are title");
  });

  it("edits a dimension and refuses what each kind lacks", async () => {
    const { sent, api } = annotated([note]);
    expect(await api.editDimension(2, { text: "2x Ø20" })).toEqual({ id: 2, view: 1, type: "diameter", value: 20, text: "Ø20" });
    expect(sent).toEqual([["drawingDimension.update", 12, 2, { text: "2x Ø20" }]]);
    await expect(dispatch(api, "editDimension", [9, { text: "x" }])).rejects.toThrow("the drawing has no dimension 9: its dimensions are 1 horizontal 100, 2 diameter 20");
    await expect(dispatch(api, "editDimension", [2, { value: 3 }])).rejects.toThrow("dimension changes have no value: they take position, text");
    await expect(dispatch(api, "editView", [1, { hidden: true }])).rejects.toThrow("view changes have no hidden: they take name, origin, scale, options");
    await expect(dispatch(api, "addAnnotation", ["arrow", {}])).rejects.toThrow("an annotation kind is note, featureControlFrame");
    await expect(dispatch(api, "addAnnotation", ["note", { origin: [1, 1] }])).rejects.toThrow("a note takes text");
    await expect(dispatch(api, "addAnnotation", ["centerMark", { view: 1 }])).rejects.toThrow("a centerMark takes references");
    await expect(dispatch(api, "addAnnotation", ["balloon", { view: 1 }])).rejects.toThrow("a balloon takes leaders");
    await expect(dispatch(api, "addAnnotation", ["crosshatch", { view: 4 }])).rejects.toThrow("the drawing has no view 4: its views are 1, 2, 3");
    await expect(dispatch(api, "removeAnnotation", [9])).rejects.toThrow("the drawing has no annotation 9: its annotations are 5 note");
    await expect(dispatch(api, "removeSheet", [1])).rejects.toThrow("a drawing keeps one sheet");
  });
});
