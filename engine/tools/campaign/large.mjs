// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later

// The large-assembly campaign: assemblies built by the engine at growing sizes and the public files of
// .corpus/large/public, each imported from STEP and taken through what a user does with a big assembly,
// every stage timed with the peak resident memory of the engine. Usage:
//   node large.mjs --engine <bin> --mesher <bin> --out <dir> [--corpus <dir>] [--only <regex>] [--series <regex>]
//                  [--stage-timeout <s>] [--build-timeout <s>] [--budget <s>] [--fresh] [--gen <dir>] [--until <stage>]
//   node large.mjs --summary <dir>     rewrites results.md and results.json from results.jsonl
// A file already in results.jsonl is not run again unless --fresh: a run cut by its bench limit goes on
// where it stopped. In a series, a size whose import or build failed skips the larger ones.
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { Engine as Wire, parseArgs, round, sampler, withLimit } from "./lib.mjs";

const args = parseArgs(process.argv.slice(2));
const STAGE_LIMIT = Number(args["stage-timeout"] ?? 600);
const BUILD_LIMIT = Number(args["build-timeout"] ?? 900);
const BUDGET = Number(args.budget ?? 13500);
const GEN = args.gen ?? path.join(args.corpus ?? "/work/.corpus", "large", "generated");
const STAGES = ["import", "state", "tessellate", "details", "autosave", "move", "constrain", "save", "export", "open-exact", "state-exact", "tessellate-exact", "open-lightweight", "state-lightweight", "tessellate-lightweight"];
const UNTIL = args.until ? STAGES.indexOf(args.until) : Infinity;
const OP = { step: 5, parts: 11 };
// The interface's component tolerance (decision 131) and its requests of 16 parts (decision 192).
const COMPONENT_TOLERANCE = [0.08, 0.0005, 0.5];
const PARTS_PER_REQUEST = 16;

class Engine extends Wire {
  constructor() {
    super(args.engine, args.mesher, { MONGE3D_TIMINGS: "1" });
    this.timings = [];
    this.child.stderr.on("data", (chunk) => {
      for (const line of chunk.toString("utf8").split("\n")) if (line.startsWith("[timing] ")) this.timings.push(line);
    });
  }
  // A refusal of the session comes back as `{error}` with a good status: it is a failure here.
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
    const counted = { triangles: 0, bytes: 0, meshed: 0 };
    const start = r.o;
    for (let k = 0; k < docs.length; k++) {
      let triangles = 0;
      for (let a = 0; a < 6; a++) {
        const n = r.u32();
        if (a === 4) triangles = n / 3;
        r.o += 4 * n;
      }
      counted.triangles += triangles;
      if (triangles > 0) counted.meshed++;
    }
    counted.bytes = r.o - start;
    return counted;
  }
}

const u32s = (...values) => {
  const b = Buffer.alloc(4 * values.length);
  values.forEach((v, i) => b.writeUInt32LE(v, 4 * i));
  return b;
};

// --- Generated assemblies --------------------------------------------------------------------

/** A block with a grid of through holes on its top: 6 + n faces. */
async function holedPart(e, name, dx, holes) {
  const { doc } = await e.call("doc.create", { name });
  const dy = 40;
  const dz = 10;
  await e.call("feature.add", { doc, type: "block", params: { dx, dy, dz } });
  if (holes > 0) {
    const side = Math.ceil(Math.sqrt(holes));
    const pitch = Math.min(dx, dy) / (side + 1);
    const points = [];
    for (let k = 0; k < holes; k++) points.push({ type: "point", at: [pitch * (1 + (k % side)), pitch * (1 + Math.floor(k / side)), dz] });
    await e.call("feature.add", { doc, type: "hole", params: { points, diameter: pitch * 0.5, depthLimit: "throughBody", direction: "normalToFace" } });
  }
  return doc;
}

const grid = (k, n, step) => {
  const side = Math.ceil(Math.sqrt(n));
  return { origin: [step * (k % side), step * Math.floor(k / side), 0] };
};

async function place(e, doc, entries) {
  for (let k = 0; k < entries.length; k += 5000) await e.call("component.addMany", { doc, components: entries.slice(k, k + 5000) });
}

