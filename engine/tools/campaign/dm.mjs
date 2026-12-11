// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later

// The direct-modeling campaign: on every body imported from the corpus, a fixed sample of faces by
// kind of surface, each given the synchronous modeling features as the interface adds them, one at a
// time, the part brought back between two. Usage:
//   node dm.mjs --engine <monge3d-engine> --mesher <monge3d-mesher> --out <dir> [--only <regex>]
//               [--corpus <dir>] [--local <dir>] [--op-timeout <s>] [--file-budget <s>] [--bodies <n>] [--timings]
//               [--ops <regex>]   only the operations whose label matches
//   node dm.mjs --summary <dir> [--out <dir>]   rewrites results.md and results.json from results.jsonl
// An operation past its time limit, that ends the engine, or that the library faulted in, costs a new
// engine and a new import: the engine says it is tainted on every answer after a fault, and the
// refusals that follow would count as faults of their own. With --timings, a fault keeps the library's
// stack (`stack`).
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { dot, exactArea, faceShapes, fromLibrary, kindOfFace, median, operationsFor, quantile, round, spread, sub } from "./faces.mjs";
import { corpusFiles, Engine, kindOf, parseArgs, sampler, scrubbed, withLimit } from "./lib.mjs";

const args = parseArgs(process.argv.slice(2));
const OP_LIMIT = Number(args["op-timeout"] ?? 60);
const FILE_BUDGET = Number(args["file-budget"] ?? 900);
const MAX_BODIES = Number(args.bodies ?? 6);
const OPS = args.ops ? new RegExp(args.ops) : null;
const MAX_FACES = 8;
const IMPORT_LIMIT = 300;
const SURFACES = ["plane", "cylinder", "cone", "sphere", "torus", "other"];
const OUTCOMES = ["ok", "inapplicable", "invalid", "refused", "exception", "crash", "timeout", "skipped"];
// Resize Blend is offered on every cylinder and torus, which the campaign cannot tell from a blend: a
// refusal saying the face runs tangentially into no face or into one, a hole, a boss or a piece of a
// split one, or that it wraps round a smaller arc of a profile, is the right answer, and is not counted
// with the operations that could succeed.
const inapplicable = (step, message) =>
  step.type === "resizeBlend" &&
  (["none", "1"].some((into) => message === `the face ${step.face} is not a blend: it does not run tangentially into two faces but into ${into}`) ||
    message === `the face ${step.face} is not a blend: it wraps round a face it runs into`);
// A planar face moved by d along its normal between fixed neighbours changes the volume by the integral
// of its area over the move: with that area going one way, between d A0 (before) and d A1 (after), as
// neighbours that slant narrow or widen it. A result is off the band only when off it for both; the
// ratio reported is to d A0. Blends rebuilt around the face that ride along with it are not counted,
// so a face rounded off all round reads high. Areas are the engine's: the tessellation misses parts
// of some faces.
const RATIO_BAND = [0.8, 1.25];
const offBand = (r) => {
  const low = Math.min(r.ratio, r.ratioAfter ?? r.ratio);
  const high = Math.max(r.ratio, r.ratioAfter ?? r.ratio);
  return high < RATIO_BAND[0] || low > RATIO_BAND[1];
};

// --- The sample -------------------------------------------------------------------------------

function sampleFaces(body, surfaceOf, shapes) {
  const ids = Array.from({ length: body.faceCount }, (_, i) => body.firstFace + i).filter((id) => shapes.get(id)?.area > 0);
  const bySize = (list) => [...list].sort((a, b) => shapes.get(b).area - shapes.get(a).area || a - b);
  const of = (surface, pred = () => true) => bySize(ids.filter((id) => surfaceOf.get(id) === surface && pred(id)));
  const planes = of("plane").filter((id) => shapes.get(id).normal);
  const picks = [
    ...spread(planes, 3),
    ...of("cylinder", (id) => shapes.get(id).radius > 0).slice(0, 1),
    ...of("cylinder", (id) => shapes.get(id).radius < 0).slice(0, 1),
    ...of("cone").slice(0, 1),
    ...of("torus").slice(0, 1),
    ...of("other").slice(0, 1),
  ];
  const chosen = new Set(picks);
  for (const id of [...spread(planes, 6), ...of("sphere"), ...of("cylinder"), ...of("other")]) {
    if (chosen.size >= MAX_FACES) break;
    chosen.add(id);
  }
  return [...chosen].slice(0, MAX_FACES);
}

