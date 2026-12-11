// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later

// The feature campaign: on every body imported from the corpus, a fixed sample of edges and faces,
// each given the classic features (Edge Blend, Chamfer, Shell, Draft, Hole, the booleans, Extrude of
// a face) as the interface adds them, one at a time, the part brought back between two. Usage:
//   node feat.mjs --engine <monge3d-engine> --mesher <monge3d-mesher> --out <dir> [--only <regex>]
//                 [--corpus <dir>] [--local <dir>] [--op-timeout <s>] [--file-budget <s>] [--bodies <n>]
//                 [--ops <regex>]   only the operations whose label matches
//                 [--timings]       the engine's stages of each edit, or past the limit the steps it was in
//   node feat.mjs --summary <dir> [--out <dir>]   rewrites results.md and results.json from results.jsonl
// An operation past its time limit, or that ends the engine, costs a new engine and a new import.
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { corpusFiles, cross, dot, Engine, kindOf, median, norm, parseArgs, quantile, round, sampler, scrubbed, spread, sub, unit, withLimit } from "./lib.mjs";

const args = parseArgs(process.argv.slice(2));
const OP_LIMIT = Number(args["op-timeout"] ?? 60);
const FILE_BUDGET = Number(args["file-budget"] ?? 600);
const MAX_BODIES = Number(args.bodies ?? 2);
const OPS = args.ops ? new RegExp(args.ops) : null;
const IMPORT_LIMIT = 300;
const OUTCOMES = ["ok", "invalid", "refused", "exception", "crash", "timeout", "skipped"];
const RATIO_BAND = [0.8, 1.25];
const BLEND_RADII = [0.5, 1, 2];
const CHAMFER = 1;
const SHELL_THICKNESS = [0.5, 1, 2];
const DRAFT_ANGLE = 2;
// The point angle of a drill as the Hole dialog fills it; the engine adds the cone it makes below the bore.
const TIP_ANGLE = 118;
const EXTRUDE_OUT = 5;
const EXTRUDE_IN = 1;
// Below this angle between their normals two faces are tangent along their edge: no blend there.
const TANGENT_DEGREES = 3;
const fromLibrary = (message) => /internal error|unexpected|Standard_|exception|geometry library failed|\b[A-Z]\w*_\w+::|hasn't/i.test(message ?? "");
const vec = (v) => v.map((x) => round(x, 12));

// --- What the tessellation tells of faces and edges --------------------------------------------

/**
 * Faces with their area, centre and mean normal; edges with their polyline and the faces that hold
 * every point of it (two for an edge between faces, one for a seam). A point of an edge is a vertex
 * of the triangles of the faces it bounds, as the mesh shares positions between them.
 */
function analyse(mesh) {
  const p = mesh.positions;
  const n = mesh.normals;
  const at = (v) => [p[3 * v], p[3 * v + 1], p[3 * v + 2]];
  const key = (a, i) => `${a[i].toFixed(5)},${a[i + 1].toFixed(5)},${a[i + 2].toFixed(5)}`;
  const faces = new Map();
  const e = mesh.edgePositions;
  const onEdges = new Set();
  for (let i = 0; i < e.length; i += 3) onEdges.add(key(e, i));
  // Per point: the faces having it. Per side of a triangle along an edge: per face, the third corner and the normal.
  const owners = new Map();
  const sides = new Map();
  const pair = (a, b) => (a < b ? `${a}|${b}` : `${b}|${a}`);
  for (let k = 0; k < mesh.faceRanges.length; k += 3) {
    const [id, first, count] = [mesh.faceRanges[k], mesh.faceRanges[k + 1], mesh.faceRanges[k + 2]];
    let area = 0;
    const centre = [0, 0, 0];
    const normal = [0, 0, 0];
    const low = [Infinity, Infinity, Infinity];
    const high = [-Infinity, -Infinity, -Infinity];
    const centroids = [];
    for (let t = first; t < first + count; t += 3) {
      const v = [mesh.indices[t], mesh.indices[t + 1], mesh.indices[t + 2]];
      const [a, b, c] = v.map(at);
      const s = norm(cross(sub(b, a), sub(c, a))) / 2;
      area += s;
      const g = [0, 1, 2].map((i) => (a[i] + b[i] + c[i]) / 3);
      for (let i = 0; i < 3; i++) {
        centre[i] += s * g[i];
        normal[i] += (s * (n[3 * v[0] + i] + n[3 * v[1] + i] + n[3 * v[2] + i])) / 3;
        low[i] = Math.min(low[i], a[i], b[i], c[i]);
        high[i] = Math.max(high[i], a[i], b[i], c[i]);
      }
      if (s > 0) centroids.push(g);
      const keys = v.map((vertex) => key(p, 3 * vertex));
      for (const here of keys) {
        if (!owners.has(here)) owners.set(here, new Set());
        owners.get(here).add(id);
      }
      for (let j = 0; j < 3; j++) {
        const [u, w] = [keys[j], keys[(j + 1) % 3]];
        if (!onEdges.has(u) || !onEdges.has(w)) continue;
        const side = pair(u, w);
        if (!sides.has(side)) sides.set(side, new Map());
        const [third, x, y] = [v[(j + 2) % 3], v[j], v[(j + 1) % 3]];
        // The normals at the edge's own points: the triangle's mean leans by its width on a curved face, and two faces tangent along the edge would read apart.
        sides.get(side).set(id, { third: at(third), normal: unit([0, 1, 2].map((i) => n[3 * x + i] + n[3 * y + i])) });
      }
    }
    faces.set(id, { area, centre: area > 0 ? centre.map((x) => x / area) : centre, normal: unit(normal), low, high, centroids });
  }
  const edges = new Map();
  for (let k = 0; k < mesh.edgeRanges.length; k += 3) {
    const [id, first, count] = [mesh.edgeRanges[k], mesh.edgeRanges[k + 1], mesh.edgeRanges[k + 2]];
    const points = [];
    let shared = null;
    for (let i = first; i < first + count; i++) {
      points.push([e[3 * i], e[3 * i + 1], e[3 * i + 2]]);
      const here = owners.get(key(e, 3 * i));
      const ids = here ? [...here] : [];
      shared = shared ? shared.filter((f) => ids.includes(f)) : ids;
    }
    const edge = { id, points, faces: shared ?? [] };
    if (edge.faces.length === 2 && count >= 2) {
      const m = first + Math.floor((count - 1) / 2);
      Object.assign(edge, sense(edge, m - first, sides.get(pair(key(e, 3 * m), key(e, 3 * (m + 1))))));
    }
    edges.set(id, edge);
  }
  return { faces, edges };
}