// Each builder returns the root document and what it holds.
const SERIES = {
  // N occurrences of one part, flat.
  flat: { sizes: [100, 1000, 5000, 20000], build: async (e, n) => {
    const part = await holedPart(e, "plate", 40, 4);
    const { doc } = await e.call("doc.create", { name: `flat-${n}` });
    await place(e, doc, Array.from({ length: n }, (_, k) => ({ part, transform: grid(k, n, 50) })));
    return { doc, occurrences: n, parts: 1, depth: 1 };
  } },
  // N parts, one occurrence each.
  distinct: { sizes: [100, 500, 2000], build: async (e, n) => {
    const entries = [];
    for (let k = 0; k < n; k++) entries.push({ part: await holedPart(e, `p${k}`, 20 + (k % 97) * 0.25, 4), transform: grid(k, n, 70) });
    const { doc } = await e.call("doc.create", { name: `distinct-${n}` });
    await place(e, doc, entries);
    return { doc, occurrences: n, parts: n, depth: 1 };
  } },
  // A binary tree of subassemblies, `n` levels under the root, 2^n leaves.
  deep: { sizes: [8, 11, 14], build: async (e, n) => {
    let below = await holedPart(e, "leaf", 20, 4);
    for (let level = 1; level <= n; level++) {
      const { doc } = await e.call("doc.create", { name: `level${level}` });
      const offset = 30 * 2 ** Math.floor((level - 1) / 2);
      const along = level % 2 ? [offset, 0, 0] : [0, offset, 0];
      await place(e, doc, [{ part: below }, { part: below, transform: { origin: along } }]);
      below = doc;
    }
    return { doc: below, occurrences: 2 ** n, parts: 1, depth: n + 1 };
  } },
  // `n` subassemblies of 50 occurrences each, under one root.
  wide: { sizes: [20, 100, 300], build: async (e, n) => {
    const leaf = await holedPart(e, "leaf", 20, 4);
    const { doc } = await e.call("doc.create", { name: `wide-${n}` });
    const subs = [];
    for (let s = 0; s < n; s++) {
      const sub = (await e.call("doc.create", { name: `sub${s}` })).doc;
      await place(e, sub, Array.from({ length: 50 }, (_, k) => ({ part: leaf, transform: grid(k, 50, 25) })));
      subs.push({ part: sub, transform: grid(s, n, 200) });
    }
    await place(e, doc, subs);
    return { doc, occurrences: 50 * n, parts: n + 1, depth: 2 };
  } },
  // Ten occurrences of one part with `n` holes.
  faces: { sizes: [100, 300, 600], build: async (e, n) => {
    const part = await holedPart(e, "holed", 400, n);
    const { doc } = await e.call("doc.create", { name: `faces-${n}` });
    await place(e, doc, Array.from({ length: 10 }, (_, k) => ({ part, transform: grid(k, 10, 450) })));
    return { doc, occurrences: 10, parts: 1, depth: 1 };
  } },
  // `n` distinct parts of 150 holes each: the STEP text grows with the parts, not the occurrences.
  bigstep: { sizes: [25, 100, 250], build: async (e, n) => {
    const entries = [];
    for (let k = 0; k < n; k++) entries.push({ part: await holedPart(e, `h${k}`, 300 + k * 0.5, 150), transform: grid(k, n, 350) });
    const { doc } = await e.call("doc.create", { name: `bigstep-${n}` });
    await place(e, doc, entries);
    return { doc, occurrences: n, parts: n, depth: 1 };
  } },
};

async function generate(series, n) {
  const file = path.join(GEN, `${series}-${n}.step`);
  const meta = `${file}.json`;
  if (existsSync(file) && existsSync(meta) && !args.fresh) return { file, built: JSON.parse(readFileSync(meta, "utf8")) };
  const e = new Engine();
  const memory = sampler(e.child.pid);
  const t0 = performance.now();
  try {
    await e.call("hello", {});
    const built = await withLimit(SERIES[series].build(e, n), BUILD_LIMIT);
    built.buildSeconds = round((performance.now() - t0) / 1000, 3);
    const t1 = performance.now();
    const bytes = await withLimit(e.file(OP.step, u32s(built.doc, 0)), STAGE_LIMIT);
    built.exportSeconds = round((performance.now() - t1) / 1000, 3);
    built.buildPeakMiB = memory.take();
    mkdirSync(GEN, { recursive: true });
    writeFileSync(file, bytes);
    delete built.doc;
    writeFileSync(meta, JSON.stringify(built));
    return { file, built };
  } catch (error) {
    return { file: null, built: { buildSeconds: round((performance.now() - t0) / 1000, 3), buildPeakMiB: memory.take() }, failure: failureOf(error, e) };
  } finally {
    memory.stop();
    e.kill();
  }
}

