// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { afterAll, describe, expect, it } from "vitest";

import { EngineClient } from "../src/engine/client";
import { checkedApi } from "../src/llm/checks";
import { FILE_EXAMPLES, SAVED_AS_REOPENED, STEP_REOPENED } from "../src/llm/topics/files.topic";
import { asOneStep, dispatch, JOURNAL_METHODS, journalSession } from "../src/macro/api";
import { runScript } from "../src/macro/sandbox";
import { EngineProcess } from "./engineProcess.js";
import { contextWorker } from "./llmEval/harness.js";
import { memoryFiles } from "./memoryFiles.js";

const binary = process.env.ENGINE_BIN;
const LONG = 120_000;
/** The plate 60 x 40 x 10 less its hole of 8: six planes and the bore. */
const VOLUME = 60 * 40 * 10 - Math.PI * 16 * 10;
const FACES = 7;
const near = (value, expected) => Math.abs(value - expected) <= 1e-6 * expected;

describe("the examples of the files topic", () => {
  it("are the two measured below", () => {
    expect(FILE_EXAMPLES.map((each) => each.code)).toEqual([STEP_REOPENED, SAVED_AS_REOPENED]);
  });
});

describe.skipIf(!binary)("the examples of the files topic, against the real engine", () => {
  const engine = new EngineProcess(binary ?? "");
  const client = new EngineClient(async (request) => (await engine.request(new Uint8Array(request))).buffer);
  afterAll(() => engine.dispose());

  const run = async (text, accept = true) => {
    const shown = [];
    const files = memoryFiles(client, { accept, shown });
    const host = { name: "plate", save: async () => undefined, createPart: async (name, units) => (await client.createPart(name, units)).doc, show: async () => undefined, download: files.download, files };
    const { doc } = await client.createPart("plate");
    const { api, marks } = journalSession(client, doc, host);
    const call = (method, args) => dispatch(checkedApi(api), method, args);
    const printed = [];
    const outcome = await asOneStep(client, doc, () => runScript(text, JOURNAL_METHODS, call, (line) => printed.push(line), { worker: contextWorker, limits: { time: 60_000, steps: 10_000 } }).done, marks);
    return { doc, api, outcome, printed, files, shown };
  };
  const measured = async (doc) => {
    const state = await client.documentState(doc);
    const solids = state.bodies.filter((each) => (each.kind ?? "solid") === "solid");
    return { solids: solids.length, valid: solids.every((each) => each.stats.valid), volume: solids[0]?.stats.volume ?? 0, features: state.features.map((each) => each.type) };
  };

  it("opens the STEP the plate was exported to as a part of its own, one body of the same volume and faces", async () => {
    const { doc, api, outcome, printed, files, shown } = await run(STEP_REOPENED);
    expect(outcome, printed.join("\n")).toEqual({ kind: "done" });
    expect(files.asked).toEqual([{ action: "open", path: "plate.step", format: "STEP", replaces: false }]);
    const opened = await api.currentPart();
    expect(shown).toEqual([opened]);
    expect(opened).not.toBe(doc);
    const read = await measured(opened);
    expect({ solids: read.solids, valid: read.valid }).toEqual({ solids: 1, valid: true });
    expect(read.features.some((each) => /^import/.test(each)), read.features.join(", ")).toBe(true);
    expect(near(read.volume, VOLUME), `volume ${read.volume}`).toBe(true);
    expect((await api.findFaces()).names).toHaveLength(FACES);
    expect(printed).toEqual([`plate (STEP): volume ${VOLUME.toFixed(1)}, was ${VOLUME.toFixed(1)}, ${FACES} faces`]);
  }, LONG);

  it("saves the plate under another name and opens the copy with its history, the same volume and faces", async () => {
    const { doc, outcome, printed, files, shown } = await run(SAVED_AS_REOPENED);
    expect(outcome, printed.join("\n")).toEqual({ kind: "done" });
    expect(files.asked).toEqual([
      { action: "saveAs", path: "plate-copy.mprt", format: "Monge3D part", replaces: false },
      { action: "open", path: "plate-copy.mprt", format: "Monge3D part", replaces: false },
    ]);
    expect([...files.stored.keys()]).toEqual(["plate-copy.mprt"]);
    const copy = await measured(shown[0]);
    expect(copy.features).toEqual((await measured(doc)).features);
    expect(near(copy.volume, VOLUME), `volume ${copy.volume}`).toBe(true);
    expect(printed).toEqual([`plate-copy.mprt: volume ${VOLUME.toFixed(1)} and ${VOLUME.toFixed(1)}, ${FACES} faces`]);
  }, LONG);

  it("says when Save As replaces a file, and leaves every file as it was when the user says no", async () => {
    const { outcome, printed, files } = await run(`${SAVED_AS_REOPENED}\nprint(JSON.stringify(await part.saveAs("plate-copy.mprt")));`, (request) => request.replaces !== true);
    expect(outcome, printed.join("\n")).toEqual({ kind: "done" });
    expect(files.asked.at(-1)).toEqual({ action: "saveAs", path: "plate-copy.mprt", format: "Monge3D part", replaces: true });
    expect(JSON.parse(printed.at(-1))).toEqual({ declined: "the user said no: plate-copy.mprt was not saved. Do not ask again unless they ask for it" });
    expect([...files.stored.keys()]).toEqual(["plate-copy.mprt"]);
  }, LONG);
});
