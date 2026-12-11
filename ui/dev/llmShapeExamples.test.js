// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { afterAll, describe, expect, it } from "vitest";

import { EngineClient } from "../src/engine/client";
import { checkedApi } from "../src/llm/checks";
import { curveLines } from "../src/llm/describe";
import { featureReference } from "../src/llm/reference";
import { CORNER_EDGES, FACE_AT_Z, IMPORTED_PLATE, SHAPE_EXAMPLES } from "../src/llm/shapeExamples";
import { shapesReference } from "../src/llm/shapesTopic";
import { asOneStep, dispatch, JOURNAL_METHODS, journalSession } from "../src/macro/api";
import { runScript } from "../src/macro/sandbox";
import { EngineProcess } from "./engineProcess.js";
import { contextWorker } from "./llmEval/harness.js";

const { TextEncoder } = globalThis;
const binary = process.env.ENGINE_BIN;
const LONG = 120_000;
const { PI, hypot } = Math;

const FILLET = (1 - PI / 4) * 25 * 10;
const HOLE = PI * 16 * 10;
/** The imported plate: 60 x 40 x 10, a vertical corner rounded 5, a hole of 8 through. */
const PLATE = 60 * 40 * 10 - FILLET - HOLE;
const BENT = 100 + 15 * PI;

/**
 * What each example leaves, by title: the volume of its solids or a range, the area of its sheets, how many of
 * each, and the faces of the solids when the edit decides them.
 */
const MEASURES = {
  "an imported plate: its fillet removed, the faces around it extended to close": { volume: 24000 - HOLE, faces: 7 },
  "an imported plate: its hole of 8 removed": { volume: 24000 - FILLET, faces: 7 },
  "an imported plate: its hole of 8 opened to 12": { volume: 24000 - FILLET - PI * 36 * 10, faces: 8 },
  "an imported plate: its fillet of 5 made 8": { volume: 24000 - (1 - PI / 4) * 64 * 10 - HOLE, faces: 8 },
  "an imported plate made 5 thicker: its top face moved up along Z": { volume: PLATE * 1.5, faces: 8 },
  "an imported plate made 3 thicker: its bottom face offset outward": { volume: PLATE * 1.3, faces: 8 },
  "an imported plate cut down to 6: its top face replaced by a datum plane": { volume: PLATE * 0.6, faces: 8 },
  "a sheet: the face inside a closed rectangle of curves": { solids: 0, sheets: 1, area: 600 },
  "a sheet thickened 3 into a solid; the sheet stays a body of its own": { solids: 1, sheets: 1, volume: 1800, area: 600, faces: 6 },
  "two sheets sewn into one along their common edge": { solids: 0, sheets: 1, area: 900 },
  "a sheet trimmed by a plane, the side of a point kept": { solids: 0, sheets: 1, area: 200 },
  "a loft, ruled, from a square of 40 to a square of 20 30 higher: a solid frustum": { volume: (30 / 3) * (1600 + 400 + 800), faces: 6 },
  "a loft from a square of 40 to a circle of diameter 40, 50 higher: closed sections make a solid": { between: [50 * PI * 400, 50 * 1600] },
  "a spring: a wire of 2 along a helix of diameter 20, pitch 5, 3 turns about Z": { volume: PI * 3 * hypot(20 * PI, 5), tolerance: 0.005 },
  "a bent tube 10 by 6 along a line, a tangent arc and a line": { volume: PI * (25 - 9) * BENT, tolerance: 0.001 },
  "a rod: a circle of radius 3, normal to the path at its start, swept along a bent path": { volume: PI * 9 * BENT, tolerance: 0.001 },
};

describe("the examples of direct modelling, sheets and curves", () => {
  it("each have their measures pinned below", () => {
    expect(SHAPE_EXAMPLES.map((each) => each.title).sort()).toEqual(Object.keys(MEASURES).sort());
  });

  it("are shown in the reference of their feature type and of the types they use", () => {
    for (const example of SHAPE_EXAMPLES)
      for (const feature of [example.feature, ...(example.also ?? [])]) expect(featureReference(feature), feature).toContain(`\`\`\`js\n${example.code}\n\`\`\``);
    expect(featureReference("deleteFace")).toContain('api_reference({topic: "shapes"})');
    expect(featureReference("moveFace")).toContain("(the part holds a body imported from STEP, feature 1, its faces imported:1#<rank>):");
  });

  it("make a topic of names, finding, direct modelling, sheets and curves of a few kilobytes", () => {
    const text = shapesReference();
    expect(text).toContain("imported:<feature>#<rank>");
    expect(text).toContain(FACE_AT_Z);
    expect(text).toContain(CORNER_EDGES);
    expect(text).toContain('findFaces({ surface: ["cylinder"], radius: { min: d / 2 - 0.01, max: d / 2 + 0.01 } })');
    for (const feature of ["moveFace", "offsetRegion", "deleteFace", "replaceFace", "resizeBlend", "resizeHole", "boundedPlane", "thicken", "sew", "trimSheet", "throughCurves", "tube", "sweepAlongGuide", "helix"]) expect(text).toContain(feature);
    expect(new TextEncoder().encode(text).length).toBeLessThan(8_000);
  });
});

