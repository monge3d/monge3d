// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later

// The history campaign: parts built from features (made here, or a body of the corpus given blends,
// chamfers and a pocket), then seeded random walks over their history: dimensions changed, features
// reordered, suppressed and brought back, deleted, inserted with the part rolled back, chains of
// undo and redo, the part saved and opened again at random points. After each edit: a refusal must
// leave the part as it was, undo then redo must give back both states exactly, a small change of a
// dimension must keep every face name and every feature built; at the end the whole walk is played
// again on a fresh engine and must give the same part. A fault is replayed with edits taken out until
// none can go, and written as a JSON repro. Usage:
//   node history.mjs --engine <monge3d-engine> --mesher <monge3d-mesher> --out <dir> [--corpus <dir>]
//                    [--seeds <n>] [--steps <min>-<max>] [--sample <n>] [--only <regex>] [--budget <s>]
//   node history.mjs --engine ... --corpus <dir> --replay <repro.json or dir>   exits 1 when one fails again
import { appendFileSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { corpusFiles, Engine, hash, parseArgs, pick, random, round, scrubbed, withLimit } from "./lib.mjs";

const args = parseArgs(process.argv.slice(2));
const SEEDS = Number(args.seeds ?? 4);
const [MIN_STEPS, MAX_STEPS] = (args.steps ?? "12-24").split("-").map(Number);
const SAMPLE = Number(args.sample ?? 16);
const OP_LIMIT = Number(args["op-timeout"] ?? 60);
const BUDGET = Number(args.budget ?? 3000);
const MINIMIZE = Number(args.minimize ?? 120);
const IMPORT_LIMIT = 300;
const TOLERANCE = 1e-9;
const NUMBERS = ["end", "start", "radius", "distance", "thickness", "depth", "diameter", "angle"];
const only = args.only ? new RegExp(args.only) : null;
const started = performance.now();
const elapsed = () => (performance.now() - started) / 1000;
const fromLibrary = (message) => /internal error|unexpected|Standard_|geometry library failed|\b[A-Z]\w*_\w+::|hasn't/i.test(message ?? "");

function failureOf(error) {
  if (error.timeout) return { status: "timeout" };
  if (error.crash) return { status: "crash", message: error.crash.signal ? `engine killed by ${error.crash.signal}` : `engine exited with ${error.crash.code}` };
  if (error.refusal !== undefined) return { status: fromLibrary(error.refusal) ? "exception" : "refused", message: error.refusal };
  return { status: "harness", message: error.message };
}

// --- What a state of the part is ---------------------------------------------------------------

async function snapshot(engine, doc) {
  const state = await withLimit(engine.call("doc.state", { doc }), OP_LIMIT);
  const names = await withLimit(engine.call("doc.names", { doc }), OP_LIMIT);
  return {
    bodies: (state.bodies ?? []).map((b) => ({ name: b.name, volume: b.stats?.volume ?? null, area: b.stats?.area ?? null, faces: b.stats?.faces ?? null, edges: b.stats?.edges ?? null, valid: b.stats?.valid ?? null })),
    faces: names.faces ?? [],
    edges: names.edges ?? [],
    features: (state.features ?? []).map((f) => ({ id: f.id, type: f.type, suppressed: !!f.suppressed, inactive: !!f.inactive, error: f.error ?? "" })),
    current: state.current ?? 0,
    state,
  };
}

const relative = (a, b) => (a === b ? 0 : Math.abs(a - b) / Math.max(Math.abs(a), Math.abs(b), 1e-12));

function difference(want, got) {
  if (want.features.length !== got.features.length) return `${got.features.length} features instead of ${want.features.length}`;
  for (const [i, w] of want.features.entries()) {
    const g = got.features[i];
    for (const key of ["id", "suppressed", "inactive", "error"]) if (w[key] !== g[key]) return `feature ${i + 1} ${key} ${JSON.stringify(g[key])} instead of ${JSON.stringify(w[key])}`;
  }
  if (want.current !== got.current) return `current ${got.current} instead of ${want.current}`;
  if (want.bodies.length !== got.bodies.length) return `${got.bodies.length} bodies instead of ${want.bodies.length}`;
  for (const [i, w] of want.bodies.entries()) {
    const g = got.bodies[i];
    for (const key of ["name", "faces", "edges", "valid"]) if (w[key] !== g[key]) return `body ${i} ${key} ${g[key]} instead of ${w[key]}`;
    for (const key of ["volume", "area"]) if (w[key] === null || g[key] === null ? w[key] !== g[key] : relative(w[key], g[key]) > TOLERANCE) return `body ${i} ${key} ${g[key]} instead of ${w[key]}`;
  }
  if (want.faces.length !== got.faces.length) return `${got.faces.length} face names instead of ${want.faces.length}`;
  const k = want.faces.findIndex((n, i) => n !== got.faces[i]);
  if (k >= 0) return `face ${k + 1} named ${got.faces[k]} instead of ${want.faces[k]}`;
  return null;
}

// --- Parts --------------------------------------------------------------------------------------

const XY = { type: "datum", name: "XY" };
const pt = (id, x, y) => ({ id, type: "point", x, y });
const ln = (id, p1, p2) => ({ id, type: "line", p1, p2 });

/** A rectangle with its corner at (x, y) of the plane, fully dimensioned when at the origin. */
function rectangle(plane, x, y, w, h, anchored) {
  const constraints = [
    { id: 1, type: "horizontal", refs: [11] },
    { id: 2, type: "horizontal", refs: [13] },
    { id: 3, type: "vertical", refs: [12] },
    { id: 4, type: "vertical", refs: [14] },
    { id: 5, type: "length", refs: [11], value: w },
    { id: 6, type: "length", refs: [12], value: h },
  ];
  if (anchored) constraints.push({ id: 7, type: "coincident", refs: [1, 0] });
  return { plane, entities: [pt(1, x, y), pt(2, x + w, y), pt(3, x + w, y + h), pt(4, x, y + h), ln(11, 1, 2), ln(12, 2, 3), ln(13, 3, 4), ln(14, 4, 1)], constraints };
}

const circle = (plane, x, y, r) => ({ plane, entities: [pt(1, x, y), { id: 10, type: "circle", center: 1, radius: r }], constraints: [{ id: 1, type: "diameter", refs: [10], value: 2 * r }] });

/** A block, then features drawn on what is there as they are added: the recipe holds them as given. */
async function madePart(engine, rng) {
  const doc = (await engine.call("doc.create", {})).doc;
  const recipe = [];
  const add = async (type, params) => {
    try {
      const { id } = await withLimit(engine.call("feature.add", { doc, type, params }), OP_LIMIT);
      recipe.push({ type, params });
      return id;
    } catch {
      return null;
    }
  };
  const [w, d, h] = [30 + Math.round(rng() * 40), 20 + Math.round(rng() * 30), 10 + Math.round(rng() * 20)];
  await add("sketch", rectangle(XY, 0, 0, w, d, true));
  const block = await add("extrude", { sketch: 1, end: h });
  const top = `extrude:${block}:end`;
  const count = 3 + Math.floor(rng() * 4);
  for (let k = 0; k < count; k++) {
    const roll = rng();
    const names = await engine.call("doc.names", { doc });
    const edges = (names.edges ?? []).filter((e) => !/sketch/.test(e));
    if (roll < 0.25) {
      const s = await add("sketch", circle({ type: "face", name: top }, w * (0.2 + 0.6 * rng()), d * (0.2 + 0.6 * rng()), Math.min(w, d) * (0.05 + 0.1 * rng())));
      if (s) await add("extrude", { sketch: s, end: -h * (0.2 + 0.6 * rng()), boolean: "subtract" });
    } else if (roll < 0.45) {
      const [bw, bd] = [w * 0.3, d * 0.3];
      const s = await add("sketch", rectangle({ type: "face", name: top }, w * 0.1 + rng() * w * 0.5, d * 0.1 + rng() * d * 0.5, bw, bd, false));
      if (s) await add("extrude", { sketch: s, end: h * (0.2 + 0.5 * rng()), boolean: "unite" });
    } else if (roll < 0.75 && edges.length) {
      await add("edgeBlend", { edges: [pick(rng, edges)], radius: round(0.5 + rng() * 2, 3) });
    } else if (edges.length) {
      await add("chamfer", { edges: [pick(rng, edges)], distance: round(0.5 + rng() * 1.5, 3) });
    }
  }
  return { doc, recipe };
}

/** A body of the corpus given a blend, a chamfer and a pocket on a planar face. */
async function corpusPart(engine, rng, content) {
  const doc = (await engine.call("doc.create", {})).doc;
  const recipe = [];
  const add = async (type, params) => {
    try {
      const { id } = await withLimit(engine.call("feature.add", { doc, type, params: type === "importedBody" ? { ...params, content } : params }), type === "importedBody" ? IMPORT_LIMIT : OP_LIMIT);
      recipe.push({ type, params });
      return id;
    } catch {
      return null;
    }
  };
  if (!(await add("importedBody", { format: "step", expressionNames: {} }))) return null;
  for (const type of ["edgeBlend", "chamfer", "pocket"]) {
    const names = await engine.call("doc.names", { doc });
    if (type === "pocket") {
      const planes = (await engine.call("select.query", { doc, kind: "face", surface: ["plane"] })).ids ?? [];
      if (!planes.length) continue;
      const face = pick(rng, planes);
      const projected = await engine.call("sketch.project", { doc, plane: { type: "face", id: face }, objects: [{ type: "face", id: face }] }).catch(() => null);
      const ps = (projected?.curves ?? []).flatMap((c) => [c.start, c.end, c.center].filter(Boolean));
      if (!ps.length) continue;
      const xs = ps.map((p) => p[0]);
      const ys = ps.map((p) => p[1]);
      const size = Math.min(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys));
      if (!(size > 0)) continue;
      const s = await add("sketch", circle({ type: "face", name: names.faces[face - 1] }, (Math.max(...xs) + Math.min(...xs)) / 2, (Math.max(...ys) + Math.min(...ys)) / 2, size * 0.1));
      if (s) await add("extrude", { sketch: s, end: -size * 0.2, boolean: "subtract" });
    } else if ((names.edges ?? []).length) {
      const edge = pick(rng, names.edges);
      await add(type, type === "edgeBlend" ? { edges: [edge], radius: 0.5 } : { edges: [edge], distance: 0.5 });
    }
  }
  return { doc, recipe };
}

