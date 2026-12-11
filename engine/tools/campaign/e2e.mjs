// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later

// The end-to-end campaign: one STEP file taken through what a user does with it, every stage timed with the
// peak resident memory of the engine and the exact refusal. Each group of stages runs in an engine of its own
// that imports the file first, so that a bench run cut short loses one group. Usage:
//   node e2e.mjs --engine <bin> --mesher <bin> --out <dir> --file <step> --label <id> [--groups <a,b>]
//                [--stage-timeout <s>] [--parts <n>]
//   node e2e.mjs --summary <dir>     rewrites results.md from results.jsonl
// Groups: open (state, meshes, details, measures, work part and its edits, a move and a constraint), save (saved,
// closed, reopened exact and lightweight), drawing (a base and a projected view of a part and of the top, in PDF),
// export (STEP written, read again, parts and volumes compared).
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { exactArea, faceShapes, vec } from "./faces.mjs";
import { Engine as Wire, parseArgs, round, sampler, spread, withLimit } from "./lib.mjs";

const args = parseArgs(process.argv.slice(2));
const STAGE_LIMIT = Number(args["stage-timeout"] ?? 600);
const SAMPLE = Number(args.parts ?? 4);
const GROUPS = (args.groups ?? "open,save,drawing,export").split(",");
const OP = { step: 5, drawing: 10, parts: 11 };
const COMPONENT_TOLERANCE = [0.08, 0.0005, 0.5];
const PARTS_PER_REQUEST = 16;
const SHEET = { size: "A0", orientation: "landscape", projection: "third", units: "mm", scale: 1 };

class Engine extends Wire {
  constructor() {
    super(args.engine, args.mesher, { MONGE3D_TIMINGS: "1" });
    this.timings = [];
    this.child.stderr.on("data", (chunk) => {
      for (const line of chunk.toString("utf8").split("\n")) if (line.startsWith("[timing] ")) this.timings.push(line);
    });
  }
  async call(method, params) {
    const result = await super.call(method, params);
    if (result && typeof result === "object" && result.error) throw Object.assign(new Error("refused"), { refusal: `${method}: ${result.error}` });
    return result;
  }
  async parts(docs) {
    const body = Buffer.alloc(4 + 4 * docs.length + 24);
    body.writeUInt32LE(docs.length, 0);
    docs.forEach((d, i) => body.writeUInt32LE(d, 4 + 4 * i));
    COMPONENT_TOLERANCE.forEach((x, i) => body.writeDoubleLE(x, 4 + 4 * docs.length + 8 * i));
    const reply = await this.request(OP.parts, body);
    if (reply.status !== 0) throw Object.assign(new Error("refused"), { refusal: reply.reader.string() });
    const r = reply.reader;
    let triangles = 0;
    for (let k = 0; k < docs.length; k++) {
      for (let a = 0; a < 6; a++) {
        const n = r.u32();
        if (a === 4) triangles += n / 3;
        r.o += 4 * n;
      }
    }
    return triangles;
  }
}

const u32s = (...values) => {
  const b = Buffer.alloc(4 * values.length);
  values.forEach((v, i) => b.writeUInt32LE(v, 4 * i));
  return b;
};
const seconds = (t0) => round((performance.now() - t0) / 1000, 3);
const message = (error) => String(error.refusal ?? error.message).slice(0, 400);

function failureOf(error, e) {
  if (error.timeout) return { status: "timeout", message: `over ${STAGE_LIMIT} s` };
  if (error.crash || e.exit) {
    const c = error.crash ?? e.exit;
    return { status: "crash", message: `exit ${c.code ?? ""} ${c.signal ?? ""}`.trim(), stderr: e.stderr.split("\n").filter((l) => l && !l.startsWith("[timing]")).slice(-4).join(" | ").slice(0, 600) };
  }
  return { status: "error", message: message(error), ...(error.tainted ? { tainted: true } : {}) };
}

function innerStages(lines) {
  const own = new Map();
  for (const line of lines) {
    for (const m of line.matchAll(/ ([\w.:-]+) (\d+(?:\.\d+)?)(?: ms)?/g)) {
      if (["total", "rss", "unaccounted"].includes(m[1])) continue;
      own.set(m[1], (own.get(m[1]) ?? 0) + Number(m[2]));
    }
  }
  return [...own].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([k, v]) => `${k} ${Math.round(v)}`);
}

