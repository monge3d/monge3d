// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later

// The round-trip campaign: every file of the corpus imported as the interface opens it, then written in
// each format the product writes and read back through the calls the interface makes, compared with the
// first import; then written again from what was read back, to see the second generation agree with the
// first. Usage:
//   node roundtrip.mjs --engine <monge3d-engine> --mesher <monge3d-mesher> --out <dir> [--only <regex>]
//                      [--corpus <dir>] [--local <dir>] [--formats <regex>] [--op-timeout <s>]
//                      [--file-budget <s>] [--parts <n>]
//   --parts: how many parts of an imported assembly also go through STEP each on their own.
//   node roundtrip.mjs --summary <dir>[,<dir>...]   rewrites results.md and results.json from results.jsonl
// Never a verdict: it lists what differs, grouped by kind of difference.
import { appendFileSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { compareParts, corpusFiles, Engine, fmt, parseArgs, partSnapshot, scrubbed, STL_CHORD, sum, withLimit } from "./lib.mjs";

const args = parseArgs(process.argv.slice(2));
const OP_LIMIT = Number(args["op-timeout"] ?? 300);
const FILE_BUDGET = Number(args["file-budget"] ?? 2400);
const PARTS = Number(args.parts ?? 3);
// The defaults of the Export STL dialog.
const STL_ANGLE = (30 * Math.PI) / 180;
const FORMATS = ["native", "session", "step-ap214", "step-ap242", "step-ap242-pmi", "stl-binary", "stl-ascii", "iges", "3mf"];
const STEP_FLAGS = { "step-ap214": 0, "step-ap242": 1, "step-ap242-pmi": 3 };
const OP = { step: 5, stl: 7, iges: 8, threeMf: 13 };

const u32s = (...values) => {
  const b = Buffer.alloc(4 * values.length);
  values.forEach((v, i) => b.writeUInt32LE(v, 4 * i));
  return b;
};

/** What `exportStl` of the interface sends: millimetres, every body, or the occurrences given in the axes of the assembly. */
function stlRequest(doc, binary, placed) {
  const head = Buffer.alloc(32);
  head.writeUInt32LE(doc, 0);
  head.writeDoubleLE(STL_CHORD, 4);
  head.writeUInt32LE(binary ? 1 : 0, 12);
  head.writeDoubleLE(1, 16);
  head.writeUInt32LE(0, 24);
  head.writeUInt32LE(placed.length, 28);
  const pieces = [head];
  for (const p of placed) {
    const e = Buffer.alloc(136);
    e.writeUInt32LE(p.doc, 0);
    p.matrix.forEach((v, i) => e.writeDoubleLE(v, 4 + 8 * i));
    e.writeUInt32LE(0xffffffff, 132);
    pieces.push(e);
  }
  const tail = Buffer.alloc(8);
  tail.writeDoubleLE(STL_ANGLE, 0);
  pieces.push(tail);
  return Buffer.concat(pieces);
}

/** What `export3mf` of the interface sends: the STL request without its output type. */
function threeMfRequest(doc, placed) {
  const stl = stlRequest(doc, true, placed);
  return Buffer.concat([stl.subarray(0, 12), stl.subarray(16)]);
}

/** The objects of a 3MF package of stored entries: their volume, triangle count and whether each edge is met once each way. */
function threeMfObjects(zip) {
  let model = null;
  for (let at = 0; at + 30 <= zip.length && zip.readUInt32LE(at) === 0x04034b50; ) {
    const size = zip.readUInt32LE(at + 18);
    const nameLength = zip.readUInt16LE(at + 26);
    const data = at + 30 + nameLength + zip.readUInt16LE(at + 28);
    if (zip.toString("utf8", at + 30, at + 30 + nameLength) === "3D/3dmodel.model") model = zip.toString("utf8", data, data + size);
    at = data + size;
  }
  if (model === null) return null;
  return model.split("<object ").slice(1).map((text) => {
    const v = [...text.matchAll(/<vertex x="([^"]+)" y="([^"]+)" z="([^"]+)"/g)].map((m) => [+m[1], +m[2], +m[3]]);
    const t = [...text.matchAll(/<triangle v1="(\d+)" v2="(\d+)" v3="(\d+)"/g)].map((m) => [+m[1], +m[2], +m[3]]);
    let volume = 0;
    const edges = new Map();
    for (const [i, j, k] of t) {
      const [a, b, c] = [v[i], v[j], v[k]];
      volume += (a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0])) / 6;
      for (const [p, q] of [[i, j], [j, k], [k, i]]) edges.set(`${p} ${q}`, (edges.get(`${p} ${q}`) ?? 0) + 1);
    }
    const closed = [...edges].every(([key, n]) => n === 1 && edges.get(key.split(" ").reverse().join(" ")) === 1);
    return { volume, triangles: t.length, closed };
  });
}