// --- One file --------------------------------------------------------------------------------

function failureOf(error, e) {
  if (error.timeout) return { status: "timeout", message: `over ${STAGE_LIMIT} s` };
  if (error.crash || e.exit) {
    const c = error.crash ?? e.exit;
    return { status: "crash", message: `exit ${c.code ?? ""} ${c.signal ?? ""}`.trim(), stderr: e.stderr.split("\n").filter((l) => l && !l.startsWith("[timing]")).slice(-4).join(" | ") };
  }
  return { status: "error", message: String(error.refusal ?? error.message).slice(0, 300) };
}

// The three slowest inner stages of the timing lines a request left, as "name ms".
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

/** Runs the stages in order in one engine; the first that fails stops the rest of that engine. */
async function inEngine(record, list) {
  const e = new Engine();
  const memory = sampler(e.child.pid);
  try {
    await e.call("hello", {});
    memory.take();
    const context = {};
    for (const [name, run] of list.filter(([name]) => STAGES.indexOf(name) <= UNTIL)) {
      e.timings = [];
      const t0 = performance.now();
      try {
        const facts = (await withLimit(run(e, context), STAGE_LIMIT)) ?? {};
        record.stages[name] = { status: "ok", seconds: round((performance.now() - t0) / 1000, 3), peakMiB: memory.take(), ...facts, inner: innerStages(e.timings) };
      } catch (error) {
        record.stages[name] = { ...failureOf(error, e), seconds: round((performance.now() - t0) / 1000, 3), peakMiB: memory.take() };
        return false;
      }
    }
    return true;
  } finally {
    memory.stop();
    e.kill();
  }
}

// A request refused is counted and the next sent, as the page draws the parts it was given: one part that
// cannot be meshed must not hide the time of the others.
async function meshAll(e, documents, counted) {
  let refusedRequests = 0;
  let refusal;
  for (let k = 0; k < documents.length; k += PARTS_PER_REQUEST) {
    try {
      const one = await e.parts(documents.slice(k, k + PARTS_PER_REQUEST));
      for (const key of Object.keys(counted)) counted[key] += one[key];
    } catch (error) {
      if (error.crash) throw error;
      refusedRequests++;
      refusal ??= String(error.refusal ?? error.message).slice(0, 200);
    }
  }
  return refusedRequests ? { refusedRequests, refusal } : {};
}

// The documents the occurrences show, as the interface meshes them, else those the open returned.
const partsOf = (state, documents) => {
  const shown = [...new Set((state.occurrences ?? []).map((o) => o.doc).filter((d) => d !== undefined))];
  return shown.length > 0 ? shown : documents;
};

const sizeOfState = (state) => Buffer.byteLength(JSON.stringify(state));