/**
 * What a result off the volume band changed, face by face against the part as imported: faces gone,
 * faces new, and faces whose area changed, each with its signed height above the plane of the face
 * edited and its flux along that plane's normal (area projected, signed), largest changes first.
 */
async function explained(part, before, step) {
  const after = faceShapes(await part.engine.tessellate(part.doc));
  const names = (await part.engine.call("doc.names", { doc: part.doc })).faces;
  const u = step.shape.normal;
  const height = (face) => (u ? round(dot(sub(face.centre, step.shape.centre), u)) : null);
  const flux = (face) => (u ? round(dot(face.vectorArea, u)) : null);
  const byName = (shapes, list) => new Map([...shapes].map(([id, face]) => [list[id - 1], face]));
  const was = byName(before, part.names);
  const now = byName(after, names);
  const changes = [];
  for (const [name, face] of now) {
    const old = was.get(name);
    if (!old) changes.push({ name, new: true, area: round(face.area), at: height(face), flux: flux(face) });
    else if (Math.abs(face.area - old.area) > 1e-3 * Math.max(old.area, 1e-3)) changes.push({ name, dA: round(face.area - old.area), at: height(old), flux: flux(old), fluxAfter: flux(face) });
  }
  for (const [name, face] of was) if (!now.has(name)) changes.push({ name, gone: true, area: round(face.area), at: height(face), flux: flux(face) });
  const size = (c) => Math.abs(c.dA ?? c.area ?? 0);
  return { changed: changes.length, faces: changes.sort((a, b) => size(b) - size(a)).slice(0, 12) };
}

/**
 * A full round between the moved face and a parallel face across is rebuilt to half the new gap, so
 * the body also changes by what its half disc gains or loses along its length: pi/2 (r1^2 - r0^2) L,
 * material for a convex round (a radius read positive), air for a concave one. Its faces are the
 * cylinders whose name is kept and whose radius changed by half the distance, L read on the round
 * after as its area over pi r1. Null when there is none: read only for a result off the band.
 */