// --- Snapshots -------------------------------------------------------------------------------


function treeOf(nodes, prefix = [], out = []) {
  for (const n of nodes ?? []) {
    const at = [...prefix, n.name];
    out.push(`${at.join("/")}|${n.partName}|${(n.matrix ?? []).map((x) => Number(x.toFixed(6))).join(",")}`);
    treeOf(n.children, at, out);
  }
  return out;
}

/** A part, or an assembly with every part under it by name. */
async function modelSnapshot(engine, doc) {
  const head = await engine.call("doc.state", { doc });
  if (!head.assembly) return { kind: "part", doc, part: await partSnapshot(engine, doc) };
  const a = await engine.call("assembly.state", { doc });
  const partDocs = new Map();
  for (const p of a.parts ?? []) if (p.doc && p.doc !== doc) partDocs.set(p.doc, p.name);
  const parts = {};
  const byDoc = {};
  for (const [d, name] of partDocs) parts[name] = byDoc[d] = await partSnapshot(engine, d);
  const occurrences = (a.occurrences ?? []).filter((o) => o.path.length > 0 && o.doc && o.visible !== false && o.faceCount > 0).map((o) => ({ doc: o.doc, matrix: o.matrix }));
  return { kind: "assembly", doc, root: await partSnapshot(engine, doc), tree: treeOf(a.components), counts: a.counts, partDocs: [...partDocs], parts, byDoc, occurrences };
}

// --- Comparison ------------------------------------------------------------------------------


function compareModels(a, b, out, prefix = "", options = {}) {
  if (a.kind !== b.kind) return out.push({ check: `${prefix}read back as ${b.kind}`, detail: `was ${a.kind}` });
  if (a.kind === "part") return compareParts(a.part, b.part, "exact", out, prefix, "", options);
  compareParts(a.root, b.root, "exact", out, prefix, "root: ", options);
  const [t, u] = [a.tree, b.tree];
  const missing = t.filter((x) => !u.includes(x));
  if (missing.length || t.length !== u.length) out.push({ check: `${prefix}assembly structure`, detail: `${t.length} -> ${u.length} components, first lost ${missing[0] ?? ""}` });
  for (const [name, part] of Object.entries(a.parts)) {
    if (!b.parts[name]) out.push({ check: `${prefix}part lost`, detail: name });
    else compareParts(part, b.parts[name], "exact", out, prefix, `${name}: `, options);
  }
}

/** An assembly read back from STEP: its tree by names, its placements within the file's reals, each part's measures as `step`. */
function compareStepAssemblies(a, b, out, options = {}) {
  const shape = (rows) => rows.map((x) => x.split("|").slice(0, 2).join("|"));
  const [t, u] = [shape(a.tree), shape(b.tree)];
  const missing = t.filter((x) => !u.includes(x));
  if (missing.length || t.length !== u.length) out.push({ check: "assembly structure", detail: `${t.length} -> ${u.length} components, first lost ${missing[0] ?? ""}` });
  else {
    const numbers = (row) => row.split("|")[2].split(",").map(Number);
    const moved = a.tree.findIndex((row, k) => numbers(row).some((x, i) => Math.abs(x - numbers(b.tree[k])[i]) > 1e-6 * Math.max(1, Math.abs(x))));
    if (moved >= 0) out.push({ check: "assembly placements", detail: `${t[moved]}: ${a.tree[moved].split("|")[2]} -> ${b.tree[moved].split("|")[2]}` });
  }
  for (const [name, part] of Object.entries(a.parts)) {
    if (!b.parts[name]) out.push({ check: "part lost", detail: name });
    else compareParts(part, b.parts[name], "step", out, "", `${name}: `, options);
  }
}