async function runFile(file, record) {
  const content = readFileSync(file, "utf8");
  record.stepBytes = Buffer.byteLength(content);
  let saved = null;
  const imported = await inEngine(record, [
    ["import", async (e, c) => {
      const { doc } = await e.call("doc.create", {});
      const r = await e.call("doc.importStep", { doc, content, name: path.basename(file) });
      c.root = r.doc ?? doc;
      c.documents = r.documents ?? [c.root];
      return { documents: c.documents.length };
    }],
    ["state", async (e, c) => {
      const state = await e.call("assembly.state", { doc: c.root });
      c.state = state;
      c.components = (state.components ?? []).map((x) => x.id);
      c.documents = partsOf(state, c.documents);
      return { stateBytes: sizeOfState(state), occurrences: (state.occurrences ?? []).length, components: c.components.length };
    }],
    ["tessellate", async (e, c) => {
      const counted = { triangles: 0, bytes: 0, meshed: 0 };
      const refused = await meshAll(e, c.documents, counted);
      // One batch per part and kind (decision 305): the meshed parts count the draw calls of the components.
      return { triangles: counted.triangles, meshBytes: counted.bytes, batches: counted.meshed, ...refused };
    }],
    // What the page reads of each part once its meshes are drawn (`loadAssembly`), one part after another.
    ["details", async (e, c) => {
      let bytes = 0;
      let slowest = 0;
      for (const doc of c.documents) {
        const t0 = performance.now();
        const [wire, state, names] = await Promise.all([e.call("doc.wireframe", { doc }), e.call("doc.state", { doc, measured: false }), e.call("doc.names", { doc })]);
        slowest = Math.max(slowest, performance.now() - t0);
        bytes += sizeOfState(wire) + sizeOfState(state) + sizeOfState(names);
      }
      return { detailBytes: bytes, slowestPartMs: Math.round(slowest) };
    }],
    // The automatic save the page makes once an opening is drawn.
    ["autosave", async (e, c) => {
      const t0 = performance.now();
      const session = await e.call("session.save", { history: true });
      const sessionSeconds = round((performance.now() - t0) / 1000, 3);
      const pooled = await e.call("doc.save", { doc: c.root, pooled: true });
      return { sessionSeconds, sessionChars: JSON.stringify(session).length, pooledChars: pooled.content.length };
    }],
    ["move", async (e, c) => {
      if (c.components.length === 0) return { skipped: "no component" };
      await e.call("component.move", { doc: c.root, components: [c.components[0]], motion: { type: "delta", delta: [0, 5, 0] } });
      const delta = await e.call("assembly.state", { doc: c.root, since: c.state.assemblyRevision });
      return { deltaBytes: sizeOfState(delta) };
    }],
    ["constrain", async (e, c) => {
      const picked = c.components.slice(0, 200);
      if (picked.length === 0) return { skipped: "no component" };
      await e.call("constraint.addMany", { doc: c.root, constraints: picked.map((id) => ({ type: "fix", a: { occurrence: [id] } })) });
      const state = await e.call("assembly.state", { doc: c.root });
      return { constraints: picked.length, solved: state.solved ?? null };
    }],
    ["save", async (e, c) => {
      const r = await e.call("doc.save", { doc: c.root, file: true });
      saved = r.content;
      return { savedBytes: Buffer.byteLength(saved), ...savedShares(saved) };
    }],
    ["export", async (e, c) => ({ exportBytes: (await e.file(OP.step, u32s(c.root, 0))).length })],
  ]);
  if ((!imported && !saved) || UNTIL < STAGES.indexOf("open-exact")) return;
  for (const load of ["exact", "lightweight"]) {
    await inEngine(record, [
      [`open-${load}`, async (e, c) => {
        const r = await e.call("doc.load", { content: saved, file: true, load });
        c.root = r.doc;
        c.documents = r.documents;
        return { lightweight: (r.lightweight ?? []).length };
      }],
      [`state-${load}`, async (e, c) => {
        const state = await e.call("assembly.state", { doc: c.root });
        c.documents = partsOf(state, c.documents);
        return { stateBytes: sizeOfState(state) };
      }],
      [`tessellate-${load}`, async (e, c) => {
        const counted = { triangles: 0, bytes: 0, meshed: 0 };
        const refused = await meshAll(e, c.documents, counted);
        return { triangles: counted.triangles, ...refused };
      }],
    ]);
  }
}

// The characters of a saved file held by texts of facets, read without parsing it: each runs from its marker to
// the first quote not escaped, base64 holding none.
function savedShares(content) {
  let facetChars = 0;
  for (let at = content.indexOf("-facets 1"); at >= 0; at = content.indexOf("-facets 1", at + 1)) {
    let end = content.indexOf('"', at);
    while (end > 0 && content[end - 1] === "\\") end = content.indexOf('"', end + 1);
    facetChars += (end < 0 ? content.length : end) - at;
  }
  return { facetChars };
}

// --- Files, summary --------------------------------------------------------------------------

function publicFiles() {
  const dir = path.join(args.corpus ?? "/work/.corpus", "large", "public");
  if (!existsSync(dir)) return [];
  return readdirSync(dir).filter((n) => /\.(step|stp)$/i.test(n)).sort((a, b) => statSync(path.join(dir, a)).size - statSync(path.join(dir, b)).size)
    .map((n) => ({ id: `public/${n}`, series: "public", file: path.join(dir, n) }));
}


