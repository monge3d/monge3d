// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { afterAll, describe, expect, it } from "vitest";

import { EngineClient } from "../src/engine/client";
import { checkedApi } from "../src/llm/checks";
import { summarize, summaryText } from "../src/llm/describe";
import { DATUMS_AND_FRAMES, PLATE_DIMENSIONS, PMI_EXAMPLES } from "../src/llm/topics/pmi.topic";
import { asOneStep, dispatch, JOURNAL_METHODS, journalSession } from "../src/macro/api";
import { runScript } from "../src/macro/sandbox";
import { EngineProcess } from "./engineProcess.js";
import { contextWorker } from "./llmEval/harness.js";

const binary = process.env.ENGINE_BIN;
const LONG = 120_000;

/** What each example keeps: the types of its PMI in order, and the value of each dimension by name. */
const KEPT = {
  "a plate dimensioned: a toleranced length, a hole's diameter, a corner's radius": { types: ["linear", "radial", "radial"], values: { "Linear (1)": 80, "Radial (1)": 12, "Radial (2)": 5 } },
  "datums, a flatness and a parallelism, and a position frame stacked under the hole's diameter": {
    types: ["datumFeature", "datumFeature", "featureControlFrame", "featureControlFrame", "radial", "featureControlFrame"],
    values: { "Radial (1)": 12 },
  },
  "a general note, a label on a face, and a surface finish": { types: ["note", "note", "surfaceFinish"], values: {} },
  "three point targets of datum A, an area target of datum B, a note on the plane of a face": { types: ["datumTarget", "datumTarget", "datumTarget", "datumTarget", "note"], values: {} },
};

describe("the examples of the PMI topic", () => {
  it("each have what they keep pinned below", () => {
    expect(PMI_EXAMPLES.map((each) => each.title).sort()).toEqual(Object.keys(KEPT).sort());
  });
});

describe.skipIf(!binary)("the examples of the PMI topic, against the real engine", () => {
  const engine = new EngineProcess(binary ?? "");
  const client = new EngineClient(async (request) => (await engine.request(new Uint8Array(request))).buffer);
  afterAll(() => engine.dispose());

  const host = { name: "plate", save: async () => undefined, createPart: async (name, units) => (await client.createPart(name, units)).doc, show: async () => undefined };
  const run = async (text, start) => {
    const doc = start ?? (await client.createPart("plate")).doc;
    const { api, marks } = journalSession(client, doc, host);
    const call = (method, args) => dispatch(checkedApi(api), method, args);
    const printed = [];
    const outcome = await asOneStep(client, doc, () => runScript(text, JOURNAL_METHODS, call, (line) => printed.push(line), { worker: contextWorker, limits: { time: 60_000, steps: 10_000 } }).done, marks);
    return { doc, api, outcome, printed };
  };

  for (const example of PMI_EXAMPLES) {
    it(`builds "${example.title}" and reads it back measured`, async () => {
      const { doc, api, outcome, printed } = await run(example.code);
      expect(outcome, `${example.code}\nprinted ${printed.join("\n")}`).toEqual({ kind: "done" });
      expect(printed).toEqual(example.printed);
      const read = await api.pmi();
      const wanted = KEPT[example.title];
      expect(read.map((each) => each.type)).toEqual(wanted.types);
      expect(read.filter((each) => each.error !== undefined || each.retained !== undefined)).toEqual([]);
      for (const [name, value] of Object.entries(wanted.values)) expect(read.find((each) => each.name === name)?.value, name).toBeCloseTo(value, 6);
      expect((await client.documentState(doc)).pmi).toHaveLength(wanted.types.length);
    }, LONG);
  }

  it("measures a dimension again when the model changes, and retains it when its face is gone", async () => {
    const { doc, api, outcome } = await run(PLATE_DIMENSIONS);
    expect(outcome).toEqual({ kind: "done" });
    expect((await api.pmi()).find((each) => each.name === "Linear (1)")).toMatchObject({ value: 80, tolerance: { type: "equalBilateral", upper: 0.1 } });
    await api.editFeature(1, { origin: [0, 0, 0], dx: 100, dy: 50, dz: 10 });
    expect((await api.pmi()).find((each) => each.name === "Linear (1)")?.value).toBeCloseTo(100, 6);
    await api.suppressFeature(2);
    const hole = (await api.pmi()).find((each) => each.name === "Radial (1)");
    expect(hole?.retained, JSON.stringify(hole)).toEqual(expect.any(String));
    await api.suppressFeature(2, false);
    expect((await api.pmi()).find((each) => each.name === "Radial (1)")).toMatchObject({ value: 12 });
    expect(await client.documentState(doc)).toHaveProperty("pmi.length", 3);
  }, LONG);

  it("replaces a PMI added again under its name, deletes one by name, and refuses what the engine refuses with why", async () => {
    const { api, outcome } = await run(DATUMS_AND_FRAMES);
    expect(outcome).toEqual({ kind: "done" });
    const top = { type: "face", name: "box:1:zmax" };
    await api.addPmi("featureControlFrame", { name: "Feature Control Frame (1)", refs: [top], characteristic: "flatness", tolerance: 0.02 });
    const after = await api.pmi();
    expect(after).toHaveLength(6);
    expect(after.find((each) => each.name === "Feature Control Frame (1)")).toMatchObject({ characteristic: "flatness", tolerance: "0.02" });
    await api.removePmi("feature control frame (2)");
    expect((await api.pmi()).map((each) => each.name)).not.toContain("Feature Control Frame (2)");
    await expect(api.removePmi("nope")).rejects.toThrow(/^no PMI nope; the PMI are "Datum Feature Symbol \(1\)"/);
    await expect(api.addPmi("featureControlFrame", { refs: [top], characteristic: "flatness", tolerance: 0.05, datums: ["A"] })).rejects.toThrow(/datum/i);
    await expect(api.addPmi("datumFeature", { refs: [top], letter: "A" })).rejects.toThrow(/datum A is already a datum feature/);
    await expect(api.addPmi("radial", { refs: [top] })).rejects.toThrow(/radial dimension is on one circular edge, cylindrical face or spherical face/);
    await expect(api.addPmi("balloon", { refs: [top] })).rejects.toThrow(/^a PMI type is linear, radial/);
    await expect(api.addPmi("linear", { refs: [top], value: 3 })).rejects.toThrow(/^a linear PMI takes refs, method, tolerance, precision, name, views, alternate, planeOn, not value/);
    expect(await api.pmi()).toHaveLength(5);
  }, LONG);

  it("describes each PMI with what it reads", async () => {
    const { doc, outcome } = await run(DATUMS_AND_FRAMES);
    expect(outcome).toEqual({ kind: "done" });
    const listed = (await journalSession(client, doc, host).api.pmi());
    const text = summaryText(summarize("plate", await client.documentState(doc), null, [], { pmi: listed }));
    for (const line of [
      "pmi (7):\n  2 datumFeature, 3 featureControlFrame, 1 radial",
      '  "Datum Feature Symbol (1)" datumFeature letter A on face box:1:zmin',
      '  "Feature Control Frame (2)" featureControlFrame parallelism 0.1, datums A on face box:1:zmax',
      '  "Feature Control Frame (3)" featureControlFrame position diameter 0.2 M, datums A B on dimension "Radial (1)"',
    ])
      expect(text).toContain(line);
    expect(text).toMatch(/ {2}"Radial \(1\)" radial value 12( reads "[^"]+")? on face \S+/);
  }, LONG);
});