/**
 * Whether an edge is convex: on its middle segment, the way into one face (to the third corner of its
 * triangle there) goes against the other face's normal. At a corner of the edge, a triangle turning
 * round a reflex corner of the face lies across the edge's line. `angle` is between the normals.
 */
function sense(edge, i, side) {
  const { points, faces } = edge;
  const [a, b] = faces.map((f) => side?.get(f));
  const along = unit(sub(points[i + 1], points[i]));
  if (!a?.normal || !b?.normal || !along) return {};
  let into = sub(a.third, points[i]);
  into = sub(into, along.map((x) => x * dot(into, along)));
  into = unit(sub(into, a.normal.map((x) => x * dot(into, a.normal))));
  if (!into) return {};
  const angle = Math.acos(Math.max(-1, Math.min(1, dot(a.normal, b.normal))));
  return { convex: dot(into, b.normal) < 0, angle };
}

function segmentDistance(q, a, b) {
  const ab = sub(b, a);
  const l2 = dot(ab, ab);
  const t = l2 > 0 ? Math.max(0, Math.min(1, dot(sub(q, a), ab) / l2)) : 0;
  return norm(sub(q, a.map((x, i) => x + t * ab[i])));
}

/** The triangle centre of a face farthest from its edges, with that distance: where a hole fits best. */
function interiorPoint(face, faceId, edges) {
  const segments = [];
  for (const edge of edges.values()) {
    if (!edge.faces.includes(faceId)) continue;
    for (let i = 1; i < edge.points.length; i++) segments.push([edge.points[i - 1], edge.points[i]]);
  }
  if (!segments.length) return null;
  let best = null;
  for (const c of spread(face.centroids, 300)) {
    let clear = Infinity;
    for (const [a, b] of segments) {
      clear = Math.min(clear, segmentDistance(c, a, b));
      if (best && clear <= best.clear) break;
    }
    if (!best || clear > best.clear) best = { point: c, clear };
  }
  return best;
}

// --- The sample -------------------------------------------------------------------------------

/**
 * The volume a blend of radius r or a symmetric chamfer of distance d takes off (convex) or adds
 * (concave) along a straight edge between two planes meeting at a wedge beta: per unit of length,
 * r^2 (cot(beta/2) - (pi - beta)/2) for the blend, d^2 sin(beta) / 2 for the chamfer.
 */
const blendSection = (r, beta) => r * r * (1 / Math.tan(beta / 2) - (Math.PI - beta) / 2);
const chamferSection = (d, beta) => (d * d * Math.sin(beta)) / 2;

async function edgeLength(engine, doc, name) {
  try {
    return (await engine.call("measure.length", { doc, entity: { type: "edge", name } })).length;
  } catch {
    return null;
  }
}