/** The recipe built again as it was recorded, on a fresh document. */
async function rebuild(engine, recipe, content) {
  const doc = (await engine.call("doc.create", {})).doc;
  for (const { type, params } of recipe) {
    await withLimit(engine.call("feature.add", { doc, type, params: type === "importedBody" ? { ...params, content } : params }), type === "importedBody" ? IMPORT_LIMIT : OP_LIMIT);
  }
  return doc;
}

// --- Edits ----------------------------------------------------------------------------------------

/** A numeric value of a feature that its dialog edits, as [path, value]: a top-level one, or a dimension of a sketch. */
function valuesOf(feature) {
  const out = [];
  for (const key of NUMBERS) if (typeof feature.params?.[key] === "number" && feature.params[key] !== 0) out.push([[key], feature.params[key]]);
  for (const [i, c] of (feature.params?.constraints ?? []).entries()) if (typeof c.value === "number" && c.value > 0 && c.type !== "angle") out.push([["constraints", i, "value"], c.value]);
  return out;
}

function withPath(params, at, value) {
  const out = structuredClone(params);
  let o = out;
  for (const k of at.slice(0, -1)) o = o[k];
  o[at.at(-1)] = value;
  return out;
}

/** An edit drawn on the part as it is: a method of the protocol and its params, the document left out. */
async function draw(engine, doc, snap, rng) {
  const features = snap.state.features ?? [];
  if (!features.length) return null;
  const roll = rng();
  const editable = features.filter((f) => f.type !== "importedBody" && valuesOf(f).length);
  if (roll < 0.35 && editable.length) {
    const f = pick(rng, editable);
    const [at, value] = pick(rng, valuesOf(f));
    const small = rng() < 0.5;
    const factor = small ? 1 + (rng() < 0.5 ? -1 : 1) * 0.02 : pick(rng, [0.5, 0.7, 1.3, 1.6]);
    const params = withPath(f.params, at, round(value * factor, 8));
    delete params.content;
    return { label: `${small ? "small" : "large"} ${at[0] === "constraints" ? "sketch dimension" : at[0]} of ${f.type}`, method: "feature.update", params: { id: f.id, params }, small, target: f.id };
  }
  const f = pick(rng, features);
  if (roll < 0.45) return { label: `${f.suppressed ? "unsuppress" : "suppress"} ${f.type}`, method: "feature.suppress", params: { id: f.id, suppressed: !f.suppressed } };
  if (roll < 0.55 && features.length > 1) {
    const other = pick(rng, features.filter((g) => g.id !== f.id));
    const after = rng() < 0.5;
    return { label: `reorder ${f.type} ${after ? "after" : "before"} ${other.type}`, method: "feature.reorder", params: { id: f.id, [after ? "after" : "before"]: other.id } };
  }
  if (roll < 0.62) return { label: `delete ${f.type}`, method: "feature.remove", params: { id: f.id } };
  if (roll < 0.72) return { label: snap.current ? "roll forward" : "roll back", method: "feature.makeCurrent", params: { id: snap.current ? 0 : f.id } };
  if (roll < 0.82) {
    const edges = (snap.edges ?? []).filter((e) => !/sketch/.test(e));
    if (!edges.length) return null;
    const blend = rng() < 0.6;
    return { label: `${snap.current ? "insert" : "add"} ${blend ? "edgeBlend" : "chamfer"}`, method: "feature.add", params: blend ? { type: "edgeBlend", params: { edges: [pick(rng, edges)], radius: round(0.3 + rng(), 3) } } : { type: "chamfer", params: { edges: [pick(rng, edges)], distance: round(0.3 + rng(), 3) } } };
  }
  if (roll < 0.92) return { label: "undo", method: "doc.undo", params: {} };
  return { label: "redo", method: "doc.redo", params: {} };
}

