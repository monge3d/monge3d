// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { afterAll, describe, expect, it, vi } from "vitest";

import { EngineClient, EngineError } from "../src/engine/client";
import { inWorkFrame } from "../src/app/assemblyModel";
import { EngineProcess } from "./engineProcess.js";

// Runs the TypeScript client against the real engine binary: the only test that
// proves the two implementations of the protocol agree.
const binary = process.env.ENGINE_BIN;
// The gate runs this against the sanitizer build, several times slower than the one users get.
vi.setConfig({ testTimeout: 30_000 });

const xy = { type: "datum", name: "XY" };
/** Coordinates to nine decimals: a null coordinate may come back with either sign. */
const near = (vector) => vector.map((value) => expect.closeTo(value, 9));
const IDENTITY_MATRIX = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
/** A fully constrained w x d rectangle with a corner on the origin. */
const rectangle = (w, d) => ({
  plane: xy,
  entities: [
    { id: 2, type: "point", x: w, y: 0 },
    { id: 3, type: "point", x: w, y: d },
    { id: 4, type: "point", x: 0, y: d },
    { id: 11, type: "line", p1: 0, p2: 2 },
    { id: 12, type: "line", p1: 2, p2: 3 },
    { id: 13, type: "line", p1: 3, p2: 4 },
    { id: 14, type: "line", p1: 4, p2: 0 },
  ],
  constraints: [
    { id: 1, type: "horizontal", refs: [11] },
    { id: 2, type: "horizontal", refs: [13] },
    { id: 3, type: "vertical", refs: [12] },
    { id: 4, type: "vertical", refs: [14] },
    { id: 5, type: "length", refs: [11], value: w, label: [w / 2, -8] },
    { id: 6, type: "length", refs: [12], value: d },
  ],
});