function sampleEdges(body, geometry, curveOf, surfaceOf) {
  const candidates = [];
  for (let id = body.firstEdge; id < body.firstEdge + body.edgeCount; id++) {
    const edge = geometry.edges.get(id);
    if (!edge || edge.convex === undefined || (edge.angle * 180) / Math.PI < TANGENT_DEGREES) continue;
    let length = 0;
    for (let i = 1; i < edge.points.length; i++) length += norm(sub(edge.points[i], edge.points[i - 1]));
    const planes = edge.faces.every((f) => surfaceOf.get(f) === "plane");
    candidates.push({ ...edge, length, curve: curveOf.get(id) ?? "other", planes });
  }
  candidates.sort((a, b) => b.length - a.length || a.id - b.id);
  const of = (pred) => candidates.filter(pred);
  const picks = [
    ...spread(of((c) => c.curve === "line" && c.planes && c.convex), 2).map((c) => ({ ...c, kind: "line convex" })),
    ...of((c) => c.curve === "line" && c.planes && !c.convex).slice(0, 1).map((c) => ({ ...c, kind: "line concave" })),
    ...of((c) => c.curve === "circle" && c.convex).slice(0, 1).map((c) => ({ ...c, kind: "circle convex" })),
    ...of((c) => c.curve === "circle" && !c.convex).slice(0, 1).map((c) => ({ ...c, kind: "circle concave" })),
    ...of((c) => c.curve === "other").slice(0, 1).map((c) => ({ ...c, kind: `other ${c.convex ? "convex" : "concave"}` })),
  ];
  return picks;
}

function boxOf(body, geometry) {
  const low = [Infinity, Infinity, Infinity];
  const high = [-Infinity, -Infinity, -Infinity];
  for (let id = body.firstFace; id < body.firstFace + body.faceCount; id++) {
    const face = geometry.faces.get(id);
    if (!face) continue;
    for (let i = 0; i < 3; i++) {
      low[i] = Math.min(low[i], face.low[i]);
      high[i] = Math.max(high[i], face.high[i]);
    }
  }
  return Number.isFinite(low[0]) ? { low, high, size: high.map((h, i) => h - low[i]) } : null;
}

const overlap = (a, b) => a && b && [0, 1, 2].every((i) => a.low[i] < b.high[i] && b.low[i] < a.high[i]);

/**
 * The operations tried on one body, in order. A boolean's expectation needs the intersection,
 * measured by the Intersect run first in its group: `group` and `role` tie them.
 */