// --- One walk -----------------------------------------------------------------------------------

const LOST = /missing|not on the part|no longer|unknown (face|edge)|lost|cannot find|not found|does not exist/i;

/**
 * The edit applied and judged against the state before it. `checks` says which checks to run: the
 * walk runs all, a replay only the one of the fault it tries to reproduce.
 */
async function step(ctx, op, before, rng, checks) {
  const { engine, doc } = ctx;
  const faults = [];
  const t0 = performance.now();
  let refused = null;
  const steps = async () => (await withLimit(engine.call("doc.steps", { doc }), OP_LIMIT)).steps;
  const stepsBefore = await steps();
  try {
    await withLimit(engine.call(op.method, { doc, ...op.params }), OP_LIMIT);
  } catch (error) {
    const f = failureOf(error);
    if (f.status !== "refused") return { faults: [{ check: "answer", ...f }], after: null, seconds: (performance.now() - t0) / 1000 };
    refused = f.message;
  }
  const seconds = (performance.now() - t0) / 1000;
  const after = await snapshot(engine, doc);
  if (refused !== null) {
    const diff = difference(before, after);
    if (diff && checks.has("refusal")) faults.push({ check: "refusal", status: "changed", message: `a refused edit changed the part: ${diff}` });
    return { faults, after, refused, seconds };
  }
  for (const b of after.bodies) if (b.valid === false && checks.has("valid")) faults.push({ check: "valid", status: "invalid", message: "a body is not valid" });
  const wasBroken = new Map(before.features.map((f) => [f.id, f.error]));
  const broken = after.features.filter((f) => f.error && !wasBroken.get(f.id) && wasBroken.has(f.id) && !f.suppressed);
  for (const f of broken) {
    if (fromLibrary(f.error) && checks.has("message")) faults.push({ check: "message", status: "exception", message: `${f.type}: ${f.error}` });
  }
  if (op.small && checks.has("names")) {
    if (broken.length) faults.push({ check: "names", status: "lost", message: `a small change broke ${broken[0].type}: ${broken[0].error}` });
    else {
      const kept = new Set(after.faces);
      const gone = before.faces.filter((n) => !kept.has(n));
      if (gone.length || after.faces.length !== before.faces.length) faults.push({ check: "names", status: "renamed", message: `a small change renamed faces: ${gone.length} gone, ${after.faces.length - before.faces.length + gone.length} new` });
    }
  }
  const recorded = (await steps()) !== stepsBefore;
  if (!recorded && difference(before, after) && checks.has("undo") && !op.method.startsWith("doc.")) {
    faults.push({ check: "undo", status: "untracked", message: `an edit changed the part and left no undo step: ${difference(before, after)}` });
  }
  if (recorded && checks.has("undo") && !op.method.startsWith("doc.")) {
    try {
      await withLimit(engine.call("doc.undo", { doc }), OP_LIMIT);
      const back = difference(before, await snapshot(engine, doc));
      await withLimit(engine.call("doc.redo", { doc }), OP_LIMIT);
      const again = difference(after, await snapshot(engine, doc));
      if (back) faults.push({ check: "undo", status: "undo", message: `undo: ${back}` });
      else if (again) faults.push({ check: "undo", status: "redo", message: `redo: ${again}` });
    } catch (error) {
      faults.push({ check: "undo", ...failureOf(error) });
    }
  }
  if (checks.has("reload") && rng() < 0.2) {
    const r = await reload(ctx, after);
    if (r) faults.push(r);
  }
  return { faults, after, broken, seconds };
}