// A stage that fails is recorded and the next runs, unless the engine is gone or `needed` says the rest
// cannot go on without it.
async function inEngine(record, group, list) {
  const e = new Engine();
  const memory = sampler(e.child.pid);
  try {
    await e.call("hello", {});
    memory.take();
    const c = {};
    for (const [name, run, needed] of list) {
      e.timings = [];
      const t0 = performance.now();
      const key = `${group}/${name}`;
      try {
        const facts = (await withLimit(run(e, c), STAGE_LIMIT)) ?? {};
        record.stages[key] = { status: facts.skipped ? "skipped" : "ok", seconds: seconds(t0), peakMiB: memory.take(), ...facts, inner: innerStages(e.timings) };
      } catch (error) {
        record.stages[key] = { ...failureOf(error, e), seconds: seconds(t0), peakMiB: memory.take(), inner: innerStages(e.timings) };
        if (needed || e.exit || error.timeout) return c;
      }
      console.log(`${record.id} ${key}: ${record.stages[key].status} ${record.stages[key].seconds}s ${record.stages[key].peakMiB}M`);
    }
    return c;
  } finally {
    memory.stop();
    e.kill();
  }
}

// --- Shared stages ---------------------------------------------------------------------------

const content = () => readFileSync(args.file, "utf8");

const importStage = (text) => ["import", async (e, c) => {
  const { doc } = await e.call("doc.create", {});
  const r = await e.call("doc.importStep", { doc, content: text ?? content(), name: "file" });
  c.root = r.doc ?? doc;
  c.assembly = Boolean(r.assembly ?? (r.documents ?? []).length > 1);
  c.documents = r.documents ?? [c.root];
  return { documents: c.documents.length, assembly: c.assembly };
}, true];

const stateStage = ["state", async (e, c) => {
  if (!c.assembly) {
    c.parts = [c.root];
    c.occurrences = [];
    c.components = [];
    return { skipped: "a part" };
  }
  const state = await e.call("assembly.state", { doc: c.root });
  c.state = state;
  c.occurrences = state.occurrences ?? [];
  c.components = (state.components ?? []).map((x) => x.id);
  const shown = [...new Set(c.occurrences.map((o) => o.doc).filter((d) => d !== undefined))];
  c.parts = shown.length ? shown : c.documents;
  return { stateBytes: Buffer.byteLength(JSON.stringify(state)), occurrences: c.occurrences.length, parts: c.parts.length };
}, true];

const meshStage = ["meshes", async (e, c) => {
  if (!c.assembly) {
    const mesh = await e.tessellate(c.root);
    return { triangles: mesh.indices.length / 3 };
  }
  let triangles = 0;
  let refused = 0;
  let refusal;
  for (let k = 0; k < c.parts.length; k += PARTS_PER_REQUEST) {
    try {
      triangles += await e.parts(c.parts.slice(k, k + PARTS_PER_REQUEST));
    } catch (error) {
      if (error.crash) throw error;
      refused++;
      refusal ??= message(error);
    }
  }
  return { triangles, ...(refused ? { refusedRequests: refused, refusal } : {}) };
}, true];

const detailsStage = ["details", async (e, c) => {
  let slowest = 0;
  for (const doc of c.parts) {
    const t0 = performance.now();
    await Promise.all([e.call("doc.wireframe", { doc }), e.call("doc.state", { doc, measured: false }), e.call("doc.names", { doc })]);
    slowest = Math.max(slowest, performance.now() - t0);
  }
  return { parts: c.parts.length, slowestPartMs: Math.round(slowest) };
}];

// The parts with the most occurrences first, a user's likely picks, then spread over the rest.
function samplePart(c) {
  if (!c.assembly) return [c.root];
  const counts = new Map();
  for (const o of c.occurrences) counts.set(o.doc, (counts.get(o.doc) ?? 0) + 1);
  const ordered = [...c.parts].sort((a, b) => (counts.get(b) ?? 0) - (counts.get(a) ?? 0) || a - b);
  return [...new Set([...ordered.slice(0, Math.ceil(SAMPLE / 2)), ...spread(ordered, SAMPLE)])].slice(0, SAMPLE);
}