/** The first place two JSON values differ, as a path. */
function firstDiff(a, b, at = "") {
  if (typeof a !== typeof b || Array.isArray(a) !== Array.isArray(b) || a === null || b === null || typeof a !== "object") return a === b ? null : at || "/";
  const keys = [...new Set([...Object.keys(a), ...Object.keys(b)])];
  for (const k of keys) {
    const d = firstDiff(a[k], b[k], `${at}/${k}`);
    if (d) return d;
  }
  return null;
}

function textDiff(a, b) {
  try {
    return firstDiff(JSON.parse(a), JSON.parse(b));
  } catch {
    const [p, q] = [a.split("\n"), b.split("\n")];
    const i = p.findIndex((line, k) => line !== q[k]);
    if (i < 0) return p.length === q.length ? null : `line ${Math.min(p.length, q.length) + 1}: one file is longer`;
    return `line ${i + 1}: ${p[i].slice(0, 70)} -> ${(q[i] ?? "").slice(0, 70)}`;
  }
}

// The header names the time it was written; reals are compared to 9 digits, a writer's last digit and the
// sign of a zero drifting from one reading to the next.
const real = (x) => (Math.abs(Number(x)) < 1e-9 ? "0" : Number(Number(x).toPrecision(9)).toString());
const stepBody = (bytes) =>
  bytes
    .toString("utf8")
    .replace(/FILE_NAME\s*\([\s\S]*?\);/, "")
    .replace(/-?\d+\.\d*(E[-+]?\d+)?/gi, real);