async function reload(ctx, last) {
  let saved;
  try {
    saved = await withLimit(ctx.engine.call("doc.save", { doc: ctx.doc }), OP_LIMIT);
  } catch (error) {
    return { check: "reload", ...failureOf(error), stage: "save" };
  }
  const other = new Engine(args.engine, args.mesher);
  try {
    await other.call("hello", {});
    const opened = await withLimit(other.call("doc.load", { content: saved.content, ...(saved.contents ? { contents: saved.contents } : {}) }), IMPORT_LIMIT);
    const diff = difference(last, await snapshot(other, opened.doc));
    return diff ? { check: "reload", status: "reload", message: diff } : null;
  } catch (error) {
    const f = failureOf(error);
    return { check: "reload", ...f, status: f.status === "refused" ? "reload" : f.status };
  } finally {
    other.kill();
  }
}

const ALL = new Set(["refusal", "valid", "message", "names", "undo", "reload"]);

async function open(entry) {
  const engine = new Engine(args.engine, args.mesher);
  await engine.call("hello", {});
  return engine;
}

async function walk(part, seed) {
  const rng = random(hash(`${part.id}#${seed}`));
  const length = MIN_STEPS + Math.floor(rng() * (MAX_STEPS - MIN_STEPS + 1));
  const result = { part: part.id, seed, length, ops: [], failures: [] };
  let engine = await open();
  try {
    const built = part.content ? await withLimit(corpusPart(engine, rng, part.content), IMPORT_LIMIT * 2) : await madePart(engine, rng);
    if (!built) {
      result.import = "refused";
      return result;
    }
    result.recipe = built.recipe.map((r) => r.type);
    const ctx = { engine, doc: built.doc };
    let snap = await snapshot(engine, ctx.doc);
    const initial = snap;
    result.features = snap.features.length;
    const chain = [];
    for (let k = 0; k < length && elapsed() < BUDGET; k++) {
      const op = await draw(engine, ctx.doc, snap, rng);
      if (!op) continue;
      const r = await step(ctx, op, snap, rng, ALL);
      chain.push(op);
      result.ops.push({ op: op.label, status: r.faults.some((f) => f.check === "answer") ? r.faults[0].status : r.refused !== undefined && r.refused !== null ? "refused" : "ok", seconds: round(r.seconds, 4), refusal: r.refused ? scrubbed(r.refused) : undefined, broken: r.broken?.map((f) => `${f.type}: ${scrubbed(f.error)}`) });
      for (const f of r.faults) result.failures.push({ ...f, op: op.label, chain: chain.slice(), recipe: built.recipe });
      if (!r.after) {
        // The engine is gone or stuck: the walk ends there.
        result.ended = r.faults[0]?.status;
        return result;
      }
      snap = r.after;
    }
    // The walk played again from its recipe on a fresh engine, with no check: the same part must come.
    const other = await open();
    try {
      const doc = await rebuild(other, built.recipe, part.content);
      const again = difference(initial, await snapshot(other, doc));
      if (again) result.failures.push({ check: "replay", status: "rebuild", message: `the recipe built again differs: ${again}`, chain: [], recipe: built.recipe });
      for (const op of chain) await withLimit(other.call(op.method, { doc, ...op.params }), OP_LIMIT).catch(() => {});
      const diff = difference(snap, await snapshot(other, doc));
      if (diff) result.failures.push({ check: "replay", status: "replay", message: diff, chain: chain.slice(), recipe: built.recipe });
      else result.replay = "ok";
    } catch (error) {
      result.failures.push({ check: "replay", ...failureOf(error), chain: chain.slice(), recipe: built.recipe });
    } finally {
      other.kill();
    }
    result.chain = chain.map((o) => o.label);
    return result;
  } finally {
    engine.kill();
  }
}