async function operationsFor(part, body, geometry, curveOf, surfaceOf, names, solids) {
  const ops = [];
  const add = (op) => (!OPS || OPS.test(op.op)) && ops.push({ ...op, family: op.op.replace(/ [\d.]+( mm| deg)?$/, "") });
  const engine = part.engine;
  const doc = part.doc;

  for (const edge of sampleEdges(body, geometry, curveOf, surfaceOf)) {
    const name = names.edges[edge.id - 1];
    const length = edge.planes && edge.curve === "line" ? (await edgeLength(engine, doc, name)) ?? edge.length : edge.length;
    const beta = Math.PI - edge.angle;
    const exact = edge.planes && edge.curve === "line";
    const sign = edge.convex ? -1 : 1;
    for (const r of BLEND_RADII) {
      add({ op: `edgeBlend ${edge.kind} r ${r}`, type: "edgeBlend", kind: edge.kind, entity: name, length: round(length), params: { edges: [name], radius: r }, expected: exact ? sign * blendSection(r, beta) * length : null, sign });
    }
    add({ op: `chamfer ${edge.kind} ${CHAMFER} mm`, type: "chamfer", kind: edge.kind, entity: name, length: round(length), params: { edges: [name], distance: CHAMFER }, expected: exact ? sign * chamferSection(CHAMFER, beta) * length : null, sign });
  }

  const planes = [];
  for (let id = body.firstFace; id < body.firstFace + body.faceCount; id++) {
    const face = geometry.faces.get(id);
    if (surfaceOf.get(id) === "plane" && face?.normal && face.area > 0) planes.push({ id, ...face });
  }
  planes.sort((a, b) => b.area - a.area || a.id - b.id);
  const top = planes[0];
  if (top) {
    const face = names.faces[top.id - 1];
    const loop = [{ type: "rule", rule: "faceEdges", face }];
    add({ op: "edgeBlend face loop r 1", type: "edgeBlend", kind: "plane loop", entity: face, params: { edges: loop, radius: 1 } });
    add({ op: `chamfer face loop ${CHAMFER} mm`, type: "chamfer", kind: "plane loop", entity: face, params: { edges: loop, distance: CHAMFER } });
    for (const t of SHELL_THICKNESS) {
      add({ op: `shell inward ${t} mm`, type: "shell", kind: "plane", entity: face, params: { faces: [face], thickness: t, direction: "inward" }, sign: -1 });
    }
    // The side faces of the largest planar face: planar, square to it, along one of its edges.
    const sides = new Set();
    for (const edge of geometry.edges.values()) {
      if (!edge.faces.includes(top.id) || edge.faces.length !== 2) continue;
      const other = edge.faces.find((f) => f !== top.id);
      const shape = geometry.faces.get(other);
      if (surfaceOf.get(other) === "plane" && shape?.normal && Math.abs(dot(shape.normal, top.normal)) < 1e-4) sides.add(other);
    }
    const sideNames = [...sides].sort((a, b) => a - b).map((id) => names.faces[id - 1]);
    const plane = { type: "face", name: face };
    if (sideNames.length) {
      add({ op: `draft one side ${DRAFT_ANGLE} deg`, type: "draft", kind: "plane", entity: sideNames[0], params: { faces: [sideNames[0]], angle: DRAFT_ANGLE, plane } });
      if (sideNames.length > 1) add({ op: `draft all sides ${DRAFT_ANGLE} deg`, type: "draft", kind: "plane", entity: face, params: { faces: sideNames, angle: DRAFT_ANGLE, plane } });
    }
    add({ op: `extrude face unite ${EXTRUDE_OUT} mm`, type: "extrude", kind: "plane", entity: face, params: { section: loop, end: EXTRUDE_OUT, direction: vec(top.normal), boolean: "unite", target: body.name }, expected: top.area * EXTRUDE_OUT, sign: 1 });
    add({ op: `extrude face subtract ${EXTRUDE_IN} mm`, type: "extrude", kind: "plane", entity: face, params: { section: loop, end: EXTRUDE_IN, direction: vec(top.normal.map((x) => -x)), boolean: "subtract", target: body.name }, expected: -top.area * EXTRUDE_IN, sign: -1 });
  }

  for (const face of spread(planes, 2)) {
    const spot = interiorPoint(face, face.id, geometry.edges);
    if (!spot || spot.clear < 0.5) continue;
    const name = names.faces[face.id - 1];
    const common = { points: [vec(spot.point)], direction: "normalToFace", target: body.name };
    const tip = (r) => r / Math.tan(((TIP_ANGLE / 2) * Math.PI) / 180);
    const d = round(Math.min(5, 1.6 * spot.clear), 3);
    const r = d / 2;
    const spotKey = `${body.name} ${name}`;
    add({ op: "hole simple through", type: "hole", kind: "plane", entity: name, params: { ...common, type: "general", form: "simple", diameter: d, depthLimit: "throughBody" }, sign: -1, spot: spotKey, bore: Math.PI * r * r });
    add({ op: "hole simple blind", type: "hole", kind: "plane", entity: name, params: { ...common, type: "general", form: "simple", diameter: d, depthLimit: "value", depth: d, tipAngle: TIP_ANGLE }, expected: -Math.PI * r * r * (d + tip(r) / 3), sign: -1, spot: spotKey, reach: d + tip(r) });
    const dc = round(Math.min(5, spot.clear), 3);
    const rc = dc / 2;
    const cbore = { form: "counterbored", diameter: dc, cboreDiameter: round(1.6 * dc, 4), cboreDepth: round(dc / 2, 4) };
    const R = cbore.cboreDiameter / 2;
    add({ op: "hole counterbored through", type: "hole", kind: "plane", entity: name, params: { ...common, type: "general", ...cbore, depthLimit: "throughBody" }, sign: -1 });
    add({ op: "hole counterbored blind", type: "hole", kind: "plane", entity: name, params: { ...common, type: "general", ...cbore, depthLimit: "value", depth: 2 * dc, tipAngle: TIP_ANGLE }, expected: -Math.PI * (R * R * cbore.cboreDepth + rc * rc * (2 * dc - cbore.cboreDepth) + (rc * rc * tip(rc)) / 3), sign: -1, spot: spotKey, reach: 2 * dc + tip(rc) });
  }

  const box = boxOf(body, geometry);
  if (box) {
    const c = box.low.map((l, i) => l + box.size[i] / 2);
    const s = box.size.map((x) => Math.max(1, 0.6 * x));
    const block = { type: "originAndEdgeLengths", origin: vec(c), dx: round(s[0], 6), dy: round(s[1], 6), dz: round(s[2], 6) };
    const blockVolume = block.dx * block.dy * block.dz;
    const diameter = round(Math.max(1, 0.4 * Math.min(box.size[0], box.size[1])), 6);
    const height = round(Math.max(1, 1.2 * box.size[2]), 6);
    const cylinder = { axis: [0, 0, 1], point: vec([c[0] + box.size[0] / 4, c[1], box.low[2] - 0.1 * box.size[2]]), diameter, height };
    const cylinderVolume = (Math.PI * diameter * diameter * height) / 4;
    for (const [shape, type, params, volume] of [["block", "block", block, blockVolume], ["cylinder", "cylinder", cylinder, cylinderVolume]]) {
      for (const boolean of ["intersect", "unite", "subtract"]) {
        add({ op: `${shape} ${boolean}`, type, kind: "primitive", entity: body.name, params: { ...params, boolean, target: body.name }, group: `${body.name} ${shape}`, role: boolean, toolVolume: volume, bodyVolume: body.stats.volume });
      }
    }
  }

  // Between two bodies of the part: the largest and the largest other whose box meets its box.
  if (solids.length > 1 && solids[0] === body) {
    const boxes = new Map(solids.map((b) => [b, boxOf(b, geometry)]));
    const other = solids.slice(1).find((b) => overlap(boxes.get(body), boxes.get(b))) ?? solids[1];
    for (const boolean of ["intersect", "unite", "subtract"]) {
      add({ op: `bodies ${boolean}`, type: boolean, kind: overlap(boxes.get(body), boxes.get(other)) ? "two bodies, boxes meet" : "two bodies apart", entity: `${body.name} + ${other.name}`, params: { target: body.name, tools: [other.name] }, group: `${body.name} ${other.name}`, role: boolean, toolVolume: other.stats.volume, bodyVolume: body.stats.volume, solidsDelta: -1 });
    }
  }
  return ops;
}

