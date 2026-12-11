// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { afterAll, describe, expect, it } from "vitest";

import { EngineClient } from "../src/engine/client";
import { checkedApi } from "../src/llm/checks";
import { summarize, summaryText } from "../src/llm/describe";
import { L_BRACKET, SHEET_METAL_EXAMPLES } from "../src/llm/topics/sheetmetal.topic";
import { asOneStep, dispatch, JOURNAL_METHODS, journalSession } from "../src/macro/api";
import { flatPatternSummary } from "../src/macro/sheetMetal";
import { runScript } from "../src/macro/sandbox";
import { EngineProcess } from "./engineProcess.js";
import { contextWorker } from "./llmEval/harness.js";

const binary = process.env.ENGINE_BIN;
const LONG = 120_000;
const { PI } = Math;

// Thickness 2, inside radius 2, neutral factor 0.33: the flat length of a bend is (R + K T) times its angle.
const T = 2;
const R = 2;
const K = 0.33;
const allowance = (degrees, t = T) => (R + K * t) * (degrees * PI) / 180;
/** The material of a formed bend: a ring of radii R and R + T over its angle, along its width. */
const formedBend = (degrees, width, t = T) => ((((R + t) ** 2 - R ** 2) / 2) * (degrees * PI)) / 180 * width;
const HOLE = PI * 9;

/** The L bracket at thickness t: the base cut back by R + t under the flange, the flange 30 from the inner sharp, a hole in each leg. */
const bracketVolume = (t) => ((60 - R - t) * 40 - HOLE) * t + formedBend(90, 40, t) + ((30 - R) * 40 - HOLE) * t;

/** The tray's base, 100 x 60 less a square of 3 at each corner, and the edges its four flanges stand on. */
const TRAY_BASE = 100 * 60 - 4 * 9;
const TRAY_RIM = 2 * (94 + 54);

/** What each example builds: the volume of the sheet metal body, the bends, the blank sorted, and the flat solid when there is one. */
const MEASURES = {
  "an L bracket in 2 mm sheet, a hole in each leg, and its blank": { formed: bracketVolume(T), bends: 1, blank: [40, 56 + allowance(90) + 28], cutouts: 2 },
  "a tray: four flanges outside a base with its corners relieved, and its flat solid": {
    formed: TRAY_BASE * T + formedBend(90, TRAY_RIM) + 15 * T * TRAY_RIM,
    flat: (TRAY_BASE + TRAY_RIM * (allowance(90) + 15)) * T,
    bends: 4,
  },
  "a flange hemmed at its free end, two corners of the base rounded": {
    formed: 100 * 50 * T + formedBend(90, 100) + 20 * T * 100 + formedBend(180, 100) + 8 * T * 100 - 2 * (25 - 25 * PI / 4) * T,
    bends: 2,
    blank: [50 + allowance(90) + 20 + allowance(180) + 8, 100].sort((a, b) => a - b),
  },
  "a bend and a jog along sketch lines": { formed: 120 * 40 * T + 3 * (formedBend(90, 40) - allowance(90) * 40 * T), bends: 3, blank: [40, 120] },
};

const FORMING = ["sheetFlange", "sheetHem", "sheetBend", "sheetJog", "sheetContourFlange"];
const near = (value, expected, tolerance = 1e-5) => Math.abs(value - expected) <= tolerance * Math.abs(expected);

describe("the examples of the sheet metal topic", () => {
  it("each have their measures pinned below", () => {
    expect(SHEET_METAL_EXAMPLES.map((each) => each.title).sort()).toEqual(Object.keys(MEASURES).sort());
  });
});

