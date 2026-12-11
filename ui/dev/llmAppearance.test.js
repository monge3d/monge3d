// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { afterAll, describe, expect, it } from "vitest";

import { EngineClient } from "../src/engine/client";
import { checkedApi } from "../src/llm/checks";
import { summarize, summaryText } from "../src/llm/describe";
import { ALUMINIUM_MASS, PAINTED_PLATE, PAINTED_SCREWS } from "../src/llm/topics/appearance.topic";
import { asOneStep, dispatch, JOURNAL_METHODS, journalSession } from "../src/macro/api";
import { runScript } from "../src/macro/sandbox";
import { EngineProcess } from "./engineProcess.js";
import { contextWorker } from "./llmEval/harness.js";

const binary = process.env.ENGINE_BIN;
const LONG = 120_000;
const RED = [214 / 255, 84 / 255, 84 / 255];
const near = (value, expected) => Math.abs(value - expected) <= 1e-6 * Math.abs(expected);
const nearColor = (color, expected) => color.length === 3 && color.every((each, at) => Math.abs(each - expected[at]) < 1e-3);

describe.skipIf(!binary)("the appearance topic's examples, read back from the real engine's state", () => {
  const engine = new EngineProcess(binary ?? "");
  const client = new EngineClient(async (request) => (await engine.request(new Uint8Array(request))).buffer);
  afterAll(() => engine.dispose());

  const run = async (text) => {
    const host = { name: "plate", save: async () => undefined, createPart: async (name, units) => (await client.createPart(name, units)).doc, show: async () => undefined };
    const { doc } = await client.createPart("plate");
    const { api, marks } = journalSession(client, doc, host);
    const printed = [];
    const outcome = await asOneStep(client, doc, () => runScript(text, JOURNAL_METHODS, (method, args) => dispatch(checkedApi(api), method, args), (line) => printed.push(line), { worker: contextWorker, limits: { time: 60_000, steps: 10_000 } }).done, marks);
    return { doc, api, outcome, printed };
  };

  it("paints the body red, its top face translucent and its bore in brushed steel, and describe_part says so in one line", async () => {
    const { doc, outcome, printed } = await run(PAINTED_PLATE);
    expect(outcome, printed.join("\n")).toEqual({ kind: "done" });
    const state = await client.documentState(doc);
    expect(state.bodies).toHaveLength(1);
    const [body] = state.bodies;
    expect(nearColor(body.attributes.color, RED)).toBe(true);
    const own = Object.entries(body.attributes.faceDisplay ?? {});
    expect(own).toHaveLength(1);
    expect(own[0][0]).toMatch(/:zmax$/);
    expect(own[0][1]).toMatchObject({ translucency: 40 });
    expect(nearColor(own[0][1].color, [0x33 / 255, 0x66 / 255, 0xcc / 255])).toBe(true);
    expect((body.visual?.faces ?? []).map((each) => each.material.name).filter(Boolean)).toEqual(["Brushed Steel"]);
    expect(body.stats).toMatchObject({ faces: 7, valid: true });
    expect(near(body.stats.volume, 80 * 50 * 10 - Math.PI * 25 * 10)).toBe(true);
    const text = summaryText(summarize("plate", state, null, []));
    expect(text).toContain(`looks (1):\n  body ${body.name}: color Red, 2 faces of their own`);
  }, LONG);

  it("paints both screws of the assembly red over their part, the plate's part untouched", async () => {
    const { doc, outcome, printed } = await run(PAINTED_SCREWS);
    expect(outcome, printed.join("\n")).toEqual({ kind: "done" });
    const components = (await client.assemblyState(doc)).components;
    const screws = components.filter((each) => each.partName === "vis");
    expect(screws).toHaveLength(2);
    for (const each of screws) expect(nearColor(each.color, RED), each.name).toBe(true);
    const plate = components.find((each) => each.partName === "platine");
    expect(plate.color).toBeUndefined();
    expect(plate.visualMaterial?.name).toBe("Anodized Aluminium Blue");
    for (const each of components) expect((await client.documentState(each.doc)).bodies.every((body) => !body.attributes?.color)).toBe(true);
  }, LONG);

  it("weighs the plate by the library's density of aluminium 6061, then by its own material's", async () => {
    const { doc, api, outcome, printed } = await run(ALUMINIUM_MASS);
    expect(outcome, printed.join("\n")).toEqual({ kind: "done" });
    const library = (await client.materialLibrary()).find((each) => /6061/.test(each.name));
    expect(library).toMatchObject({ name: "Aluminium 6061-T6", density: 2700 });
    const state = await client.documentState(doc);
    expect(state.materials.part).toBe("Aluminium 6061-T6");
    expect(state.materials.local.find((each) => each.name === "Cast aluminium")).toMatchObject({ density: 2650, youngsModulus: library.youngsModulus });
    expect(state.bodies[0].material).toMatchObject({ name: "Cast aluminium", source: "body", density: 2650, densitySource: "material" });
    const { mass } = await api.measureBody();
    expect(near(mass, 100 * 60 * 10 * 2650e-9)).toBe(true);
  }, LONG);

  it("gives a body without a material a density of its own, in kg/m3, which its mass follows", async () => {
    const { api, outcome, printed } = await run('await part.addFeature("block", { dx: 10, dy: 10, dz: 10 });');
    expect(outcome, printed.join("\n")).toEqual({ kind: "done" });
    const [body] = (await api.findBodies()).names;
    await api.setDensity(body, 1000);
    expect(near((await api.measureBody()).mass, 1e-3)).toBe(true);
    expect((await api.looks()).bodies[0]).toMatchObject({ density: 1000, densitySource: "body" });
    await api.assignMaterial("Steel S235JR", [body]);
    await expect(api.setDensity(body, 1000)).rejects.toThrow(`${body} weighs by its material Steel S235JR`);
  }, LONG);
});