/** The chain played on a fresh engine, the last edit judged by the check of the fault only. */
async function replay(part, recipe, chain, failure) {
  const engine = await open();
  try {
    const doc = await rebuild(engine, recipe, part.content);
    const ctx = { engine, doc };
    const rng = random(1);
    if (failure.check === "replay") {
      const other = await open();
      try {
        for (const op of chain) await withLimit(engine.call(op.method, { doc, ...op.params }), OP_LIMIT).catch(() => {});
        const want = await snapshot(engine, doc);
        const d2 = await rebuild(other, recipe, part.content);
        for (const op of chain) await withLimit(other.call(op.method, { doc: d2, ...op.params }), OP_LIMIT).catch(() => {});
        return difference(want, await snapshot(other, d2)) ? failure : null;
      } finally {
        other.kill();
      }
    }
    let snap = await snapshot(engine, doc);
    for (const [i, op] of chain.entries()) {
      const last = i === chain.length - 1;
      if (!last) {
        await withLimit(engine.call(op.method, { doc, ...op.params }), OP_LIMIT).catch(() => {});
        snap = await snapshot(engine, doc);
        continue;
      }
      if (failure.check === "reload") {
        await withLimit(engine.call(op.method, { doc, ...op.params }), OP_LIMIT).catch(() => {});
        const r = await reload(ctx, await snapshot(engine, doc));
        return r && r.status === failure.status ? r : null;
      }
      const r = await step(ctx, op, snap, rng, new Set([failure.check]));
      return r.faults.find((f) => f.check === failure.check && f.status === failure.status) ?? null;
    }
    return null;
  } catch {
    return null;
  } finally {
    engine.kill();
  }
}