describe.skipIf(!binary)("client against the real engine", () => {
  const engine = new EngineProcess(binary ?? "");
  const client = new EngineClient(async (request) => (await engine.request(new Uint8Array(request))).buffer);
  afterAll(() => engine.dispose());

  const block = async () => {
    const doc = await client.createDocument();
    await client.addFeature(doc, "sketch", rectangle(40, 25));
    await client.addFeature(doc, "extrude", { sketch: 1, end: 20, boolean: "new" });
    return doc;
  };

  it("reports its versions", async () => {
    expect((await client.hello()).geometryLibrary).toMatch(/^Open CASCADE \d/);
  });

  it("lists the program and the shared libraries it loaded, by file name", async () => {
    const modules = await client.modules();
    expect(modules[0]).toBe("monge3d-engine");
    expect(modules.some((name) => /^libTK\w+\.so/.test(name))).toBe(true);
    expect(modules.every((name) => name.length > 0 && !name.includes("/"))).toBe(true);
    expect(new Set(modules).size).toBe(modules.length);
  });

  it("builds a block from a sketch that uses the origin as a corner, and meshes it", async () => {
    const doc = await block();
    const state = await client.documentState(doc);
    expect(state.stats).toMatchObject({ faces: 6, edges: 12, valid: true });
    expect(state.stats?.volume).toBeCloseTo(40 * 25 * 20, 6);
    expect(state.features[0]?.info).toMatchObject({ solved: true, dof: 0 });
    // What the interface adds to a constraint for display comes back untouched.
    expect(state.features[0]?.type === "sketch" && state.features[0].params.constraints[4]?.label).toEqual([20, -8]);
    const mesh = await client.tessellate(doc, 0.1);
    expect(mesh.faceRanges.length).toBe(6 * 3);
    expect(mesh.indices.length).toBe(36);
    expect((await client.entityNames(doc)).faces).toContain("extrude:2:end");
  });

  it("projects the edges of a face on a sketch plane and holds them there while the sketch is solved", async () => {
    const doc = await block();
    // The end face of the extrusion, at z = 20: four edges, each a side of the rectangle seen from above.
    const top = (await client.entityNames(doc)).faces.indexOf("extrude:2:end") + 1;
    const found = await client.projectOnSketch(doc, { type: "datum", name: "XY" }, [{ type: "face", id: top }]);
    expect(found.refused).toEqual([]);
    expect(found.curves.map((curve) => curve.type)).toEqual(["line", "line", "line", "line"]);
    expect(found.curves.every((curve) => curve.object.type === "edge" && typeof curve.object.name === "string")).toBe(true);
    const right = found.curves.find((curve) => Math.abs(curve.start[0] - 40) < 1e-9 && Math.abs(curve.end[0] - 40) < 1e-9);
    expect(right).toBeDefined();
    const entities = [
      { id: 1, type: "point", x: right.start[0], y: right.start[1] },
      { id: 2, type: "point", x: right.end[0], y: right.end[1] },
      { id: 3, type: "line", p1: 1, p2: 2, projected: { object: right.object, associative: true } },
      { id: 4, type: "point", x: 30, y: 5 },
      { id: 5, type: "point", x: 31, y: 15 },
      { id: 6, type: "line", p1: 4, p2: 5 },
    ];
    // The ends of a held line cannot be made to meet: the conflict names the sketch's own constraint only.
    const refused = await client.solveSketch({ entities, constraints: [{ id: 8, type: "coincident", refs: [1, 2] }] }, undefined, doc);
    expect(refused.solved).toBe(false);
    expect(refused.failed).toEqual([8]);
    // A free line made parallel to the projected one turns; the projected one stays.
    const parallel = await client.solveSketch({ entities, constraints: [{ id: 7, type: "parallel", refs: [6, 3] }] }, undefined, doc);
    expect(parallel.solved).toBe(true);
    const at = (id) => parallel.sketch.entities.find((entity) => entity.id === id);
    expect(at(1).x).toBeCloseTo(right.start[0], 9);
    expect(at(2).y).toBeCloseTo(right.end[1], 9);
    expect(Math.abs(at(4).x - at(5).x)).toBeLessThan(1e-9);
  });

  it("solves a sketch while a point is dragged", async () => {
    const { entities, constraints } = rectangle(40, 25);
    const result = await client.solveSketch({ entities, constraints: constraints.slice(0, 4) }, { point: 3, at: [70, 30] });
    expect(result.solved).toBe(true);
    expect(result.sketch.entities.find((entity) => entity.id === 3)).toMatchObject({ x: 70, y: 30 });
    expect(result.sketch.entities.find((entity) => entity.id === 2)?.x).toBeCloseTo(70, 6);
  });

  it("previews a pocket, then makes it, and a blend follows a change of the sketch", async () => {
    const doc = await block();
    const top = await client.resolvePlane(doc, { type: "face", id: (await client.entityNames(doc)).faces.indexOf("extrude:2:end") + 1 });
    expect(top.plane).toEqual({ type: "face", name: "extrude:2:end" });
    expect(top.frame.normal).toEqual([0, 0, 1]);
    await client.addFeature(doc, "sketch", {
      plane: top.plane,
      entities: [{ id: 1, type: "point", x: 20, y: 12 }, { id: 10, type: "circle", center: 1, radius: 5 }],
      constraints: [],
    });
    const pocket = { sketch: 3, start: 0, end: -8, boolean: "subtract" };
    await client.previewFeature(doc, 0, "extrude", pocket);
    expect((await client.tessellate(doc, 0.1, "preview")).faceRanges.length).toBe(8 * 3);
    expect((await client.documentState(doc)).features).toHaveLength(3);

    await client.addFeature(doc, "extrude", pocket);
    const edge = (await client.entityNames(doc)).edges.indexOf("edge(extrude:2:end|extrude:2:side:12)") + 1;
    await client.addFeature(doc, "edgeBlend", { edgeIds: [edge], radius: 3 });
    await client.updateFeature(doc, 1, rectangle(60, 35));
    const state = await client.documentState(doc);
    const expected = 60 * 35 * 20 - Math.PI * 25 * 8 - 9 * (1 - Math.PI / 4) * 35;
    expect(state.stats?.volume).toBeCloseTo(expected, 6);
    expect(state.features.every((feature) => feature.error === "")).toBe(true);
  });

  it("resolves the plane of a sketch before the feature that cut its face, and says which way to extrude", async () => {
    const doc = await block();
    const top = { type: "face", name: "extrude:2:end" };
    const point = (id, x, y) => ({ id, type: "point", x, y });
    const line = (id, p1, p2) => ({ id, type: "line", p1, p2 });
    await client.addFeature(doc, "sketch", {
      plane: top,
      entities: [point(1, 10, -5), point(2, 20, -5), point(3, 20, 30), point(4, 10, 30), line(11, 1, 2), line(12, 2, 3), line(13, 3, 4), line(14, 4, 1)],
      constraints: [],
    });
    const slot = { sketch: 3, start: 0, end: 5, boolean: "subtract" };
    expect(await client.extrudeDirection(doc, 0, slot)).toEqual({ direction: -1, forward: false, backward: true });
    await expect(client.addFeature(doc, "extrude", slot)).rejects.toThrow(/nothing would be removed/);
    await client.addFeature(doc, "extrude", { ...slot, end: -5 });
    expect((await client.documentState(doc)).stats?.volume).toBeCloseTo(40 * 25 * 20 - 10 * 25 * 5, 6);

    // Cut in two by the slot, the face is still one plane: its pieces give it.
    expect((await client.resolvePlane(doc, top)).frame.origin).toEqual([0, 0, 20]);
    const before = await client.resolvePlane(doc, top, 3);
    expect(before.plane).toEqual(top);
    expect(before.frame.origin).toEqual([0, 0, 20]);
  });

  it("drills from a datum plane into the body, and reports redundant constraints without failing", async () => {
    const doc = await block();
    await client.addFeature(doc, "sketch", { plane: xy, entities: [{ id: 1, type: "point", x: 10, y: 10 }], constraints: [] });
    await client.addFeature(doc, "hole", { sketch: 3, diameter: 6, depthType: "through" });
    expect((await client.documentState(doc)).stats?.volume).toBeCloseTo(40 * 25 * 20 - Math.PI * 9 * 20, 6);
    await expect(client.updateFeature(doc, 4, { sketch: 3, diameter: 6, depthType: "through", direction: -1 })).rejects.toThrow(/nothing would be drilled/);

    const { entities, constraints } = rectangle(40, 25);
    const result = await client.solveSketch({ entities, constraints: [...constraints, { id: 9, type: "perpendicular", refs: [11, 12] }] });
    expect(result).toMatchObject({ solved: true, dof: 0, failed: [], redundant: [1, 3, 9] });
  });

  it("undoes, saves, reopens and exports", async () => {
    const doc = await block();
    const saved = await client.saveDocument(doc);
    await client.undo(doc);
    expect((await client.documentState(doc)).hasSolid).toBe(false);
    const reopened = await client.loadDocument(saved);
    expect((await client.documentState(reopened)).stats?.faces).toBe(6);
    expect(new TextDecoder().decode(await client.exportStep(reopened)).startsWith("ISO-10303-21;")).toBe(true);
  });

  it("reopens a file sent in pieces, between requests of another client", async () => {
    const doc = await block();
    const saved = await client.saveFile(doc);
    // Four pieces at least, whatever the size of the file, and a request of the other client answered after the first.
    const piece = Math.floor(saved.content.length / 4);
    const sizes = [];
    const between = [];
    const pieced = new EngineClient(async (request) => {
      sizes.push(request.byteLength);
      const response = (await engine.request(new Uint8Array(request))).buffer;
      if (sizes.length === 1) between.push((await client.documentState(doc)).stats?.faces);
      return response;
    }, () => {}, piece);
    const opened = await pieced.openFile(saved.content);
    expect(between).toEqual([6]);
    expect(sizes.length).toBeGreaterThanOrEqual(5);
    expect(Math.max(...sizes)).toBeLessThanOrEqual(piece + 12);
    expect((await client.documentState(opened.doc)).stats?.faces).toBe(6);
  });

  it("turns a refused feature into an error and keeps the session alive", async () => {
    const doc = await block();
    await expect(client.addFeature(doc, "edgeBlend", { edgeIds: [1], radius: 500 })).rejects.toThrow(EngineError);
    expect((await client.documentState(doc)).features).toHaveLength(2);
  });

  const state = (doc) => client.documentState(doc);
  const volume = async (doc, body) => {
    const current = await state(doc);
    return body ? current.bodies.find((entry) => entry.name === body)?.stats.volume : current.stats?.volume;
  };
  const datum = (name) => ({ type: "datum", name });
  const face = (name, body) => ({ type: "face", name, ...(body ? { body } : {}) });
  const feature = (id) => ({ type: "feature", id });
  const point = (id, x, y) => ({ id, type: "point", x, y });
  const line = (id, p1, p2) => ({ id, type: "line", p1, p2 });
  /** Points 1 to 4, lines 11 (bottom), 12 (right), 13 (top), 14 (left). */
  const box = (plane, x0, y0, x1, y1) => ({
    plane,
    entities: [point(1, x0, y0), point(2, x1, y0), point(3, x1, y1), point(4, x0, y1), line(11, 1, 2), line(12, 2, 3), line(13, 3, 4), line(14, 4, 1)],
    constraints: [],
  });
  const circle = (plane, x, y, radius) => ({ plane, entities: [point(1, x, y), { id: 10, type: "circle", center: 1, radius }], constraints: [] });
  const points = (plane, places) => ({ plane, entities: places.map(([x, y], k) => point(k + 1, x, y)), constraints: [] });
  /** Rounded, and without the negative zeros a rotation leaves. */
  const rounded = (vector) => vector?.map((value) => Math.round(value * 1e6) / 1e6 + 0);
  const top = "extrude:2:end";
  const V = 40 * 25 * 20;

  it("extrudes chosen curves and regions of a sketch", async () => {
    const doc = await client.createDocument();
    const sketch = box(xy, 0, 0, 20, 20);
    sketch.entities.push(point(5, 20, 10), { id: 20, type: "circle", center: 5, radius: 5 });
    await client.addFeature(doc, "sketch", sketch);
    const regions = await client.sketchRegions(doc, 1);
    expect(regions.map((region) => region.curves)).toEqual([[11, 12, 13, 14, 20], [12, 20], [12, 20]]);
    const outside = regions.find((region) => region.point[0] > 20);
    await client.addFeature(doc, "extrude", { sketch: 1, regions: [outside], end: 10 });
    expect(await volume(doc)).toBeCloseTo(Math.PI * 12.5 * 10, 6);
    await client.updateFeature(doc, 2, { sketch: 1, curves: [11, 12, 13, 14], end: 10 });
    expect(await volume(doc)).toBeCloseTo(4000, 6);
    await expect(client.updateFeature(doc, 2, { sketch: 1, end: 10 })).rejects.toThrow(/regions must be chosen/);
  });

  it("extrudes with every kind of limit, a draft, an offset, a direction and an inferred boolean", async () => {
    const doc = await block();
    await client.addFeature(doc, "datumPlane", { type: "xcyc", distance: 50 });
    await client.addFeature(doc, "sketch", box(feature(3), 10, 5, 20, 15));
    const boss = { sketch: 4, direction: "reversed", boolean: "unite" };
    await client.addFeature(doc, "extrude", { ...boss, end: { type: "untilSelected", face: face(top) } });
    expect(await volume(doc)).toBeCloseTo(V + 100 * 30, 6);
    await client.updateFeature(doc, 5, { ...boss, end: { type: "untilNext" }, boolean: "inferred" });
    expect(await volume(doc)).toBeCloseTo(V + 100 * 30, 6);
    expect((await state(doc)).features[4].info.boolean).toBe("unite");
    await client.updateFeature(doc, 5, { ...boss, start: { type: "throughAll" }, end: { type: "throughAll" }, boolean: "subtract" });
    expect(await volume(doc)).toBeCloseTo(V - 100 * 20, 6);
    await client.updateFeature(doc, 5, { sketch: 4, end: { type: "symmetricValue", value: 3 } });
    expect(await volume(doc, "5")).toBeCloseTo(100 * 6, 6);
    await client.updateFeature(doc, 5, { sketch: 4, end: 10, draft: { type: "fromStartLimit", angle: 5 } });
    const side = 10 - 2 * 10 * Math.tan((5 * Math.PI) / 180);
    expect(await volume(doc, "5")).toBeCloseTo((10 / 3) * (100 + side * side + 10 * side), 6);
    await client.updateFeature(doc, 5, { sketch: 4, end: 10, offset: { type: "twoSided", start: 0, end: 1 } });
    expect(await volume(doc, "5")).toBeCloseTo((144 - 100) * 10, 6);
    await client.updateFeature(doc, 5, { sketch: 4, end: 10 * Math.SQRT2, direction: { type: "vector", direction: [1, 0, 1] } });
    expect(await volume(doc, "5")).toBeCloseTo(1000, 6);
    expect(await client.extrudeDirection(doc, 0, { sketch: 4, end: { type: "untilNext" }, boolean: "unite", target: "2" })).toEqual({ direction: -1, forward: false, backward: true });
  });

  it("revolves a section about an axis and cuts a groove with another", async () => {
    const doc = await client.createDocument();
    await client.addFeature(doc, "sketch", box(xy, 0, 0, 10, 30));
    await client.addFeature(doc, "revolve", { sketch: 1, axis: { type: "sketch", sketch: 1, entity: 14 } });
    expect(await volume(doc)).toBeCloseTo(Math.PI * 100 * 30, 6);
    expect((await client.entityNames(doc)).faces.sort()).toEqual(["revolve:2:side:11", "revolve:2:side:12", "revolve:2:side:13"]);
    await client.addFeature(doc, "sketch", box(xy, 8, 10, 12, 20));
    await client.addFeature(doc, "revolve", { sketch: 3, axis: datum("Y"), start: 0, end: 180, boolean: "subtract" });
    expect(await volume(doc)).toBeCloseTo(Math.PI * 100 * 30 - (Math.PI * 36 * 10) / 2, 6);
    await expect(client.updateFeature(doc, 4, { sketch: 3, axis: datum("Y"), end: 400 })).rejects.toThrow(/360 degrees at most/);
  });

  it("revolves about a vector built in place through two vertices, which follows the block", async () => {
    const doc = await block();
    // A vertex is named by its faces, in the order of their names.
    const corner = (level) => ({ type: "vertex", name: `vertex(${[`extrude:2:${level}`, "extrude:2:side:11", "extrude:2:side:12"].sort().join("|")})` });
    await client.addFeature(doc, "sketch", box(datum("XZ"), 50, 0, 54, 10));
    const axis = { type: "embedded", kind: "datumAxis", params: { type: "twoPoints", points: [corner("start"), corner("end")] } };
    await client.addFeature(doc, "revolve", { sketch: 3, axis, boolean: "none" });
    expect(await volume(doc, "4")).toBeCloseTo(Math.PI * (14 * 14 - 10 * 10) * 10, 6);
    const current = await state(doc);
    expect(current.features).toHaveLength(4);
    expect(current.features[3]?.info.embedded?.[0]).toMatchObject({ kind: "datumAxis", axis: { point: near([40, 0, 0]), direction: near([0, 0, 1]) } });
    await client.updateFeature(doc, 1, rectangle(45, 25));
    expect(await volume(doc, "4")).toBeCloseTo(Math.PI * (9 * 9 - 5 * 5) * 10, 6);
    const plane = { type: "embedded", kind: "datumPlane", params: { type: "xcyc" } };
    await expect(client.addFeature(doc, "hole", { points: [plane], diameter: 4, depthLimit: "throughBody" })).rejects.toThrow(/does not give a point/);
  });

  it("drills holes of every form and depth limit", async () => {
    const doc = await block();
    await client.addFeature(doc, "sketch", points(face(top), [[10, 10], [30, 10]]));
    const hole = { sketch: 3, diameter: 6, depthLimit: "value", depth: 10, tipAngle: 0 };
    await client.addFeature(doc, "hole", { ...hole, form: "counterbored", cboreDiameter: 10, cboreDepth: 3 });
    expect(await volume(doc)).toBeCloseTo(V - 2 * Math.PI * (25 * 3 + 9 * 7), 6);
    expect((await client.entityNames(doc)).faces).toEqual(expect.arrayContaining(["hole:4:1:cbore", "hole:4:2:cboreFloor", "hole:4:2:wall", "hole:4:1:end"]));
    await client.updateFeature(doc, 4, { ...hole, form: "countersunk", csinkDiameter: 10 });
    expect(await volume(doc)).toBeCloseTo(V - 2 * Math.PI * ((2 / 3) * 49 + 9 * 8), 6);
    await client.updateFeature(doc, 4, { sketch: 3, diameter: 6, depthLimit: "value", depth: 10 });
    expect((await state(doc)).features[3].info.values.tipAngle).toBe(118);
    await client.updateFeature(doc, 4, { sketch: 3, diameter: 6, depthLimit: "throughBody", direction: "normalToFace" });
    expect(await volume(doc)).toBeCloseTo(V - 2 * Math.PI * 9 * 20, 6);
    await client.updateFeature(doc, 4, { sketch: 3, diameter: 6, depthLimit: "untilSelected", until: { type: "datum", name: "XY" } });
    expect(await volume(doc)).toBeCloseTo(V - 2 * Math.PI * 9 * 20, 6);
    await client.updateFeature(doc, 4, { ...hole, form: "tapered", taperAngle: 10 });
    expect((await state(doc)).stats?.valid).toBe(true);
    await expect(client.updateFeature(doc, 4, { ...hole, form: "counterbored", cboreDiameter: 4, cboreDepth: 3 })).rejects.toThrow(/wider than its hole/);
  });

  it("makes primitives and combines bodies, with ids that run over the bodies", async () => {
    const doc = await client.createDocument();
    await client.addFeature(doc, "block", { origin: [0, 0, 0], dx: 10, dy: 10, dz: 10 });
    await client.addFeature(doc, "cylinder", { axis: datum("Z"), point: [5, 5, 10], diameter: 6, height: 5 });
    await client.addFeature(doc, "cone", { point: [30, 0, 0], baseDiameter: 20, topDiameter: 0, height: 15 });
    await client.addFeature(doc, "sphere", { center: [90, 0, 0], diameter: 20 });
    await client.addFeature(doc, "block", { type: "twoDiagonalPoints", origin: [90, 0, 0], point2: [100, 10, 10] });
    const bodies = await client.bodies(doc);
    expect(bodies.map((body) => body.name)).toEqual(["1", "2", "3", "4", "5"]);
    expect(bodies[2].stats.volume).toBeCloseTo((Math.PI * 100 * 15) / 3, 6);
    expect(bodies[3].stats.volume).toBeCloseTo((4 / 3) * Math.PI * 1000, 6);
    expect(bodies[1]).toMatchObject({ firstFace: 7, faceCount: 3, feature: 2 });
    const mesh = await client.tessellate(doc, 0.5);
    expect(Array.from(mesh.bodyRanges.slice(0, 8))).toEqual([1, 6, 1, 12, 7, 3, 13, 3]);
    const names = await client.entityNames(doc);
    expect(names.faces[6]).toMatch(/^cylinder:2:/);
    expect(names.bodies).toHaveLength(5);

    await client.addFeature(doc, "unite", { target: "1", tools: ["2"] });
    expect(await volume(doc, "1")).toBeCloseTo(1000 + Math.PI * 9 * 5, 6);
    await client.addFeature(doc, "sphere", { center: [0, 0, 0], diameter: 10, boolean: "subtract", target: "1" });
    expect(await volume(doc, "1")).toBeCloseTo(1000 + Math.PI * 9 * 5 - (Math.PI * 125) / 6, 6);
    await client.addFeature(doc, "intersect", { target: "5", tools: ["4"], keepTools: true });
    expect(await volume(doc, "5")).toBeCloseTo((Math.PI * 1000) / 6, 6);
    await expect(client.addFeature(doc, "subtract", { target: "3", tools: ["5"] })).rejects.toThrow(/nothing would be removed/);
    // An edge picked by id on another body than the first is stored with its body.
    const cone = names.bodies[2];
    await expect(client.addFeature(doc, "scaleBody", { factor: 2 })).rejects.toThrow(/say which one/);
    await client.addFeature(doc, "scaleBody", { body: "3", factor: 2 });
    expect(await volume(doc, "3")).toBeCloseTo((8 * Math.PI * 100 * 15) / 3, 6);
    expect(cone.firstFace).toBe(10);
    expect(new TextDecoder().decode(await client.exportStep(doc)).startsWith("ISO-10303-21;")).toBe(true);
  });

  it("builds datum planes, axes and coordinate systems and sketches on them", async () => {
    const doc = await block();
    await client.addFeature(doc, "datumPlane", { type: "atDistance", plane: face(top), distance: 10 });
    expect((await client.resolvePlane(doc, feature(3))).frame.origin).toEqual([0, 0, 30]);
    await client.addFeature(doc, "sketch", box(feature(3), 0, 0, 10, 10));
    await client.addFeature(doc, "extrude", { sketch: 4, end: 5 });
    expect(await volume(doc, "5")).toBeCloseTo(500, 6);
    await client.updateFeature(doc, 2, { sketch: 1, end: 30, boolean: "new" });
    expect((await state(doc)).features[2].info.frame?.origin).toEqual([0, 0, 40]);
    expect((await state(doc)).features[3].dependsOn).toEqual([3]);

    await client.addFeature(doc, "datumPlane", { type: "bisector", plane: face("extrude:2:side:14", "2"), plane2: face("extrude:2:side:12", "2") });
    expect(rounded((await state(doc)).features[5].info.frame?.origin)).toEqual([20, 0, 0]);
    await client.addFeature(doc, "datumPlane", { type: "atAngle", plane: datum("XY"), axis: datum("X"), angle: 90 });
    expect((await state(doc)).features[6].info.frame?.normal[1]).toBeCloseTo(-1, 9);
    await client.addFeature(doc, "datumPlane", { type: "threePoints", points: [[0, 0, 5], [1, 0, 5], [0, 1, 5]] });
    await client.addFeature(doc, "datumAxis", { type: "intersection", plane: feature(7), plane2: feature(8) });
    expect(rounded((await state(doc)).features[8].info.axis?.direction)).toEqual([-1, 0, 0]);
    await client.addFeature(doc, "datumAxis", { type: "twoPoints", points: [[0, 0, 0], [0, 0, 9]] });
    await client.addFeature(doc, "datumCsys", { type: "offset", translation: [100, 0, 0], rotation: [0, 0, 90] });
    await client.addFeature(doc, "sketch", box({ type: "feature", id: 11, plane: "XY" }, 0, 0, 4, 2));
    expect((await state(doc)).features[11].info.frame?.x[1]).toBeCloseTo(1, 9);
    await client.addFeature(doc, "cylinder", { point: [200, 0, 0], diameter: 20, height: 10 });
    await client.addFeature(doc, "datumPlane", { type: "tangent", face: face("cylinder:13:wall"), angle: 90 });
    expect((await state(doc)).features[13].info.frame?.origin[1]).toBeCloseTo(10, 9);
    await client.suppressFeature(doc, 3, true);
    expect((await state(doc)).features[3].error).toMatch(/datum plane it refers to is missing or suppressed/);
  });

  it("blends several sets, follows tangent chains, and chamfers three ways", async () => {
    const doc = await block();
    const names = await client.entityNames(doc);
    const id = (name) => names.edges.indexOf(name) + 1;
    await client.addFeature(doc, "edgeBlend", {
      sets: [
        { edgeIds: [id("edge(extrude:2:side:11|extrude:2:side:12)")], radius: 2 },
        { edges: ["edge(extrude:2:side:13|extrude:2:side:14)"], radius: 3 },
      ],
    });
    const corner = (radius) => radius * radius * (1 - Math.PI / 4) * 20;
    expect(await volume(doc)).toBeCloseTo(V - corner(2) - corner(3), 6);
    // The top edge now runs round a blended corner: one pick takes the chain.
    await client.addFeature(doc, "chamfer", { edges: ["edge(extrude:2:end|extrude:2:side:11)"], crossSection: "asymmetric", distance: 1, distance2: 2 });
    const chamfer = (await state(doc)).features[3];
    expect(chamfer.info.edges).toHaveLength(3);
    const asymmetric = await volume(doc);
    expect(asymmetric).toBeLessThan(V - corner(2) - corner(3));
    await client.removeFeature(doc, 3);
    await client.updateFeature(doc, 4, { edges: ["edge(extrude:2:end|extrude:2:side:12)"], crossSection: "offsetAndAngle", distance: 1, angle: 60 });
    expect((await state(doc)).features[2].info.edges).toHaveLength(1);
    expect(await volume(doc)).toBeCloseTo(V - 0.5 * Math.sqrt(3) * 25, 6);
    expect((await state(doc)).stats?.valid).toBe(true);
  });

  it("patterns and mirrors features, and mirrors a body", async () => {
    const doc = await block();
    await client.addFeature(doc, "sketch", points(face(top), [[8, 8]]));
    await client.addFeature(doc, "hole", { sketch: 3, diameter: 6, depthLimit: "value", depth: 5, tipAngle: 0 });
    const hole = Math.PI * 9 * 5;
    const alongX = { direction: datum("X"), count: 3, pitch: 12 };
    await client.addFeature(doc, "pattern", { features: [4], layout: "linear", direction1: alongX, direction2: { direction: datum("Y"), spacing: "countAndSpan", count: 2, span: 8 }, suppressed: [[1, 1]] });
    expect(await volume(doc)).toBeCloseTo(V - 5 * hole, 6);
    expect((await client.entityNames(doc)).faces).toContain("pattern:5:2,1:hole:4:1:wall");
    await client.updateFeature(doc, 5, { features: [4], layout: "linear", direction1: { ...alongX, count: 4 } });
    expect(await volume(doc)).toBeCloseTo(V - 3 * hole, 6);
    expect((await state(doc)).features[4].info.failed.map((copy) => [copy.instance, copy.reason])).toEqual([["3,0", expect.stringMatching(/instance \(3,0\) cannot be built/)]]);
    await client.updateFeature(doc, 5, { features: [4], layout: "circular", axis: { type: "vector", point: [20, 12.5, 0], direction: [0, 0, 1] }, angular: { count: 2, pitch: 180 } });
    expect(await volume(doc)).toBeCloseTo(V - 2 * hole, 6);
    await client.addFeature(doc, "datumPlane", { type: "xczc", distance: -12.5 });
    await client.addFeature(doc, "mirrorFeature", { features: [4], plane: feature(6) });
    expect(await volume(doc)).toBeCloseTo(V - 3 * hole, 6);
    expect((await client.entityNames(doc)).faces).toContain("mirror:7:hole:4:1:end");
    await client.addFeature(doc, "mirrorBody", { plane: face("extrude:2:side:14") });
    await client.addFeature(doc, "unite", { target: "2", tools: ["8"] });
    expect(await volume(doc)).toBeCloseTo(2 * (V - 3 * hole), 6);
  });

  it("shells, drafts, offsets, scales, trims and splits a body", async () => {
    const doc = await block();
    await client.addFeature(doc, "shell", { faces: [top], thickness: 2 });
    expect(await volume(doc)).toBeCloseTo(V - 36 * 21 * 18, 6);
    expect((await client.entityNames(doc)).faces).toEqual(expect.arrayContaining(["shell:3:rim:extrude:2:end", "shell:3:offset:extrude:2:start"]));
    await client.updateFeature(doc, 3, { type: "shellAllFaces", thickness: 2 });
    expect(await volume(doc)).toBeCloseTo(V - 36 * 21 * 16, 6);
    await client.removeFeature(doc, 3);

    const k = Math.tan((5 * Math.PI) / 180);
    await client.addFeature(doc, "draft", { faces: ["extrude:2:side:12"], angle: 5, plane: datum("XY") });
    expect(await volume(doc)).toBeCloseTo(V - 25 * k * 200, 6);
    const names = await client.entityNames(doc);
    await client.addFeature(doc, "offsetFace", { faceIds: [names.faces.indexOf(top) + 1], distance: 5 });
    expect((await state(doc)).features[3].params).toMatchObject({ faces: [top], distance: 5 });
    await client.removeFeature(doc, 5);
    await client.addFeature(doc, "scaleBody", { factor: 2 });
    expect(await volume(doc)).toBeCloseTo(8 * (V - 25 * k * 200), 4);
    await client.removeFeature(doc, 6);
    await client.removeFeature(doc, 4);

    await client.addFeature(doc, "datumPlane", { type: "yczc", distance: 10 });
    await client.addFeature(doc, "trimBody", { plane: { ...feature(7), reverse: true } });
    expect(await volume(doc)).toBeCloseTo(30 * 25 * 20, 6);
    await client.addFeature(doc, "datumPlane", { type: "yczc", distance: 20 });
    await client.addFeature(doc, "splitBody", { plane: feature(9) });
    const bodies = await client.bodies(doc);
    expect(bodies.map((body) => body.name)).toEqual(["2", "10"]);
    expect(bodies[0].stats.volume).toBeCloseTo(10 * 25 * 20, 6);
    expect(bodies[1].stats.volume).toBeCloseTo(20 * 25 * 20, 6);
    await expect(client.addFeature(doc, "sketch", circle(face(top), 30, 12, 3))).rejects.toThrow(/must say which body/);
    await client.addFeature(doc, "sketch", circle(face(top, "10"), 30, 12, 3));
  });

  it("copies a body by Move Object and trims it by a curved face", async () => {
    const doc = await client.createDocument();
    await client.addFeature(doc, "sketch", rectangle(40, 25));
    await client.addFeature(doc, "extrude", { sketch: 1, end: 20 });
    await client.addFeature(doc, "moveObject", { motion: { direction: [1, 0, 0], distance: 50 }, copy: true, copies: 3 });
    const copies = await client.bodies(doc);
    expect(copies.map((body) => body.name)).toEqual(["2", "3:1", "3:2", "3:3"]);
    for (const body of copies) expect(body.stats.volume).toBeCloseTo(40 * 25 * 20, 6);
    await client.removeFeature(doc, 3);

    await client.addFeature(doc, "cylinder", { diameter: 20, height: 30, point: [20, 12.5, -5] });
    await client.addFeature(doc, "trimBody", { body: "2", plane: { type: "face", name: "cylinder:4:wall", body: "4" } });
    const trimmed = (await client.bodies(doc)).find((body) => body.name === "2");
    expect(trimmed.stats.volume).toBeCloseTo(100 * Math.PI * 20, 4);
    expect(trimmed.stats.faces).toBe(3);
  });

  it("drives the part with expressions", async () => {
    const doc = await client.createDocument();
    await client.addExpression(doc, "h", "20", "length");
    await client.addExpression(doc, "w", "h * 2", "length");
    const sketch = rectangle(40, 25);
    sketch.constraints[4].value = "w";
    expect((await client.solveSketch({ entities: sketch.entities, constraints: sketch.constraints }, undefined, doc)).solved).toBe(true);
    await client.addFeature(doc, "sketch", sketch);
    await client.addFeature(doc, "extrude", { sketch: 1, end: "h / 2" });
    expect(await volume(doc)).toBeCloseTo(40 * 25 * 10, 6);
    expect((await state(doc)).features[1].info.values).toEqual({ end: 10 });
    await client.updateExpression(doc, "h", "30");
    expect(await volume(doc)).toBeCloseTo(60 * 25 * 15, 6);
    await client.renameExpression(doc, "h", "height");
    const expressions = await client.expressions(doc);
    expect(expressions.filter(({ name }) => !/^p\d+$/.test(name)).map(({ name, formula, value }) => [name, formula, value])).toEqual([["height", "30", 30], ["w", "height * 2", 60]]);
    // `p0` is the expression the extrusion's end typed as a formula became.
    expect([...expressions[0].usedBy.expressions].sort()).toEqual(["p0", "w"]);
    expect(expressions[0].usedBy.features).toEqual([2]);
    await expect(client.removeExpression(doc, "height")).rejects.toThrow(/used by expression w, .*feature 2 \(extrude\)/);
    await expect(client.updateExpression(doc, "height", "w + 1")).rejects.toThrow(/circle: height -> w -> height/);
    await expect(client.addExpression(doc, "angle", "sin(", "angle")).rejects.toThrow(/is not a formula/);
    const reopened = await client.loadDocument(await client.saveDocument(doc));
    expect((await client.expressions(reopened))[1].value).toBe(60);
  });

  it("reorders, rolls back, edits against the earlier part, and lists dependents", async () => {
    const doc = await block();
    await client.addFeature(doc, "sketch", circle(face(top), 20, 12, 5));
    await client.addFeature(doc, "extrude", { sketch: 3, end: -8, boolean: "subtract" });
    const edge = "edge(extrude:2:end|extrude:2:side:12)";
    await client.addFeature(doc, "edgeBlend", { edges: [edge], radius: 2 });
    expect(await client.featureDependents(doc, 2)).toEqual([3, 4, 5]);
    expect((await state(doc)).features.map((entry) => entry.dependsOn)).toEqual([[], [1], [2], [2, 3], [2]]);

    await client.reorderFeature(doc, 5, { before: 3 });
    expect((await state(doc)).features.map((entry) => entry.id)).toEqual([1, 2, 5, 3, 4]);
    await expect(client.reorderFeature(doc, 3, { before: 2 })).rejects.toThrow("feature 3 (sketch) uses feature 2 (extrude) and cannot be placed before it");
    await client.reorderFeature(doc, 5, { after: 4 });

    // The blended edge exists only before the blend: that is the state to re-pick it in.
    expect((await client.entityNames(doc)).edges).not.toContain(edge);
    const before = await client.entityNames(doc, 5);
    expect(before.edges).toContain(edge);
    expect((await client.tessellateBefore(doc, 5, 0.1)).faceRanges.length).toBe(8 * 3);
    expect((await client.bodies(doc, 4))[0].stats.faces).toBe(6);
    await client.updateFeature(doc, 5, { edgeIds: [before.edges.indexOf("edge(extrude:2:end|extrude:2:side:14)") + 1], radius: 2 });

    await client.makeCurrentFeature(doc, 2);
    let rolled = await state(doc);
    expect(rolled.current).toBe(2);
    expect(rolled.features.map((entry) => entry.inactive)).toEqual([false, false, true, true, true]);
    expect(rolled.stats?.faces).toBe(6);
    await client.addFeature(doc, "chamfer", { edges: ["edge(extrude:2:side:13|extrude:2:side:14)"], distance: 2 });
    rolled = await state(doc);
    expect(rolled.features.map((entry) => entry.id)).toEqual([1, 2, 6, 3, 4, 5]);
    expect(rolled.current).toBe(6);
    await client.makeCurrentFeature(doc, 0);
    expect((await state(doc)).features.every((entry) => entry.error === "" && !entry.inactive)).toBe(true);
  });

  it("measures distances, angles, radii, lengths, areas and bodies", async () => {
    const doc = await block();
    await client.addFeature(doc, "sketch", points(face(top), [[10, 10]]));
    await client.addFeature(doc, "hole", { sketch: 3, diameter: 6, depthLimit: "throughBody" });
    const distance = await client.measureDistance(doc, face("extrude:2:side:14"), face("extrude:2:side:12"));
    expect(distance.distance).toBeCloseTo(40, 9);
    expect((await client.measureDistance(doc, { type: "point", at: [20, 12, 32] }, face(top))).pointB).toEqual([20, 12, 20]);
    expect(await client.measureAngle(doc, face(top), face("extrude:2:side:12"))).toBeCloseTo(90, 9);
    expect(await client.measureRadius(doc, face("hole:4:1:wall"))).toMatchObject({ radius: 3, diameter: 6 });
    const edge = { type: "edge", name: "edge(extrude:2:end|extrude:2:side:12)" };
    expect(await client.measureLength(doc, edge)).toBeCloseTo(25, 9);
    expect(await client.measureArea(doc, face(top))).toBeCloseTo(1000 - 9 * Math.PI, 6);
    expect(await client.measureArea(doc, face(top), 4)).toBeCloseTo(1000, 6);
    const names = await client.entityNames(doc);
    expect(await client.measureArea(doc, { type: "face", id: names.faces.indexOf("extrude:2:start") + 1 })).toBeCloseTo(1000 - 9 * Math.PI, 6);
    const body = await client.measureBody(doc, { density: 2.7e-6, before: 3 });
    expect(body.volume).toBeCloseTo(V, 6);
    expect(body.mass).toBeCloseTo(V * 2.7e-6, 9);
    expect(body.centroid.map((value) => Math.round(value * 1e6) / 1e6)).toEqual([20, 12.5, 10]);
    await expect(client.measureRadius(doc, face(top))).rejects.toThrow(/cylindrical or spherical/);
  });

  it("imports a STEP file as a body and exports STL and IGES", async () => {
    const doc = await block();
    const step = new TextDecoder().decode(await client.exportStep(doc));
    const imported = await client.createDocument();
    await client.importStep(imported, step);
    const names = await client.entityNames(imported);
    expect(names.faces).toEqual([1, 2, 3, 4, 5, 6].map((rank) => `imported:1#${rank}`));
    expect(await volume(imported)).toBeCloseTo(V, 6);
    await client.addFeature(imported, "edgeBlend", { edgeIds: [1], radius: 2 });
    const reopened = await client.loadDocument(await client.saveDocument(imported));
    expect(await volume(reopened)).toBeCloseTo(await volume(imported), 9);

    const stl = await client.exportStl(doc, 0.1);
    expect(stl.byteLength).toBe(84 + 50 * 12);
    expect(new DataView(stl.buffer, stl.byteOffset).getUint32(80, true)).toBe(12);
    expect(new TextDecoder().decode(await client.exportStl(doc, 0.1, "text")).startsWith("solid")).toBe(true);
    expect(new TextDecoder().decode(await client.exportIges(doc))).toContain("S      1");
    await expect(client.importStep(imported, "not a STEP file")).rejects.toThrow(EngineError);
  });

  it("imports an STL as a facet body, measures it on its triangles, refuses to model it and exports it in inches", async () => {
    const [x, y, z] = [10, 20, 30];
    const triangles = [
      [[0, 0, 0], [0, y, 0], [x, y, 0]], [[0, 0, 0], [x, y, 0], [x, 0, 0]],
      [[0, 0, 0], [x, 0, 0], [x, 0, z]], [[0, 0, 0], [x, 0, z], [0, 0, z]],
      [[x, 0, 0], [x, y, 0], [x, y, z]], [[x, 0, 0], [x, y, z], [x, 0, z]],
      [[x, y, 0], [0, y, 0], [0, y, z]], [[x, y, 0], [0, y, z], [x, y, z]],
      [[0, y, 0], [0, 0, 0], [0, 0, z]], [[0, y, 0], [0, 0, z], [0, y, z]],
      [[0, 0, z], [x, 0, z], [x, y, z]], [[0, 0, z], [x, y, z], [0, y, z]],
    ];
    const bytes = new Uint8Array(84 + 50 * 12);
    const view = new DataView(bytes.buffer);
    view.setUint32(80, 12, true);
    triangles.forEach((triangle, k) => triangle.flat().forEach((value, n) => view.setFloat32(84 + 50 * k + 12 + 4 * n, value, true)));

    const doc = await client.createDocument();
    const id = await client.importStl(doc, bytes, "in");
    const body = await client.measureBody(doc);
    expect(body.kind).toBe("facet");
    expect(body.closed).toBe(true);
    expect(body.triangles).toBe(12);
    expect(body.volume).toBeCloseTo(6000 * 25.4 ** 3, 3);
    expect(body.area).toBeCloseTo(2200 * 25.4 ** 2, 4);
    expect((await client.entityNames(doc)).bodies[0].facet).toBe(true);
    await expect(client.addFeature(doc, "edgeBlend", { edgeIds: [1], radius: 1 })).rejects.toThrow(/facet body/);

    const inches = await client.exportStl(doc, 0.1, "binary", 25.4);
    expect(new DataView(inches.buffer, inches.byteOffset).getUint32(80, true)).toBe(12);
    const back = await client.createDocument();
    await client.importStl(back, inches, "in", true);
    expect((await client.measureBody(back)).volume).toBeCloseTo(6000 * 25.4 ** 3, 3);
    expect((await client.entityNames(back)).faces).toHaveLength(6);

    await client.removeFeature(doc, id);
    await expect(client.importStl(doc, bytes.subarray(0, 84 + 50 * 10 + 1))).rejects.toThrow(EngineError);
  });

  it("turns and moves the frame of a sketch by references that follow the part", async () => {
    const doc = await block();
    const names = await client.entityNames(doc);
    const corner = "vertex(extrude:2:end|extrude:2:side:12|extrude:2:side:13)";
    const plane = {
      ...face(top),
      orientation: { axis: "horizontal", reference: datum("Y") },
      origin: { type: "vertex", id: names.vertices.indexOf(corner) + 1 },
    };
    const resolved = await client.resolveSketchPlane(doc, plane);
    expect(resolved.plane.origin).toEqual({ type: "vertex", name: corner });
    expect(resolved.frame.origin).toEqual([40, 25, 20]);
    expect(rounded(resolved.frame.x)).toEqual([0, 1, 0]);
    expect(rounded(resolved.frame.y)).toEqual([-1, 0, 0]);
    await client.addFeature(doc, "sketch", circle(plane, -10, 10, 3));
    await client.addFeature(doc, "extrude", { sketch: 3, end: -5, boolean: "subtract" });
    await client.updateFeature(doc, 1, rectangle(60, 35));
    const after = await state(doc);
    expect(after.features[2].info.frame?.origin).toEqual([60, 35, 20]);
    expect(after.stats?.volume).toBeCloseTo(60 * 35 * 20 - Math.PI * 9 * 5, 6);
    await expect(client.resolveSketchPlane(doc, { ...face(top), orientation: { reference: datum("Z") } })).rejects.toThrow(
      /perpendicular to the plane of the sketch/,
    );
  });

  it("reports what each point and curve of a sketch is still free to do", async () => {
    const { entities, constraints } = rectangle(40, 25);
    const loose = await client.solveSketch({ entities, constraints: constraints.slice(0, 4) });
    expect(loose.dof).toBe(2);
    expect(loose.status?.points).toEqual([
      { id: 2, dof: 1, direction: [1, 0], state: "partially" },
      { id: 3, dof: 2, state: "unconstrained" },
      { id: 4, dof: 1, direction: [0, 1], state: "partially" },
    ]);
    expect(loose.status?.constraints?.every((constraint) => constraint.state === "ok")).toBe(true);
    expect(loose.status?.curves.every((curve) => !curve.constrained)).toBe(true);
    const held = await client.solveSketch({ entities, constraints });
    expect(held.status?.points.every((status) => status.dof === 0)).toBe(true);
    expect(held.status?.curves).toEqual([11, 12, 13, 14].map((id) => ({ id, constrained: true, dof: 0, state: "fully" })));
    expect(held.status?.constraints).toHaveLength(constraints.length);
    expect((await client.solveSketch({ entities, constraints }, undefined, undefined, { status: false })).status).toBeUndefined();

    const doc = await client.createDocument();
    await client.addFeature(doc, "sketch", rectangle(40, 25));
    const info = (await state(doc)).features[0].info;
    expect(info.status?.curves).toHaveLength(4);
    expect(info.status?.points[0]).toEqual({ id: 2, dof: 0, state: "fully" });
  });

  it("measures an angle in the sector it is given, and constrains with the axes of the sketch", async () => {
    const sketch = (constraints) => ({
      entities: [point(1, 10, 0), point(2, 8, 6), line(10, 0, 1), line(20, 0, 2), point(3, 4, 3)],
      constraints: [{ id: 1, type: "fixed", refs: [1] }, ...constraints],
    });
    const angleOf = (result) => {
      const moved = result.sketch.entities.find((entity) => entity.id === 2);
      return (Math.atan2(moved.y, moved.x) * 180) / Math.PI;
    };
    const dimension = (value, sector) => ({ id: 2, type: "angle", refs: [10, 20], value, ...(sector ? { sector } : {}) });
    expect(angleOf(await client.solveSketch(sketch([dimension(30)])))).toBeCloseTo(30, 6);
    expect(angleOf(await client.solveSketch(sketch([dimension(120, [-1, 1])])))).toBeCloseTo(60, 6);
    expect(angleOf(await client.solveSketch(sketch([dimension(330, [-1, -1])])))).toBeCloseTo(30, 6);
    await expect(client.solveSketch(sketch([dimension(30, [1, 0])]))).rejects.toThrow(/sector/);

    const onAxes = await client.solveSketch(
      sketch([
        { id: 2, type: "pointOnLine", refs: [3, 4294967294] },
        { id: 3, type: "horizontalAlignment", refs: [2, 3] },
      ]),
    );
    expect(onAxes.sketch.entities.find((entity) => entity.id === 3)?.x).toBeCloseTo(4, 9);
    expect(onAxes.sketch.entities.find((entity) => entity.id === 3)?.y).toBeCloseTo(0, 9);
    expect(onAxes.sketch.entities.find((entity) => entity.id === 2)?.y).toBeCloseTo(0, 9);
    await expect(client.solveSketch(sketch([{ id: 2, type: "length", refs: [4294967295], value: 5 }]))).rejects.toThrow(/axis of the sketch/);
  });

  it("keeps offset, mirrored and patterned sketch curves tied to their originals", async () => {
    const doc = await client.createDocument();
    await client.addExpression(doc, "gap", "4", "length");
    await client.addExpression(doc, "pitch", "90", "angle");
    const sketch = {
      plane: xy,
      entities: [
        point(1, 0.5, 0.5), point(2, 38, 1), point(3, 39, 6), point(4, 1, 5),
        line(11, 1, 2), line(12, 2, 3), line(13, 4, 3), line(14, 4, 1),
        point(5, 20, 3), point(6, 1, 12), point(7, 24, 9),
      ],
      constraints: [
        { id: 1, type: "coincident", refs: [1, 0] },
        { id: 2, type: "horizontal", refs: [11] },
        { id: 3, type: "length", refs: [11], value: 40 },
        { id: 4, type: "offset", refs: [11, 13], value: "gap", ends: "both" },
        { id: 5, type: "fixed", refs: [5] },
        { id: 6, type: "translated", refs: [5, 6, 4294967295], value: "2*gap" },
        { id: 7, type: "rotated", refs: [6, 7, 5], value: "pitch" },
      ],
    };
    const solved = await client.solveSketch(sketch, undefined, doc);
    expect(solved.solved).toBe(true);
    const at = (id) => solved.sketch.entities.find((entity) => entity.id === id);
    expect(at(3)?.x).toBeCloseTo(40, 9);
    expect(at(3)?.y).toBeCloseTo(4, 9);
    expect(at(6)?.x).toBeCloseTo(20, 9);
    expect(at(6)?.y).toBeCloseTo(11, 9);
    expect(at(7)?.x).toBeCloseTo(12, 9);
    expect(at(7)?.y).toBeCloseTo(3, 9);
    expect(solved.sketch.constraints[3]).toEqual(sketch.constraints[3]);

    sketch.entities = sketch.entities.slice(0, 8);
    sketch.constraints = sketch.constraints.slice(0, 4);
    await client.addFeature(doc, "sketch", sketch);
    await client.addFeature(doc, "extrude", { sketch: 1, end: 10 });
    expect(await volume(doc)).toBeCloseTo(40 * 4 * 10, 6);
    await client.updateExpression(doc, "gap", "7");
    expect(await volume(doc)).toBeCloseTo(40 * 7 * 10, 6);
    await expect(client.solveSketch({ ...sketch, constraints: [{ id: 1, type: "offset", refs: [11, 13], value: 4, ends: "sideways" }] })).rejects.toThrow(
      /first, second or both/,
    );
  });

  it("shows the tool of a previewed feature apart from the part", async () => {
    const doc = await block();
    await client.addFeature(doc, "sketch", circle(face(top), 20, 12, 5));
    const pocket = { sketch: 3, end: -8, boolean: "subtract" };
    await expect(client.tessellate(doc, 0.1, "tool")).rejects.toThrow(/no solid to display/);
    expect(await client.previewFeatureTools(doc, 0, "extrude", pocket)).toEqual({ tools: 1, failed: [] });
    const tool = await client.tessellate(doc, 0.1, "tool");
    expect(tool.faceRanges.length).toBe(3 * 3);
    expect(Array.from(tool.bodyRanges)).toEqual([1, 3, 1, 3]);
    const heights = Array.from(tool.positions).filter((_, index) => index % 3 === 2);
    expect(Math.min(...heights)).toBeCloseTo(12, 5);
    expect(Math.max(...heights)).toBeCloseTo(20, 5);
    expect((await client.tessellate(doc, 0.1, "preview")).faceRanges.length).toBe(8 * 3);
    expect((await client.tessellate(doc, 0.1)).faceRanges.length).toBe(6 * 3);

    const edge = (await client.entityNames(doc)).edges.indexOf("edge(extrude:2:end|extrude:2:side:12)") + 1;
    expect(await client.previewFeatureTools(doc, 0, "edgeBlend", { edgeIds: [edge], radius: 3 })).toEqual({ tools: 0, failed: [] });
    await expect(client.tessellate(doc, 0.1, "tool")).rejects.toThrow(/no tool body/);
    await client.clearPreview(doc);
    await expect(client.tessellate(doc, 0.1, "tool")).rejects.toThrow(EngineError);
  });

  it("gives a body to each separate region of an extrusion, and extrudes along an edge", async () => {
    const doc = await client.createDocument();
    const sketch = box(xy, 0, 0, 20, 10);
    await client.addFeature(doc, "sketch", sketch);
    await client.addFeature(doc, "extrude", { sketch: 1, end: 5 });
    expect((await state(doc)).bodies.map((body) => body.name)).toEqual(["2"]);
    sketch.entities.push(point(21, 30, 0), point(22, 35, 0), point(23, 35, 10), point(24, 30, 10), line(31, 21, 22), line(32, 22, 23), line(33, 23, 24), line(34, 24, 21));
    await client.updateFeature(doc, 1, sketch);
    const bodies = (await state(doc)).bodies;
    expect(bodies.map((body) => body.name)).toEqual(["2", "2:loop:31"]);
    expect(bodies.map((body) => Math.round(body.stats.volume))).toEqual([1000, 250]);
    expect((await state(doc)).features[1].info.bodies).toEqual(["2", "2:loop:31"]);
    expect(Array.from((await client.tessellate(doc, 0.1)).bodyRanges)).toEqual([1, 6, 1, 12, 7, 6, 13, 12]);

    const wedge = await client.createDocument();
    await client.addFeature(wedge, "sketch", {
      plane: datum("XZ"),
      entities: [point(1, 0, 0), point(2, 40, 0), point(3, 0, 20), line(11, 1, 2), line(12, 2, 3), line(13, 3, 1)],
      constraints: [],
    });
    await client.addFeature(wedge, "extrude", { sketch: 1, end: 25 });
    await client.addFeature(wedge, "sketch", box(xy, 50, 0, 60, 10));
    const slope = { type: "edge", name: "edge(extrude:2:side:12|extrude:2:start)" };
    await client.addFeature(wedge, "extrude", { sketch: 3, end: 10 * Math.sqrt(5), direction: slope });
    expect(await volume(wedge, "4")).toBeCloseTo(1000, 6);
    const flat = { type: "edge", name: "edge(extrude:2:side:11|extrude:2:start)" };
    await expect(client.updateFeature(wedge, 4, { sketch: 3, end: 10, direction: flat })).rejects.toThrow(/lies in the plane of its sketch/);
  });

  it("builds datum planes on a curve and through two lines, extends the start of a hole and a limit face", async () => {
    const doc = await block();
    const right = { type: "edge", name: "edge(extrude:2:end|extrude:2:side:12)" };
    const back = { type: "edge", name: "edge(extrude:2:end|extrude:2:side:13)" };
    await client.addFeature(doc, "datumPlane", { type: "onCurve", curve: right, location: { type: "percent", value: 50 } });
    expect(rounded((await state(doc)).features[2].info.frame?.origin)).toEqual([40, 12.5, 20]);
    await client.addFeature(doc, "datumPlane", { type: "twoLines", line: right, line2: back });
    expect(Math.abs((await state(doc)).features[3].info.frame?.normal[2] ?? 0)).toBeCloseTo(1, 9);
    await expect(client.addFeature(doc, "datumPlane", { type: "twoLines", line: right, line2: right })).rejects.toThrow(/the same line/);

    await client.addFeature(doc, "datumPlane", { type: "atDistance", plane: datum("XY"), distance: 10 });
    await client.addFeature(doc, "sketch", points(feature(5), [[20, 12]]));
    const hole = { sketch: 6, diameter: 6, depthLimit: "value", depth: 4, tipAngle: 0, direction: -1 };
    await client.addFeature(doc, "hole", hole);
    expect(await volume(doc)).toBeCloseTo(V - Math.PI * 9 * 4, 6);
    await client.updateFeature(doc, 7, { ...hole, extendStart: true });
    expect(await volume(doc)).toBeCloseTo(V - Math.PI * 9 * 14, 6);

    await client.addFeature(doc, "datumPlane", { type: "atDistance", plane: datum("XY"), distance: 50 });
    await client.addFeature(doc, "sketch", box(feature(8), 30, 5, 50, 15));
    const down = (type) => ({ sketch: 9, direction: "reversed", end: { type, face: face(top) }, boolean: "unite" });
    await expect(client.addFeature(doc, "extrude", down("untilSelected"))).rejects.toThrow(/must land entirely on it/);
    await client.addFeature(doc, "extrude", down("untilExtended"));
    expect(await volume(doc)).toBeCloseTo(V - Math.PI * 9 * 14 + 20 * 10 * 30, 6);
  });

  it("saves the documents of a session and restores them under the same ids", async () => {
    const doc = await block();
    const saved = await client.saveSession(true);
    const entry = saved.documents.find((document) => document.doc === doc);
    expect(entry?.content).toBe(await client.saveDocument(doc));
    expect(entry?.undo).toHaveLength(2);
    expect(saved.nextDocument).toBeGreaterThan(doc);

    const other = new EngineProcess(binary ?? "");
    try {
      const restarted = new EngineClient(async (request) => (await other.request(new Uint8Array(request))).buffer);
      // The restarted client holds none of the texts, the facets of the part among them, which it does without.
      const one = { documents: saved.documents.filter((document) => document.doc === doc), nextDocument: saved.nextDocument };
      expect(await restarted.restoreSession(one)).toEqual({ documents: [doc], problems: [] });
      const restored = await restarted.documentState(doc);
      expect(restored.stats?.volume).toBeCloseTo(V, 6);
      expect(restored.canUndo).toBe(true);
      expect(await restarted.createDocument()).toBe(saved.nextDocument);
      await expect(restarted.restoreSession({ documents: [{ doc: 1, content: "{}" }], nextDocument: 2 })).rejects.toThrow(EngineError);
      expect((await restarted.documentState(doc)).stats?.volume).toBeCloseTo(V, 6);
    } finally {
      other.dispose();
    }
  });

  it("makes points and curves in space, names their edges, and draws them with ids of their own", async () => {
    const doc = await block();
    const corner = "vertex(extrude:2:end|extrude:2:side:11|extrude:2:side:12)";
    await client.addExpression(doc, "rise", "12", "length");
    const point = await client.addFeature(doc, "point", { type: "existing", point: { type: "vertex", name: corner }, offset: [0, 0, "rise"] });
    const line = await client.addFeature(doc, "line", { points: [{ type: "feature", id: point }, [40, 0, 50]] });
    const circle = await client.addFeature(doc, "circle", { plane: { type: "face", name: "extrude:2:end" }, center: [10, 10, 20], radius: 4 });
    const helix = await client.addFeature(doc, "helix", { diameter: 20, pitch: 5, turns: 3 });
    const state = await client.documentState(doc);
    expect(state.features.at(-4)?.info).toMatchObject({ point: [40, 0, 32] });
    expect(state.features.at(-3)?.info).toMatchObject({ length: 18, closed: false, edges: ["line"], vertices: ["start(line)", "end(line)"] });
    expect(state.features.at(-3)?.dependsOn).toEqual([point]);

    const drawn = await client.tessellateWireframe(doc, 0.01);
    expect(drawn.points).toEqual([{ feature: point, at: [40, 0, 32], ref: { type: "feature", id: point } }]);
    expect(drawn.curves.map((curve) => [curve.feature, curve.type])).toEqual([
      [line, "line"],
      [circle, "circle"],
      [helix, "helix"],
    ]);
    expect(drawn.firstEdge).toBe(2 ** 30 + 1);
    expect(drawn.curves[1]?.edges[0]).toMatchObject({ id: 2 ** 30 + 2, name: "circle", kind: "circle", radius: 4, ref: { type: "edge", curve: circle, name: "circle" } });
    const run = drawn.curves[2]?.edges[0];
    expect(run?.length).toBeCloseTo(3 * Math.hypot(20 * Math.PI, 5), 4);
    expect((run?.first ?? 0) + (run?.count ?? 0)).toBe(drawn.positions.length / 3);
    expect(Math.hypot(drawn.positions[(run?.first ?? 0) * 3] ?? 0, drawn.positions[(run?.first ?? 0) * 3 + 1] ?? 0)).toBeCloseTo(10, 4);
    expect((await client.wireframe(doc, circle)).curves).toHaveLength(1);

    // A reference by id above the base is stored by name, and follows the expression.
    const axis = await client.addFeature(doc, "datumAxis", { type: "curveFaceAxis", object: { type: "edge", id: 2 ** 30 + 1 } });
    const made = (await client.documentState(doc)).features.at(-1);
    expect(made?.type === "datumAxis" && made.params).toMatchObject({ object: { type: "edge", curve: line, name: "line" } });
    expect(await client.measureLength(doc, { type: "curve", id: line })).toBeCloseTo(18, 9);
    await client.updateExpression(doc, "rise", "20");
    expect(await client.measureLength(doc, { type: "edge", curve: line, name: "line" })).toBeCloseTo(10, 9);
    expect((await client.measureDistance(doc, { type: "feature", id: axis }, { type: "curve", id: circle })).distance).toBeCloseTo(Math.hypot(30, 10) - 4, 6);
    expect(await client.measureAngle(doc, { type: "curve", id: line }, { type: "face", name: "extrude:2:end" })).toBeCloseTo(0, 6);
    await expect(client.addFeature(doc, "line", { points: [[0, 0, 0], [0, 0, 0]] })).rejects.toThrow(/the two points are the same/);
  });

  it("derives curves from the part, and sweeps sections of curves along guides", async () => {
    const doc = await block();
    const boundary = await client.addFeature(doc, "extractCurve", { face: { type: "face", name: "extrude:2:end" } });
    const offset = await client.addFeature(doc, "offsetCurve", { curve: { type: "curve", id: boundary }, distance: -5 });
    const middle = await client.addFeature(doc, "datumPlane", { plane: xy, distance: 10 });
    const cut = await client.addFeature(doc, "intersectionCurve", { object: "2", object2: { type: "feature", id: middle } });
    const projected = await client.addFeature(doc, "projectCurve", { curves: [{ type: "curve", id: offset }], onto: xy });
    let wire = await client.wireframe(doc);
    expect(wire.curves.map((curve) => curve.feature)).toEqual([boundary, offset, cut, projected]);
    expect(wire.curves.map((curve) => curve.length)).toEqual([130, 90, 130, 90].map((length) => expect.closeTo(length, 9)));
    expect(wire.curves[1]?.edges.map((edge) => edge.name)).toContain(`curve:${boundary}:edge(extrude:2:end|extrude:2:side:11)`);
    expect(wire.curves[3]?.frame?.normal).toEqual([0, 0, 1]);
    expect((await client.documentState(doc)).features.at(-2)?.dependsOn).toEqual([2, middle]);

    // The pocket the offset boundary cuts follows the block; a tube runs round the cut.
    const pocket = await client.addFeature(doc, "extrude", { section: [{ type: "curve", id: offset }], end: -3, boolean: "subtract" });
    expect((await client.documentState(doc)).stats?.volume).toBeCloseTo(V - 30 * 15 * 3, 6);
    expect((await client.entityNames(doc)).faces).toContain(`extrude:${pocket}:side:curve:${offset}:curve:${boundary}:edge(extrude:2:end|extrude:2:side:11)`);
    await client.updateFeature(doc, 1, rectangle(50, 25));
    expect((await client.documentState(doc)).stats?.volume).toBeCloseTo(50 * 25 * 20 - 40 * 15 * 3, 6);
    wire = await client.wireframe(doc);
    expect(wire.curves[3]?.length).toBeCloseTo(110, 9);

    const guide = await client.addFeature(doc, "arc", { startPoint: [0, 0, 20], midPoint: [10, 0, 30], endPoint: [20, 0, 20] });
    const section = await client.addFeature(doc, "circle", { center: [0, 0, 20], radius: 1 });
    const sweep = await client.addFeature(doc, "sweepAlongGuide", { section: { type: "curve", id: section }, guide: { type: "curve", id: guide }, boolean: "none" });
    const tube = await client.addFeature(doc, "tube", { path: [{ type: "curve", id: guide }], outerDiameter: 4, innerDiameter: 3, boolean: "none" });
    const bodies = await client.bodies(doc);
    expect(bodies.map((body) => body.name)).toEqual(["2", String(sweep), String(tube)]);
    expect(bodies[1]?.stats.volume).toBeCloseTo(Math.PI * 10 * Math.PI, 3);
    expect(bodies[2]?.stats.volume).toBeCloseTo(Math.PI * (4 - 2.25) * 10 * Math.PI, 3);
    expect((await client.entityNames(doc)).faces).toContain(`tube:${tube}:inner:curve:${guide}:arc`);
    await expect(client.addFeature(doc, "tube", { path: { type: "curve", id: cut }, outerDiameter: 1 })).rejects.toThrow(/must be smooth/);
    expect(await client.featureDependents(doc, guide)).toEqual([sweep, tube]);
  });

  it("completes datum coordinate systems, planes and axes, and keeps what is entered in the work coordinate system", async () => {
    const doc = await block();
    const csys = await client.addFeature(doc, "datumCsys", {
      type: "threePlanes",
      planes: [{ type: "face", name: "extrude:2:side:12" }, { type: "face", name: "extrude:2:side:13" }, { type: "face", name: "extrude:2:end" }],
    });
    const plane = await client.addFeature(doc, "datumPlane", { type: "pointAndPlane", point: { type: "feature", id: csys }, plane: { type: "datum", name: "YZ" } });
    const axis = await client.addFeature(doc, "datumAxis", { type: "normalToFace", face: { type: "face", name: "extrude:2:end" }, point: [5, 5, 90] });
    const state = await client.documentState(doc);
    expect(state.features.at(-3)?.info.frame).toMatchObject({ origin: near([40, 25, 20]), x: near([1, 0, 0]), normal: near([0, 0, 1]) });
    expect(state.features.at(-2)?.info.frame?.origin).toEqual(near([40, 0, 0]));
    expect(state.features.at(-1)?.info.axis).toEqual({ point: near([5, 5, 20]), direction: near([0, 0, 1]) });
    expect((await client.measureDistance(doc, { type: "feature", id: plane }, { type: "feature", id: axis })).distance).toBeCloseTo(35, 9);

    expect(await client.wcs(doc)).toMatchObject({ origin: [0, 0, 0], normal: [0, 0, 1] });
    expect(await client.setWcs(doc, { csys: { type: "feature", id: csys } })).toMatchObject({ origin: near([40, 25, 20]) });
    const point = await client.addFeature(doc, "point", { at: [1, 2, 3], relativeTo: "wcs" });
    expect(await client.setWcs(doc, { translation: [0, 0, 10], rotation: [0, 0, 90] })).toMatchObject({ origin: near([40, 25, 30]), x: near([0, 1, 0]) });
    const wire = await client.wireframe(doc);
    expect(wire.points[0]).toMatchObject({ feature: point, at: near([41, 27, 23]) });
    expect(wire.wcs.origin).toEqual(near([40, 25, 30]));
    expect(wire.systems.find((system) => system.feature !== 0)).toMatchObject({ feature: csys, origin: near([40, 25, 20]), z: near([0, 0, 1]) });
    expect(wire.planes[0]?.extent.max[0]).toBeGreaterThan(wire.planes[0]?.extent.min[0] ?? 0);
    expect((await client.documentState(doc)).wcs?.origin).toEqual(near([40, 25, 30]));

    // A datum being defined is previewed with the part.
    await client.previewFeature(doc, 0, "datumPlane", { type: "twoPoints", points: [[0, 0, 0], [0, 0, 9]] });
    expect((await client.tessellateWireframe(doc, 0.1, "preview")).planes).toHaveLength(2);
    await client.clearPreview(doc);
    await expect(client.addFeature(doc, "datumCsys", { type: "xAxisYAxisOrigin", xAxis: [1, 0, 0], yAxis: [2, 0, 0] })).rejects.toThrow(/are parallel/);
  });

  it("edits faces whatever made them: delete, move, offset a region, replace, resize a blend", async () => {
    const doc = await block();
    const top = "extrude:2:end";
    const edge = "edge(extrude:2:end|extrude:2:side:12)";
    const volume = async () => (await client.documentState(doc)).stats?.volume;
    const cut = (radius) => (1 - Math.PI / 4) * radius * radius * 25;
    await client.addFeature(doc, "edgeBlend", { edges: [edge], radius: 3 });
    const resize = await client.addFeature(doc, "resizeBlend", { faces: [`fillet:3:${edge}`], radius: 5 });
    expect(await volume()).toBeCloseTo(20000 - cut(5), 6);
    const region = await client.addFeature(doc, "offsetRegion", { faces: [top], distance: 5 });
    expect(await volume()).toBeCloseTo(25000 - cut(5), 6);
    await client.addFeature(doc, "moveFace", { faces: ["extrude:2:side:14"], motion: { type: "deltaXyz", translation: [-10, 0, 0] } });
    expect(await volume()).toBeCloseTo(50 * 25 * 25 - cut(5), 6);
    const plane = await client.addFeature(doc, "datumPlane", { type: "xcyc", distance: -4 });
    await client.addFeature(doc, "replaceFace", { faces: ["extrude:2:start"], replacement: { type: "feature", id: plane } });
    expect(await volume()).toBeCloseTo(50 * 25 * 29 - cut(5), 6);
    await client.addFeature(doc, "deleteFace", { faces: [`fillet:3:${edge}`] });
    const state = await client.documentState(doc);
    expect(state.stats).toMatchObject({ faces: 6, edges: 12, valid: true });
    expect(state.stats?.volume).toBeCloseTo(50 * 25 * 29, 6);
    expect(state.features.find((feature) => feature.id === region)?.info.body).toBe("2");
    await expect(client.updateFeature(doc, resize, { faces: [top], radius: 2 })).rejects.toThrow(/is not a blend of constant radius/);
    await expect(client.addFeature(doc, "deleteFace", { faces: [top] })).rejects.toThrow(/never meet to close the part/);
  });

  it("rebuilds a mirrored feature on the mirrored side, and offsets a spline to its parallel curve", async () => {
    const doc = await block();
    await client.addFeature(doc, "sketch", { plane: xy, entities: [{ id: 1, type: "point", x: 20, y: 0 }, { id: 2, type: "point", x: 40, y: 0 }, { id: 3, type: "point", x: 40, y: 25 }, { id: 4, type: "point", x: 20, y: 25 }, { id: 11, type: "line", p1: 1, p2: 2 }, { id: 12, type: "line", p1: 2, p2: 3 }, { id: 13, type: "line", p1: 3, p2: 4 }, { id: 14, type: "line", p1: 4, p2: 1 }], constraints: [] });
    await client.addFeature(doc, "extrude", { sketch: 3, start: 20, end: 30, boolean: "unite" });
    await client.addFeature(doc, "sketch", { plane: xy, entities: [{ id: 1, type: "point", x: 5, y: 12.5 }], constraints: [] });
    const hole = await client.addFeature(doc, "hole", { sketch: 5, diameter: 4, depthLimit: "throughBody" });
    const plane = await client.addFeature(doc, "datumPlane", { type: "yczc", distance: 20 });
    const mirror = await client.addFeature(doc, "mirrorFeature", { features: [hole], plane: { type: "feature", id: plane } });
    const state = await client.documentState(doc);
    expect(state.stats?.volume).toBeCloseTo(25000 - 4 * Math.PI * 50, 6);
    expect(state.features.find((feature) => feature.id === mirror)?.info.rebuilt).toEqual([hole]);

    const spline = await client.addFeature(doc, "spline", { points: [[0, 0, 50], [10, 5, 50], [20, 0, 50]] });
    const offset = await client.addFeature(doc, "offsetCurve", { curve: { type: "curve", id: spline }, distance: 1 });
    const info = (await client.documentState(doc)).features.find((feature) => feature.id === offset)?.info;
    expect(info?.edges).toEqual([`curve:${spline}:spline`]);
    await expect(client.addFeature(doc, "offsetCurve", { curve: { type: "curve", id: spline }, distance: 60 })).rejects.toThrow(/fold back on itself/);
  });

  it("extrudes a lone segment into a face along a direction that crosses it", async () => {
    const doc = await client.createDocument();
    const segment = await client.addFeature(doc, "line", { points: [[0, 0, 0], [10, 0, 0]] });
    const section = [{ type: "curve", id: segment }];
    await expect(client.addFeature(doc, "extrude", { section, end: 5 })).rejects.toThrow(/specify the direction/);
    await expect(client.addFeature(doc, "extrude", { section, end: 5, direction: { type: "datum", name: "X" } })).rejects.toThrow(/parallel to its section/);
    const face = await client.addFeature(doc, "extrude", { section, end: 5, direction: { type: "datum", name: "Y" } });
    const bodies = await client.bodies(doc);
    expect(bodies[0]).toMatchObject({ name: String(face), kind: "sheet" });
    expect(bodies[0]?.stats).toMatchObject({ volume: 0, faces: 1, edges: 4, valid: true });
    expect(bodies[0]?.stats.area).toBeCloseTo(50, 9);
    await expect(client.addFeature(doc, "extrude", { section, end: 5, direction: { type: "datum", name: "Z" }, boolean: "unite", target: String(face) })).rejects.toThrow(/the section is open/);
  });

  it("makes sheets, thickens and sews them, and builds through sections", async () => {
    const doc = await client.createDocument();
    const outline = await client.addFeature(doc, "rectangle", { point: [0, 0, 0], point2: [30, 20, 0] });
    const plane = await client.addFeature(doc, "boundedPlane", { section: { type: "curve", id: outline } });
    let bodies = await client.bodies(doc);
    expect(bodies[0]).toMatchObject({ name: String(plane), kind: "sheet" });
    expect(bodies[0]?.stats).toMatchObject({ volume: 0, faces: 1, valid: true });
    expect(bodies[0]?.stats.area).toBeCloseTo(600, 9);
    const solid = await client.addFeature(doc, "thicken", { body: String(plane), offset2: 3 });
    bodies = await client.bodies(doc);
    expect(bodies.map((body) => body.kind)).toEqual(["sheet", "solid"]);
    expect(bodies[1]?.stats.volume).toBeCloseTo(1800, 6);
    expect((await client.measureBody(doc, { body: String(plane) })).kind).toBe("sheet");
    await expect(client.addFeature(doc, "unite", { target: String(solid), tools: [String(plane)] })).rejects.toThrow(/a sheet body cannot be united/);

    const wall = await client.addFeature(doc, "rectangle", { point: [0, 0, 0], point2: [30, 0, 10], plane: { type: "datum", name: "XZ" } });
    const side = await client.addFeature(doc, "boundedPlane", { section: { type: "curve", id: wall } });
    const sewn = await client.addFeature(doc, "sew", { target: String(plane), tools: [String(side)] });
    const state = await client.documentState(doc);
    expect(state.features.find((feature) => feature.id === sewn)?.info.kind).toBe("sheet");
    expect(state.bodies.find((body) => body.name === String(plane))?.stats).toMatchObject({ faces: 2, edges: 7 });

    const open = await client.addFeature(doc, "sketch", { plane: xy, entities: [{ id: 1, type: "point", x: 50, y: 0 }, { id: 2, type: "point", x: 60, y: 0 }, { id: 11, type: "line", p1: 1, p2: 2 }], constraints: [] });
    const swept = await client.addFeature(doc, "extrude", { sketch: open, end: 5 });
    expect((await client.documentState(doc)).features.find((feature) => feature.id === swept)?.info.kind).toBe("sheet");
    const low = await client.addFeature(doc, "circle", { center: [100, 0, 0], radius: 5 });
    const high = await client.addFeature(doc, "circle", { center: [100, 0, 10], radius: 3 });
    const loft = await client.addFeature(doc, "throughCurves", { sections: [{ type: "curve", id: low }, { type: "curve", id: high }], ruled: true });
    const lofted = (await client.bodies(doc)).find((body) => body.name === String(loft));
    expect(lofted?.kind).toBe("solid");
    expect(lofted?.stats.volume).toBeCloseTo((Math.PI * 10 * 49) / 3, 4);
    // Through Curves to a point is a cone; by arc length through the two circles, the same frustum.
    const apex = await client.addFeature(doc, "throughCurves", { sections: [{ type: "curve", id: low }], endPoint: [100, 0, 20] });
    expect((await client.bodies(doc)).find((body) => body.name === String(apex))?.stats.volume).toBeCloseTo((Math.PI * 25 * 20) / 3, 1);
    const byLength = await client.addFeature(doc, "throughCurves", { sections: [{ type: "curve", id: low }, { type: "curve", id: high }], alignment: "arcLength" });
    expect((await client.bodies(doc)).find((body) => body.name === String(byLength))?.stats.volume).toBeCloseTo((Math.PI * 10 * 49) / 3, 0);

    // Swept between two guides, widening a 2 by 2 square to 4 by 2 (Lateral) or 4 by 4 (Uniform).
    const first = await client.addFeature(doc, "line", { points: [[200, 0, 0], [200, 0, 10]] });
    const second = await client.addFeature(doc, "line", { points: [[202, 0, 0], [204, 0, 10]] });
    const square = await client.addFeature(doc, "rectangle", { point: [200, -1, 0], point2: [202, 1, 0] });
    const guides = { sections: [{ type: "curve", id: square }], guide: { type: "curve", id: first }, guide2: { type: "curve", id: second } };
    const between = await client.addFeature(doc, "swept", { ...guides, scaling: "lateral" });
    const sweptVolume = async () => (await client.bodies(doc)).find((body) => body.name === String(between))?.stats.volume;
    expect(await sweptVolume()).toBeCloseTo(60, 3);
    await client.updateFeature(doc, between, guides);
    expect(await sweptVolume()).toBeCloseTo(280 / 3, 3);
  });

  it("places form features, turns a groove, and reads holes and threads from the ISO tables", async () => {
    const doc = await block();
    const top = { type: "face", name: "extrude:2:end" };
    const volume = async () => (await client.documentState(doc)).stats?.volume;
    await client.addFeature(doc, "boss", { face: top, point: [10, 10, 0], diameter: 10, height: 5 });
    expect(await volume()).toBeCloseTo(20000 + 125 * Math.PI, 6);
    await client.addFeature(doc, "pocket", { face: top, shape: "rectangular", point: [30, 12.5, 0], horizontal: { type: "datum", name: "Y" }, length: 10, width: 6, depth: 2 });
    expect(await volume()).toBeCloseTo(20000 + 125 * Math.PI - 120, 6);
    await client.addFeature(doc, "slot", { face: { type: "face", name: "extrude:2:start" }, width: 6, depth: 3, length: 20 });
    expect(await volume()).toBeCloseTo(20000 + 125 * Math.PI - 120 - (84 + 9 * Math.PI) * 3, 6);
    const thread = await client.addFeature(doc, "thread", { face: { type: "face", name: "boss:3:wall" } });
    let state = await client.documentState(doc);
    expect(state.features.find((feature) => feature.id === thread)?.info.thread).toMatchObject({ callout: "M10", internal: false, pitch: 1.5 });
    // The groove cuts the threaded face in two: both pieces carry the thread.
    await client.addFeature(doc, "groove", { face: { type: "face", name: "boss:3:wall" }, diameter: 8, width: 2 });
    expect(await volume()).toBeCloseTo(20000 + 125 * Math.PI - 120 - (84 + 9 * Math.PI) * 3 - 18 * Math.PI, 6);
    expect((await client.documentState(doc)).bodies[0]?.threads?.[0]?.faces).toHaveLength(2);

    const spots = await client.addFeature(doc, "sketch", { plane: { type: "face", name: "extrude:2:side:12" }, entities: [{ id: 1, type: "point", x: 12.5, y: 10 }], constraints: [] });
    const hole = await client.addFeature(doc, "hole", { type: "threaded", sketch: spots, size: "M8", depthLimit: "value", depth: 12, threadDepthType: "1.0x" });
    state = await client.documentState(doc);
    const info = state.features.find((feature) => feature.id === hole)?.info;
    expect(info?.values?.diameter).toBeCloseTo(6.8, 12);
    expect(info?.thread).toMatchObject({ callout: "M8", internal: true, length: 8 });
    expect(state.bodies[0]?.threads?.map((entry) => entry.callout).sort()).toEqual(["M10", "M8"]);
    await client.updateFeature(doc, hole, { type: "screwClearance", sketch: spots, size: "M6", form: "counterbored", depthLimit: "value", depth: 12 });
    state = await client.documentState(doc);
    expect(state.features.find((feature) => feature.id === hole)?.info.values).toMatchObject({ diameter: 6.6, cboreDiameter: 11, cboreDepth: 6.4 });
    await expect(client.updateFeature(doc, hole, { type: "screwClearance", sketch: spots, size: "M7", depthLimit: "throughBody" })).rejects.toThrow(/is not a metric size of the table/);
  });

  it("patterns by points, along a path, bodies and faces", async () => {
    const doc = await block();
    const top = { type: "face", name: "extrude:2:end" };
    const spot = await client.addFeature(doc, "sketch", { plane: top, entities: [{ id: 1, type: "point", x: 5, y: 5 }], constraints: [] });
    const hole = await client.addFeature(doc, "hole", { sketch: spot, diameter: 2, depthLimit: "throughBody" });
    const places = await client.addFeature(doc, "sketch", { plane: top, entities: [{ id: 1, type: "point", x: 15, y: 20 }, { id: 2, type: "point", x: 35, y: 20 }], constraints: [] });
    const general = await client.addFeature(doc, "pattern", { features: [hole], layout: "general", from: [5, 5, 20], to: { type: "sketch", sketch: places } });
    const path = await client.addFeature(doc, "line", { points: [[5, 5, 20], [35, 5, 20]] });
    await client.addFeature(doc, "pattern", { features: [hole], layout: "along", path: { type: "curve", id: path }, along: { count: 3, pitch: 50, percent: true } });
    let state = await client.documentState(doc);
    expect(state.stats?.volume).toBeCloseTo(20000 - 5 * Math.PI * 20, 6);
    expect(state.features.find((feature) => feature.id === general)?.info.instances).toBe(2);
    await client.addFeature(doc, "patternFace", { faces: [`pattern:${general}:1,0:hole:${hole}:1:wall`], layout: "linear", direction1: { direction: { type: "datum", name: "X" }, count: 2, pitch: 10 } });
    expect((await client.documentState(doc)).stats?.volume).toBeCloseTo(20000 - 6 * Math.PI * 20, 6);
    const copies = await client.addFeature(doc, "patternGeometry", { layout: "linear", direction1: { direction: { type: "datum", name: "Z" }, count: 3, pitch: 30 } });
    state = await client.documentState(doc);
    expect(state.bodies.map((body) => body.name)).toEqual(["2", `${copies}:1,0`, `${copies}:2,0`]);
    await expect(client.addFeature(doc, "patternFace", { body: "2", faces: ["extrude:2:end"], layout: "linear", direction1: { direction: { type: "datum", name: "X" }, count: 2, pitch: 5 } })).rejects.toThrow(/select every face of the pocket, hole or boss/);
  });

  it("blends with a radius that varies, and edges of several bodies at once", async () => {
    const doc = await block();
    const edge = "edge(extrude:2:end|extrude:2:side:12)";
    const blend = await client.addFeature(doc, "edgeBlend", { edges: [edge], radius: 2, points: [{ edge, percent: 100, radius: 4 }] });
    let state = await client.documentState(doc);
    const cut = (radius) => (1 - Math.PI / 4) * radius * radius * 25;
    expect(state.stats?.valid).toBe(true);
    expect(state.stats?.volume).toBeLessThan(20000 - cut(2));
    expect(state.stats?.volume).toBeGreaterThan(20000 - cut(4));
    await client.updateFeature(doc, blend, { edges: [edge], radius: 2 });
    const copies = await client.addFeature(doc, "patternGeometry", { layout: "linear", direction1: { direction: { type: "datum", name: "X" }, count: 2, pitch: 60 } });
    const other = "edge(extrude:2:end|extrude:2:side:14)";
    const chamfer = await client.addFeature(doc, "chamfer", { edges: [other, `edge(patternGeometry:${copies}:1,0:extrude:2:end|patternGeometry:${copies}:1,0:extrude:2:side:14)`], distance: 2 });
    state = await client.documentState(doc);
    expect(state.features.find((feature) => feature.id === chamfer)?.info.targets).toEqual(["2", `${copies}:1,0`]);
    expect(state.bodies.map((body) => body.stats.volume)).toEqual([expect.closeTo(20000 - cut(2) - 50, 6), expect.closeTo(20000 - cut(2) - 50, 6)]);
  });

  it("puts features on layers, by kind or on the work layer, and keeps the layer settings", async () => {
    const doc = await block();
    let state = await client.documentState(doc);
    expect(state.features.map((feature) => feature.layer)).toEqual([21, 1]);
    expect(state.bodies[0]?.layer).toBe(1);
    expect(state.layers).toEqual({ work: 1, statuses: {}, defaults: { enabled: true, solid: 1, sketch: 21, curve: 41, datum: 61 } });
    await client.setWorkLayer(doc, 7);
    await client.setLayerStatus(doc, [21], "invisible");
    await client.moveToLayer(doc, 30, { features: [2] });
    await client.moveToLayer(doc, 31, { bodies: ["2"] });
    await client.setLayerDefaults(doc, { enabled: false });
    const csys = await client.addFeature(doc, "datumCsys", { translation: [1, 0, 0] });
    state = await client.documentState(doc);
    expect(state.features.map((feature) => feature.layer)).toEqual([21, 30, 7]);
    expect(state.bodies[0]?.layer).toBe(31);
    expect((await client.bodies(doc))[0]?.layer).toBe(31);
    expect(state.layers).toEqual({ work: 7, statuses: { 21: "invisible" }, defaults: { enabled: false, solid: 1, sketch: 21, curve: 41, datum: 61 } });
    await expect(client.setLayerStatus(doc, [7], "invisible")).rejects.toThrow(/work layer/);
    expect(state.csysDisplay).toEqual({});
    await client.setCsysDisplay(doc, csys, { size: 120, color: [214, 40, 40] });
    await client.setCsysDisplay(doc, 0, { width: 2 });
    await client.setCsysDisplay(doc, csys, { color: null });
    await expect(client.setCsysDisplay(doc, 2, { size: 50 })).rejects.toThrow(/not a datum coordinate system/);
    state = await client.documentState(doc);
    expect(state.csysDisplay).toEqual({ 0: { width: 2 }, [csys]: { size: 120 } });
    const reopened = await client.loadDocument(await client.saveDocument(doc));
    expect((await client.documentState(reopened)).layers).toEqual(state.layers);
    expect((await client.documentState(reopened)).csysDisplay).toEqual(state.csysDisplay);
    await client.undo(doc);
    await client.undo(doc);
    await client.undo(doc);
    expect((await client.documentState(doc)).csysDisplay).toEqual({});
    await client.removeFeature(doc, csys);
    await client.undo(doc);
    state = await client.documentState(doc);
    expect(state.features.find((feature) => feature.id === csys)?.layer).toBe(7);
    await client.undo(doc);
    await client.undo(doc);
    state = await client.documentState(doc);
    expect(state.layers?.defaults.enabled).toBe(true);
    expect(state.bodies[0]?.layer).toBe(31);
    await client.undo(doc);
    expect((await client.documentState(doc)).bodies[0]?.layer).toBe(30);
  });

  it("names features, groups them, and keeps the attributes of bodies", async () => {
    const doc = await block();
    await client.renameFeature(doc, 2, "Base plate");
    const group = await client.addGroup(doc, "Blank", [1, 2]);
    await client.setBodyAttributes(doc, "2", { color: [0.2, 0.4, 0.8], translucency: 30, layer: 5, material: "Aluminium", density: 2.7e-6 });
    let state = await client.documentState(doc);
    expect(state.features[1]?.name).toBe("Base plate");
    expect(state.groups).toEqual([{ id: group, name: "Blank", features: [1, 2] }]);
    expect(state.bodies[0]?.attributes).toEqual({ color: [0.2, 0.4, 0.8], translucency: 30, layer: 5, material: "Aluminium", density: 2.7e-6 });
    const measured = await client.measureBody(doc);
    expect(measured.mass).toBeCloseTo(20000 * 2.7e-6, 12);
    expect(measured.material).toBe("Aluminium");
    expect(measured.principalAxes[0]?.map(Math.abs)).toEqual(near([1, 0, 0]));
    expect(measured.radiiOfGyration[2]).toBeCloseTo(Math.sqrt(2225 / 12), 9);
    expect(measured.inertiaAtOrigin[0]?.[1]).toBeCloseTo(-measured.mass * 20 * 12.5, 9);

    await client.setBodyAttributes(doc, "2", { translucency: null, visible: false });
    await client.updateGroup(doc, group, { name: "Stock", features: [2] });
    const reopened = await client.loadDocument(await client.saveDocument(doc));
    state = await client.documentState(reopened);
    expect(state.groups).toEqual([{ id: group, name: "Stock", features: [2] }]);
    expect(state.bodies[0]?.attributes).toEqual({ color: [0.2, 0.4, 0.8], layer: 5, material: "Aluminium", density: 2.7e-6, visible: false });
    expect(state.features[1]?.name).toBe("Base plate");
    await client.undo(doc);
    expect((await client.documentState(doc)).groups?.[0]?.name).toBe("Blank");
    await client.removeGroup(reopened, group);
    expect((await client.documentState(reopened)).groups).toEqual([]);
    await expect(client.setBodyAttributes(doc, "2", { layer: 300 })).rejects.toThrow(/from 1 to 256/);
    await expect(client.addGroup(doc, "Twice", [2])).rejects.toThrow(/already in the group/);
  });

  it("keeps Edit Object Display on a face, an edge, a sketch and a datum plane, in one step of undo", async () => {
    const doc = await block();
    const plane = await client.addFeature(doc, "datumPlane", { type: "xcyc", distance: 10 });
    const names = await client.entityNames(doc);
    const face = names.faces[0];
    const edge = names.edges[0];
    await client.setObjectDisplay(doc, [{ face }, { edge }, { feature: 1 }, { feature: plane }], { color: [1, 0, 0], font: "dashed", width: 0.5, translucency: 40 });
    let state = await client.documentState(doc);
    // Each object keeps what it can carry: a face no font, an edge no translucency.
    expect(state.bodies[0]?.attributes?.faceDisplay).toEqual({ [face]: { color: [1, 0, 0], translucency: 40 } });
    expect(state.bodies[0]?.attributes?.edgeDisplay).toEqual({ [edge]: { color: [1, 0, 0], font: "dashed", width: 0.5 } });
    expect(state.objectDisplay).toEqual({ 1: { color: [1, 0, 0], font: "dashed", width: 0.5, translucency: 40 }, [plane]: { color: [1, 0, 0], font: "dashed", width: 0.5, translucency: 40 } });
    expect(state.bodies[0]?.visual?.faces?.[0]?.material.color).toEqual([1, 0, 0]);
    const reopened = await client.loadDocument(await client.saveDocument(doc));
    expect((await client.documentState(reopened)).objectDisplay).toEqual(state.objectDisplay);
    await client.undo(doc);
    state = await client.documentState(doc);
    expect(state.objectDisplay).toEqual({});
    expect(state.bodies[0]?.attributes?.faceDisplay).toBeUndefined();
    await expect(client.setObjectDisplay(doc, [{ feature: 1 }], { font: "wavy" })).rejects.toThrow(/a line font is/);
  });

  it("lists the vertices of the bodies with their positions, and extrudes the region under a point", async () => {
    const doc = await block();
    const vertices = await client.vertices(doc);
    expect(vertices).toHaveLength(8);
    expect(vertices.map((vertex) => vertex.id)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    const names = (await client.entityNames(doc)).vertices;
    expect(vertices.map((vertex) => vertex.name)).toEqual(names);
    const corner = vertices.find((vertex) => vertex.name === "vertex(extrude:2:end|extrude:2:side:11|extrude:2:side:12)");
    expect(corner).toMatchObject({ body: "2", position: near([40, 0, 20]) });

    const plate = await client.addFeature(doc, "sketch", { plane: { type: "face", name: "extrude:2:end" }, entities: [{ id: 1, type: "point", x: 5, y: 5 }, { id: 2, type: "point", x: 35, y: 5 }, { id: 3, type: "point", x: 35, y: 20 }, { id: 4, type: "point", x: 5, y: 20 }, { id: 11, type: "line", p1: 1, p2: 2 }, { id: 12, type: "line", p1: 2, p2: 3 }, { id: 13, type: "line", p1: 3, p2: 4 }, { id: 14, type: "line", p1: 4, p2: 1 }, { id: 5, type: "point", x: 20, y: 12.5 }, { id: 20, type: "circle", center: 5, radius: 4 }], constraints: [] });
    const raised = await client.addFeature(doc, "extrude", { sketch: plate, regions: [{ point: [8, 8] }], end: 2, boolean: "unite" });
    expect((await client.documentState(doc)).stats?.volume).toBeCloseTo(20000 + (450 - 16 * Math.PI) * 2, 6);
    await client.updateFeature(doc, raised, { sketch: plate, regions: [{ point: [20, 12.5] }], end: 2, boolean: "unite" });
    expect((await client.documentState(doc)).stats?.volume).toBeCloseTo(20000 + 16 * Math.PI * 2, 6);
  });

  const brickPart = async (name, dx, dy, dz) => {
    const { doc } = await client.createPart(name);
    await client.addFeature(doc, "block", { dx, dy, dz });
    return doc;
  };
  const named = (name) => ({ type: "face", name });
  const on = (component, ref) => ({ occurrence: [component], ref });

  it("places one part several times in an assembly, saves it with its parts in one file and reopens it", async () => {
    const brick = await brickPart("brick", 10, 20, 30);
    const { doc: wall, part: identity } = await client.createPart("wall");
    expect(identity).toMatch(/^[0-9a-f]{32}$/);
    const first = await client.addComponent(wall, brick);
    const second = await client.addComponent(wall, brick, { transform: { origin: [50, 0, 0] }, name: "second brick" });
    const third = await client.addComponent(wall, { new: true, name: "lintel" }, { transform: { origin: [0, 0, 30], x: [0, 1, 0], y: [-1, 0, 0] } });
    expect([first.id, second.id, third.id]).toEqual([1, 2, 3]);
    expect(first.doc).toBe(brick);
    await client.addFeature(third.doc, "block", { dx: 60, dy: 10, dz: 5 });

    let state = await client.assemblyState(wall);
    expect(state.counts).toEqual({ components: 3, occurrences: 3, parts: 3, unloaded: 0, suppressed: 0 });
    expect(state.occurrences.map((occurrence) => occurrence.path)).toEqual([[], [1], [2], [3]]);
    expect(state.occurrences[2].matrix).toEqual([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 50, 0, 0, 1]);
    expect(state.occurrences[3]).toMatchObject({ doc: third.doc, faceBase: 12, edgeBase: 24, vertexBase: 16, faceCount: 6, referenceSet: "model" });
    expect(state.components[1]).toMatchObject({ name: "second brick", partName: "brick", loaded: true, position: "unconstrained" });
    expect(state.parts.find((part) => part.doc === brick)).toMatchObject({ name: "brick", occurrences: 2, bodies: 1 });
    // One mesh for each part, drawn once for each occurrence: the assembly has none of its own.
    expect((await client.tessellate(brick, 0.5)).faceRanges.length).toBe(18);
    await expect(client.tessellate(wall, 0.5)).rejects.toThrow(/no solid to display/);
    const whole = await client.partDocumentState(wall);
    expect(whole.part).toEqual({ id: identity, name: "wall" });
    expect(whole.assembly.counts.components).toBe(3);
    expect((await client.partDocumentState(brick)).assembly).toBeUndefined();

    const moved = await client.moveComponents(wall, [2], { type: "angle", axis: { point: [0, 0, 0], direction: [0, 0, 1] }, angle: 90 });
    expect(moved[0].transform.origin).toEqual(near([0, 50, 0]));
    expect(moved[0].transform.x).toEqual(near([0, 1, 0]));
    await client.undo(wall);
    expect((await client.assemblyState(wall)).components[1].transform.origin).toEqual([50, 0, 0]);
    // Move Component, Copy: three new components of the brick, each 40 further up; the second brick stays.
    const copied = await client.moveComponentsWith(wall, [2], { type: "delta", delta: [0, 0, 40] }, { copies: 3 });
    expect(copied.copies).toHaveLength(3);
    expect(copied.components.map((each) => each.transform.origin[2])).toEqual(near([40, 80, 120]));
    expect((await client.assemblyState(wall)).counts.components).toBe(6);
    await client.undo(wall);
    expect((await client.assemblyState(wall)).counts.components).toBe(3);
    await expect(client.addComponent(brick, wall)).rejects.toThrow("wall cannot be a component of brick: it holds brick itself, directly or through its own components");

    // An id of the assembly comes back as an occurrence and a reference inside its part.
    const picked = await client.pickInAssembly(wall, "face", 9);
    expect(picked).toMatchObject({ occurrence: [2], doc: brick, id: 3 });
    expect(picked.ref).toEqual({ type: "face", name: (await client.entityNames(brick)).faces[2] });

    const saved = await client.saveFile(wall);
    expect(saved).toMatchObject({ parts: 3, missing: [] });
    expect(JSON.parse(saved.content).format).toBe("monge3d-assembly");
    expect(JSON.parse(await client.saveDocument(brick)).format).toBe("monge3d-part");
    const opened = await client.openFile(saved.content);
    expect(opened.documents).toHaveLength(3);
    state = await client.assemblyState(opened.doc);
    expect(state.counts.components).toBe(3);
    expect(state.occurrences.map((occurrence) => occurrence.matrix)).toEqual((await client.assemblyState(wall)).occurrences.map((occurrence) => occurrence.matrix));
    // Opened beside the original, the file is a copy: other parts, tied together in the same way.
    expect(state.occurrences[1].doc).not.toBe(brick);
    expect(state.occurrences[1].doc).toBe(state.occurrences[2].doc);
    // A plain part still opens as it always did.
    const reopened = await client.loadDocument(await client.saveDocument(brick));
    expect((await client.documentState(reopened)).stats?.volume).toBeCloseTo(6000, 6);
    await client.closeDocument(brick);
    expect((await client.assemblyState(wall)).counts.unloaded).toBe(2);
  });

  it("adds a component to a moved and turned work subassembly where it was placed in the displayed assembly", async () => {
    const block = await brickPart("block", 10, 10, 10);
    const pin = await brickPart("pin", 2, 2, 20);
    const { doc: fixture } = await client.createPart("fixture");
    await client.addComponent(fixture, block);
    const { doc: top } = await client.createPart("top");
    const held = await client.addComponent(top, fixture, { transform: { origin: [100, 0, 0], x: [0, 1, 0], y: [-1, 0, 0] } });
    const work = await client.setWorkPart(top, [held.id]);
    const wanted = [0, 0, 1, 0, 1, 0, 0, 0, 0, 1, 0, 0, 20, 30, 5, 1];
    const added = await client.addComponent(top, pin, { transform: { matrix: inWorkFrame(wanted, work.matrix) } });
    expect(added.assembly).toBe(fixture);
    const placed = (await client.assemblyState(top)).occurrences.find((occurrence) => occurrence.path.join() === `${held.id},${added.id}`);
    expect(placed.matrix).toEqual(near(wanted));
  });

  it("wraps a part in a new parent and adds an empty new component, both saved with the assembly", async () => {
    const plate = await brickPart("plate", 100, 60, 10);
    const before = await client.saveDocument(plate);
    // New Parent as the interface makes it: a new part holding the displayed one at its origin.
    const { doc: bench } = await client.createPart("bench");
    const held = await client.addComponent(bench, plate, { name: "plate" });
    expect(held.doc).toBe(plate);
    const made = await client.createComponent(bench, { name: "cover", origin: "absolute" });
    let state = await client.assemblyState(bench);
    expect(state.counts).toEqual({ components: 2, occurrences: 2, parts: 3, unloaded: 0, suppressed: 0 });
    expect(state.occurrences.slice(1).map((occurrence) => occurrence.matrix)).toEqual([IDENTITY_MATRIX, IDENTITY_MATRIX]);
    expect(state.components.map((component) => component.name)).toEqual(["plate", "cover"]);
    expect((await client.partDocumentState(made.doc)).bodies).toHaveLength(0);
    expect(await client.saveDocument(plate)).toBe(before);

    const saved = await client.saveFile(bench);
    expect(saved).toMatchObject({ parts: 3, missing: [] });
    const opened = await client.openFile(saved.content);
    state = await client.assemblyState(opened.doc);
    expect(state.counts.components).toBe(2);
    expect(state.components.map((component) => component.name)).toEqual(["plate", "cover"]);
    expect(state.occurrences.slice(1).map((occurrence) => occurrence.matrix)).toEqual([IDENTITY_MATRIX, IDENTITY_MATRIX]);
    expect((await client.documentState(state.occurrences[1].doc)).stats?.volume).toBeCloseTo(60000, 6);
  });

  it("measures across components, weighs an assembly and finds what interferes", async () => {
    const brick = await brickPart("brick", 10, 20, 30);
    const { doc: wall } = await client.createPart("wall");
    await client.addComponent(wall, brick);
    await client.addComponent(wall, brick, { transform: { origin: [50, 0, 0] } });
    const gap = await client.measureDistanceAcross(wall, on(1, named("box:1:xmax")), on(2, { type: "face", id: 1 }));
    expect(gap.distance).toBeGreaterThanOrEqual(40 - 1e-9);
    expect((await client.measureDistanceAcross(wall, on(1, named("box:1:xmax")), on(2, named("box:1:xmin")))).distance).toBeCloseTo(40, 9);
    expect((await client.measureDistanceAcross(wall, { occurrence: [1] }, { occurrence: [2] })).distance).toBeCloseTo(40, 9);
    expect(await client.measureAngleAcross(wall, on(1, named("box:1:xmax")), on(2, named("box:1:ymax")))).toBeCloseTo(90, 9);
    expect(await client.assemblyReference(wall, on(2, { type: "face", id: 1 }))).toEqual(on(2, named((await client.entityNames(brick)).faces[0])));
    // The reference is by name: it follows an edit of the part.
    await client.updateFeature(brick, 1, { dx: 16, dy: 20, dz: 30 });
    expect((await client.measureDistanceAcross(wall, on(1, named("box:1:xmax")), on(2, named("box:1:xmin")))).distance).toBeCloseTo(34, 9);
    await client.undo(brick);

    const mass = 6000 * 7.83064e-6;
    const weighed = await client.measureComponents(wall);
    expect(weighed).toMatchObject({ kind: "assembly", bodies: 2 });
    expect(weighed.mass).toBeCloseTo(2 * mass, 12);
    expect(weighed.centroid).toEqual(near([30, 10, 15]));
    expect(weighed.inertia[1][1]).toBeCloseTo(2 * mass * ((100 + 900) / 12 + 625), 9);
    expect((await client.measureComponents(wall, [2], 1e-6)).mass).toBeCloseTo(0.006, 12);

    expect(await client.interference(wall, [1], [2])).toMatchObject({ type: "clear", volume: 0 });
    await client.setComponentTransform(wall, 2, { origin: [8, 0, 0] });
    const clash = await client.interference(wall, [1], [2], { keepBody: true });
    expect(clash).toMatchObject({ type: "hard", keptBodies: 1, bodies: [0] });
    expect(clash.volume).toBeCloseTo(1200, 6);
    expect((await client.tessellateInterference(wall, 0.5)).faceRanges.length).toBe(18);
    await client.addComponent(wall, brick, { transform: { origin: [18, 0, 0] } });
    await client.addComponent(wall, brick, { transform: { origin: [31, 0, 0] } });
    const all = await client.clearance(wall, { clearance: 5 });
    expect(all).toMatchObject({ complete: true, candidates: 4, checked: 3, apart: 3, unchecked: [] });
    expect(all.pairs.map((pair) => [pair.a[0], pair.b[0], pair.type])).toEqual([[1, 2, "hard"], [2, 3, "touching"], [3, 4, "soft"]]);
    expect(all.pairs[2].distance).toBeCloseTo(3, 9);
  });

  it("constrains a brick onto a plate, reports its freedoms and follows an edit of the plate", async () => {
    const plate = await brickPart("plate", 100, 100, 10);
    const brick = await brickPart("brick", 10, 20, 30);
    const { doc: bench } = await client.createPart("bench");
    const base = (await client.addComponent(bench, plate)).id;
    const top = (await client.addComponent(bench, brick, { transform: { origin: [37, 41, 55] } })).id;
    await client.moveComponents(bench, [top], { type: "angle", axis: { point: [37, 41, 55], direction: [1, 2, 3] }, angle: 25 });
    expect(await client.addConstraint(bench, { type: "fix", a: { occurrence: [base] } })).toEqual({ id: 1, status: "solved", message: "" });

    const touch = await client.addConstraint(bench, { type: "touchAlign", orientation: "touch", a: on(top, named("box:1:zmin")), b: on(base, named("box:1:zmax")), label: [3, 4] });
    expect(touch.status).toBe("solved");
    let state = await client.assemblyState(bench);
    expect(state.components[0].position).toBe("fixed");
    expect(state.components[1].transform.z).toEqual(near([0, 0, 1]));
    expect(state.components[1].transform.origin[2]).toBeCloseTo(10, 7);
    expect(state.components[1]).toMatchObject({ position: "partiallyConstrained", error: false });
    expect(state.components[1].dof.count).toBe(3);
    expect(state.components[1].dof.translations).toEqual([near([1, 0, 0]), near([0, 1, 0])]);
    expect(state.components[1].dof.rotations[0].axis).toEqual(near([0, 0, 1]));
    expect(state.dof).toBe(3);
    // What the interface adds to a constraint comes back untouched, with the references by name.
    expect(state.constraints[1]).toMatchObject({ id: touch.id, type: "touchAlign", aligned: false, label: [3, 4], a: on(top, named("box:1:zmin")), status: "solved" });

    await client.addConstraint(bench, { type: "touchAlign", orientation: "align", a: on(top, named("box:1:xmin")), b: on(base, named("box:1:xmin")) });
    const distance = await client.addConstraint(bench, { type: "distance", a: on(base, named("box:1:ymin")), b: on(top, named("box:1:ymin")), value: -15 });
    state = await client.assemblyState(bench);
    expect(state).toMatchObject({ solved: true, dof: 0 });
    expect(state.components[1].position).toBe("fullyConstrained");
    expect(state.components[1].transform.origin).toEqual([expect.closeTo(0, 6), expect.closeTo(15, 6), expect.closeTo(10, 6)]);

    // Reversed with cycle, the distance goes to the other side of the face.
    const cycled = await client.reverseConstraint(bench, distance.id, true);
    expect(cycled.constraint.flip).toBe(true);
    expect((await client.assemblyState(bench)).components[1].transform.origin[1]).toBeCloseTo(-15, 6);
    await client.updateConstraint(bench, distance.id, { flip: false, value: -25 });

    // A constraint at odds with the others is kept and marked with them; nothing moves.
    const conflict = await client.addConstraint(bench, { type: "distance", a: on(base, named("box:1:ymin")), b: on(top, named("box:1:ymin")), value: -40 });
    expect(conflict.status).toBe("conflicting");
    state = await client.assemblyState(bench);
    expect(state.solved).toBe(false);
    expect(state.constraints.filter((constraint) => constraint.status === "conflicting").map((constraint) => constraint.id)).toEqual([distance.id, conflict.id]);
    expect(state.components[1].transform.origin[1]).toBeCloseTo(25, 6);
    expect((await client.suppressConstraint(bench, conflict.id, true)).status).toBe("suppressed");
    await expect(client.addConstraint(bench, { type: "concentric", a: on(top, named("box:1:zmin")), b: on(base, named("box:1:zmax")) })).rejects.toThrow(
      "a Concentric cannot be made between a plane and a plane: it takes two circular edges",
    );

    // The brick stays on the plate when the plate changes, and comes back down when it is lifted.
    await client.updateFeature(plate, 1, { dx: 100, dy: 100, dz: 25 });
    expect((await client.assemblyState(bench)).components[1].transform.origin[2]).toBeCloseTo(25, 6);
    await client.removeConstraint(bench, distance.id);
    const dragged = await client.dragComponent(bench, top, { origin: [0, 60, 40] });
    expect(dragged.solved).toBe(true);
    expect(dragged.components[1].transform.origin).toEqual([expect.closeTo(0, 6), expect.closeTo(60, 6), expect.closeTo(25, 6)]);
    expect((await client.assemblyState(bench)).components[1].transform.origin[1]).toBeCloseTo(25, 6);
    await expect(client.setComponentTransform(bench, base, { origin: [1, 0, 0] })).rejects.toThrow(/is fixed/);

    // Saved and reopened, the constraints are there with their statuses.
    const reopened = await client.openFile((await client.saveFile(bench)).content);
    const again = await client.assemblyState(reopened.doc);
    expect(again.constraints.map((constraint) => constraint.status)).toEqual(["solved", "solved", "solved", "suppressed"]);
    expect(again.components[1].position).toBe("partiallyConstrained");
  });

  it("constrains a face of a part inside a subassembly: the subassembly moves as one, its part keeps its place in it", async () => {
    const within = (vector) => vector.map((value) => expect.closeTo(value, 6));
    const plate = await brickPart("plate", 100, 100, 10);
    const brick = await brickPart("brick", 10, 20, 30);
    const { doc: pair } = await client.createPart("pair");
    await client.addComponent(pair, brick);
    const inner = (await client.addComponent(pair, brick, { transform: { origin: [40, 0, 0] } })).id;
    const { doc: bench } = await client.createPart("bench");
    const base = (await client.addComponent(bench, plate)).id;
    const sub = (await client.addComponent(bench, pair, { transform: { origin: [5, 5, 60] } })).id;
    await client.addConstraint(bench, { type: "fix", a: { occurrence: [base] } });
    const touch = await client.addConstraint(bench, { type: "touchAlign", orientation: "touch", a: { occurrence: [sub, inner], ref: named("box:1:zmin") }, b: on(base, named("box:1:zmax")) });
    expect(touch.status).toBe("solved");
    const state = await client.assemblyState(bench);
    const held = state.components.find((each) => each.id === sub);
    expect(held.transform.origin).toEqual(within([5, 5, 10]));
    expect(held.position).toBe("partiallyConstrained");
    expect(held.children.find((each) => each.id === inner).transform.origin).toEqual(within([40, 0, 0]));
    expect(state.constraints.find((each) => each.id === touch.id).a.occurrence).toEqual([sub, inner]);
    // Both bricks of the pair come down together onto the plate.
    for (const occurrence of state.occurrences.filter((each) => each.path.length === 2)) expect(occurrence.matrix[14]).toBeCloseTo(10, 6);
    const pairState = await client.assemblyState(pair);
    expect(pairState.components.find((each) => each.id === inner).transform.origin).toEqual(within([40, 0, 0]));
  });

  it("centres a brick on a plate, says what is not fixed, evaluates a point for a dialog and reopens a file over open parts", async () => {
    const plate = await brickPart("plate", 100, 100, 10);
    const brick = await brickPart("brick", 10, 20, 30);
    const { doc: bench } = await client.createPart("bench");
    const base = (await client.addComponent(bench, plate)).id;
    const top = (await client.addComponent(bench, brick, { transform: { origin: [12, 7, 40] } })).id;
    let state = await client.assemblyStateNow(bench);
    expect(state.grounded).toBe(false);
    expect(state.notices[0]).toContain("No component is fixed");
    await client.addConstraint(bench, { type: "fix", a: { occurrence: [base] } });
    const centred = await client.addConstraintNow(bench, {
      type: "center",
      subtype: "2to2",
      a: on(top, named("box:1:xmin")),
      a2: on(top, named("box:1:xmax")),
      b: on(base, named("box:1:xmin")),
      b2: on(base, named("box:1:xmax")),
    });
    expect(centred.status).toBe("solved");
    state = await client.assemblyStateNow(bench);
    expect(state).toMatchObject({ outcome: "solved", analysed: true, grounded: true, notices: [], timedOut: false });
    expect(state.components[1].transform.origin[0]).toBeCloseTo(45, 7);
    expect(state.dof).toBe(3);
    // Without time, nothing is claimed about freedoms.
    const hurried = await client.solveAssemblyWithin(bench, 0);
    expect(hurried).toMatchObject({ analysed: false, notAnalysed: "time", dof: null, timedOut: true });
    expect(hurried.components[1].position).toBe("notAnalysed");

    expect(await client.evaluatePoint(plate, { feature: { type: "between", point: [0, 0, 0], point2: [10, 20, 30], percent: 50 } })).toEqual([5, 10, 15]);
    expect((await client.evaluatePlane(plate, { reference: named("box:1:zmax") })).normal).toEqual(near([0, 0, 1]));
    expect((await client.evaluateAxis(plate, { reference: { type: "datum", name: "X" } })).direction).toEqual([1, 0, 0]);

    const saved = (await client.saveFile(bench)).content;
    const copy = await client.openFileWith(saved);
    expect(copy).toMatchObject({ replaced: [], problems: [] });
    expect(copy.doc).not.toBe(bench);
    const again = await client.openFileWith(saved, { replace: true });
    expect(again.doc).toBe(bench);
    expect(again.replaced.slice().sort()).toEqual([plate, brick, bench].sort());
  });

  it("models a part in the context of its assembly, links geometry across parts and follows a hole pattern with bolts", async () => {
    const plate = await brickPart("plate", 100, 20, 10);
    await client.addFeature(plate, "cylinder", { point: [10, 10, 0], diameter: 5, height: 10, boolean: "subtract" });
    await client.addFeature(plate, "pattern", { features: [2], layout: "linear", direction1: { direction: { type: "datum", name: "X" }, count: 3, pitch: 30 } });
    const { doc: bolt } = await client.createPart("bolt");
    await client.addFeature(bolt, "cylinder", { diameter: 5, height: 20 });
    const { doc: bench } = await client.createPart("bench");
    const base = (await client.addComponent(bench, plate)).id;
    const seed = (await client.addComponent(bench, bolt, { transform: { origin: [10, 10, 0] } })).id;

    // Bolts in the other holes, following the pattern of the plate.
    const bolts = await client.addComponentPattern(bench, { seed, layout: "reference", reference: { occurrence: [base], feature: 3 } });
    expect(bolts.components).toHaveLength(2);
    await client.updateFeature(plate, 3, { features: [2], layout: "linear", direction1: { direction: { type: "datum", name: "X" }, count: 4, pitch: 25 } });
    let state = await client.assemblyStateInContext(bench);
    expect(state.patterns[0]).toMatchObject({ error: "" });
    expect(state.patterns[0].components).toHaveLength(3);
    expect(state.components.filter((component) => component.pattern === bolts.id)).toHaveLength(3);

    // A cover made in place, its sketch on the top of the plate: the face is linked into it.
    const cover = await client.createComponent(bench, { name: "cover", origin: "absolute", transform: { origin: [0, 0, 10] } });
    const work = await client.setWorkPart(bench, [cover.id]);
    expect(work.doc).toBe(cover.doc);
    const sketch = await client.addFeature(bench, "sketch", { plane: on(base, named("box:1:zmax")), entities: [], constraints: [] });
    expect(sketch).toBe(2);
    const covered = await client.documentState(cover.doc);
    expect(covered.features[0]).toMatchObject({ type: "waveLink", info: { link: { state: "upToDate", kind: "face" } } });
    expect(covered.features[1].info.frame.origin).toEqual(near([0, 0, 0]));
    await client.updateFeature(plate, 1, { dx: 100, dy: 20, dz: 15 });
    expect((await client.documentState(cover.doc)).features[1].info.frame.origin).toEqual(near([0, 0, 5]));
    await client.setWorkPart(bench, []);
    expect((await client.assemblyStateInContext(bench)).workPart.occurrence).toEqual([]);

    // A body linked from the plate, then the link broken by suppressing its source.
    const { doc: copy } = await client.createPart("copy");
    const holder = (await client.addComponent(bench, copy, { transform: { origin: [0, 50, 0] } })).id;
    await client.addWaveLink(copy, { kind: "body", source: { occurrence: [base] }, assembly: bench, from: [holder] });
    expect((await client.documentState(copy)).stats?.volume).toBeCloseTo((await client.documentState(plate)).stats?.volume ?? 0, 6);
    await client.suppressFeature(plate, 1, true);
    expect((await client.documentState(copy)).features[0].error).toMatch(/^the link is broken: /);
    await client.suppressFeature(plate, 1, false);
    expect((await client.documentState(copy)).features[0].error).toBe("");

    // An explosion draws the cover higher; the assembly does not move.
    const explosion = await client.createExplosion(bench);
    const drawn = await client.moveInExplosion(bench, explosion, [cover.id], { type: "delta", delta: [0, 0, 40] });
    const index = state.occurrences.length;
    expect(drawn.occurrences).toHaveLength(index + 2);
    state = await client.assemblyStateInContext(bench);
    const coverAt = state.occurrences.findIndex((occurrence) => occurrence.path[0] === cover.id);
    expect(drawn.occurrences[coverAt].matrix[14]).toBeCloseTo(50, 9);
    expect(state.occurrences[coverAt].matrix[14]).toBeCloseTo(10, 9);
    expect(state.explosions).toEqual([{ id: explosion, name: "Explosion 1", offsets: 1, tracelines: 0 }]);

    // The symmetric bolt is reused in a mirror.
    const mirrored = await client.mirrorComponents(bench, [seed], { type: "frame", frame: { origin: [0, 0, 0], x: [0, 1, 0], y: [0, 0, 1], normal: [1, 0, 0] } });
    expect(mirrored[0]).toMatchObject({ type: "reuse", doc: bolt });
    await expect(client.removeComponent(bench, bolts.components[0])).rejects.toThrow(/instance of a component pattern/);
  });

  it("places a brick by arrangement and hides a body by a display set", async () => {
    const plate = await brickPart("plate", 100, 100, 10);
    const brick = await brickPart("brick", 10, 20, 30);
    const { doc: lift } = await client.createPart("lift");
    const base = (await client.addComponent(lift, plate)).id;
    const top = (await client.addComponent(lift, brick, { transform: { origin: [30, 30, 50] } })).id;
    await client.addConstraint(lift, { type: "fix", a: { occurrence: [base] } });
    const gap = await client.addConstraint(lift, { type: "distance", a: on(base, named("box:1:zmax")), b: on(top, named("box:1:zmin")), value: 0, arrangementSpecific: true });
    await client.updateComponent(lift, top, { individuallyPositioned: true });
    const raised = await client.createArrangement(lift, { name: "raised" });
    await client.useArrangement(lift, raised);
    await client.updateConstraint(lift, gap.id, { value: 15 });
    expect((await client.assemblyState(lift)).components[1].transform.origin[2]).toBeCloseTo(25, 6);
    const placed = await client.useArrangement(lift, 1);
    expect(placed.find((entry) => entry.id === top).transform.origin[2]).toBeCloseTo(10, 6);
    const sets = await client.arrangementsAndSets(lift);
    expect(sets.arrangements.map((entry) => [entry.name, entry.active])).toEqual([["Arrangement 1", true], ["raised", false]]);

    const left = await client.createReferenceSet(brick, { name: "NOTHING" });
    await client.updateComponent(lift, top, { referenceSet: "NOTHING" });
    const state = await client.assemblyState(lift);
    expect(state.components[1]).toMatchObject({ referenceSet: "NOTHING", referenceSetId: left });
    expect(state.occurrences[2].bodies).toEqual([]);
    expect(state.constraints.find((entry) => entry.id === gap.id).status).toBe("inactive");
  });

  it("makes the members of a part family from their rows, edited in the session and given back as made", async () => {
    const doc = await client.createDocument();
    await client.addExpression(doc, "len", "10", "length");
    await client.addFeature(doc, "block", { origin: [0, 0, 0], dx: "len", dy: 10, dz: 5 });
    expect((await client.familyColumns(doc)).columns.map((column) => column.name)).toContain("len");
    await client.setFamily(doc, { columns: ["len"], rows: [{ name: "B20", description: "", values: ["20"] }, { name: "Bad", description: "", values: ["-5"] }], folder: "" });
    const verified = await client.verifyFamily(doc);
    expect(verified.map((row) => row.valid)).toEqual([true, false]);
    const made = await client.createFamilyParts(doc, ["B20"]);
    expect(made.files.map((each) => each.file)).toEqual(["B20.mprt"]);
    const member = made.members[0];
    expect(member?.valid).toBe(true);
    if (!member?.valid) return;
    expect((await client.documentState(member.doc)).stats?.volume).toBeCloseTo(1000, 6);
    expect((await client.documentState(member.doc)).member?.row).toBe("B20");
    await client.addExpression(member.doc, "w", "3", "length");
    expect((await client.partDocumentState(member.doc)).memberEdited).toBe(true);
    await client.discardMemberChanges(member.doc);
    expect((await client.partDocumentState(member.doc)).memberEdited).toBeUndefined();
    expect((await client.familyMembers(doc)).rows.map((row) => row.current)).toEqual([true, undefined]);
    // Members are named whatever the case; one closed on purpose is not made again when asked for.
    expect((await client.familyMembers(doc, ["b20"])).rows[0]?.part).toBe(member.part);
    const rig = await client.createDocument();
    await client.addComponent(rig, member.doc);
    await client.closeDocument(member.doc);
    const resolved = await client.resolvePartFiles({}, undefined, [member.part]);
    expect(resolved.regenerated).toEqual([]);
    expect(resolved.unresolved.map((each) => each.part)).toContain(member.part);
  });

  it("answers concurrent requests in order", async () => {
    const docs = await Promise.all([client.createDocument(), client.createDocument(), client.createDocument()]);
    expect(new Set(docs).size).toBe(3);
  });
});

describe.skipIf(!binary)("raster images against the real engine", () => {
  const engine = new EngineProcess(binary ?? "");
  const client = new EngineClient(async (request) => (await engine.request(new Uint8Array(request))).buffer);
  afterAll(() => engine.dispose());
  const picture = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAYAAAD0In+KAAAAEUlEQVR4nGP8z8DwnwEIGBkAAP8F/QHzUtkAAAAASUVORK5CYII=";

  it("sends the picture apart from the state, keeps it on update and in the file, and follows its datum plane", async () => {
    const doc = await client.createDocument();
    const plane = await client.addFeature(doc, "datumPlane", { type: "atDistance", plane: xy, distance: 5 });
    const image = await client.addFeature(doc, "rasterImage", { plane: { type: "feature", id: plane }, content: picture, fileName: "board.png", pixels: [2, 1], width: 100, height: 50, basepoint: [0, 0], translucency: 50 });
    let state = await client.documentState(doc);
    const shown = state.features.find((feature) => feature.id === image);
    expect(shown?.params).not.toHaveProperty("content");
    expect(shown?.info.corners[2]).toEqual(near([100, 50, 5]));
    expect(await client.featureContent(doc, image)).toEqual({ content: picture });
    await client.updateFeature(doc, plane, { type: "atDistance", plane: xy, distance: 12 });
    await client.updateFeature(doc, image, { ...shown.params, width: 80 });
    state = await client.documentState(doc);
    expect(state.features.find((feature) => feature.id === image)?.info.corners[2]).toEqual(near([80, 50, 12]));
    expect((await client.featureContent(doc, image)).content).toBe(picture);
    const reopened = await client.loadDocument(await client.saveDocument(doc));
    expect((await client.featureContent(reopened, image)).content).toBe(picture);
    await expect(client.featureContent(reopened, plane)).rejects.toThrow(/no raster image/);
  });
});