/**
 * The change of the total solid volume a boolean gives, from the intersection I its group measured:
 * with a primitive tool of volume B on a body of volume A, Intersect is I - A, Unite B - I, Subtract
 * -I; with a second body, consumed, Intersect is I - A - B, Unite -I, Subtract -I - B.
 */
function booleanExpectation(step, measured) {
  if (measured === undefined) return null;
  const [A, B, I] = [step.bodyVolume, step.toolVolume, measured];
  const primitive = step.kind === "primitive";
  if (step.role === "unite") return primitive ? B - I : -I;
  if (step.role === "subtract") return primitive ? -I : -I - B;
  return null;
}

function intersectionOf(step, dV) {
  return step.kind === "primitive" ? dV + step.bodyVolume : dV + step.bodyVolume + step.toolVolume;
}

// --- One file ---------------------------------------------------------------------------------

/** An engine with the file imported in it, made again when an operation ended or outlived it. */
class Part {
  constructor(file) {
    this.file = file;
    this.content = readFileSync(file).toString("utf8");
    this.engine = null;
  }
  async open() {
    this.close();
    this.engine = new Engine(args.engine, args.mesher, args.timings ? { MONGE3D_TIMINGS: "1" } : {});
    this.memory = sampler(this.engine.child.pid);
    const engine = this.engine;
    await engine.call("hello", {});
    const { doc } = await engine.call("doc.create", {});
    const imported = await engine.call("doc.importStep", { doc, content: this.content, name: path.basename(this.file) });
    this.doc = doc;
    if (imported.assembly) {
      this.assembly = true;
      this.doc = (await engine.call("doc.create", {})).doc;
      await engine.call("feature.add", { doc: this.doc, type: "importedBody", params: { format: "step", content: this.content, expressionNames: {} } });
    }
    this.state = await engine.call("doc.state", { doc: this.doc });
    this.steps = (await engine.call("doc.steps", { doc: this.doc })).steps;
  }
  close() {
    if (this.engine) {
      this.memory.stop();
      this.engine.kill();
    }
    this.engine = null;
  }
}

const solidsOf = (state) => (state.bodies ?? []).filter((b) => b.kind !== "sheet" && !b.facet && b.stats?.volume > 0);
const totalOf = (solids) => solids.reduce((s, b) => s + b.stats.volume, 0);