const partName = (c, doc) => c.occurrences.find((o) => o.doc === doc)?.part ?? String(doc);

// The volume of each solid body of a part, as Measure Body gives it, by part name.
async function measureParts(e, c, docs) {
  const out = [];
  for (const doc of docs) {
    const t0 = performance.now();
    const state = await e.call("doc.state", { doc });
    const solids = (state.bodies ?? []).filter((b) => b.kind !== "sheet" && !b.facet);
    let volume = 0;
    let measured = 0;
    for (const body of solids.slice(0, 20)) {
      const m = await e.call("measure.body", { doc, body: body.name });
      volume += m.volume ?? 0;
      measured++;
    }
    out.push({ part: partName(c, doc), bodies: solids.length, measured, volume: round(volume, 9), seconds: seconds(t0) });
  }
  return out;
}

// --- Groups -----------------------------------------------------------------------------------

// The face picks of the edits: the largest plane, a hole, and a blend (a convex cylinder or torus of small radius).
async function editsOn(e, doc) {
  const mesh = await e.tessellate(doc);
  const shapes = faceShapes(mesh);
  const names = (await e.call("doc.names", { doc })).faces;
  const surfaceOf = new Map();
  for (const surface of ["plane", "cylinder", "torus"]) {
    for (const id of (await e.call("select.query", { doc, kind: "face", surface: [surface] })).ids ?? []) surfaceOf.set(id, surface);
  }
  const ids = [...shapes.keys()].filter((id) => shapes.get(id).area > 0);
  const bySize = (list) => [...list].sort((a, b) => shapes.get(b).area - shapes.get(a).area);
  const plane = bySize(ids.filter((id) => surfaceOf.get(id) === "plane" && shapes.get(id).normal))[0];
  const hole = bySize(ids.filter((id) => surfaceOf.get(id) === "cylinder" && shapes.get(id).radius < 0))[0];
  const radiusOf = (id) => Math.abs(surfaceOf.get(id) === "torus" ? shapes.get(id).minorRadius ?? 0 : shapes.get(id).radius ?? 0);
  const rounded = (surface) => bySize(ids.filter((id) => surfaceOf.get(id) === surface && (surface === "torus" || shapes.get(id).radius > 0) && radiusOf(id) > 1.2 && radiusOf(id) < 20));
  const blend = rounded("torus").at(-1) ?? rounded("cylinder").at(-1);
  const list = [];
  if (plane !== undefined) {
    const faces = [names[plane - 1]];
    for (const d of [1, -1]) list.push({ op: `moveFace ${d}`, type: "moveFace", params: { faces, motion: { type: "distance", direction: vec(shapes.get(plane).normal), distance: d } }, expected: shapes.get(plane).area * d });
    for (const d of [1, -1]) list.push({ op: `offsetRegion ${d}`, type: "offsetRegion", params: { faces, distance: d }, expected: shapes.get(plane).area * d });
  }
  if (hole !== undefined) list.push({ op: "deleteFace hole", type: "deleteFace", params: { faces: [names[hole - 1]] } });
  if (blend !== undefined) {
    const r = radiusOf(blend);
    for (const d of [1, -1]) list.push({ op: `resizeBlend ${d}`, type: "resizeBlend", params: { faces: [names[blend - 1]], radius: round(r + d, 6) } });
  }
  return { list, faces: names.length, picked: { plane: plane !== undefined, hole: hole !== undefined, blend: blend !== undefined } };
}

const solidVolume = (state) => (state.bodies ?? []).filter((b) => b.kind !== "sheet" && !b.facet).reduce((s, b) => s + (b.stats?.volume ?? 0), 0);

