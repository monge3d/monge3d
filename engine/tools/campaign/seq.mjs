// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later

// The sequence campaign: on each part, seeded random walks of synchronous modeling edits added one
// after the other as the interface adds them, each read for validity, one solid per body, volume and
// time; then every step undone, redone, and the part saved and opened again in a new engine, each
// compared with the states the walk went through. A divergence is replayed on fresh engines with
// steps taken out until no step can go, and written as a JSON repro. Usage:
//   node seq.mjs --engine <monge3d-engine> --mesher <monge3d-mesher> --out <dir> [--corpus <dir>]
//                [--only <regex>] [--seeds <n>] [--steps <min>-<max>] [--sample <n>] [--ops <regex>]
//                [--op-timeout <s>] [--walk-budget <s>] [--budget <s>] [--minimize <s>]
//   node seq.mjs --engine ... --mesher ... --corpus <dir> --replay <repro.json or dir> [--timings]   exits 1 when one fails again
// Repros worth keeping are in repros/: `scripts/bench campaign --seq --replay /work/engine/tools/campaign/repros/<name>.json`.
// A refusal of the engine's own time limit is counted apart (gaveup), not as a failure.
import { appendFileSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { exactArea, faceShapes, fromLibrary, kindOfFace, operationsFor, round } from "./faces.mjs";
import { corpusFiles, Engine, hash, parseArgs, pick, random, sampler, scrubbed, withLimit } from "./lib.mjs";

const args = parseArgs(process.argv.slice(2));
const SEEDS = Number(args.seeds ?? args.sequence ?? 1);
const [MIN_STEPS, MAX_STEPS] = (args.steps ?? "10-20").split("-").map(Number);
const SAMPLE = Number(args.sample ?? 16);
const OP_LIMIT = Number(args["op-timeout"] ?? 45);
const WALK_BUDGET = Number(args["walk-budget"] ?? 180);
const BUDGET = Number(args.budget ?? 3000);
const MINIMIZE = Number(args.minimize ?? 120);
const OPS = args.ops ? new RegExp(args.ops) : null;
const IMPORT_LIMIT = 300;
const MEMORY_LIMIT_MIB = 4000;
const SURFACES = ["plane", "cylinder", "cone", "sphere", "torus", "other"];
// Wider than the single-edit campaign's: after earlier edits the neighbours of a face are less
// often the fixed planes its first-order change assumes.
const RATIO_BAND = [0.5, 2];
// Undo and redo give back the shapes kept, and a reopened part replays the same features on the
// same text: any difference past rounding is a defect.
const TOLERANCE = 1e-9;
const started = performance.now();
const elapsed = () => (performance.now() - started) / 1000;

const solidsOf = (state) => (state.bodies ?? []).filter((b) => b.kind !== "sheet" && !b.facet && b.stats?.volume > 0);

/** What a step leaves, compared after undo, redo and reopening: every body's measures, and the face names. */
async function snapshot(part) {
  const state = await withLimit(part.engine.call("doc.state", { doc: part.doc }), OP_LIMIT);
  const names = (await withLimit(part.engine.call("doc.names", { doc: part.doc }), OP_LIMIT)).faces ?? [];
  return {
    bodies: (state.bodies ?? []).map((b) => ({ name: b.name, kind: b.kind ?? null, volume: b.stats?.volume ?? null, area: b.stats?.area ?? null, faces: b.stats?.faces ?? null, edges: b.stats?.edges ?? null, valid: b.stats?.valid ?? null })),
    names,
    errors: (state.features ?? []).filter((f) => f.error).map((f) => `${f.type ?? f.id}: ${f.error}`),
    state,
  };
}

const relative = (a, b) => (a === b ? 0 : Math.abs(a - b) / Math.max(Math.abs(a), Math.abs(b), 1e-12));

/** The first difference between two snapshots, or null. */
function difference(want, got) {
  if (want.bodies.length !== got.bodies.length) return `${got.bodies.length} bodies instead of ${want.bodies.length}`;
  for (const [i, w] of want.bodies.entries()) {
    const g = got.bodies[i];
    for (const key of ["name", "faces", "edges", "valid"]) if (w[key] !== g[key]) return `body ${i} ${key} ${g[key]} instead of ${w[key]}`;
    for (const key of ["volume", "area"]) {
      if (w[key] === null || g[key] === null ? w[key] !== g[key] : relative(w[key], g[key]) > TOLERANCE) return `body ${i} ${key} ${g[key]} instead of ${w[key]}`;
    }
  }
  if (want.names.length !== got.names.length) return `${got.names.length} face names instead of ${want.names.length}`;
  const renamed = want.names.findIndex((n, i) => n !== got.names[i]);
  if (renamed >= 0) return `face ${renamed + 1} named ${got.names[renamed]} instead of ${want.names[renamed]}`;
  if (got.errors.length > want.errors.length) return `feature error: ${got.errors.find((e) => !want.errors.includes(e))}`;
  return null;
}

// --- One engine, one part ---------------------------------------------------------------------

class Part {
  constructor(file) {
    this.file = file;
    this.content = readFileSync(file).toString("utf8");
    this.engine = null;
  }
  async open() {
    this.close();
    this.engine = new Engine(args.engine, args.mesher, args.timings ? { MONGE3D_TIMINGS: "1", MONGE3D_FAULT_STACK: "40" } : {});
    this.memory = sampler(this.engine.child.pid);
    await this.engine.call("hello", {});
    this.doc = (await this.engine.call("doc.create", {})).doc;
    const imported = await this.engine.call("doc.importStep", { doc: this.doc, content: this.content, name: path.basename(this.file) });
    // A file of several bodies comes as an assembly: its bodies are taken into one part, as the single-edit campaign does.
    if (imported.assembly) {
      this.doc = (await this.engine.call("doc.create", {})).doc;
      await this.engine.call("feature.add", { doc: this.doc, type: "importedBody", params: { format: "step", content: this.content, expressionNames: {} } });
    }
    this.base = (await this.engine.call("doc.steps", { doc: this.doc })).steps;
    this.openedMiB = this.memory.take();
  }
  async steps() {
    return (await withLimit(this.engine.call("doc.steps", { doc: this.doc }), OP_LIMIT)).steps;
  }
  close() {
    if (this.engine) {
      this.memory.stop();
      this.engine.kill();
    }
    this.engine = null;
  }
}

const gaveUp = (message) => /was given up after/.test(message ?? "");

/** An outcome of one engine call: the error turned into a class, or null when the call answered. */
function failureOf(error) {
  if (error.timeout) return { status: "timeout" };
  if (error.crash) return { status: "crash", message: error.crash.signal ? `engine killed by ${error.crash.signal}` : `engine exited with ${error.crash.code}` };
  // The taint flag stays on every answer after a fault the engine caught: the message tells this one.
  if (error.refusal !== undefined) return { status: fromLibrary(error.refusal) ? "exception" : gaveUp(error.refusal) ? "gaveup" : "refused", message: error.refusal, ...(error.tainted ? { tainted: true } : {}) };
  return { status: "exception", message: error.message };
}

/**
 * One edit added, read and judged: ok, refused, exception, invalid (a body not valid, gone, or in
 * pieces), volume (off the first-order band), timeout or crash. A refused or failed edit is taken
 * back, as the user would, so that the walk goes on from the last good state.
 */
async function apply(part, op) {
  const record = { op: op.label, status: "ok" };
  const before = await part.steps();
  const solidsBefore = solidsOf(op.stateBefore ?? (await part.engine.call("doc.state", { doc: part.doc })));
  part.engine.stderr = "";
  const t0 = performance.now();
  try {
    const added = await withLimit(part.engine.call("feature.add", { doc: part.doc, type: op.type, params: op.params }), OP_LIMIT);
    record.seconds = round((performance.now() - t0) / 1000);
    const state = await withLimit(part.engine.call("doc.state", { doc: part.doc }), OP_LIMIT);
    const feature = (state.features ?? []).find((f) => f.id === added.id);
    const solids = solidsOf(state);
    const body = (state.bodies ?? []).find((b) => b.name === op.body);
    if (feature?.error) Object.assign(record, { status: fromLibrary(feature.error) ? "exception" : gaveUp(feature.error) ? "gaveup" : "refused", message: feature.error });
    else if (!body?.stats) Object.assign(record, { status: "invalid", message: "the body is gone from the part" });
    else if (!body.stats.valid) Object.assign(record, { status: "invalid", message: "the body built is not valid" });
    else if (!(body.stats.volume > 0)) Object.assign(record, { status: "invalid", message: "the body built has no volume" });
    else if (solids.length !== solidsBefore.length) Object.assign(record, { status: "invalid", message: `the part has ${solids.length - solidsBefore.length} more solids` });
    else {
      const was = solidsBefore.find((b) => b.name === op.body)?.stats?.volume;
      record.dV = round(body.stats.volume - was, 6);
      if (args.timings) record.faces = `${solidsBefore.find((b) => b.name === op.body)?.stats?.faces} to ${body.stats.faces}`;
      if (op.expected) {
        record.ratio = round((body.stats.volume - was) / op.expected, 4);
        if (op.planar) {
          const areaAfter = await exactArea(part.engine, part.doc, op.face);
          if (areaAfter) record.ratioAfter = round((body.stats.volume - was) / ((op.expected * areaAfter) / op.area), 4);
        }
        const low = Math.min(record.ratio, record.ratioAfter ?? record.ratio);
        const high = Math.max(record.ratio, record.ratioAfter ?? record.ratio);
        if (high < RATIO_BAND[0] || low > RATIO_BAND[1]) Object.assign(record, { status: "volume", message: `volume changed by ${record.ratio} of the first-order change` });
      }
    }
  } catch (error) {
    record.seconds ??= round((performance.now() - t0) / 1000);
    Object.assign(record, failureOf(error));
    if (record.status === "crash") record.stderr = part.engine.stderr.split("\n").filter(Boolean).slice(-3).join(" | ").slice(0, 400);
  }
  record.peakMiB = part.memory.take();
  if (record.status !== "ok" && record.status !== "timeout" && record.status !== "crash") {
    try {
      if ((await part.steps()) !== before) await withLimit(part.engine.call("doc.revert", { doc: part.doc, steps: before }), OP_LIMIT);
    } catch (error) {
      record.revert = failureOf(error);
    }
  }
  return record;
}

/** The edits offered on a random face of a random solid of the part as it is now, one of them drawn. */
async function draw(part, rng) {
  const state = await withLimit(part.engine.call("doc.state", { doc: part.doc }), OP_LIMIT);
  const names = (await part.engine.call("doc.names", { doc: part.doc })).faces;
  const shapes = faceShapes(await withLimit(part.engine.tessellate(part.doc), OP_LIMIT));
  const surfaceOf = new Map();
  for (const surface of SURFACES) {
    for (const id of (await part.engine.call("select.query", { doc: part.doc, kind: "face", surface: [surface] })).ids ?? []) surfaceOf.set(id, surface);
  }
  const solids = solidsOf(state);
  for (let tries = 0; tries < 8 && solids.length; tries++) {
    const body = pick(rng, solids);
    const faces = Array.from({ length: body.faceCount }, (_, i) => body.firstFace + i).filter((id) => shapes.get(id)?.area > 0 && surfaceOf.has(id));
    if (!faces.length) continue;
    const face = pick(rng, faces);
    const surface = surfaceOf.get(face);
    const shape = { ...shapes.get(face) };
    shape.area = (await exactArea(part.engine, part.doc, names[face - 1])) ?? shape.area;
    const kind = kindOfFace(surface, shape);
    const offered = operationsFor(kind, surface, face, shape, names, body, surfaceOf, shapes, OPS);
    if (!offered.length) continue;
    const op = pick(rng, offered);
    return {
      label: `${op.op} on ${kind}`,
      type: op.type,
      params: op.params,
      expected: op.expected ? round(op.expected, 8) : undefined,
      // The area after the edit is read too for a cone: a chamfer offset past its own width widens by
      // twice the distance, and the change lies between its two areas times the distance.
      planar: (surface === "plane" || surface === "cone") && (op.type === "moveFace" || op.type === "offsetRegion") && op.params.motion?.type !== "angle",
      area: round(shape.area, 10),
      face: names[face - 1],
      body: body.name,
      stateBefore: state,
    };
  }
  return null;
}

const strip = ({ stateBefore, ...op }) => op;

// --- Checks after the walk --------------------------------------------------------------------

/** Every step undone then redone, each compared with the state the walk left at that step. */
async function undoRedo(part, states) {
  const n = states.length - 1;
  const steps = await part.steps();
  if (steps - part.base !== n) return { status: "undo", message: `${steps - part.base} undo steps for ${n} edits`, at: n };
  for (let i = n; i >= 1; i--) {
    try {
      await withLimit(part.engine.call("doc.undo", { doc: part.doc }), OP_LIMIT);
      const diff = difference(states[i - 1], await snapshot(part));
      if (diff) return { status: "undo", message: `undo to step ${i - 1}: ${diff}`, at: i };
    } catch (error) {
      return { ...failureOf(error), stage: "undo", at: i };
    }
  }
  for (let i = 1; i <= n; i++) {
    try {
      await withLimit(part.engine.call("doc.redo", { doc: part.doc }), OP_LIMIT);
      const diff = difference(states[i], await snapshot(part));
      if (diff) return { status: "redo", message: `redo to step ${i}: ${diff}`, at: i };
    } catch (error) {
      return { ...failureOf(error), stage: "redo", at: i };
    }
  }
  return null;
}

/** The part saved, opened in a new engine, and compared with the last state. */
async function reload(part, last) {
  let saved;
  try {
    saved = await withLimit(part.engine.call("doc.save", { doc: part.doc }), OP_LIMIT);
  } catch (error) {
    return { ...failureOf(error), stage: "save" };
  }
  const other = new Engine(args.engine, args.mesher);
  try {
    await other.call("hello", {});
    const opened = await withLimit(other.call("doc.load", { content: saved.content, ...(saved.contents ? { contents: saved.contents } : {}) }), IMPORT_LIMIT);
    const again = await snapshot({ engine: other, doc: opened.doc });
    const diff = difference(last, again);
    return diff ? { status: "reload", message: diff } : null;
  } catch (error) {
    const failed = failureOf(error);
    return { ...failed, status: failed.status === "refused" ? "reload" : failed.status, stage: "reload" };
  } finally {
    other.kill();
  }
}

// --- A chain played again ---------------------------------------------------------------------

const opStatuses = new Set(["exception", "invalid", "volume", "timeout", "crash"]);
const ofAnEdit = (failure) => opStatuses.has(failure.status) && !failure.stage;

/**
 * The chain played on a fresh engine. For a failure of an edit, the last edit must fail the same
 * way and every edit before it pass; for a failure of the checks, every edit must pass and the same
 * check fail. Answers the failure seen, or null.
 */
async function replay(file, chain, failure) {
  const part = new Part(file);
  try {
    await withLimit(part.open(), IMPORT_LIMIT);
    const states = [await snapshot(part)];
    for (const [i, op] of chain.entries()) {
      const r = await apply(part, { ...op, stateBefore: null });
      if (args.timings) {
        // With --timings, on a replay: each edit and the stages it went through, or the last steps it was in.
        const lines = part.engine.stderr.split("\n");
        const steps = lines.filter((line) => line.startsWith("[step] ")).slice(-12).join(" | ");
        console.log(`  ${i + 1} ${op.label}: ${JSON.stringify({ ...r, peakMiB: undefined })} || ${lines.find((l) => l.startsWith("[timing] ")) ?? ""} || ${steps}`.slice(0, 1500));
        for (const line of lines.filter((l) => l.startsWith("[stack] ") || l.startsWith("[step] failed"))) console.log(`    ${line}`);
      }
      const last = i === chain.length - 1;
      if (last && ofAnEdit(failure)) return r.status === failure.status ? r : null;
      if (r.status !== "ok") return null;
      states.push(await snapshot(part));
    }
    if (failure.status === "undo" || failure.status === "redo" || failure.stage === "undo" || failure.stage === "redo") {
      const r = await undoRedo(part, states);
      return r && r.status === failure.status && r.stage === failure.stage ? r : null;
    }
    const r = await reload(part, states.at(-1));
    return r && r.status === failure.status && r.stage === failure.stage ? r : null;
  } catch {
    return null;
  } finally {
    part.close();
  }
}

/** The shortest chain found by taking steps out one at a time while the failure stays. */
async function minimize(file, chain, failure) {
  const until = performance.now() + MINIMIZE * 1000;
  const keepsLast = ofAnEdit(failure);
  let best = chain;
  let tries = 0;
  if (keepsLast && chain.length > 1 && (await replay(file, chain.slice(-1), failure))) return { chain: chain.slice(-1), tries: 1, complete: true };
  let shrunk = true;
  while (shrunk && performance.now() < until) {
    shrunk = false;
    for (let i = 0; i < best.length - (keepsLast ? 1 : 0) && best.length > 1 && performance.now() < until; i++) {
      const fewer = best.filter((_, j) => j !== i);
      tries++;
      if (await replay(file, fewer, failure)) {
        best = fewer;
        shrunk = true;
        i--;
      }
    }
  }
  return { chain: best, tries, complete: performance.now() < until };
}

// --- One walk ---------------------------------------------------------------------------------

async function walk(entry, seed) {
  const rng = random(hash(`${entry.id}#${seed}`));
  const length = MIN_STEPS + Math.floor(rng() * (MAX_STEPS - MIN_STEPS + 1));
  const result = { file: entry.id, seed, length, ops: [], failures: [] };
  const part = new Part(entry.file);
  try {
    await withLimit(part.open(), IMPORT_LIMIT);
  } catch (error) {
    result.import = failureOf(error);
    part.close();
    return result;
  }
  result.openedMiB = part.openedMiB;
  const states = [await snapshot(part)];
  if (!solidsOf(states[0].state).length) {
    result.import = { status: "no solid" };
    part.close();
    return result;
  }
  const chain = [];
  let alive = true;
  // The length counts edits that passed; refusals are drawn again, up to three draws an edit.
  const walkStarted = performance.now();
  for (let attempt = 0; chain.length < length && attempt < 3 * length && alive && (performance.now() - walkStarted) / 1000 < WALK_BUDGET; attempt++) {
    let op;
    try {
      op = await draw(part, rng);
    } catch (error) {
      result.failures.push({ ...failureOf(error), stage: "draw", chain: chain.slice() });
      break;
    }
    if (!op) break;
    const r = await apply(part, op);
    result.ops.push({ ...r, face: op.face });
    if (r.status === "ok") {
      chain.push(strip(op));
      states.push(await snapshot(part));
      continue;
    }
    if (opStatuses.has(r.status)) {
      // A fault after edits that passed: the shortest chain tells whether it needs them.
      result.failures.push({ status: r.status, message: r.message, stderr: r.stderr, chain: [...chain, strip(op)], after: chain.length });
    }
    // After a fault the engine caught, the library may be unsound: the walk ends there.
    if (r.status === "timeout" || r.status === "crash" || (r.status === "exception" && r.tainted)) alive = false;
  }
  result.peakMiB = Math.max(...result.ops.map((o) => o.peakMiB ?? 0), part.openedMiB);
  if (result.peakMiB > MEMORY_LIMIT_MIB) result.failures.push({ status: "memory", message: `peak ${result.peakMiB} MiB`, chain: chain.slice(), informative: true });
  if (alive && chain.length) {
    const checked = await undoRedo(part, states).catch((error) => ({ ...failureOf(error), stage: "undo" }));
    if (checked) result.failures.push({ ...checked, chain: chain.slice() });
    else {
      result.undoRedo = "ok";
      const reopened = await reload(part, states.at(-1));
      if (reopened) result.failures.push({ ...reopened, chain: chain.slice() });
      else result.reload = "ok";
    }
  }
  result.chain = chain;
  result.endMiB = part.memory.take();
  part.close();
  return result;
}

// --- Corpus and report ------------------------------------------------------------------------

/** Every generated part and an even spread of the NIST and FreeCAD parts of up to medium size. */
function corpus() {
  const only = args.only ? new RegExp(args.only) : null;
  const all = corpusFiles(args.corpus, "/nonexistent").filter((f) => !only || only.test(f.id));
  const generated = all.filter((f) => f.id.startsWith("generated/"));
  const sampled = (prefix, count) => {
    const list = all.filter((f) => f.id.startsWith(prefix) && /simple|medium/.test(f.manifestClass ?? ""));
    return Array.from({ length: Math.min(count, list.length) }, (_, k) => list[Math.floor((k * list.length) / Math.min(count, list.length))]);
  };
  const lists = [generated, sampled("nist/", Math.ceil(SAMPLE / 2)), sampled("freecad/", Math.floor(SAMPLE / 2))];
  // Interleaved, so that a budget spent early still leaves parts of every kind walked.
  const out = [];
  for (let i = 0; i < Math.max(...lists.map((l) => l.length)); i++) out.push(...lists.map((l) => l[i]).filter(Boolean));
  return out;
}

const classOf = (f) => `${f.stage && f.stage !== f.status ? `${f.stage} ` : ""}${f.status}: ${scrubbed(f.message ?? "")}`;

function summarize(outDir) {
  const walks = readFileSync(path.join(outDir, "results.jsonl"), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
  const failures = walks.flatMap((w) => w.failures.map((f) => ({ ...f, file: w.file, seed: w.seed })));
  const groups = new Map();
  for (const f of failures) {
    const k = classOf(f);
    const g = groups.get(k) ?? { kind: k, count: 0, files: new Set(), shortest: null };
    g.count++;
    g.files.add(f.file);
    if (f.repro && (!g.shortest || f.minimal < g.shortest.minimal)) g.shortest = { repro: f.repro, minimal: f.minimal, chain: f.chain.length };
    groups.set(k, g);
  }
  const ranked = [...groups.values()].sort((a, b) => b.count - a.count);
  const ops = walks.flatMap((w) => w.ops);
  const by = (s) => ops.filter((o) => o.status === s).length;
  const line = `${walks.length} walks on ${new Set(walks.map((w) => w.file)).size} parts, ${ops.length} edits (${["ok", "refused", "gaveup", "exception", "invalid", "volume", "timeout", "crash"].map((s) => `${by(s)} ${s}`).join(", ")}), ${walks.filter((w) => w.undoRedo === "ok").length} undo/redo ok, ${walks.filter((w) => w.reload === "ok").length} reload ok, ${failures.length} failures`;
  const slow = [...ops].sort((a, b) => (b.seconds ?? 0) - (a.seconds ?? 0)).slice(0, 10);
  const md = [
    `# Sequence campaign`,
    ``,
    `**${line}**`,
    ``,
    `A shortest chain of 1 fails alone, as the single-edit campaign sees it; longer ones need the edits before.`,
    ``,
    `| count | parts | failure | shortest chain | repro |`,
    `|---|---|---|---|---|`,
    ...ranked.map((g) => `| ${g.count} | ${g.files.size} | ${g.kind.replace(/\|/g, "/")} | ${g.shortest ? `${g.shortest.minimal} of ${g.shortest.chain}` : ""} | ${g.shortest?.repro ?? ""} |`),
    ``,
    `## Slowest edits`,
    ``,
    `| seconds | outcome | edit |`,
    `|---|---|---|`,
    ...slow.map((o) => `| ${o.seconds} | ${o.status} | ${o.op} |`),
    ``,
    `## Memory`,
    ``,
    `| part | seed | after import MiB | peak MiB | end MiB |`,
    `|---|---|---|---|---|`,
    ...[...walks].sort((a, b) => (b.peakMiB ?? 0) - (a.peakMiB ?? 0)).slice(0, 10).map((w) => `| ${w.file} | ${w.seed} | ${w.openedMiB ?? ""} | ${w.peakMiB ?? ""} | ${w.endMiB ?? ""} |`),
    ``,
  ].join("\n");
  writeFileSync(path.join(outDir, "results.md"), md);
  console.log(line);
  for (const g of ranked.slice(0, 20)) console.log(`  ${g.count} x ${g.kind}${g.shortest ? ` (shortest ${g.shortest.minimal}: ${g.shortest.repro})` : ""}`);
}

async function main() {
  if (args.replay) {
    const given = args.replay
      .split(",")
      .flatMap((name) => (statSync(name).isDirectory() ? readdirSync(name).filter((n) => n.endsWith(".json")).sort().map((n) => path.join(name, n)) : [name]));
    const files = corpusFiles(args.corpus, "/nonexistent");
    let reproduced = 0;
    for (const name of given) {
      const repro = JSON.parse(readFileSync(name, "utf8"));
      const entry = files.find((f) => f.id === repro.file);
      if (!entry) throw new Error(`${repro.file} is not in the corpus`);
      const t = performance.now();
      const got = await replay(entry.file, repro.chain, repro.failure);
      if (got) reproduced++;
      console.log(`${path.basename(name)}: ${got ? `reproduced: ${classOf(got)}` : "not reproduced"} (${round((performance.now() - t) / 1000)} s)`);
    }
    process.exit(reproduced ? 1 : 0);
  }
  const outDir = args.out;
  const reproDir = path.join(outDir, "repros");
  rmSync(reproDir, { recursive: true, force: true });
  mkdirSync(reproDir, { recursive: true });
  const jsonl = path.join(outDir, "results.jsonl");
  writeFileSync(jsonl, "");
  const files = corpus();
  const probe = new Engine(args.engine, args.mesher);
  const hello = await probe.call("hello", {}).catch(() => ({}));
  probe.kill();
  const minimized = new Map();
  let n = 0;
  outer: for (let seed = 1; seed <= SEEDS; seed++) {
    for (const entry of files) {
      if (elapsed() > BUDGET) {
        console.log(`budget of ${BUDGET} s spent`);
        break outer;
      }
      const t = performance.now();
      const r = await walk(entry, seed).catch((error) => ({ file: entry.id, seed, ops: [], failures: [{ status: "harness", message: String(error?.stack ?? error).slice(0, 300), chain: [] }] }));
      for (const f of r.failures) {
        const k = `${entry.id} ${classOf(f)}`;
        // One repro per kind of failure and part: the others are counted.
        if (minimized.has(k) || !f.chain.length || f.informative || f.stage === "draw" || f.status === "harness" || elapsed() > BUDGET) continue;
        const m = await minimize(entry.file, f.chain, f);
        f.minimal = m.chain.length;
        f.minimalComplete = m.complete;
        f.repro = `repros/${String(++n).padStart(3, "0")}-${f.status}.json`;
        writeFileSync(path.join(outDir, f.repro), JSON.stringify({ file: entry.id, seed, engine: hello.engineVersion, failure: { status: f.status, stage: f.stage, message: f.message }, original: f.chain.length, chain: m.chain }, null, 1) + "\n");
        minimized.set(k, f.repro);
      }
      r.seconds = round((performance.now() - t) / 1000);
      appendFileSync(jsonl, JSON.stringify(r) + "\n");
      console.log(`${seed}/${SEEDS} ${entry.id}: ${r.ops.length} edits, ${r.ops.filter((o) => o.status === "ok").length} ok, ${r.failures.length} failures, ${r.seconds}s`);
    }
  }
  summarize(outDir);
}

await main();