async function runFile(entry) {
  const part = new Part(entry.file);
  const started = performance.now();
  const result = { ops: [] };
  const importStarted = performance.now();
  try {
    await withLimit(part.open(), IMPORT_LIMIT);
  } catch (error) {
    result.import = { status: error.timeout ? "timeout" : error.crash ? "crash" : "error", message: error.refusal ?? error.message, seconds: round((performance.now() - importStarted) / 1000) };
    part.close();
    return result;
  }
  const solids = solidsOf(part.state).sort((a, b) => b.stats.volume - a.stats.volume);
  result.import = { status: solids.length ? "ok" : "error", seconds: round((performance.now() - importStarted) / 1000), bodies: (part.state.bodies ?? []).length, solids: solids.length, faces: part.state.stats?.faces ?? 0, ...(part.assembly ? { assembly: true } : {}) };
  if (!solids.length) {
    result.import.message = (part.state.features ?? []).map((f) => f.error).find(Boolean) ?? "no solid body";
    part.close();
    return result;
  }

  // The sample is read once, on the part as imported; each reopening gives the same names.
  const engine = part.engine;
  const geometry = analyse(await engine.tessellate(part.doc));
  const names = await engine.call("doc.names", { doc: part.doc });
  const surfaceOf = new Map();
  for (const surface of ["plane", "cylinder", "cone", "sphere", "torus", "other"]) {
    for (const id of (await engine.call("select.query", { doc: part.doc, kind: "face", surface: [surface] })).ids ?? []) surfaceOf.set(id, surface);
  }
  const curveOf = new Map();
  for (const curve of ["line", "circle", "other"]) {
    for (const id of (await engine.call("select.query", { doc: part.doc, kind: "edge", curve: [curve] })).ids ?? []) curveOf.set(id, curve);
  }
  const bodies = spread(solids, MAX_BODIES);
  const plan = [];
  for (const body of bodies) {
    for (const op of await operationsFor(part, body, geometry, curveOf, surfaceOf, names, solids)) plan.push({ ...op, bodyIndex: part.state.bodies.indexOf(body) });
  }
  result.sampled = { bodies: bodies.length, ops: plan.length };
  const totalBefore = totalOf(solids);
  const measured = new Map();
  const walls = new Map();

  let alive = true;
  for (const step of plan) {
    const record = { op: step.op, family: step.family, type: step.type, kind: step.kind, body: step.bodyIndex, entity: step.entity, ...(step.length !== undefined ? { length: step.length } : {}) };
    if (!alive || (performance.now() - started) / 1000 > FILE_BUDGET) {
      record.status = "skipped";
      record.message = alive ? "file budget spent" : "the part could not be opened again";
      result.ops.push(record);
      continue;
    }
    const t0 = performance.now();
    part.engine.stderr = "";
    let broken = false;
    try {
      const added = await withLimit(part.engine.call("feature.add", { doc: part.doc, type: step.type, params: step.params }), OP_LIMIT);
      record.seconds = round((performance.now() - t0) / 1000);
      const state = await withLimit(part.engine.call("doc.state", { doc: part.doc }), OP_LIMIT);
      const feature = (state.features ?? []).find((f) => f.id === added.id);
      const now = solidsOf(state);
      record.solids = now.length;
      record.solidsDelta = now.length - solids.length;
      if (feature?.error) {
        record.status = "refused";
        record.message = feature.error;
      } else {
        const valid = (state.bodies ?? []).every((b) => b.kind === "sheet" || b.facet || b.stats?.valid !== false);
        const dV = totalOf(now) - totalBefore;
        record.valid = valid;
        record.dV = round(dV, 6);
        let expected = step.expected ?? null;
        // The engine blends the whole tangent chain of an edge: the expectation holds for a lone edge only.
        const chain = feature?.info?.edges?.length;
        if (chain !== undefined && (step.type === "edgeBlend" || step.type === "chamfer")) {
          record.chain = chain;
          if (chain > 1) expected = null;
        }
        // The simple hole through reads the wall under the point: a blind hole reaching past it has no expectation.
        if (step.bore && valid) walls.set(step.spot, -dV / step.bore);
        if (step.reach && expected !== null && walls.has(step.spot) && walls.get(step.spot) < step.reach) {
          expected = null;
          record.wall = round(walls.get(step.spot));
        }
        if (step.group && step.role === "intersect") {
          const I = intersectionOf(step, dV);
          measured.set(step.group, I);
          record.intersection = round(I, 6);
        } else if (step.group) {
          expected = booleanExpectation(step, measured.get(step.group));
        }
        if (expected !== null && Math.abs(expected) > 1e-9) {
          record.expected = round(expected, 6);
          record.ratio = round(dV / expected, 4);
        }
        if (step.sign && Math.abs(dV) > 1e-9 * Math.max(1, totalBefore) && Math.sign(dV) !== step.sign) record.wrongSign = true;
        const wantedDelta = step.solidsDelta ?? 0;
        // A boolean with a primitive may cut a body in pieces; any other feature keeping one solid per body.
        const countOk = step.kind === "primitive" ? true : record.solidsDelta === wantedDelta;
        record.status = valid && now.length > 0 && countOk ? "ok" : "invalid";
        if (record.status === "invalid") record.message = !valid ? "a body built is not valid" : !now.length ? "no solid is left" : `the part has ${record.solidsDelta - wantedDelta} more solids`;
      }
    } catch (error) {
      record.seconds ??= round((performance.now() - t0) / 1000);
      if (error.timeout) {
        record.status = "timeout";
        broken = true;
      } else if (error.crash) {
        record.status = "crash";
        record.message = error.crash.signal ? `engine killed by ${error.crash.signal}` : `engine exited with ${error.crash.code}`;
        record.stderr = part.engine.stderr.split("\n").filter(Boolean).slice(-3).join(" | ").slice(0, 400);
        broken = true;
      } else if (error.refusal !== undefined) {
        record.status = error.tainted || fromLibrary(error.refusal) ? "exception" : "refused";
        record.message = error.refusal;
      } else {
        record.status = "exception";
        record.message = error.message;
      }
    }
    record.peakMiB = part.memory.take();
    if (args.timings) {
      const lines = part.engine.stderr.split("\n");
      const timed = lines.find((line) => line.startsWith("[timing] "));
      record.trace = `${timed ?? ""} || ${lines.filter((line) => line.startsWith("[step] ")).slice(-4).join(" | ")}`.slice(0, 900);
    }
    if (!broken) {
      try {
        await withLimit(part.engine.call("doc.revert", { doc: part.doc, steps: part.steps }), OP_LIMIT);
      } catch {
        broken = true;
      }
    }
    if (broken) {
      try {
        await withLimit(part.open(), IMPORT_LIMIT);
      } catch {
        alive = false;
      }
    }
    result.ops.push(record);
  }
  part.close();
  return result;
}