async function minimize(part, recipe, chain, failure) {
  const until = performance.now() + MINIMIZE * 1000;
  const keepsLast = failure.check !== "replay";
  let best = chain;
  if (keepsLast && chain.length > 1 && (await replay(part, recipe, chain.slice(-1), failure))) return chain.slice(-1);
  let shrunk = true;
  while (shrunk && performance.now() < until) {
    shrunk = false;
    for (let i = 0; i < best.length - (keepsLast ? 1 : 0) && best.length > 1 && performance.now() < until; i++) {
      const fewer = best.filter((_, j) => j !== i);
      if (await replay(part, recipe, fewer, failure)) {
        best = fewer;
        shrunk = true;
        i--;
      }
    }
  }
  return best;
}

// --- Campaign -----------------------------------------------------------------------------------

const classOf = (f) => `${f.check} ${f.status}: ${scrubbed(f.message ?? "")}`;

function summarize(outDir) {
  const walks = readFileSync(path.join(outDir, "results.jsonl"), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
  const ops = walks.flatMap((w) => w.ops);
  const failures = walks.flatMap((w) => w.failures.map((f) => ({ ...f, part: w.part })));
  const groups = new Map();
  for (const f of failures) {
    const k = `${f.op ? `${f.op.replace(/ of \w+$/, "")} / ` : ""}${classOf(f)}`;
    const g = groups.get(k) ?? { kind: k, count: 0, parts: new Set(), repro: null, minimal: null };
    g.count++;
    g.parts.add(f.part);
    if (f.reproFile && !g.repro) [g.repro, g.minimal] = [f.reproFile, f.minimal];
    groups.set(k, g);
  }
  const ranked = [...groups.values()].sort((a, b) => b.count - a.count);
  const by = (s) => ops.filter((o) => o.status === s).length;
  const edits = ops.filter((o) => !/^(undo|redo)$/.test(o.op));
  const small = ops.filter((o) => /^small/.test(o.op)).length;
  const failedBy = (check) => failures.filter((f) => f.check === check).length;
  const pct = (n, bad) => (n ? `${round((100 * (n - bad)) / n, 4)} % of ${n}` : "-");
  const refusals = new Map();
  for (const o of ops.filter((x) => x.refusal)) refusals.set(o.refusal, (refusals.get(o.refusal) ?? 0) + 1);
  const losses = new Map();
  for (const o of ops) for (const b of o.broken ?? []) losses.set(`${o.op.replace(/ of \w+$/, "")} -> ${b}`, (losses.get(`${o.op.replace(/ of \w+$/, "")} -> ${b}`) ?? 0) + 1);
  const line = `${walks.length} walks on ${new Set(walks.map((w) => w.part)).size} parts, ${ops.length} edits (${["ok", "refused", "exception", "timeout", "crash"].map((s) => `${by(s)} ${s}`).join(", ")}), ${walks.filter((w) => w.replay === "ok").length} replays identical, ${failures.length} faults`;
  const md = [
    `# History campaign`,
    ``,
    `**${line}**`,
    ``,
    `| check | passed |`,
    `|---|---|`,
    `| answer (no exception, timeout or crash) | ${pct(ops.length, failedBy("answer"))} |`,
    `| refusal leaves the part as it was | ${pct(by("refused"), failedBy("refusal"))} |`,
    `| bodies valid | ${pct(by("ok"), failedBy("valid"))} |`,
    `| messages of broken features not from the library | ${pct(by("ok"), failedBy("message"))} |`,
    `| undo then redo give both states back | ${pct(edits.filter((o) => o.status === "ok").length, failedBy("undo"))} |`,
    `| small change keeps face names and features | ${pct(small, failedBy("names"))} |`,
    `| saved and reopened identical | ${pct(Math.round(0.2 * by("ok")), failedBy("reload"))} (about one edit in five) |`,
    `| whole walk replayed identical | ${pct(walks.filter((w) => w.recipe).length, failedBy("replay"))} |`,
    ``,
    `## Faults`,
    ``,
    `| count | parts | edit / fault | shortest chain | repro |`,
    `|---|---|---|---|---|`,
    ...ranked.map((g) => `| ${g.count} | ${g.parts.size} | ${g.kind.replace(/\|/g, "/")} | ${g.minimal ?? ""} | ${g.repro ?? ""} |`),
    ``,
    `## Features broken by an edit (their message)`,
    ``,
    `| count | edit -> feature: message |`,
    `|---|---|`,
    ...[...losses].sort((a, b) => b[1] - a[1]).slice(0, 25).map(([k, n]) => `| ${n} | ${k.replace(/\|/g, "/")} |`),
    ``,
    `## Refusals`,
    ``,
    `| count | message |`,
    `|---|---|`,
    ...[...refusals].sort((a, b) => b[1] - a[1]).slice(0, 20).map(([k, n]) => `| ${n} | ${k.replace(/\|/g, "/")} |`),
    ``,
  ].join("\n");
  writeFileSync(path.join(outDir, "results.md"), md);
  console.log(line);
  for (const g of ranked.slice(0, 20)) console.log(`  ${g.count} x ${g.kind}`);
}

function parts() {
  const out = [];
  for (let k = 1; k <= 8; k++) out.push({ id: `made-${k}` });
  if (args.corpus) {
    const all = corpusFiles(args.corpus, "/nonexistent").filter((f) => /simple|medium/.test(f.manifestClass ?? "") || f.id.startsWith("generated/"));
    const n = Math.min(SAMPLE, all.length);
    for (let k = 0; k < n; k++) {
      const f = all[Math.floor((k * all.length) / n)];
      out.push({ id: f.id, file: f.file });
    }
  }
  return out.filter((p) => !only || only.test(p.id));
}

const withContent = (p) => (p.file ? { ...p, content: readFileSync(p.file).toString("utf8") } : p);

async function main() {
  if (args.replay) {
    const given = args.replay.split(",").flatMap((n) => (statSync(n).isDirectory() ? readdirSync(n).filter((x) => x.endsWith(".json")).sort().map((x) => path.join(n, x)) : [n]));
    const known = args.corpus ? corpusFiles(args.corpus, "/nonexistent") : [];
    let again = 0;
    for (const name of given) {
      const r = JSON.parse(readFileSync(name, "utf8"));
      const file = known.find((f) => f.id === r.part)?.file;
      const got = await replay(withContent({ id: r.part, file }), r.recipe, r.chain, r.failure);
      if (got) again++;
      console.log(`${path.basename(name)}: ${got ? `reproduced: ${classOf(got)}` : "not reproduced"}`);
    }
    process.exit(again ? 1 : 0);
  }
  const outDir = args.out;
  rmSync(path.join(outDir, "repros"), { recursive: true, force: true });
  mkdirSync(path.join(outDir, "repros"), { recursive: true });
  const jsonl = path.join(outDir, "results.jsonl");
  writeFileSync(jsonl, "");
  const kept = new Set();
  let n = 0;
  const list = parts();
  outer: for (let seed = 1; seed <= SEEDS; seed++) {
    for (const p of list) {
      if (elapsed() > BUDGET) break outer;
      const part = withContent(p);
      const t = performance.now();
      const r = await walk(part, seed).catch((error) => ({ part: p.id, seed, ops: [], failures: [{ check: "answer", status: "harness", message: String(error?.stack ?? error).slice(0, 300), chain: [] }] }));
      for (const f of r.failures) {
        const k = `${f.op ?? ""} ${classOf(f)}`;
        if (!f.chain?.length || kept.has(k) || elapsed() > BUDGET || f.status === "harness") {
          delete f.chain;
          delete f.recipe;
          continue;
        }
        kept.add(k);
        const chain = await minimize(part, f.recipe, f.chain, f);
        f.minimal = `${chain.length} of ${f.chain.length}`;
        f.reproFile = `repros/${String(++n).padStart(3, "0")}-${f.check}-${f.status}.json`;
        writeFileSync(path.join(outDir, f.reproFile), JSON.stringify({ part: p.id, seed, failure: { check: f.check, status: f.status, message: f.message }, recipe: f.recipe, chain }, null, 1) + "\n");
        delete f.chain;
        delete f.recipe;
      }
      r.seconds = round((performance.now() - t) / 1000);
      appendFileSync(jsonl, JSON.stringify(r) + "\n");
      console.log(`${seed}/${SEEDS} ${p.id}: ${r.ops.length} edits, ${r.failures.length} faults, ${r.seconds}s`);
    }
  }
  summarize(outDir);
}

await main();
