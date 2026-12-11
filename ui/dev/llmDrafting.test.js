// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { afterAll, describe, expect, it } from "vitest";

import { EngineClient } from "../src/engine/client";
import { checkedApi } from "../src/llm/checks";
import { summarize, summaryText } from "../src/llm/describe";
import { DIMENSIONS, DRAFTING_EXAMPLES, EDIT_DIMENSION, PARTS_LIST, RESCALE, SECTION_AND_DETAIL, THREE_VIEWS, TITLE_AND_NOTES } from "../src/llm/topics/drafting.topic";
import { asOneStep, dispatch, JOURNAL_METHODS, journalSession } from "../src/macro/api";
import { runScript } from "../src/macro/sandbox";
import { EngineProcess } from "./engineProcess.js";
import { contextWorker } from "./llmEval/harness.js";

const binary = process.env.ENGINE_BIN;
const LONG = 120_000;

/** The plate 100 x 60 x 20 with a hole of 20 through its centre, cut along x through the hole: two rectangles of 40 x 20. */
const CUT = 100 * 20 - 20 * 20;

/** What each example leaves on the drawing: its views by type, the scale of each, the values of its dimensions. */
const MEASURES = {
  [THREE_VIEWS]: { types: ["base", "projected", "projected"], scales: [1, 1, 1], dimensions: [] },
  [DIMENSIONS]: { types: ["base"], scales: [1], dimensions: [100, 60, 20] },
  [SECTION_AND_DETAIL]: { types: ["base", "section", "detail"], scales: [1, 1, 2], dimensions: [] },
  [RESCALE]: { types: ["base"], scales: [0.5], dimensions: [20] },
  [TITLE_AND_NOTES]: { types: ["base"], scales: [1], dimensions: [] },
  [PARTS_LIST]: { types: ["base"], scales: [1], dimensions: [] },
  [EDIT_DIMENSION]: { types: ["base"], scales: [1], dimensions: [20] },
};

/** The box of the visible curves of a view, in sheet mm. */
const extent = (laid) => {
  const points = [...laid.curves.visibleSharp, ...laid.curves.visibleSilhouette].flatMap((each) => (each.type === "circle" ? [[each.center[0] - each.radius, each.center[1] - each.radius], [each.center[0] + each.radius, each.center[1] + each.radius]] : [each.start, each.end]));
  const xs = points.map((each) => each[0]);
  const ys = points.map((each) => each[1]);
  const round = (value) => Math.round(value * 1e6) / 1e6;
  return { width: round(Math.max(...xs) - Math.min(...xs)), height: round(Math.max(...ys) - Math.min(...ys)), min: [round(Math.min(...xs)), round(Math.min(...ys))] };
};

describe("the examples of the drafting topic", () => {
  it("each have their measures pinned below", () => {
    expect(DRAFTING_EXAMPLES.map((each) => each.code).sort()).toEqual(Object.keys(MEASURES).sort());
  });
});

describe.skipIf(!binary)("the examples of the drafting topic, against the real engine", () => {
  const engine = new EngineProcess(binary ?? "");
  const client = new EngineClient(async (request) => (await engine.request(new Uint8Array(request))).buffer);
  afterAll(() => engine.dispose());

  const host = { name: "plate", save: async () => undefined, createPart: async (name, units) => (await client.createPart(name, units)).doc, show: async () => undefined };
  const run = async (text) => {
    const { doc } = await client.createPart("plate");
    const { api, marks } = journalSession(client, doc, host);
    const call = (method, args) => dispatch(checkedApi(api), method, args);
    const printed = [];
    const outcome = await asOneStep(client, doc, () => runScript(text, JOURNAL_METHODS, call, (line) => printed.push(line), { worker: contextWorker, limits: { time: 60_000, steps: 10_000 } }).done, marks);
    return { part: doc, drawing: await api.currentPart(), api, outcome, printed };
  };

  for (const example of DRAFTING_EXAMPLES) {
    it(`draws "${example.title}" with its views, scales and dimension values`, async () => {
      const { part, drawing, outcome, printed } = await run(example.code);
      expect(outcome, `${example.code}\nprinted ${printed.join("\n")}`).toEqual({ kind: "done" });
      expect(drawing).not.toBe(part);
      const state = (await client.documentState(drawing)).drawing;
      const wanted = MEASURES[example.code];
      const scales = [];
      for (const view of state.views) scales.push((await client.drawingViewCurves(drawing, view.id)).scale);
      expect({ types: state.views.map((each) => each.type), scales }).toEqual({ types: wanted.types, scales: wanted.scales });
      const values = (await client.listDrawingDimensions(drawing)).dimensions.map((each) => Math.round(each.value * 1e6) / 1e6);
      expect(values).toEqual(wanted.dimensions);
      expect(printed, printed.join("\n")).toEqual(example.printed);
    }, LONG);
  }

  it("projects the top below the front and the left side on its right in first angle, and cuts the plate across its hole", async () => {
    const three = await run(THREE_VIEWS);
    expect(three.outcome).toEqual({ kind: "done" });
    const [front, below, right] = await Promise.all([1, 2, 3].map(async (at) => extent(await client.drawingViewCurves(three.drawing, (await client.documentState(three.drawing)).drawing.views[at - 1].id))));
    expect(front).toMatchObject({ width: 100, height: 20, min: [60, 200] });
    expect(below).toMatchObject({ width: 100, height: 60 });
    expect(below.min[1] + below.height).toBeLessThan(200);
    expect(right).toMatchObject({ width: 60, height: 20 });
    expect(right.min[0]).toBeGreaterThan(160);
    const section = await run(SECTION_AND_DETAIL);
    const views = (await client.documentState(section.drawing)).drawing.views;
    const cut = await client.drawingViewCurves(section.drawing, views.find((each) => each.type === "section").id);
    expect(Math.abs(cut.regions.reduce((total, each) => total + each.area, 0) - CUT)).toBeLessThan(1e-6);
  }, LONG);

  it("describes the drawing: its sheet, views and dimensions with their values", async () => {
    const { drawing, outcome } = await run(DIMENSIONS);
    expect(outcome).toEqual({ kind: "done" });
    const state = await client.documentState(drawing);
    const { dimensions } = await client.listDrawingDimensions(drawing);
    const text = summaryText(summarize("plate-drawing", state, null, [], { dimensions }));
    expect(text).toMatch(/^drawing plate-drawing, mm\n/);
    expect(text).toMatch(/sheets \(1\):\n {2}\d+ "[^"]+" 420 x 297 mm, scale 1, 1 view\n/);
    expect(text).toMatch(/dimensions \(3\):\n {2}\d+ horizontal 100 "100" in view \d+\n {2}\d+ vertical 60 "60" in view \d+\n {2}\d+ diameter 20 "[^"]*20" in view \d+/);
  }, LONG);
});