// --- Report -----------------------------------------------------------------------------------

const offBand = (r) => r.ratio !== undefined && r.ratio !== null && (r.ratio < RATIO_BAND[0] || r.ratio > RATIO_BAND[1]);
const failureKind = (r) => kindOf(`${r.family} on ${r.kind}`, { status: r.status, message: r.message ?? "" });

function timing(list) {
  const s = list.map((r) => r.seconds ?? 0);
  return s.length ? `${round(median(s), 3)} / ${round(quantile(s, 0.9), 3)} / ${round(Math.max(...s), 3)}` : "";
}

function outcomeTable(title, rows, keyOf) {
  const groups = new Map();
  for (const r of rows) {
    const k = keyOf(r);
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(r);
  }
  return [
    `## ${title}`,
    ``,
    `| key | ops | ${OUTCOMES.join(" | ")} | seconds median / p90 / max |`,
    `|---|---|${OUTCOMES.map(() => "---").join("|")}|---|`,
    ...[...groups.keys()].sort().map((k) => {
      const list = groups.get(k);
      return `| ${k} | ${list.length} | ${OUTCOMES.map((o) => list.filter((r) => r.status === o).length || "").join(" | ")} | ${timing(list.filter((r) => r.status !== "skipped"))} |`;
    }),
    ``,
  ];
}