const openGroup = () => [
  importStage(), stateStage, meshStage, detailsStage,
  ["measure", async (e, c) => {
    c.sample = samplePart(c);
    const parts = await measureParts(e, c, c.sample);
    return { parts, slowestSeconds: Math.max(...parts.map((p) => p.seconds)) };
  }],
  ["workPart", async (e, c) => {
    // The sampled part with a hole and the most faces is the one edited.
    c.sample ??= samplePart(c);
    let best = null;
    for (const doc of c.sample) {
      const found = await editsOn(e, doc);
      const score = (found.picked.plane && found.picked.hole ? 1e6 : 0) + found.faces;
      if (!best || score > best.score) best = { doc, score, ...found };
    }
    c.work = best;
    if (c.assembly) {
      const occurrence = c.occurrences.find((o) => o.doc === best.doc);
      await e.call("assembly.setWorkPart", { doc: c.root, occurrence: occurrence.path });
    }
    return { part: partName(c, best.doc), faces: best.faces, ...best.picked, edits: best.list.length };
  }, true],
  ["edits", async (e, c) => {
    const doc = c.work.doc;
    const before = solidVolume(await e.call("doc.state", { doc }));
    const out = [];
    for (const edit of c.work.list) {
      const t0 = performance.now();
      const row = { op: edit.op };
      try {
        await e.call("feature.add", { doc, type: edit.type, params: edit.params });
        row.seconds = seconds(t0);
        const state = await e.call("doc.state", { doc });
        const feature = (state.features ?? []).at(-1);
        if (feature?.error) row.refused = feature.error.slice(0, 300);
        row.valid = (state.bodies ?? []).every((b) => b.stats?.valid !== false);
        row.dV = round(solidVolume(state) - before, 6);
        if (edit.expected) row.ratio = round(row.dV / edit.expected, 4);
        const t1 = performance.now();
        await e.call("doc.undo", { doc });
        row.undoSeconds = seconds(t1);
        row.undone = Math.abs(solidVolume(await e.call("doc.state", { doc })) - before) <= 1e-6 * Math.max(1, before);
      } catch (error) {
        row.seconds ??= seconds(t0);
        row.error = message(error);
        if (error.crash || error.tainted) {
          out.push(row);
          throw Object.assign(new Error(`${edit.op}: ${row.error}`), { crash: error.crash, tainted: error.tainted });
        }
      }
      out.push(row);
    }
    if (c.assembly) await e.call("assembly.setWorkPart", { doc: c.root, occurrence: [] });
    return { volume: round(before, 9), edits: out, failed: out.filter((r) => r.error || r.refused || r.valid === false || r.undone === false).length };
  }],
  ["move", async (e, c) => {
    if (!c.components.length) return { skipped: "no component" };
    await e.call("component.move", { doc: c.root, components: [c.components[0]], motion: { type: "delta", delta: [0, 1, 0] } });
    const delta = await e.call("assembly.state", { doc: c.root, since: c.state.assemblyRevision });
    c.state = await e.call("assembly.state", { doc: c.root });
    return { deltaBytes: Buffer.byteLength(JSON.stringify(delta)) };
  }],
  ["constrain", async (e, c) => {
    if (!c.components.length) return { skipped: "no component" };
    await e.call("constraint.addMany", { doc: c.root, constraints: [{ type: "fix", a: { occurrence: [c.components[0]] } }] });
    const state = await e.call("assembly.state", { doc: c.root });
    return { solved: state.solved ?? null, constraints: (state.constraints ?? []).length };
  }],
];

let saved = null;
const saveGroup = () => [
  importStage(), stateStage, meshStage,
  ["autosave", async (e, c) => {
    await e.call("session.save", { history: true });
    await e.call("doc.save", { doc: c.root, pooled: true });
  }],
  ["save", async (e, c) => {
    saved = (await e.call("doc.save", { doc: c.root, file: true })).content;
    return { savedBytes: Buffer.byteLength(saved) };
  }, true],
];

const reopenGroup = (load) => [
  ["open", async (e, c) => {
    const r = await e.call("doc.load", { content: saved, file: true, load });
    c.root = r.doc;
    c.documents = r.documents ?? [r.doc];
    c.assembly = c.documents.length > 1;
    return { documents: c.documents.length, lightweight: (r.lightweight ?? []).length };
  }, true],
  stateStage, meshStage,
];

