// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { afterAll, describe, expect, it } from "vitest";

import { EngineClient } from "../src/engine/client";
import { createLlmTools } from "../src/llm/tools";
import { JOURNAL_METHODS } from "../src/macro/api";
import { runScript } from "../src/macro/sandbox";
import { EngineProcess } from "./engineProcess.js";
import { contextWorker } from "./llmEval/harness.js";

const binary = process.env.ENGINE_BIN;
const LONG = 120_000;

const FRAME = `const frame = await part.newPart("cadre_frame");
const s = await part.addProfileSketch({ plane: XY, shapes: [{ type: "rectangle", width: 60, height: 40 }] });
await part.addFeature("extrude", { sketch: s, end: 10 });
await part.usePart(await part.displayedPart());
print(await part.addComponent(frame, "cadre"));`;

describe.skipIf(!binary)("the documents of a session, reached by later runs of the tools", () => {
  const engine = new EngineProcess(binary ?? "");
  const client = new EngineClient(async (request) => (await engine.request(new Uint8Array(request))).buffer);
  afterAll(() => engine.dispose());

  /** The tools on a session whose tabs are `documents`, shown as the window shows them; `named` false makes parts as the window did, without an engine name. */
  const session = async ({ open = true, named = true } = {}) => {
    const documents = [];
    let shown = null;
    if (open) {
      const { doc } = await client.createPart("velo");
      documents.push({ doc, name: "velo" });
      shown = doc;
    }
    const host = {
      get name() {
        return documents.find((each) => each.doc === shown)?.name ?? "part";
      },
      save: async () => undefined,
      createPart: async (name, units) => {
        const doc = named ? (await client.createPart(name, units)).doc : await client.createDocument(units);
        documents.push({ doc, name });
        shown = doc;
        return doc;
      },
      show: async (doc, name) => {
        const known = documents.find((each) => each.doc === doc);
        if (known) known.name = name;
        shown = doc;
      },
      documents: async () => documents.map((each) => ({ ...each })),
    };
    const tools = createLlmTools({
      engine: client,
      doc: () => shown,
      displayed: () => shown,
      host,
      run: (text, _language, call, print, options) => runScript(text, JOURNAL_METHODS, call, print, { ...options, worker: contextWorker, limits: { time: 60_000, steps: 10_000 } }),
    });
    const run = async (code) => {
      const result = await tools.call("run_journal", { code });
      return { result, text: result.content.map((each) => each.text ?? "").join("\n") };
    };
    return { tools, run, documents, shown: () => shown };
  };

  it("names a part newPart made after it, in the assembly that holds it, even made by a host that gives the engine no name", async () => {
    const { run, documents } = await session({ named: false });
    const { result, text } = await run(FRAME);
    expect(result.isError, text).toBeUndefined();
    const assembly = await client.assemblyState(documents[0].doc);
    expect(assembly.components.map((each) => [each.name, each.partName])).toEqual([["cadre", "cadre_frame"]]);
  }, LONG);

  it("reaches in a later run a part an earlier run made, by its doc or its name, lists the documents, and places it again", async () => {
    const { run, documents } = await session();
    expect((await run(FRAME)).result.isError).toBeUndefined();
    const frame = documents[1].doc;
    const { result, text } = await run(`print(JSON.stringify(await part.openDocuments()));
await part.usePart("cadre_frame");
await part.addFeature("block", { dx: 5, dy: 5, dz: 30, origin: [0, 0, 10] });
await part.usePart("velo");
await part.addComponent("cadre_frame", "cadre2", { origin: [0, 0, 50] });
await part.usePart(${frame});
print(await part.currentPart());`);
    expect(result.isError, text).toBeUndefined();
    expect(text).toContain(JSON.stringify([
      { doc: documents[0].doc, name: "velo", kind: "assembly", current: true },
      { doc: frame, name: "cadre_frame", kind: "part", current: false },
    ]));
    expect(text).toContain(`"current":false}]\n${frame}\nchange:`);
    const assembly = await client.assemblyState(documents[0].doc);
    expect(assembly.components.map((each) => [each.name, each.partName])).toEqual([["cadre", "cadre_frame"], ["cadre2", "cadre_frame"]]);
    const state = await client.documentState(frame);
    expect(state.bodies.map((each) => Math.round(each.stats.volume * 1000) / 1000)).toEqual([60 * 40 * 10, 5 * 5 * 30]);
  }, LONG);

  it("refuses a name no open document has, and a document the session never showed, with the list of those it reaches", async () => {
    const { run } = await session();
    const hidden = (await client.createPart("hidden")).doc;
    const unknown = await run('await part.usePart("guidon");');
    expect(unknown.result.isError).toBe(true);
    expect(unknown.text).toContain('no open document is named "guidon"; open documents: ');
    const unseen = await run(`await part.usePart(${hidden});`);
    expect(unseen.result.isError).toBe(true);
    expect(unseen.text).toContain("a journal reaches the documents open in the session");
  }, LONG);

  it("with no part open, explains, then runs a journal on a new empty part that its first newPart names", async () => {
    const { tools, run, documents, shown } = await session({ open: false });
    expect((await tools.call("describe_part", {})).content[0].text).toMatch(/^no part is open/);
    const { result, text } = await run('const made = await part.newPart("cadre");\nawait part.addFeature("block", { dx: 10, dy: 10, dz: 10, origin: [0, 0, 0] });\nprint(made === await part.currentPart());');
    expect(result.isError, text).toBeUndefined();
    expect(text).toContain("printed:\ntrue");
    expect(documents.map((each) => each.name)).toEqual(["cadre"]);
    expect((await client.partDocumentState(shown())).part?.name).toBe("cadre");
    expect((await client.documentState(shown())).bodies[0].stats.volume).toBeCloseTo(1000, 6);
  }, LONG);
});
