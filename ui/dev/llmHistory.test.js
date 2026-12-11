// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { afterAll, describe, expect, it } from "vitest";

import { EngineClient } from "../src/engine/client";
import { checkedApi } from "../src/llm/checks";
import { HISTORY_EXAMPLES } from "../src/llm/topics/history.topic";
import { asOneStep, dispatch, JOURNAL_METHODS, journalSession } from "../src/macro/api";
import { runScript } from "../src/macro/sandbox";
import { EngineProcess } from "./engineProcess.js";
import { contextWorker } from "./llmEval/harness.js";
import { memoryFiles } from "./memoryFiles.js";

const binary = process.env.ENGINE_BIN;
const LONG = 120_000;
const HOLE = Math.PI * 16 * 10;
const PLATE = `await part.addFeature("block", { dx: 60, dy: 40, dz: 10 });
await part.addFeature("cylinder", { point: [30, 20, -1], diameter: 8, height: 12, boolean: "subtract" });`;

describe("the examples of the history topic", () => {
  it("are the four printed below", () => {
    expect(HISTORY_EXAMPLES).toHaveLength(4);
  });
});

describe.skipIf(!binary)("the history methods of part, against the real engine", () => {
  const engine = new EngineProcess(binary ?? "");
  const client = new EngineClient(async (request) => (await engine.request(new Uint8Array(request))).buffer);
  afterAll(() => engine.dispose());

  const play = async (text) => {
    const { doc } = await client.createPart("history");
    const files = memoryFiles(client, {});
    const host = { name: "history", save: async () => undefined, createPart: async (name, units) => (await client.createPart(name, units)).doc, show: async () => undefined, download: files.download, files };
    const { api, marks } = journalSession(client, doc, host);
    const call = (method, args) => dispatch(checkedApi(api), method, args);
    const output = [];
    const outcome = await asOneStep(client, doc, () => runScript(text, JOURNAL_METHODS, call, (line) => output.push(line), { worker: contextWorker }).done, marks);
    expect(outcome, output.join("\n")).toEqual({ kind: "done" });
    return { doc, api: checkedApi(api), output, files };
  };

  it("moves, rolls back, groups and refuses in words, naming what the part holds", async () => {
    const { doc, api } = await play(`${PLATE}
await part.addFeature("cylinder", { point: [10, 20, -1], diameter: 6, height: 12, boolean: "subtract" });`);
    await expect(api.reorderFeature(99, { before: 1 })).rejects.toThrow(/^the part has no feature 99; its features: 1 block, 2 cylinder, 3 cylinder$/);
    await expect(api.reorderFeature(2, { before: 2 })).rejects.toThrow("a feature cannot be moved next to itself");
    await expect(api.reorderFeature(2, {})).rejects.toThrow("where is { before: id } or { after: id }, one of them");
    await api.reorderFeature(3, { before: 2 });
    expect((await client.documentState(doc)).features.map((each) => each.id)).toEqual([1, 3, 2]);

    await api.makeCurrent(1);
    const rolled = await client.documentState(doc);
    expect(rolled.current).toBe(1);
    expect(rolled.bodies[0].stats.volume).toBeCloseTo(24000, 6);
    await expect(api.makeCurrent(77)).rejects.toThrow(/^the part has no feature 77; its features: /);
    await api.makeCurrent(0);
    expect((await client.documentState(doc)).bodies[0].stats.volume).toBeCloseTo(24000 - HOLE - Math.PI * 9 * 10, 6);

    const group = await api.groupFeatures("Holes", [2, 3]);
    await expect(api.groupFeatures("Bad", [2, 40])).rejects.toThrow(/^the part has no feature 40/);
    await expect(api.editGroup("Nope", { name: "x" })).rejects.toThrow("the part has no group Nope; its groups: " + `${group} Holes`);
    await api.editGroup("holes", { name: "Bores" });
    expect((await api.groups()).map((each) => each.name)).toEqual(["Bores"]);
    const inner = await api.groupFeatures("Left", [2], { parent: "Bores" });
    const outer = await api.groupFeatures("Part", [1], { groups: ["Bores"] });
    expect(await api.groups()).toEqual([
      { id: group, name: "Bores", features: [3], groups: [inner] },
      { id: inner, name: "Left", features: [2] },
      { id: outer, name: "Part", features: [1], groups: [group] },
    ]);
    await expect(api.editGroup("Left", { groups: ["Part"] })).rejects.toThrow("the group Part holds the group Left: it cannot go inside it");
    await expect(api.groupFeatures("Bad", [], { groups: ["Left"] })).rejects.toThrow("the group Left is already in the group Bores");
    await api.ungroup("Bores");
    expect(await api.groups()).toEqual([
      { id: inner, name: "Left", features: [2] },
      { id: outer, name: "Part", features: [1, 3], groups: [inner] },
    ]);
    await api.ungroup(outer);
    await api.ungroup(inner);
    expect(await api.groups()).toEqual([]);
    await expect(api.ungroup(group)).rejects.toThrow("the part has no group");
    expect((await client.documentState(doc)).features).toHaveLength(3);
  }, LONG);

  it("lists what depends on a feature before it is removed", async () => {
    const { api } = await play('const s = await part.addProfileSketch({ plane: { type: "datum", name: "XY" }, shapes: [{ type: "rectangle", width: 20, height: 10 }] });\nawait part.addFeature("extrude", { sketch: s, end: 5 });');
    expect(await api.dependents(1)).toEqual([2]);
    expect(await api.dependents(2)).toEqual([]);
  }, LONG);

  it("copies a body into another part", async () => {
    const { api, doc } = await play(PLATE);
    await expect(api.pasteBodies()).rejects.toThrow("nothing was copied in this journal: part.copyBodies(names) first");
    await expect(api.copyBodies(["nobody"])).rejects.toThrow(/^the part has no body nobody; its bodies: /);
    const copied = await api.copyBodies();
    expect(copied).toHaveLength(1);
    const other = await api.newPart("copy");
    expect(other).not.toBe(doc);
    const pasted = await api.pasteBodies();
    expect(pasted).toHaveLength(1);
    const state = await client.documentState(other);
    expect(state.bodies).toHaveLength(1);
    expect(state.bodies[0].stats.volume).toBeCloseTo(24000 - HOLE, 3);
  }, LONG);

  it("saves, lists, renames and deletes views and sections, refusing what is not square or not known", async () => {
    const { api, doc } = await play(PLATE);
    await api.saveView("Front", { orientation: "front", half: 50 });
    await api.saveView("Corner");
    await api.saveView("Raw", { orientation: [0, 0, 0, 1], centre: [1, 2, 3] });
    const views = await api.namedViews();
    expect(views.map((each) => each.name)).toEqual(["Front", "Corner", "Raw"]);
    expect(Math.hypot(...views[0].orientation)).toBeCloseTo(1, 9);
    expect(views[0].orientation[0]).toBeCloseTo(Math.SQRT1_2, 9);
    expect(views[0].half).toBe(50);
    await expect(api.saveView("Bad", { orientation: "side" })).rejects.toThrow(/^orientation is a standard view \(top, front/);
    await expect(api.saveView("Bad", { half: 0 })).rejects.toThrow("half is the half height");
    await expect(api.deleteView("Back")).rejects.toThrow("the part has no view Back; its views: Front, Corner, Raw");
    await api.deleteView("front");
    expect((await client.documentState(doc)).namedViews.map((each) => each.name)).toEqual(["Corner", "Raw"]);

    await expect(api.saveSection("S", { normal: [0, 0, 1], xAxis: [0, 0, 1] })).rejects.toThrow(/^xAxis is square to normal/);
    await expect(api.saveSection("S", { type: "slab" })).rejects.toThrow("a section type is one, two or box");
    await api.saveSection("Cut", { type: "two", origin: [0, 20, 0], normal: [0, 1, 0], thickness: 5 });
    await api.renameSection("cut", "Cut 2");
    expect((await api.sections()).map((each) => [each.name, each.type, each.thickness])).toEqual([["Cut 2", "two", 5]]);
    await expect(api.deleteSection("Cut")).rejects.toThrow("the part has no section Cut; its sections: Cut 2");
    await api.deleteSection("CUT 2");
    expect(await api.sections()).toEqual([]);
  }, LONG);

  it("keeps a family table, refuses a row or a column the part does not have, and makes a member", async () => {
    const { api } = await play('await part.addExpression("w", "60", "length");\nawait part.addFeature("block", { dx: "w", dy: 40, dz: 10 });');
    await expect(api.familyMembers()).rejects.toThrow(/^the part has no family table: part\.setFamily/);
    await expect(api.setFamily({ columns: ["z"], rows: [{ name: "A", values: ["1"] }] })).rejects.toThrow("the part has no expression z for a column; its expressions: w");
    await expect(api.setFamily({ columns: ["w"], rows: [{ name: "A", values: ["1", "2"] }] })).rejects.toThrow("row A has 2 values for 1 columns (w)");
    await api.setFamily({ columns: ["w"], rows: [{ name: "W40", values: ["40"] }, { name: "W80", values: ["80"] }] });
    expect((await api.family()).rows.map((each) => each.name)).toEqual(["W40", "W80"]);
    await expect(api.verifyFamily(["W99"])).rejects.toThrow("the family has no row W99; its rows: W40, W80");
    expect((await api.verifyFamily()).map((each) => each.valid)).toEqual([true, true]);
    const made = await api.createFamilyParts(["W40"]);
    expect(made.members).toEqual([expect.objectContaining({ name: "W40", valid: true })]);
    const listed = await api.familyMembers();
    expect(listed.map((each) => each.name)).toEqual(["W40", "W80"]);
    expect(typeof listed[0].doc).toBe("number");
    const again = await api.updateFamilyParts();
    expect(again.orphans).toEqual([]);
    await api.setFamily(null);
    expect(await api.family()).toBeNull();
  }, LONG);

  it("opens an IGES file and a DXF file, and refuses a DXF with nothing to take", async () => {
    const { api, doc } = await play(PLATE);
    const iges = new TextDecoder().decode(await client.exportIges(doc));
    const other = await api.newPart("iges");
    const id = await api.importIges(iges);
    const state = await client.documentState(other);
    expect(state.features.map((each) => each.id)).toEqual([id]);
    expect(state.bodies[0].stats.volume).toBeCloseTo(24000 - HOLE, 0);
    await expect(api.importIges("")).rejects.toThrow("the content of an IGES file is a string");

    const flat = await api.newPart("dxf");
    const line = (x1, y1, x2, y2) => ["0", "LINE", "8", "0", "10", x1, "20", y1, "30", 0, "11", x2, "21", y2, "31", 0];
    const dxf = ["0", "SECTION", "2", "ENTITIES", ...line(0, 0, 20, 0), ...line(20, 0, 20, 10), ...line(20, 10, 0, 10), ...line(0, 10, 0, 0), "0", "ENDSEC", "0", "EOF"].join("\n");
    await expect(api.importDxf(dxf, { layers: ["WALLS"] })).rejects.toThrow(/^the DXF file gives no curve on those layers; its layers: 0/);
    await expect(api.importDxf(dxf, { unitLength: 0 })).rejects.toThrow("unitLength is the mm per unit of the file, above 0");
    const sketch = await api.importDxf(dxf, { unitLength: 2 });
    const feature = (await client.documentState(flat)).features.find((each) => each.id === sketch);
    expect(feature.type).toBe("sketch");
    const xs = feature.params.entities.filter((each) => each.type === "point").map((each) => each.x);
    expect(Math.max(...xs)).toBeCloseTo(40, 6);
  }, LONG);

  it("exports a 3MF package of the part, as the other exports hand a file", async () => {
    const { api } = await play(PLATE);
    expect(await api.export3mf("plate.3mf", { tolerance: 0.05, unit: "in" })).toBeGreaterThan(1000);
    await expect(api.export3mf("plate.3mf", { unit: "ft" })).rejects.toThrow("a unit is mm, in or m");
    await expect(api.export3mf("plate.3mf", { angle: 0 })).rejects.toThrow("angle is above 0");
  }, LONG);

  it("measures radius, axis and curvature by name and keeps measures as expressions, associative or not", async () => {
    const { api, doc } = await play(PLATE);
    const bore = (await api.findFaces({ surface: ["cylinder"] })).names[0];
    expect(await api.measureRadius(bore)).toEqual({ radius: 4, diameter: 8 });
    await expect(api.measureRadius("box:1:xmin")).rejects.toThrow();
    await expect(api.measureRadius("box:1:nowhere")).rejects.toThrow(/^the part has no face or edge box:1:nowhere; /);
    const axis = await api.measureAxis(bore);
    expect(axis.point).toBeDefined();
    expect(Math.abs(axis.direction[2])).toBeCloseTo(1, 9);
    const rim = (await api.findEdges({ curve: ["circle"] })).names[0];
    const curve = await api.measureCurvature(rim, { samples: 8 });
    expect(curve.samples.length).toBeGreaterThan(1);
    expect(curve.maximum).toBeCloseTo(0.25, 6);
    const face = await api.measureCurvature(bore);
    expect(face.kind).toBe("face");
    expect(face.gaussian.max).toBeCloseTo(0, 6);
    expect(Math.abs(face.mean.max)).toBeCloseTo(0.125, 3);
    await expect(api.measureCurvature(rim, { samples: 1 })).rejects.toThrow("samples is from 2 to 5000");

    const diameter = await api.addMeasuredExpression({ measure: "diameter", of: bore, name: "bore" });
    const still = await api.addMeasuredExpression({ measure: "diameter", of: bore, name: "kept", associative: false });
    const across = await api.addMeasuredExpression({ measure: "distance", of: "box:1:xmin", to: "box:1:xmax" });
    const centre = await api.addMeasuredExpression({ measure: "centroid" });
    await expect(api.addMeasuredExpression({ measure: "weight", of: bore })).rejects.toThrow("measure is length, radius, diameter, distance, angle, centroid");
    await expect(api.addMeasuredExpression({ measure: "distance", of: bore })).rejects.toThrow("distance is measured between of and to");
    await expect(api.addMeasuredExpression({ measure: "centroid", of: "nobody" })).rejects.toThrow(/^the part has no body nobody; its bodies: /);
    const value = async (name) => (await api.expressions()).find((each) => each.name === name);
    expect([(await value(diameter)).value, (await value(still)).value, (await value(across)).value]).toEqual([8, 8, 60]);
    const point = (await client.expressions(doc)).find((each) => each.name === centre);
    expect(point.type).toBe("point");
    expect(point.xyz[2]).toBeCloseTo(5, 6);
    await api.editFeature(2, { point: [30, 20, -1], diameter: 10, height: 12, boolean: "subtract" });
    expect([(await value(diameter)).value, (await value(still)).value]).toEqual([10, 8]);
    expect((await client.documentState(doc)).features.filter((each) => each.error !== "")).toEqual([]);
  }, LONG);
});
