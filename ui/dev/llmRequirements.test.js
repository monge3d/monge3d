// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { afterAll, describe, expect, it } from "vitest";

import { EngineClient } from "../src/engine/client";
import { createLlmTools } from "../src/llm/tools";
import { PLATE_REQUIREMENTS, PLATE_RIGHT, PLATE_RIGHT_VERDICT, PLATE_WRONG, PLATE_WRONG_VERDICT } from "../src/llm/topics/requirements.topic";
import { JOURNAL_METHODS } from "../src/macro/api";
import { runScript } from "../src/macro/sandbox";
import { EngineProcess } from "./engineProcess.js";
import { contextWorker } from "./llmEval/harness.js";

const binary = process.env.ENGINE_BIN;
const LONG = 120_000;

/** A plate 60 x 40 x 10 bored 20 at (30, 20) and an axle of 19 through it on the bore's axis: a radial gap of (20 - 19) / 2. */
const PLATE_AND_AXLE = `const assembly = await part.currentPart();
const plate = await part.newPart("plaque");
await part.addFeature("block", { dx: 60, dy: 40, dz: 10 });
await part.addFeature("cylinder", { point: [30, 20, -1], diameter: 20, height: 12, boolean: "subtract" });
const axle = await part.newPart("axe");
await part.addFeature("cylinder", { diameter: 19, height: 40 });
await part.usePart(assembly);
await part.addComponent(plate, "plaque");
await part.addComponent(axle, "axe", { origin: [30, 20, -15] });`;

describe.skipIf(!binary)("requirements set before building, run after every journal on the real engine", () => {
  const engine = new EngineProcess(binary ?? "");
  const client = new EngineClient(async (request) => (await engine.request(new Uint8Array(request))).buffer);
  afterAll(() => engine.dispose());

  /** The tools on a part of its own; parts a journal makes are reached through the host and never become the work part. */
  const session = async () => {
    const { doc } = await client.createPart("piece");
    const documents = [{ doc, name: "piece" }];
    const host = {
      name: "piece",
      save: async () => undefined,
      createPart: async (name, units) => {
        const made = (await client.createPart(name, units)).doc;
        documents.push({ doc: made, name });
        return made;
      },
      show: async () => undefined,
      documents: async () => documents.map((each) => ({ ...each })),
    };
    const tools = createLlmTools({
      engine: client,
      doc: () => doc,
      host,
      run: (text, _language, call, print, options) => runScript(text, JOURNAL_METHODS, call, print, { ...options, worker: contextWorker, limits: { time: 60_000, steps: 10_000 } }),
    });
    const call = async (name, args = {}) => {
      const result = await tools.call(name, args);
      return { result, text: result.content.map((each) => each.text ?? "").join("\n"), last: result.content.at(-1)?.text ?? "" };
    };
    return { call, doc };
  };

  it("fails the plate read wrongly with what it has instead, then passes it read right", async () => {
    const { call } = await session();
    const set = await call("set_requirements", { checks: PLATE_REQUIREMENTS });
    expect(set.result.isError, set.text).toBeUndefined();
    expect(set.text).toMatch(/^5 requirements set, checked after each run_journal\nrequirements: 0\/5 pass; /);
    const wrong = await call("run_journal", { code: PLATE_WRONG });
    expect(wrong.result.isError, wrong.text).toBeUndefined();
    expect(wrong.last).toBe(PLATE_WRONG_VERDICT);
    expect((await call("undo")).result.isError).toBeUndefined();
    const right = await call("run_journal", { code: PLATE_RIGHT });
    expect(right.last, right.text).toBe(PLATE_RIGHT_VERDICT);
    const again = await call("check_requirements");
    expect(again.text.split("\n")).toEqual([PLATE_RIGHT_VERDICT, "pass solids: 1 solid", "pass valid: valid, no failed feature", "pass box: box 100 x 80 x any", "pass holes: 4 M6 tapped holes at (-15, -15) (15, -15) (15, 15) (-15, 15) from the middle", "pass chamfer: four corners chamfered 2 along the thickness"]);
  }, LONG);

  it("refuses requirements written wrongly, saying which and the form expected, and reads none before they are set", async () => {
    const { call } = await session();
    expect((await call("check_requirements")).text).toMatch(/^no requirements set: set_requirements/);
    expect((await call("set_requirements", { checks: "holes" })).text).toMatch(/^checks is a list of requirements, each an object of one key/);
    expect((await call("set_requirements", { checks: [{ solids: 1 }, { hole: { count: 4 } }] })).text).toMatch(/^checks\[1\]: no requirement hole; forms: solids, valid, box, volume, mass, material, expressions, holes, chamfer, round, follows, placed, clearance, solved, dof;/);
    const count = await call("set_requirements", { checks: [{ holes: { count: "4" } }] });
    expect(count.result.isError).toBe(true);
    expect(count.text).toMatch(/^checks\[0\]: holes.count is a whole number; expected \{ holes: \{ count: 4/);
    expect((await call("set_requirements", { checks: [{ chamfer: { edges: "top", distance: 2 } }] })).text).toMatch(/^checks\[0\]: chamfer.edges is "thickness"/);
    expect((await call("set_requirements", { checks: [{ solids: 1, valid: true }] })).text).toMatch(/^checks\[0\]: .* is not an object of one key/);
    expect((await call("set_requirements", { checks: [] })).text).toBe("requirements cleared");
  }, LONG);

  it("tries a design value without leaving a step of Undo, and fails one that drives nothing", async () => {
    const { call, doc } = await session();
    await call("set_requirements", { checks: [{ follows: { L: 120 } }, { expressions: { L: 100 } }] });
    const steps = await client.steps(doc);
    const linked = await call("run_journal", { code: 'await part.addExpression("L", "100", "length");\nawait part.addFeature("block", { dx: "L", dy: 20, dz: 10 });' });
    expect(linked.last, linked.text).toBe("requirements: 2/2 pass");
    expect(await client.steps(doc)).toBe(steps + 1);
    expect((await client.documentState(doc)).expressions.find((each) => each.name === "L")?.value).toBe(100);
    await call("undo");
    const fixed = await call("run_journal", { code: 'await part.addExpression("L", "100", "length");\nawait part.addFeature("block", { dx: 100, dy: 20, dz: 10 });' });
    expect(fixed.last).toBe("requirements: 1/2 pass; follows: L = 120 changes nothing");
    expect(await client.steps(doc)).toBe(steps + 1);
  }, LONG);

  it("reads the displayed assembly for places and clearances", async () => {
    const { call } = await session();
    await call("set_requirements", { checks: [{ placed: { component: "axe", at: [30, 20, -15] } }, { clearance: { between: ["plaque", "axe"], min: 0.4 } }, { clearance: { between: ["plaque", "axe"], min: 1 } }, { placed: { component: "vis", at: [0, 0, 0] } }] });
    const built = await call("run_journal", { code: PLATE_AND_AXLE });
    expect(built.result.isError, built.text).toBeUndefined();
    expect(built.last).toBe("requirements: 2/4 pass; clearance: gap 0.50 mm (clear); placed: no component vis; components axe plaque");
  }, LONG);
});