async function drawingOf(e, c, doc, label) {
  const t0 = performance.now();
  const made = await e.call("drawing.create", { part: doc, partName: label, sheet: SHEET });
  const base = (await e.call("drawingView.add", { doc: made.doc, sheet: made.sheet, orientation: "front", origin: [300, 300], scale: 1 })).id;
  const baseSeconds = seconds(t0);
  const t1 = performance.now();
  const projected = (await e.call("drawingView.add", { doc: made.doc, type: "projected", parent: base, side: "right", distance: 400 })).id;
  const projectedSeconds = seconds(t1);
  let curves = 0;
  for (const id of [base, projected]) {
    const laid = await e.call("drawingView.curves", { doc: made.doc, id });
    curves += Object.values(laid.curves ?? {}).reduce((s, l) => s + l.length, 0);
  }
  const t2 = performance.now();
  const pdf = await e.file(OP.drawing, u32s(made.doc, 0, 1));
  return { baseSeconds, projectedSeconds, curves, pdfSeconds: seconds(t2), pdfBytes: pdf.length, pdfOk: pdf.subarray(0, 5).toString() === "%PDF-" };
}

const drawingGroup = () => [
  importStage(), stateStage,
  ["drawingPart", async (e, c) => drawingOf(e, c, samplePart(c)[0], "part")],
  ["drawingTop", async (e, c) => (c.assembly ? drawingOf(e, c, c.root, "top") : { skipped: "a part" })],
];

let exported = null;
let original = null;
const exportGroup = () => [
  importStage(), stateStage,
  ["measure", async (e, c) => {
    const parts = await measureParts(e, c, samplePart(c));
    original = { documents: c.documents.length, occurrences: c.occurrences.length, parts };
    return { parts };
  }],
  ["export", async (e, c) => {
    exported = (await e.file(OP.step, u32s(c.root, 0))).toString("utf8");
    return { exportBytes: Buffer.byteLength(exported) };
  }, true],
];

const reimportGroup = () => [
  importStage(exported), stateStage,
  ["compare", async (e, c) => {
    // The part names of an import are keys of its own: the parts are matched by their place in the sample.
    const again = await measureParts(e, c, samplePart(c));
    const volumes = original.parts.map((p, k) => {
      const q = again[k];
      return { before: p.volume, after: q?.volume ?? null, bodies: [p.bodies, q?.bodies], relative: q && p.volume ? round(Math.abs(q.volume - p.volume) / p.volume, 3) : null };
    });
    const worst = Math.max(0, ...volumes.map((v) => v.relative ?? 1));
    return {
      documents: [original.documents, c.documents.length], occurrences: [original.occurrences, c.occurrences.length], volumes, worstRelative: worst,
      same: original.documents === c.documents.length && original.occurrences === c.occurrences.length && worst < 1e-4,
    };
  }],
];

// --- Main -------------------------------------------------------------------------------------

function summarize(outDir) {
  const last = new Map();
  for (const r of readFileSync(`${outDir}/results.jsonl`, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l))) {
    last.set(r.id, { ...(last.get(r.id) ?? {}), ...r.stages });
  }
  const md = ["# End-to-end campaign", "", "| file | stage | status | s | peak MiB | facts |", "|---|---|---|---|---|---|"];
  for (const [id, stages] of last) {
    for (const [k, s] of Object.entries(stages)) {
      const { status, seconds: t, peakMiB, inner, ...facts } = s;
      md.push(`| ${id} | ${k} | ${status} | ${t} | ${peakMiB} | ${JSON.stringify(facts).replace(/\|/g, "/").slice(0, 600)} |`);
    }
  }
  writeFileSync(`${outDir}/results.md`, md.join("\n") + "\n");
}

async function main() {
  if (args.summary) return summarize(args.summary);
  mkdirSync(args.out, { recursive: true });
  const jsonl = `${args.out}/results.jsonl`;
  if (!existsSync(jsonl)) writeFileSync(jsonl, "");
  for (const group of GROUPS) {
    const record = { id: args.label, group, stages: {} };
    if (group === "open") await inEngine(record, "open", openGroup());
    if (group === "save") {
      await inEngine(record, "save", saveGroup());
      if (saved) for (const load of ["exact", "lightweight"]) await inEngine(record, `reopen-${load}`, reopenGroup(load));
      saved = null;
    }
    if (group === "drawing") await inEngine(record, "drawing", drawingGroup());
    if (group === "export") {
      await inEngine(record, "export", exportGroup());
      if (exported) await inEngine(record, "reimport", reimportGroup());
      exported = null;
    }
    appendFileSync(jsonl, JSON.stringify(record) + "\n");
  }
  summarize(args.out);
}

await main();