/** What two STEP files of one part differ by, the least first. */
function stepDrift(a, b) {
  const unnamed = (x) => stepBody(x).replace(/PRODUCT\('[^']*','[^']*'/g, "PRODUCT(");
  if (unnamed(a) === unnamed(b)) return "product name only";
  const coarse = (x) => unnamed(x).replace(/-?\d+(\.\d*)?(E[-+]?\d+)?/gi, (n) => (n.includes(".") ? (Math.abs(Number(n)) < 1e-6 ? "0" : Number(n).toPrecision(6)) : n));
  if (coarse(a) === coarse(b)) return "reals beyond 6 digits";
  const entities = (x) => (x.toString("utf8").match(/^#\d+\s*=/gm) ?? []).length;
  return entities(a) === entities(b) ? "values" : "entity count";
}

// --- One file --------------------------------------------------------------------------------

async function replayAll(engine, snap) {
  const docs = snap.kind === "part" ? [snap.doc] : [snap.doc, ...snap.partDocs.map(([d]) => d)];
  for (const doc of docs) {
    const first = (await engine.call("doc.state", { doc })).features?.[0];
    if (!first) continue;
    await engine.call("feature.suppress", { doc, id: first.id, suppressed: true });
    await engine.call("feature.suppress", { doc, id: first.id, suppressed: false });
  }
}

// Every engine a file started, killed when the file runs out of time whatever it was doing.
const live = new Set();

async function runFile(file, bin) {
  const row = { formats: {} };
  const content = readFileSync(file).toString("utf8");
  const started = performance.now();
  let A = null;
  let ref = null;
  const spawned = [];
  const engine = () => {
    const e = new Engine(bin.engine, bin.mesher);
    spawned.push(e);
    live.add(e);
    return e;
  };
  const op = async (rec, phase, body) => {
    rec.phase = phase;
    const t = performance.now();
    const value = await withLimit(body(), OP_LIMIT);
    rec.seconds[phase] = Number(((rec.seconds[phase] ?? 0) + (performance.now() - t) / 1000).toFixed(2));
    return value;
  };
  // A first import in an engine of its own, made again after an engine that crashed or ran out of time.
  const ensure = async (rec) => {
    if (A && !A.exit) return;
    A?.kill();
    A = engine();
    await A.call("hello", {});
    const { doc } = await A.call("doc.create", {});
    const imported = await op(rec, "first import", () => A.call("doc.importStep", { doc, content, name: path.basename(file) }));
    if (imported.error) throw Object.assign(new Error("refused"), { refusal: String(imported.error) });
    ref = await op(rec, "first measure", () => modelSnapshot(A, imported.assembly ? imported.doc : doc));
    if (ref.kind === "part" && ref.part.bodies.length === 0) throw Object.assign(new Error("refused"), { refusal: ref.part.features.map((f) => f.error).find(Boolean) ?? "no body, and no message" });
  };

  const fail = (rec, check, detail = "") => rec.failures.push({ check, detail });
  const runners = {
    native: async (rec) => {
      const saved = await op(rec, "export", () => A.call("doc.save", { doc: ref.doc, file: true }));
      rec.bytes = Buffer.byteLength(saved.content);
      const B = engine();
      const opened = await op(rec, "import", () => B.call("doc.load", { content: saved.content, file: true }));
      const got = await op(rec, "measure", () => modelSnapshot(B, opened.doc));
      compareModels(ref, got, rec.failures);
      const again = await op(rec, "export 2", () => B.call("doc.save", { doc: opened.doc, file: true }));
      const d = textDiff(saved.content, again.content);
      if (d) fail(rec, "gen2 file differs", d);
      await op(rec, "replay", () => replayAll(B, got));
      compareModels(ref, await op(rec, "measure", () => modelSnapshot(B, opened.doc)), rec.failures, "after replay: ", { features: false });
      B.kill();
    },
    session: async (rec) => {
      const saved = await op(rec, "export", () => A.call("session.save", { history: true }));
      rec.bytes = Buffer.byteLength(JSON.stringify(saved));
      const B = engine();
      await op(rec, "import", () => B.call("session.restore", saved));
      const got = await op(rec, "measure", () => modelSnapshot(B, ref.doc));
      compareModels(ref, got, rec.failures);
      const again = await op(rec, "export 2", () => B.call("session.save", { history: true }));
      const contentOf = (s) => Object.fromEntries(s.documents.map((x) => [x.doc, x.content]));
      const d = firstDiff(contentOf(saved), contentOf(again));
      if (d) fail(rec, "gen2 session differs", d);
      await op(rec, "replay", () => replayAll(B, got));
      compareModels(ref, await op(rec, "measure", () => modelSnapshot(B, ref.doc)), rec.failures, "after replay: ", { features: false });
      B.kill();
    },
    step: async (rec, flags) => {
      rec.bytes = 0;
      const pmi = (flags & 2) !== 0;
      let targets = [{ doc: ref.doc, snap: ref.part, where: "" }];
      if (ref.kind === "assembly") {
        let bytes = null;
        try {
          bytes = await op(rec, "export", () => A.file(OP.step, u32s(ref.doc, flags)));
        } catch (error) {
          if (error.refusal === undefined) throw error;
          fail(rec, `assembly not written: ${scrubbed(error.refusal)}`);
        }
        if (bytes) {
          rec.bytes += bytes.length;
          const { doc } = await A.call("doc.create", {});
          const imported = await op(rec, "import", () => A.call("doc.importStep", { doc, content: bytes.toString("utf8"), name: path.basename(file) }));
          if (imported.error) fail(rec, `assembly read back refused: ${scrubbed(String(imported.error))}`);
          else if (!imported.assembly) fail(rec, "the assembly read back as a part");
          else {
            compareStepAssemblies(ref, await op(rec, "measure", () => modelSnapshot(A, imported.doc)), rec.failures, { pmi });
            const bytes2 = await op(rec, "export 2", () => A.file(OP.step, u32s(imported.doc, flags)));
            if (stepBody(bytes) !== stepBody(bytes2)) fail(rec, `gen2 assembly file differs: ${stepDrift(bytes, bytes2)}`, textDiff(stepBody(bytes), stepBody(bytes2)));
          }
          for (const d of imported.documents ?? [doc]) await A.call("doc.close", { doc: d }).catch(() => {});
        }
        targets = ref.partDocs.filter(([d]) => ref.byDoc[d].bodies.length > 0).slice(0, PARTS).map(([d, name]) => ({ doc: d, snap: ref.byDoc[d], where: `${name}: ` }));
      }
      const readBack = async (bytes, phase) => {
        const { doc } = await A.call("doc.create", {});
        const imported = await op(rec, phase, () => A.call("doc.importStep", { doc, content: bytes.toString("utf8"), name: path.basename(file) }));
        if (imported.assembly) return { doc: imported.doc, assembly: true };
        return { doc, snap: await op(rec, "measure", () => partSnapshot(A, doc)) };
      };
      for (const t of targets) {
        const bytes = await op(rec, "export", () => A.file(OP.step, u32s(t.doc, flags)));
        rec.bytes += bytes.length;
        const one = await readBack(bytes, "import");
        if (one.assembly) {
          fail(rec, "a part read back as an assembly", t.where);
          continue;
        }
        compareParts(t.snap, one.snap, "step", rec.failures, "", t.where, { pmi });
        const bytes2 = await op(rec, "export 2", () => A.file(OP.step, u32s(one.doc, flags)));
        if (stepBody(bytes) !== stepBody(bytes2)) {
          fail(rec, `gen2 file differs: ${stepDrift(bytes, bytes2)}`, t.where + textDiff(stepBody(bytes), stepBody(bytes2)));
          const two = await readBack(bytes2, "import 2");
          if (two.assembly) fail(rec, "gen2 read back as an assembly", t.where);
          else {
            compareParts(one.snap, two.snap, "exact", rec.failures, "gen2 ", t.where, { features: false });
            // A drift the reader's healing makes once settles: the third text is the second.
            const bytes3 = await op(rec, "export 3", () => A.file(OP.step, u32s(two.doc, flags)));
            if (stepBody(bytes2) !== stepBody(bytes3)) fail(rec, `gen3 file differs: ${stepDrift(bytes2, bytes3)}`, t.where + textDiff(stepBody(bytes2), stepBody(bytes3)));
          }
          await A.call("doc.close", { doc: two.doc }).catch(() => {});
        }
        await A.call("doc.close", { doc: one.doc }).catch(() => {});
      }
    },
    stl: async (rec, binary) => {
      const placed = ref.kind === "assembly" ? ref.occurrences : [];
      const source = ref.kind === "part" ? ref.part : placedSnapshot(ref);
      const bytes = await op(rec, "export", () => A.file(OP.stl, stlRequest(ref.doc, binary, placed)));
      rec.bytes = bytes.length;
      const readBack = async (b, phase) => {
        const { doc } = await A.call("doc.create", {});
        const added = await op(rec, phase, () => A.call("feature.add", { doc, type: "importedBody", params: { format: "stl", content: b.toString("base64"), units: "mm", convert: false, bodies: "each" } }));
        const snap = await op(rec, "measure", () => partSnapshot(A, doc, true));
        const error = added.error ?? snap.features.map((f) => f.error).find(Boolean);
        return { doc, snap, error };
      };
      const one = await readBack(bytes, "import");
      rec.triangles = sum(one.snap.bodies, "triangles");
      rec.bodies = one.snap.bodies.length;
      if (one.error && one.snap.bodies.length === 0) fail(rec, `read back refused: ${scrubbed(one.error)}`);
      else compareParts(source, one.snap, "stl", rec.failures);
      if (one.snap.bodies.length > 0) {
        const bytes2 = await op(rec, "export 2", () => A.file(OP.stl, stlRequest(one.doc, binary, [])));
        // Normals are worked out again from the corners read, so only the corners are compared.
        const facets = (b) => {
          if (!binary) return b.toString("utf8").split("\n").filter((l) => /^\s*vertex\b/.test(l)).join("\n");
          const corners = [];
          for (let at = 84; at + 50 <= b.length; at += 50) corners.push(b.subarray(at + 12, at + 48).toString("hex"));
          return corners.join("\n");
        };
        if (facets(bytes) !== facets(bytes2)) {
          fail(rec, "gen2 file differs", binary ? `${(bytes.length - 84) / 50} -> ${(bytes2.length - 84) / 50} triangles` : textDiff(facets(bytes), facets(bytes2)));
          const two = await readBack(bytes2, "import 2");
          compareParts(one.snap, two.snap, "exact", rec.failures, "gen2 ", "", { features: false });
          await A.call("doc.close", { doc: two.doc }).catch(() => {});
        }
      }
      await A.call("doc.close", { doc: one.doc }).catch(() => {});
    },
    iges: async (rec) => {
      const targets = ref.kind === "part" ? [{ doc: ref.doc, snap: ref.part, where: "" }] : ref.partDocs.filter(([d]) => ref.byDoc[d].bodies.length > 0).slice(0, PARTS).map(([d, name]) => ({ doc: d, snap: ref.byDoc[d], where: `${name}: ` }));
      rec.bytes = 0;
      // IGES is written in millimetres without colours: those are noted, not failed.
      rec.notes = [];
      const readBack = async (bytes, phase) => {
        const { doc } = await A.call("doc.create", {});
        const imported = await op(rec, phase, () => A.call("doc.importStep", { doc, content: bytes.toString("latin1"), name: path.basename(file), format: "iges" }));
        return { doc, error: imported.error, snap: imported.error ? null : await op(rec, "measure", () => partSnapshot(A, doc)) };
      };
      for (const t of targets) {
        const bytes = await op(rec, "export", () => A.file(OP.iges, u32s(t.doc)));
        rec.bytes += bytes.length;
        const lines = bytes.toString("latin1").split(/\r?\n/).filter(Boolean);
        if (lines.length < 4 || lines[0][72] !== "S" || !lines.some((l) => l[72] === "T")) fail(rec, "not an IGES file", t.where);
        const one = await readBack(bytes, "import");
        if (one.error) fail(rec, `read back refused: ${scrubbed(String(one.error))}`, t.where);
        else {
          const found = [];
          compareParts(t.snap, one.snap, "step", found, "", t.where);
          for (const f of found) (f.check === "colours" || f.check === "units" || f.check.endsWith("names") ? rec.notes : rec.failures).push(f);
          const bytes2 = await op(rec, "export 2", () => A.file(OP.iges, u32s(one.doc)));
          const two = await readBack(bytes2, "import 2");
          if (two.error) fail(rec, `gen2 read back refused: ${scrubbed(String(two.error))}`, t.where);
          else compareParts(one.snap, two.snap, "step", rec.failures, "gen2 ", t.where, { features: false });
          if (!two.error) await A.call("doc.close", { doc: two.doc }).catch(() => {});
        }
        await A.call("doc.close", { doc: one.doc }).catch(() => {});
      }
    },
    "3mf": async (rec) => {
      const placed = ref.kind === "assembly" ? ref.occurrences : [];
      const source = ref.kind === "part" ? ref.part : placedSnapshot(ref);
      const bytes = await op(rec, "export", () => A.file(OP.threeMf, threeMfRequest(ref.doc, placed)));
      rec.bytes = bytes.length;
      const objects = threeMfObjects(bytes);
      if (!objects) return fail(rec, "no 3D/3dmodel.model in the package");
      rec.triangles = objects.reduce((n, o) => n + o.triangles, 0);
      const solids = source.bodies.filter((b) => b.volume > 0);
      if (objects.length !== source.bodies.length) fail(rec, "object count", `${source.bodies.length} bodies -> ${objects.length} objects`);
      const open = objects.filter((o, i) => !o.closed && (source.bodies[i]?.volume ?? 0) > 0).length;
      if (open > 0) fail(rec, "open mesh from a solid", `${open} of ${objects.length} objects`);
      const [V, A2, V3] = [sum(solids, "volume"), sum(solids, "area"), objects.filter((o, i) => (source.bodies[i]?.volume ?? 0) > 0).reduce((n, o) => n + o.volume, 0)];
      if (Math.abs(V3 - V) > 1.5 * A2 * STL_CHORD + 1e-9 * Math.abs(V)) fail(rec, "volume beyond the chordal tolerance", `${fmt(V)} -> ${fmt(V3)} (allowed ${fmt(1.5 * A2 * STL_CHORD)})`);
      const again = await op(rec, "export 2", () => A.file(OP.threeMf, threeMfRequest(ref.doc, placed)));
      if (!again.equals(bytes)) fail(rec, "a second export differs");
    },
  };

  try {
    for (const name of FORMATS.filter((f) => !args.formats || new RegExp(args.formats).test(f))) {
      const rec = { status: "ok", failures: [], seconds: {} };
      row.formats[name] = rec;
      if ((performance.now() - started) / 1000 > FILE_BUDGET) {
        rec.status = "skipped";
        rec.message = "file budget";
        continue;
      }
      try {
        await ensure(rec);
        if (!row.first) row.first = ref.kind === "part" ? { kind: "part", bodies: ref.part.bodies.length, faces: sum(ref.part.bodies, "faces"), pmi: ref.part.pmi, units: ref.part.units } : { kind: "assembly", parts: ref.partDocs.length, components: ref.tree.length, occurrences: ref.occurrences.length };
        if (name in STEP_FLAGS) await runners.step(rec, STEP_FLAGS[name]);
        else if (name.startsWith("stl")) await runners.stl(rec, name === "stl-binary");
        else await runners[name](rec);
      } catch (error) {
        rec.status = error.timeout ? "timeout" : error.crash ? "crash" : "error";
        rec.message = error.crash ? (error.crash.signal ? `engine killed by ${error.crash.signal}` : `engine exited with ${error.crash.code}`) : error.refusal ?? error.message;
        if (error.timeout || error.crash) {
          for (const e of spawned) e.kill();
          A = null;
        }
        if (!ref) {
          row.first = { status: rec.status, phase: rec.phase, message: rec.message };
          break;
        }
      }
      if (rec.status === "ok") delete rec.phase;
      for (const e of spawned.splice(0)) if (e !== A) e.kill();
      if (A) spawned.push(A);
    }
  } finally {
    for (const e of spawned) e.kill();
    A?.kill();
  }
  return row;
}

/** The occurrences of an assembly as one part: what an STL of the assembly in its own axes holds. */
function placedSnapshot(ref) {
  const bodies = [];
  let box = null;
  for (const o of ref.occurrences) {
    const part = ref.byDoc[o.doc];
    if (!part) continue;
    bodies.push(...part.bodies);
    if (!part.box) continue;
    const m = o.matrix;
    for (let c = 0; c < 8; c++) {
      const p = [0, 1, 2].map((k) => part.box[(c >> k) & 1][k]);
      const q = [0, 1, 2].map((k) => m[k] * p[0] + m[4 + k] * p[1] + m[8 + k] * p[2] + m[12 + k]);
      box = box ? [box[0].map((x, k) => Math.min(x, q[k])), box[1].map((x, k) => Math.max(x, q[k]))] : [q, [...q]];
    }
  }
  // The box of a turned part's box is larger than the box of the part turned: not compared.
  const turned = ref.occurrences.some((o) => [1, 2, 4, 6, 8, 9].some((i) => Math.abs(o.matrix[i]) > 1e-9));
  return { bodies, box: turned ? null : box, names: { faces: [], edges: [], vertices: [] }, looks: [], pmi: 0 };
}

// --- Report ----------------------------------------------------------------------------------

function classesOf(r) {
  const out = new Map();
  const add = (key, detail) => out.has(key) || out.set(key, detail);
  if (r.first?.status) add(`first import ${r.first.status}: ${scrubbed(r.first.message ?? "")}`, r.first.message);
  for (const [name, rec] of Object.entries(r.formats ?? {})) {
    if (rec.status !== "ok" && rec.status !== "skipped" && !r.first?.status) add(`${name}: ${rec.phase ?? ""} ${rec.status}: ${scrubbed(rec.message ?? "")}`, rec.message);
    if (rec.status === "skipped") add(`${name}: skipped, ${rec.message}`, "");
    for (const f of rec.failures ?? []) add(`${name}: ${f.check}`, f.detail);
  }
  return out;
}

function summarize(dirs) {
  const rows = dirs.flatMap((d) => readFileSync(path.join(d, "results.jsonl"), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)));
  const kinds = new Map();
  for (const r of rows) {
    for (const [key, detail] of classesOf(r)) {
      const k = kinds.get(key) ?? { kind: key, count: 0, files: [] };
      k.count++;
      if (!r.private) k.files.push(`${r.id}${detail ? ` (${String(detail).slice(0, 90)})` : ""}`);
      kinds.set(key, k);
    }
  }
  const grouped = [...kinds.values()].sort((a, b) => b.count - a.count || a.kind.localeCompare(b.kind));
  const formats = FORMATS.map((name) => {
    const recs = rows.map((r) => r.formats?.[name]).filter((x) => x && x.status !== "skipped");
    const clean = recs.filter((x) => x.status === "ok" && x.failures.length === 0).length;
    const total = (phase) => recs.reduce((s, x) => s + (x.seconds?.[phase] ?? 0), 0);
    const bytes = recs.reduce((s, x) => s + (x.bytes ?? 0), 0);
    return { name, tried: recs.length, clean, exportSeconds: Number(total("export").toFixed(1)), importSeconds: Number(total("import").toFixed(1)), MiB: Number((bytes / 2 ** 20).toFixed(1)) };
  });
  const firstFailed = rows.filter((r) => r.first?.status).length;
  const line = `${rows.length} files, ${firstFailed} not imported at first, ${rows.filter((r) => r.first && !r.first.status && classesOf(r).size === 0).length} with every format clean`;
  const md = [
    `# Round-trip campaign`,
    ``,
    `${new Date().toISOString().slice(0, 16)}. Each file imported, written in each format, read back and compared with the first import; then written again from what was read back (gen2). STL at ${STL_CHORD} mm and 30 degrees, the dialog's defaults.`,
    ``,
    `**${line}**`,
    ``,
    `## Formats`,
    ``,
    `| format | files | clean | export s (sum) | read back s (sum) | MiB written |`,
    `|---|---|---|---|---|---|`,
    ...formats.map((f) => `| ${f.name} | ${f.tried} | ${f.clean} | ${f.exportSeconds} | ${f.importSeconds} | ${f.MiB} |`),
    ``,
    `## Failure classes`,
    ``,
    `| files | class | examples |`,
    `|---|---|---|`,
    ...grouped.map((g) => `| ${g.count} | ${g.kind.replace(/\|/g, "/")} | ${g.files.slice(0, 4).join("; ").replace(/\|/g, "/")}${g.files.length > 4 ? "; ..." : ""} |`),
    ``,
    `## Files`,
    ``,
    `| file | first import | ${FORMATS.join(" | ")} |`,
    `|---|---|${FORMATS.map(() => "---").join("|")}|`,
    ...rows
      .filter((r) => !r.private)
      .map((r) => {
        const first = r.first?.status ? `${r.first.status.toUpperCase()}` : r.first?.kind === "assembly" ? `assembly ${r.first.parts} parts` : `${r.first?.bodies ?? "?"} bodies ${r.first?.faces ?? "?"} faces`;
        const cell = (rec) => (!rec ? "" : rec.status !== "ok" ? rec.status.toUpperCase() : rec.failures.length ? `${rec.failures.length} diff` : "ok");
        return `| ${r.id} | ${first} | ${FORMATS.map((n) => cell(r.formats?.[n])).join(" | ")} |`;
      }),
  ].join("\n");
  const outDir = dirs[0];
  writeFileSync(path.join(outDir, "results.md"), md + "\n");
  writeFileSync(path.join(outDir, "results.json"), JSON.stringify({ summary: line, formats, kinds: grouped }, null, 1) + "\n");
  console.log(line);
  for (const g of grouped.slice(0, 15)) console.log(`  ${g.count} x ${g.kind}`);
}

async function main() {
  if (args.summary) return summarize(args.summary.split(","));
  const outDir = args.out;
  mkdirSync(outDir, { recursive: true });
  const jsonl = path.join(outDir, "results.jsonl");
  writeFileSync(jsonl, "");
  const only = args.only ? new RegExp(args.only) : null;
  const files = corpusFiles(args.corpus, args.local ?? "/work/local-step").filter((f) => !only || only.test(f.id));
  for (const [i, f] of files.entries()) {
    const started = performance.now();
    const r = await withLimit(runFile(f.file, { engine: args.engine, mesher: args.mesher }), FILE_BUDGET + 4 * OP_LIMIT).catch((error) => ({ first: { status: "timeout", message: `file limit: ${error.message}` }, formats: {} }));
    for (const e of live) e.kill();
    live.clear();
    r.id = f.private ? `private-${i}` : f.id;
    r.private = f.private;
    r.bytes = statSync(f.file).size;
    r.seconds = Number(((performance.now() - started) / 1000).toFixed(1));
    appendFileSync(jsonl, JSON.stringify(r) + "\n");
    const n = classesOf(r).size;
    console.log(`${i + 1}/${files.length} ${r.id}: ${r.first?.status ? `first import ${r.first.status}` : n ? `${n} classes` : "clean"} ${r.seconds}s`);
  }
  summarize([outDir]);
}

await main();