function summarize(outDir) {
  // The last record of each file: a skipped one is replaced when a later run measures it.
  const last = new Map(readFileSync(path.join(outDir, "results.jsonl"), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)).map((r) => [r.id, r]));
  const rows = [...last.values()];
  const cell = (s) => (!s ? "" : s.status === "ok" ? `${s.seconds}s ${s.peakMiB}M` : `${s.status.toUpperCase()} ${s.seconds ?? ""}s ${s.peakMiB ?? ""}M`);
  const mb = (x) => (x ? round(x / 1048576, 3) : "");
  const md = [
    `# Large assembly campaign`,
    ``,
    `Engine ${rows[0]?.engine ?? "?"}. Cells: status, seconds, peak resident MiB of that engine process so far.`,
    ``,
    `| file | occ. | parts | STEP MB | state KB | triangles | mesh MB | saved MB | ${STAGES.join(" | ")} |`,
    `|---|---|---|---|---|---|---|---|${STAGES.map(() => "---").join("|")}|`,
    ...rows.map((r) => {
      const s = r.stages ?? {};
      return `| ${r.id} | ${r.built?.occurrences ?? s.state?.occurrences ?? ""} | ${r.built?.parts ?? s.import?.documents ?? ""} | ${mb(r.stepBytes)} | ${s.state?.stateBytes ? Math.round(s.state.stateBytes / 1024) : ""} | ${s.tessellate?.triangles ?? ""} | ${mb(s.tessellate?.meshBytes)} | ${mb(s.save?.savedBytes)} | ${STAGES.map((k) => cell(s[k])).join(" | ")} |`;
    }),
    ``,
    `## Failures`,
    ``,
    ...rows.flatMap((r) => Object.entries(r.stages ?? {}).filter(([, s]) => s.status !== "ok").map(([k, s]) => `- ${r.id} ${k}: ${s.status} ${scrub(s.message)}${s.stderr ? ` (${scrub(s.stderr)})` : ""}`)),
  ].join("\n");
  writeFileSync(path.join(outDir, "results.md"), md + "\n");
  writeFileSync(path.join(outDir, "results.json"), JSON.stringify(rows, null, 1) + "\n");
}

const scrub = (text = "") => String(text).replace(/\|/g, "/").slice(0, 200);

async function main() {
  if (args.summary) return summarize(args.summary);
  const outDir = args.out;
  mkdirSync(outDir, { recursive: true });
  const jsonl = path.join(outDir, "results.jsonl");
  if (args.fresh || !existsSync(jsonl)) writeFileSync(jsonl, "");
  // A job skipped for the budget or after a failed size is run again by the next run.
  const done = new Set(readFileSync(jsonl, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)).filter((r) => !r.skipped).map((r) => r.id));
  const only = args.only ? new RegExp(args.only) : null;
  const series = args.series ? new RegExp(args.series) : null;
  const probe = new Engine();
  const hello = await probe.call("hello", {}).catch(() => ({}));
  probe.kill();
  const started = performance.now();
  const jobs = [];
  // The two smaller sizes of every series, then the public files, then the largest sizes: a run cut by its
  // budget has measured each kind of file before the slowest.
  const sized = (from, to) => Object.entries(SERIES).flatMap(([name, s]) => s.sizes.slice(from, to).map((n) => ({ id: `${name}-${n}`, series: name, n })));
  jobs.push(...sized(0, 2), ...publicFiles(), ...sized(2));
  const failedSeries = new Map();
  for (const job of jobs) {
    if ((only && !only.test(job.id)) || (series && !series.test(job.series)) || done.has(job.id)) continue;
    const record = { id: job.id, series: job.series, n: job.n, engine: hello.engineVersion, stages: {} };
    if ((performance.now() - started) / 1000 > BUDGET) record.skipped = "budget";
    else if (failedSeries.has(job.series)) record.skipped = `after ${failedSeries.get(job.series)}`;
    else {
      let file = job.file;
      if (!file) {
        const g = await generate(job.series, job.n);
        record.built = g.built;
        if (g.failure) record.stages.build = g.failure;
        file = g.file;
      }
      if (file) await runFile(file, record);
      const first = record.stages.build ?? record.stages.import;
      if (job.series !== "public" && first && first.status !== "ok") failedSeries.set(job.series, job.id);
    }
    appendFileSync(jsonl, JSON.stringify(record) + "\n");
    const failed = Object.entries(record.stages).find(([, s]) => s.status !== "ok");
    const peak = Math.max(0, ...Object.values(record.stages).map((s) => s.peakMiB ?? 0));
    console.log(`${record.id}: ${record.skipped ?? (failed ? `${failed[0]} ${failed[1].status}` : "ok")} import ${record.stages.import?.seconds ?? "-"}s peak ${peak}M`);
  }
  summarize(outDir);
}

await main();
