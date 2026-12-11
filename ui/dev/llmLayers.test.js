// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { afterAll, describe, expect, it } from "vitest";

import { EngineClient } from "../src/engine/client";
import { checkedApi } from "../src/llm/checks";
import { HIDE_FEATURES, SCREWS_LAYER } from "../src/llm/topics/layers.topic";
import { asOneStep, dispatch, JOURNAL_METHODS, journalSession } from "../src/macro/api";
import { runScript } from "../src/macro/sandbox";
import { EngineProcess } from "./engineProcess.js";
import { contextWorker } from "./llmEval/harness.js";

const binary = process.env.ENGINE_BIN;
const LONG = 60_000;

describe.skipIf(!binary)("the layers topic's methods, against the real engine", () => {
  const engine = new EngineProcess(binary ?? "");
  const client = new EngineClient(async (request) => (await engine.request(new Uint8Array(request))).buffer);
  afterAll(() => engine.dispose());

  const session = async (name) => {
    const { doc } = await client.createPart(name);
    const host = { name, save: async () => undefined, createPart: async (part, units) => (await client.createPart(part, units)).doc, show: async () => undefined };
    return { doc, ...journalSession(client, doc, host) };
  };

  it("keeps the screws' layer, its status and the titles in the part saved and opened again", async () => {
    const { doc, api, marks } = await session("plate");
    const output = [];
    const call = (method, args) => dispatch(checkedApi(api), method, args);
    const outcome = await asOneStep(client, doc, () => runScript(SCREWS_LAYER, JOURNAL_METHODS, call, (line) => output.push(line), { worker: contextWorker }).done, marks);
    expect(outcome, output.join("\n")).toEqual({ kind: "done" });
    const { doc: again } = await client.openFile((await client.saveFile(doc)).content);
    const state = await client.documentState(again);
    expect(state.layers.statuses).toEqual({ 20: "invisible" });
    expect(state.bodies.map((each) => [each.attributes?.name, each.layer])).toEqual([["Plate", 1], ["Screw 1", 20], ["Screw 2", 20], ["Screw 3", 20], ["Screw 4", 20]]);
    expect(state.bodies.reduce((total, each) => total + each.stats.volume, 0)).toBeCloseTo(100 * 60 * 10 + 4 * Math.PI * 9 * 20, 3);
  }, LONG);

  it("keeps a datum plane and a sketch hidden in the part saved and opened again", async () => {
    const { doc, api, marks } = await session("flags");
    const output = [];
    const call = (method, args) => dispatch(checkedApi(api), method, args);
    const hiding = HIDE_FEATURES.split("await part.showAll();")[0];
    const outcome = await asOneStep(client, doc, () => runScript(hiding, JOURNAL_METHODS, call, (line) => output.push(line), { worker: contextWorker }).done, marks);
    expect(outcome, output.join("\n")).toEqual({ kind: "done" });
    const hidden = (await client.documentState(doc)).featureVisibility;
    expect(Object.values(hidden)).toEqual([false, false]);
    const { doc: again } = await client.openFile((await client.saveFile(doc)).content);
    expect((await client.documentState(again)).featureVisibility).toEqual(hidden);
    await client.undo(doc);
    expect((await client.documentState(doc)).features).toEqual([]);
  }, LONG);

  it("hides and shows bodies by title, and refuses what the part does not hold", async () => {
    const { doc, api } = await session("bracket");
    const base = await api.addFeature("block", { dx: 80, dy: 40, dz: 8 });
    await api.addFeature("block", { origin: [0, 0, 8], dx: 8, dy: 40, dz: 40, boolean: "none" });
    const [first, rib] = await api.bodies();
    expect(first.feature).toBe(base);
    await api.renameBody(rib.name, "Rib");
    await api.hide("rib");
    expect((await client.documentState(doc)).bodies.map((each) => each.attributes?.visible ?? true)).toEqual([true, false]);
    expect(await api.visibility()).toEqual({ bodies: { shown: [first.name], hidden: [rib.name], onInvisibleLayers: [] }, components: { shown: [], hidden: [] }, features: { shown: [], hidden: [], byDefault: [] } });
    await api.show("Rib");
    expect((await api.bodies()).every((each) => each.visible && each.shown)).toBe(true);
    await expect(api.hide("Shaft")).rejects.toThrow(`the current part has no body "Shaft"; bodies by name (title): ${first.name}, ${rib.name} (Rib)`);
    await expect(api.moveToLayer(0, [rib.name])).rejects.toThrow("a layer is a whole number from 1 to 256");
    await expect(api.hide({ component: 1 })).rejects.toThrow("the current part has no component");
    await expect(api.removeAttributes("Mass")).rejects.toThrow("no attribute \"Mass\"; attributes: none");
  }, LONG);

  it("hides a component of an assembly, shows it alone, renames it and gives it attributes", async () => {
    const { doc, api } = await session("assembly");
    const pin = await api.newPart("pin");
    await api.addFeature("cylinder", { point: [0, 0, 0], diameter: 6, height: 30 });
    await api.usePart(doc);
    const a = await api.addComponent(pin, "pin A");
    const b = await api.addComponent(pin, "pin B", { origin: [20, 0, 0] });
    await api.hide({ component: a });
    expect(await api.visibility()).toMatchObject({ components: { shown: [b], hidden: [a] } });
    await api.showOnly([{ component: a }]);
    expect(await api.visibility()).toMatchObject({ components: { shown: [a], hidden: [b] } });
    await api.renameComponent(b, "pin left");
    await api.setAttributes({ Supplier: "Acme", Count: 2 }, b);
    const held = (await client.assemblyState(doc)).components.find((each) => each.id === b);
    expect([held.name, held.attributes]).toEqual(["pin left", { Count: 2, Supplier: "Acme" }]);
    await api.showAll();
    expect((await client.assemblyState(doc)).components.every((each) => each.visible)).toBe(true);
  }, LONG);
});