describe.skipIf(!binary)("the examples of the sheet metal topic, against the real engine", () => {
  const engine = new EngineProcess(binary ?? "");
  const client = new EngineClient(async (request) => (await engine.request(new Uint8Array(request))).buffer);
  afterAll(() => engine.dispose());

  const host = { name: "sheet", save: async () => undefined, createPart: async (name, units) => (await client.createPart(name, units)).doc, show: async () => undefined };
  const run = async (text) => {
    const { doc } = await client.createPart("sheet");
    const { api, marks } = journalSession(client, doc, host);
    const call = (method, args) => dispatch(checkedApi(api), method, args);
    const printed = [];
    const outcome = await asOneStep(client, doc, () => runScript(text, JOURNAL_METHODS, call, (line) => printed.push(line), { worker: contextWorker, limits: { time: 60_000, steps: 10_000 } }).done, marks);
    // What the journal saw when it failed: the names it could have used.
    const names = outcome.kind === "done" ? "" : JSON.stringify(await client.entityNames(doc));
    return { doc, api, outcome, printed, names };
  };
  const measured = async (doc) => {
    const state = await client.documentState(doc);
    const solids = state.bodies.filter((each) => (each.kind ?? "solid") === "solid");
    const bends = state.features.filter((each) => FORMING.includes(each.type) && !each.suppressed).reduce((total, each) => total + (each.info.sheetMetal?.bends?.length ?? 0), 0);
    const flatSolid = state.features.find((each) => each.type === "sheetFlatSolid");
    return {
      state,
      failed: state.features.filter((each) => each.error !== "").map((each) => `${each.id} ${each.type}: ${each.error}`),
      valid: solids.every((each) => each.stats.valid),
      formed: solids[0]?.stats.volume ?? 0,
      flat: flatSolid ? (solids.find((each) => each.name === String(flatSolid.id))?.stats.volume ?? 0) : null,
      bends,
    };
  };

  for (const example of SHEET_METAL_EXAMPLES) {
    it(`builds "${example.title}" with the volumes, bends and blank of the bend allowance`, async () => {
      const { doc, outcome, printed, names } = await run(example.code);
      expect(outcome, `${example.code}\nprinted ${printed.join("\n")}\nnames ${names}`).toEqual({ kind: "done" });
      const { state, failed, valid, formed, flat, bends } = await measured(doc);
      const wanted = MEASURES[example.title];
      expect({ failed, valid, bends }).toEqual({ failed: [], valid: true, bends: wanted.bends });
      expect(near(formed, wanted.formed), `formed ${formed}, expected ${wanted.formed}; printed ${printed.join(" ")}`).toBe(true);
      if (wanted.flat !== undefined) expect(near(flat ?? 0, wanted.flat), `flat ${flat}, expected ${wanted.flat}`).toBe(true);
      if (wanted.blank) {
        const pattern = flatPatternSummary(state.features);
        const blank = [pattern.width, pattern.height].sort((a, b) => a - b);
        expect(blank.every((each, at) => Math.abs(each - wanted.blank[at]) < 1e-3), `blank ${blank}, expected ${wanted.blank}`).toBe(true);
        expect(pattern.bends).toHaveLength(wanted.bends);
        if (wanted.cutouts !== undefined) expect(pattern.interiorCutouts).toBe(wanted.cutouts);
      }
    }, LONG);
  }

  it("rebuilds every feature of the L bracket with the thickness of the preferences, and describes its sheet metal", async () => {
    const { doc, api, outcome } = await run(L_BRACKET);
    expect(outcome).toEqual({ kind: "done" });
    const text = summaryText(summarize("sheet", await client.documentState(doc), null, []));
    expect(text).toMatch(/thickness 2, bend radius 2, neutral factor 0\.33, \d+ sheet metal features, 1 bend\n {2}\d+ flange length 30, angle 90\n {2}flat pattern feature \d+, 1 bend, blank 88\.178\d? x 40/);
    await api.setSheetMetalPreferences({ thickness: 3 });
    const { failed, valid, formed, state } = await measured(doc);
    expect({ failed, valid }).toEqual({ failed: [], valid: true });
    expect(near(formed, bracketVolume(3)), `formed ${formed}, expected ${bracketVolume(3)}`).toBe(true);
    const pattern = flatPatternSummary(state.features);
    const blank = [pattern.width, pattern.height].sort((a, b) => a - b);
    expect(Math.abs(blank[1] - (55 + allowance(90, 3) + 28)) < 1e-3, `blank ${blank}`).toBe(true);
    expect(await api.sheetMetalPreferences()).toMatchObject({ thickness: 3, radius: 2, neutralFactor: 0.33 });
  }, LONG);
});