function summarize(inDir, outDir = inDir) {
  const files = readFileSync(path.join(inDir, "results.jsonl"), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
  const ops = files.flatMap((f) => (f.ops ?? []).map((r) => ({ ...r, status: r.status === "refused" && fromLibrary(r.message) ? "exception" : r.status, file: f.id, private: f.private })));
  const totals = Object.fromEntries(OUTCOMES.map((o) => [o, ops.filter((r) => r.status === o).length]));
  const importFail = files.filter((f) => f.import?.status !== "ok").length;
  const tried = files.reduce((s, f) => s + (f.sampled?.bodies ?? 0), 0);
  const line = `${files.length} files (${importFail} not imported), ${tried} bodies, ${ops.length} operations: ` + OUTCOMES.map((o) => `${totals[o]} ${o}`).join(", ");
  const withRatio = ops.filter((r) => r.status === "ok" && r.ratio !== undefined && r.ratio !== null);
  const offRatio = withRatio.filter(offBand);
  const wrongSign = ops.filter((r) => r.status === "ok" && r.wrongSign);
  const failed = ops.filter((r) => !["ok", "skipped"].includes(r.status));
  const kinds = new Map();
  for (const r of failed) {
    const k = failureKind(r);
    const e = kinds.get(k) ?? { kind: k, count: 0, files: new Set(), example: null, maxSeconds: 0 };
    e.count++;
    e.files.add(r.file);
    e.maxSeconds = Math.max(e.maxSeconds, r.seconds ?? 0);
    if (!r.private && !e.example) e.example = `${r.file} body ${r.body} ${r.entity ?? ""}`;
    kinds.set(k, e);
  }
  const grouped = [...kinds.values()].sort((a, b) => b.count - a.count);
  const slow = ops.filter((r) => r.status !== "skipped").sort((a, b) => (b.seconds ?? 0) - (a.seconds ?? 0)).slice(0, 20);
  const perFile = files.filter((f) => !f.private && (f.import?.status !== "ok" || (f.ops ?? []).some((r) => r.status !== "ok")));
  const md = [
    `# Feature campaign`,
    ``,
    `Engine ${files[0]?.engine ?? "?"}, ${new Date().toISOString().slice(0, 16)}. Operation limit ${files[0]?.limits?.op ?? OP_LIMIT} s, file budget ${files[0]?.limits?.file ?? FILE_BUDGET} s. Seconds are those of \`feature.add\`. Volumes are the total of the part's solids. An exception is a refusal given after the geometry library raised a fault, or one naming an unexpected error.`,
    ``,
    `**${line}**`,
    ``,
    `Volume check: ${withRatio.length} ok results with an expectation (blend and chamfer on a lone straight edge between planes, blind hole in a wall deep enough, extrude of a face, booleans from the measured intersection), ${offRatio.length} outside ${RATIO_BAND.join(" to ")}; ${wrongSign.length} ok results changing the volume the wrong way.`,
    ``,
    ...outcomeTable("By operation", ops, (r) => r.op),
    ...outcomeTable("By operation family and kind", ops, (r) => `${r.family} / ${r.kind}`),
    `## Failure kinds`,
    ``,
    `| count | files | operation, kind, outcome and message | max s | example |`,
    `|---|---|---|---|---|`,
    ...grouped.map((g) => `| ${g.count} | ${g.files.size} | ${g.kind.replace(/\|/g, "/")} | ${round(g.maxSeconds, 3)} | ${g.example ?? "private parts only"} |`),
    ``,
    `## Volume off the expectation`,
    ``,
    `| file | op | entity | length | dV | expected | ratio |`,
    `|---|---|---|---|---|---|---|`,
    ...offRatio
      .sort((a, b) => Math.abs(Math.log(Math.abs(b.ratio) + 1e-9)) - Math.abs(Math.log(Math.abs(a.ratio) + 1e-9)))
      .slice(0, 40)
      .map((r) => `| ${r.private ? "private part" : `${r.file} body ${r.body}`} | ${r.op} | ${r.private ? "" : r.entity ?? ""} | ${r.length ?? ""} | ${r.dV} | ${r.expected} | ${r.ratio} |`),
    ``,
    `## Volume changed the wrong way`,
    ``,
    `| file | op | entity | dV |`,
    `|---|---|---|---|`,
    ...wrongSign.slice(0, 30).map((r) => `| ${r.private ? "private part" : `${r.file} body ${r.body}`} | ${r.op} | ${r.private ? "" : r.entity ?? ""} | ${r.dV} |`),
    ``,
    `## Slowest 20`,
    ``,
    `| seconds | outcome | op | file |`,
    `|---|---|---|---|`,
    ...slow.map((r) => `| ${r.seconds} | ${r.status} | ${r.op} | ${r.private ? "private part" : `${r.file} body ${r.body}`} |`),
    ``,
    `## Files with a failure`,
    ``,
    `| file | solids | faces | import | ops | ${OUTCOMES.slice(1).join(" | ")} |`,
    `|---|---|---|---|---|${OUTCOMES.slice(1).map(() => "---").join("|")}|`,
    ...perFile.map((f) => `| ${f.id} | ${f.import?.solids ?? ""} | ${f.import?.faces ?? ""} | ${f.import?.status} ${f.import?.seconds}s | ${(f.ops ?? []).length} | ${OUTCOMES.slice(1).map((o) => (f.ops ?? []).filter((r) => r.status === o).length || "").join(" | ")} |`),
    ``,
    files.some((f) => f.private) ? `Private parts: ${files.filter((f) => f.private).length}, counted above, not named.` : ``,
  ].join("\n");
  writeFileSync(path.join(outDir, "results.md"), md + "\n");
  writeFileSync(path.join(outDir, "results.json"), JSON.stringify({ totals, summary: line, kinds: grouped.map((g) => ({ ...g, files: g.files.size })) }, null, 1) + "\n");
  console.log(line);
  for (const g of grouped.slice(0, 15)) console.log(`  ${g.count} x ${g.kind}`);
}

async function main() {
  if (args.summary) {
    mkdirSync(args.out ?? args.summary, { recursive: true });
    return summarize(args.summary, args.out ?? args.summary);
  }
  const outDir = args.out;
  mkdirSync(outDir, { recursive: true });
  const jsonl = path.join(outDir, "results.jsonl");
  writeFileSync(jsonl, "");
  const only = args.only ? new RegExp(args.only) : null;
  const files = corpusFiles(args.corpus, args.local ?? "/work/local-step").filter((f) => !only || only.test(f.id));
  const probe = new Engine(args.engine, args.mesher);
  const hello = await probe.call("hello", {}).catch(() => ({}));
  probe.kill();
  for (const [i, f] of files.entries()) {
    const started = performance.now();
    const r = await runFile(f).catch((error) => ({ import: { status: "crash", message: String(error.message) }, ops: [] }));
    r.id = f.private ? `private-${i}` : f.id;
    r.private = f.private;
    r.engine = hello.engineVersion;
    r.limits = { op: OP_LIMIT, file: FILE_BUDGET };
    r.seconds = round((performance.now() - started) / 1000);
    // A private part may name its bodies and faces after its products: only kinds of message are kept.
    if (f.private) {
      for (const op of r.ops) {
        delete op.stderr;
        delete op.entity;
        if (op.message) op.message = scrubbed(op.message);
      }
      if (r.import?.message) r.import.message = scrubbed(r.import.message);
    }
    appendFileSync(jsonl, JSON.stringify(r) + "\n");
    const bad = r.ops.filter((o) => o.status !== "ok").length;
    console.log(`${i + 1}/${files.length} ${r.id}: import ${r.import?.status}, ${r.ops.length} ops, ${bad} not ok, ${r.seconds}s`);
  }
  summarize(outDir);
}

await main();