describe.skipIf(!binary)("the examples of direct modelling, sheets and curves, against the real engine", () => {
  const engine = new EngineProcess(binary ?? "");
  const client = new EngineClient(async (request) => (await engine.request(new Uint8Array(request))).buffer);
  afterAll(() => engine.dispose());

  const host = { name: "shape", save: async () => undefined, createPart: async (name, units) => (await client.createPart(name, units)).doc, show: async () => undefined };
  const run = async (doc, text) => {
    const { api, marks } = journalSession(client, doc, host);
    const call = (method, args) => dispatch(checkedApi(api), method, args);
    return asOneStep(client, doc, () => runScript(text, JOURNAL_METHODS, call, () => undefined, { worker: contextWorker, limits: { time: 60_000, steps: 10_000 } }).done, marks);
  };
  /** A part holding the STEP export of what `start` builds, as a body without history. */
  const imported = async (start) => {
    const { doc: scratch } = await client.createPart("scratch");
    expect(await run(scratch, start)).toEqual({ kind: "done" });
    const { doc } = await client.createPart("shape");
    await client.importStep(doc, new TextDecoder().decode(await client.exportStep(scratch)));
    return doc;
  };
  const measured = async (doc) => {
    const state = await client.documentState(doc);
    const solids = state.bodies.filter((each) => (each.kind ?? "solid") === "solid");
    const sheets = state.bodies.filter((each) => each.kind === "sheet");
    const total = (list, key) => list.reduce((sum, each) => sum + each.stats[key], 0);
    return {
      state,
      failed: state.features.filter((each) => each.error !== "").map((each) => `${each.id} ${each.type}: ${each.error}`),
      solids: solids.length,
      sheets: sheets.length,
      valid: state.bodies.every((each) => each.stats.valid),
      volume: total(solids, "volume"),
      area: total(sheets, "area"),
      faces: total(solids, "faces"),
    };
  };

  it("imports the plate as one body whose faces are named by their rank, and finds its fillet and hole by radius", async () => {
    const doc = await imported(IMPORTED_PLATE);
    const { failed, solids, volume, faces } = await measured(doc);
    expect({ failed, solids, faces }).toEqual({ failed: [], solids: 1, faces: 8 });
    expect(volume).toBeCloseTo(PLATE, 3);
    const names = await client.entityNames(doc);
    expect(names.faces.every((name) => /^imported:1#\d+$/.test(name))).toBe(true);
    expect(names.edges.filter((name) => !/^edge\(imported:1#\d+(\|imported:1#\d+)?\)$/.test(name))).toEqual([]);
    const { api } = journalSession(client, doc, host);
    expect((await api.findFaces({ surface: ["cylinder"], radius: { min: 4.99, max: 5.01 } })).names).toHaveLength(1);
    expect((await api.findFaces({ surface: ["cylinder"], radius: { min: 3.99, max: 4.01 } })).names).toHaveLength(1);
    expect((await api.findFaces({ surface: ["plane"] })).names).toHaveLength(6);
    expect((await api.findEdges({ curve: ["circle"], radius: { min: 3.99, max: 4.01 } })).names).toHaveLength(2);
  }, LONG);

  it("finds the top and bottom faces by measures and by their normals and places, and the top keeps its name once moved", async () => {
    const doc = await imported(IMPORTED_PLATE);
    const before = (await client.entityNames(doc)).faces;
    const { api } = journalSession(client, doc, host);
    const atZ = async (sign) => {
      let found = null;
      for (const name of (await api.findFaces({ surface: ["plane"] })).names) {
        const face = { type: "face", name };
        const angle = await api.measureAngle(face, { type: "datum", name: "XY" });
        if (Math.min(angle, 180 - angle) > 0.01) continue;
        const z = (await api.measureDistance(face, { type: "datum", name: "XY" })).pointA[2];
        if (found === null || sign * z > sign * found.z) found = { name, z };
      }
      return found;
    };
    const top = await atZ(1);
    expect(top.z).toBeCloseTo(10, 6);
    expect((await atZ(-1)).z).toBeCloseTo(0, 6);
    // The same faces by their normals and places.
    expect((await api.findFaces({ normal: [0, 0, 1], extreme: [0, 0, 1] })).names).toEqual([top.name]);
    expect((await api.findFaces({ normal: [0, 0, -1] })).names).toEqual([(await atZ(-1)).name]);
    expect((await api.findFaces({ surface: ["plane"], extreme: [1, 0, 0] })).names).toHaveLength(1);
    expect((await api.findFaces({ inside: { min: [-1, -1, -1], max: [61, 41, 0.5] } })).names).toEqual([(await atZ(-1)).name]);
    await api.addFeature("moveFace", { faces: [top.name], motion: { direction: { type: "datum", name: "Z" }, distance: 5 } });
    expect((await client.entityNames(doc)).faces).toEqual(before);
    expect((await atZ(1)).name).toBe(top.name);
  }, LONG);

  for (const example of SHAPE_EXAMPLES) {
    it(`builds "${example.title}"`, async () => {
      const doc = example.start ? await imported(example.start) : (await client.createPart("shape")).doc;
      const outcome = await run(doc, example.code);
      expect(outcome, example.code).toEqual({ kind: "done" });
      const { solids, sheets, failed, valid, volume, area, faces } = await measured(doc);
      const wanted = MEASURES[example.title];
      expect({ failed, valid, solids, sheets }).toEqual({ failed: [], valid: true, solids: wanted.solids ?? 1, sheets: wanted.sheets ?? 0 });
      if (wanted.volume !== undefined && wanted.tolerance === undefined) expect(volume).toBeCloseTo(wanted.volume, 3);
      if (wanted.tolerance !== undefined) expect(Math.abs(volume - wanted.volume) / wanted.volume, `volume ${volume}`).toBeLessThan(wanted.tolerance);
      if (wanted.between) expect([volume > wanted.between[0], volume < wanted.between[1]], `volume ${volume}`).toEqual([true, true]);
      if (wanted.area !== undefined) expect(area).toBeCloseTo(wanted.area, 3);
      if (wanted.faces !== undefined) expect(faces).toBe(wanted.faces);
    }, LONG);
  }

  it(
    "chamfers the four corners of a plate found by its thickness, and finds the rim of its top",
    async () => {
      const { doc } = await client.createPart("corners");
      const { api, marks } = journalSession(client, doc, host);
      const printed = [];
      const call = (method, args) => dispatch(checkedApi(api), method, args);
      const outcome = await asOneStep(client, doc, () => runScript(CORNER_EDGES, JOURNAL_METHODS, call, (line) => printed.push(line), { worker: contextWorker, limits: { time: 60_000, steps: 10_000 } }).done, marks);
      expect(outcome, printed.join("\n")).toEqual({ kind: "done" });
      expect(printed).toEqual(["corners 4, rim of the top 8"]);
      const read = await measured(doc);
      expect(read.failed).toEqual([]);
      // Each corner loses a prism of 2 x 2 / 2 by the thickness 10; the plate's 12 edges become 24 and its 6 faces 10.
      expect(Math.abs(read.volume - (100 * 80 * 10 - 4 * 2 * 10))).toBeLessThan(1e-6 * 80_000);
      expect({ solids: read.solids, valid: read.valid, faces: read.faces, edges: read.state.bodies[0]?.stats.edges }).toEqual({ solids: 1, valid: true, faces: 10, edges: 24 });
      const chamfers = await Promise.all([[1, 1], [1, -1], [-1, 1], [-1, -1]].map(async ([x, y]) => (await api.findFaces({ normal: [x, y, 0] })).names.length));
      expect(chamfers).toEqual([1, 1, 1, 1]);
    },
    LONG,
  );

  it("lists the curves of a part for describe_part, closed or open with their length", async () => {
    const { doc } = await client.createPart("curves");
    expect(await run(doc, SHAPE_EXAMPLES.find((each) => each.feature === "tube").code)).toEqual({ kind: "done" });
    const lines = curveLines(await client.documentState(doc)).map((each) => each.text);
    expect(lines).toEqual(["1 line open length 50", `2 arc open length ${Number((15 * PI).toPrecision(6))}`, "3 line open length 50"]);
  }, LONG);
});