async function fullRoundChange(part, before, distance) {
  const after = faceShapes(await part.engine.tessellate(part.doc));
  const names = (await part.engine.call("doc.names", { doc: part.doc })).faces;
  const now = new Map([...after].map(([id, face]) => [names[id - 1], face]));
  const half = Math.abs(distance) / 2;
  let change = null;
  for (const [id, old] of before) {
    const face = now.get(part.names[id - 1]);
    if (!face || !old.axis || !face.axis || !old.radius || !face.radius || Math.sign(old.radius) !== Math.sign(face.radius)) continue;
    const r0 = Math.abs(old.radius);
    const grown = Math.abs(face.radius) - r0;
    if (Math.abs(Math.abs(grown) - half) > 0.25 * half + 0.01 * r0) continue;
    const r1 = r0 + Math.sign(grown) * half;
    change = (change ?? 0) + Math.sign(old.radius) * (Math.PI / 2) * (r1 * r1 - r0 * r0) * (face.area / (Math.PI * r1));
  }
  return change;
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
    this.engine = new Engine(args.engine, args.mesher, args.timings ? { MONGE3D_TIMINGS: "1", MONGE3D_FAULT_STACK: "24" } : {});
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
    this.names = (await engine.call("doc.names", { doc: this.doc })).faces;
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
  const solids = solidsOf(part.state);
  result.import = { status: solids.length ? "ok" : "error", seconds: round((performance.now() - importStarted) / 1000), bodies: (part.state.bodies ?? []).length, solids: solids.length, faces: part.state.stats?.faces ?? 0, ...(part.assembly ? { assembly: true } : {}) };
  if (!solids.length) {
    result.import.message = (part.state.features ?? []).map((f) => f.error).find(Boolean) ?? "no solid body";
    part.close();
    return result;
  }

  // The sample is read once, on the part as imported; each reopening gives the same names.
  const engine = part.engine;
  const shapes = faceShapes(await engine.tessellate(part.doc));
  const surfaceOf = new Map();
  for (const surface of SURFACES) {
    for (const id of (await engine.call("select.query", { doc: part.doc, kind: "face", surface: [surface] })).ids ?? []) surfaceOf.set(id, surface);
  }
  const bodies = spread([...solids].sort((a, b) => b.stats.volume - a.stats.volume), MAX_BODIES);
  const plan = [];
  for (const body of bodies) {
    for (const face of sampleFaces(body, surfaceOf, shapes)) {
      const surface = surfaceOf.get(face);
      const shape = { ...shapes.get(face) };
      shape.area = (await exactArea(engine, part.doc, part.names[face - 1])) ?? shape.area;
      const kind = kindOfFace(surface, shape);
      for (const op of operationsFor(kind, surface, face, shape, part.names, body, surfaceOf, shapes, OPS).filter((o) => !OPS || OPS.test(o.op))) {
        plan.push({ ...op, kind, body: body.name, bodyIndex: part.state.bodies.indexOf(body), face: part.names[face - 1], area: round(shape.area), volume: body.stats.volume, shape });
      }
    }
  }
  result.sampled = { bodies: bodies.length, faces: new Set(plan.map((p) => p.face)).size, ops: plan.length };

  let alive = true;
  for (const step of plan) {
    const record = { op: step.op, type: step.type, kind: step.kind, body: step.bodyIndex, face: step.face, area: step.area };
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
      const t1 = performance.now();
      const state = await withLimit(part.engine.call("doc.state", { doc: part.doc }), OP_LIMIT);
      record.stateSeconds = round((performance.now() - t1) / 1000);
      const feature = (state.features ?? []).find((f) => f.id === added.id);
      const after = (state.bodies ?? []).find((b) => b.name === step.body);
      record.bodiesDelta = (state.bodies ?? []).length - part.state.bodies.length;
      if (feature?.error) {
        record.status = inapplicable(step, feature.error) ? "inapplicable" : "refused";
        record.message = feature.error;
      } else if (!after?.stats) {
        record.status = "invalid";
        record.message = "the body is gone from the part";
      } else {
        record.valid = after.stats.valid;
        record.volumeBefore = round(step.volume, 8);
        record.volumeAfter = round(after.stats.volume, 8);
        record.dV = round(after.stats.volume - step.volume, 6);
        if (step.expected) {
          record.expected = round(step.expected, 6);
          record.ratio = round((after.stats.volume - step.volume) / step.expected, 4);
          if (step.kind === "plane") {
            const areaAfter = await exactArea(part.engine, part.doc, step.face);
            if (areaAfter !== null) {
              record.areaAfter = round(areaAfter, 6);
              record.ratioAfter = round((after.stats.volume - step.volume) / ((step.expected * areaAfter) / step.shape.area), 4);
            }
          }
        }
        record.status = after.stats.valid && after.stats.volume > 0 && record.bodiesDelta === 0 ? "ok" : "invalid";
        const distance = step.params.motion?.distance ?? step.params.distance;
        if (step.kind === "plane" && typeof distance === "number" && record.ratio !== undefined && offBand(record)) {
          const extra = await fullRoundChange(part, shapes, distance);
          if (extra !== null) {
            const dV = after.stats.volume - step.volume;
            record.fullRound = round(extra, 6);
            record.ratio = round(dV / (step.expected + extra), 4);
            if (record.areaAfter !== undefined) record.ratioAfter = round(dV / ((step.expected * record.areaAfter) / step.shape.area + extra), 4);
          }
        }
        const off = record.ratio !== undefined && offBand(record);
        if (args.explain && record.status === "ok" && off) record.explain = await explained(part, shapes, step);
        if (record.status === "invalid") record.message = !after.stats.valid ? "the body built is not valid" : after.stats.volume <= 0 ? "the body built has no volume" : `the part has ${record.bodiesDelta} more bodies`;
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
        // A request the engine answers with a refusal is a refusal, unless it says it caught an
        // unexpected exception or the library may be unsound.
        record.status = error.tainted || fromLibrary(error.refusal) ? "exception" : inapplicable(step, error.refusal) ? "inapplicable" : "refused";
        record.message = error.refusal;
        if (error.tainted) {
          broken = true;
          const stack = part.engine.stderr.split("\n").filter((line) => line.startsWith("[stack] "));
          if (stack.length > 0) record.stack = stack.join(" | ").slice(0, 2400);
        }
      } else {
        record.status = "exception";
        record.message = error.message;
      }
    }
    record.peakMiB = part.memory.take();
    if (args.timings) {
      // With --timings: the stages of the edit, or, past the limit, the steps it was in.
      const lines = part.engine.stderr.split("\n");
      const timed = lines.find((line) => line.startsWith("[timing] "));
      const steps = lines.filter((line) => line.startsWith("[step] ")).slice(-4).join(" | ");
      record.trace = `${timed ?? ""} || ${steps}`.slice(0, 900);
    }
    if (!broken) {
      try {
        const t2 = performance.now();
        await withLimit(part.engine.call("doc.revert", { doc: part.doc, steps: part.steps }), OP_LIMIT);
        record.restoreSeconds = round((performance.now() - t2) / 1000);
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

const opFamily = (op) => (op.startsWith("moveFace") && /[+-]\d$/.test(op) ? "moveFace distance" : op.replace(/ [+-][\d.]*$|\s[+-]$/, ""));

/** A message with names and numbers taken out, so that one kind of failure is one line. */
const failureKind = (r) => kindOf(`${opFamily(r.op)} on ${r.kind}`, { status: r.status, message: r.message ?? "" });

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
  const keys = [...groups.keys()].sort();
  return [
    `## ${title}`,
    ``,
    `| ${title.startsWith("By") ? "operation" : "key"} | ops | ${OUTCOMES.join(" | ")} | seconds median / p90 / max |`,
    `|---|---|${OUTCOMES.map(() => "---").join("|")}|---|`,
    ...keys.map((k) => {
      const list = groups.get(k);
      return `| ${k} | ${list.length} | ${OUTCOMES.map((o) => list.filter((r) => r.status === o).length || "").join(" | ")} | ${timing(list.filter((r) => r.status !== "skipped"))} |`;
    }),
    ``,
  ];
}

function summarize(inDir, outDir = inDir) {
  const files = readFileSync(path.join(inDir, "results.jsonl"), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
  const ops = files.flatMap((f) => (f.ops ?? []).map((r) => ({ ...r, status: r.status === "refused" && fromLibrary(r.message) ? "exception" : r.status, file: f.id, private: f.private, multi: (f.import?.solids ?? 0) > 1 })));
  const count = (pred) => ops.filter(pred).length;
  const totals = Object.fromEntries(OUTCOMES.map((o) => [o, count((r) => r.status === o)]));
  const importFail = files.filter((f) => f.import?.status !== "ok").length;
  const tried = files.reduce((s, f) => s + (f.sampled?.bodies ?? 0), 0);
  const line = `${files.length} files (${importFail} not imported), ${tried} bodies, ${ops.length} operations: ` + OUTCOMES.map((o) => `${totals[o]} ${o}`).join(", ");
  const withRatio = ops.filter((r) => r.status === "ok" && r.ratio !== undefined && r.ratio !== null);
  const offRatio = withRatio.filter(offBand);
  const failed = ops.filter((r) => !["ok", "inapplicable", "skipped"].includes(r.status));
  const kinds = new Map();
  for (const r of failed) {
    const k = failureKind(r);
    const e = kinds.get(k) ?? { kind: k, count: 0, files: new Set(), example: null, maxSeconds: 0 };
    e.count++;
    e.files.add(r.file);
    e.maxSeconds = Math.max(e.maxSeconds, r.seconds ?? 0);
    if (!r.private && !e.example) e.example = `${r.file} body ${r.body} ${r.face}`;
    kinds.set(k, e);
  }
  const grouped = [...kinds.values()].sort((a, b) => b.count - a.count);
  const planarMoves = ops.filter((r) => opFamily(r.op) === "moveFace distance");
  const slow = ops.filter((r) => r.status !== "skipped").sort((a, b) => (b.seconds ?? 0) - (a.seconds ?? 0)).slice(0, 20);
  const perFile = files.filter((f) => !f.private && (f.import?.status !== "ok" || (f.ops ?? []).some((r) => r.status !== "ok")));
  const md = [
    `# Direct-modeling campaign`,
    ``,
    `Engine ${files[0]?.engine ?? "?"}, ${new Date().toISOString().slice(0, 16)}. Operation limit ${files[0]?.limits?.op ?? OP_LIMIT} s, file budget ${files[0]?.limits?.file ?? FILE_BUDGET} s. Seconds are those of \`feature.add\`; the state read after it and the revert are kept apart in results.jsonl. An exception is a refusal given after the geometry library raised a fault, or one naming an unexpected error.`,
    ``,
    `**${line}**`,
    ``,
    `Volume check: ${withRatio.length} ok results with a first-order expectation (area x distance, a planar face's area before and after), ${offRatio.length} outside ${RATIO_BAND.join(" to ")} of both.`,
    ``,
    ...outcomeTable("By operation", ops, (r) => r.op),
    ...outcomeTable("By operation family and face kind", ops, (r) => `${opFamily(r.op)} / ${r.kind}`),
    ...outcomeTable("Planar Move Face by distance, by kind of part", planarMoves, (r) => `${r.op} / ${r.private ? "private" : "public"} / ${r.multi ? "multi-body" : "one body"}`),
    `## Failure kinds`,
    ``,
    `| count | files | operation, face kind, outcome and message | max s | example |`,
    `|---|---|---|---|---|`,
    ...grouped.map((g) => `| ${g.count} | ${g.files.size} | ${g.kind.replace(/\|/g, "/")} | ${round(g.maxSeconds, 3)} | ${g.example ?? "private parts only"} |`),
    ``,
    `## Volume off the first-order change`,
    ``,
    `| file | op | face kind | area | dV | expected | ratio |`,
    `|---|---|---|---|---|---|---|`,
    ...offRatio
      .sort((a, b) => Math.abs(Math.log(Math.abs(b.ratio) + 1e-9)) - Math.abs(Math.log(Math.abs(a.ratio) + 1e-9)))
      .slice(0, 30)
      .map((r) => `| ${r.private ? "private part" : r.file} | ${r.op} | ${r.kind} | ${r.area} | ${r.dV} | ${r.expected} | ${r.ratio} |`),
    ``,
    `## Slowest 20`,
    ``,
    `| seconds | outcome | op | face kind | file |`,
    `|---|---|---|---|---|`,
    ...slow.map((r) => `| ${r.seconds} | ${r.status} | ${r.op} | ${r.kind} | ${r.private ? "private part" : `${r.file} body ${r.body}`} |`),
    ``,
    `## Files with a failure`,
    ``,
    `| file | bodies | faces | import | ops | ${OUTCOMES.slice(1).join(" | ")} |`,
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
        delete op.face;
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
