// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later

// The STEP campaign: every file of the corpus through the engine protocol, as the interface calls
// it, in an engine process of its own. Usage:
//   node run.mjs --engine <monge3d-engine> --mesher <monge3d-mesher> --out <dir> [--only <regex>]
//                [--corpus <dir>] [--local <dir>] [--file-timeout <s>] [--solver-report]
//   --solver-report keeps the engine's memory lines of each solve (`MONGE3D_SOLVER_REPORT`) in its stage.
//   node run.mjs --summary <dir>       rewrites results.md and results.json from results.jsonl
// Never a verdict: it lists what fails, each stage with its time, memory and message.
import { appendFileSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { corpusFiles, Engine as Wire, faceGeometry, kindOf, parseArgs, sampler, withLimit } from "./lib.mjs";

const args = parseArgs(process.argv.slice(2));
const CAP_MIB = 2048;
const STAGES = ["import", "check", "display", "mesh", "static", "modal"];
// Seconds; the mesher has its own limit of 300 s per body, so the mesh stage gets more.
const STAGE_LIMIT = { import: 180, check: 60, display: 120, mesh: 420, static: 300, modal: 300 };

class Engine extends Wire {
  constructor(binary, mesher) {
    super(binary, mesher, args["solver-report"] ? { MONGE3D_SOLVER_REPORT: "1" } : {});
  }
}

// --- One file --------------------------------------------------------------------------------

/** For each solid body, its largest planar face held (the largest face without one), the face farthest from it loaded. */
function supportAndLoad(bodies, names, planar, geometry) {
  const fixed = [];
  const loaded = [];
  for (const body of bodies) {
    if (!(body.stats?.volume > 0)) continue;
    const ids = Array.from({ length: body.faceCount }, (_, i) => body.firstFace + i).filter((id) => geometry.has(id));
    if (ids.length < 2) continue;
    const byArea = (list) => list.reduce((best, id) => (geometry.get(id).area > geometry.get(best).area ? id : best), list[0]);
    const flat = ids.filter((id) => planar.has(id));
    const hold = byArea(flat.length > 0 ? flat : ids);
    const at = geometry.get(hold).centre;
    const far = ids.filter((id) => id !== hold).reduce((best, id) => (Math.hypot(...geometry.get(id).centre.map((x, i) => x - at[i])) > Math.hypot(...geometry.get(best).centre.map((x, i) => x - at[i])) ? id : best));
    fixed.push(names[hold - 1]);
    loaded.push(names[far - 1]);
  }
  return { fixed, loaded };
}

const study = (name, type, fixed, loaded) => ({
  name,
  type,
  bodies: [],
  mesh: { size: null, spanAngle: "coarse", growthRate: 1.85, controls: [] },
  constraints: [{ name: "Fixed", type: "fixed", faces: fixed }],
  loads: type === "modal" ? [] : [{ name: "Force", type: "force", faces: loaded, mode: "normal", magnitude: 100 }],
  ...(type === "modal" ? { modes: { count: 6, low: null, high: null } } : {}),
});

async function runFile(file, engineBin, mesherBin) {
  const engine = new Engine(engineBin, mesherBin);
  const memory = sampler(engine.child.pid);
  const result = { stages: {} };
  const ctx = {};
  const content = readFileSync(file).toString("utf8");
  result.bytes = statSync(file).size;

  const stage = async (name, body) => {
    const started = performance.now();
    const record = { status: "ok" };
    try {
      Object.assign(record, (await withLimit(body(), STAGE_LIMIT[name])) ?? {});
    } catch (error) {
      if (error.timeout) {
        record.status = "timeout";
        engine.kill();
      } else if (error.crash) {
        record.status = "crash";
        record.message = error.crash.signal ? `engine killed by ${error.crash.signal}` : `engine exited with ${error.crash.code}`;
        record.stderr = engine.stderr.split("\n").filter(Boolean).slice(-3).join(" | ").slice(0, 400);
      } else if (error.refusal !== undefined) {
        record.status = "error";
        record.message = error.refusal;
        record.silent = !error.refusal.trim();
        if (error.tainted) record.tainted = true;
      } else {
        record.status = "error";
        record.message = error.message;
        record.silent = Boolean(error.silent);
      }
    }
    record.seconds = Number(((performance.now() - started) / 1000).toFixed(2));
    record.peakMiB = memory.take();
    if (engine.reports.length) record.report = engine.reports.splice(0);
    result.stages[name] = record;
    return record.status === "ok";
  };
  const fail = (message, silent) => Object.assign(new Error(message), { silent });

  try {
    await engine.call("hello", {});
    const go =
      (await stage("import", async () => {
        const { doc } = await engine.call("doc.create", {});
        const imported = await engine.call("doc.importStep", { doc, content, name: path.basename(file) });
        const out = {};
        ctx.doc = doc;
        if (imported.assembly) {
          out.assembly = imported.counts ?? true;
          const single = await engine.call("doc.create", {});
          ctx.doc = single.doc;
          await engine.call("feature.add", { doc: ctx.doc, type: "importedBody", params: { format: "step", content, expressionNames: {} } });
        }
        const state = await engine.call("doc.state", { doc: ctx.doc });
        ctx.state = state;
        const errors = (state.features ?? []).map((f) => f.error).filter(Boolean);
        const solids = (state.bodies ?? []).filter((b) => b.stats?.volume > 0);
        out.bodies = (state.bodies ?? []).length;
        out.solids = solids.length;
        out.faces = state.stats?.faces ?? 0;
        if (solids.length === 0) throw fail(errors[0] ?? "no solid body, and no message", errors.length === 0);
        return out;
      })) &&
      (await stage("check", async () => {
        const invalid = ctx.state.bodies.filter((b) => b.stats && b.stats.valid === false).length;
        if (invalid > 0) throw fail(`${invalid} of ${ctx.state.bodies.length} bodies invalid`, false);
        return {};
      })) &&
      (await stage("display", async () => {
        const mesh = await engine.tessellate(ctx.doc);
        ctx.geometry = faceGeometry(mesh);
        const triangles = mesh.indices.length / 3;
        if (triangles === 0) throw fail("no triangle drawn, and no message", true);
        return { triangles };
      })) &&
      (await stage("mesh", async () => {
        const names = (await engine.call("doc.names", { doc: ctx.doc })).faces;
        const planar = new Set((await engine.call("select.query", { doc: ctx.doc, kind: "face", surface: ["plane"] })).ids ?? []);
        const { fixed, loaded } = supportAndLoad(ctx.state.bodies, names, planar, ctx.geometry);
        if (fixed.length === 0) throw fail("no solid body with two faces to hold and load", false);
        ctx.fixed = fixed;
        ctx.loaded = loaded;
        await engine.call("study.save", { doc: ctx.doc, study: study("Campaign", "linearStatics", fixed, loaded) });
        const report = await engine.call("mesh.generate", { doc: ctx.doc, study: "Campaign" });
        const elements = (report.bodies ?? []).reduce((sum, b) => sum + (b.elements ?? 0), 0);
        const failed = report.failed ?? [];
        if (failed.length > 0) {
          const message = failed.map((f) => f.message ?? "").find((m) => m.trim()) ?? "";
          throw fail(message || `${failed.length} bodies failed to mesh, and no message`, !message);
        }
        if (elements === 0) throw fail("no element, and no message", true);
        const recovered = (report.bodies ?? []).filter((b) => b.recovery).map((b) => `${b.body}: ${b.recovery}`);
        const quality = (report.bodies ?? []).map((b) => b.quality ?? {});
        const worst = {
          jacobianMin: Math.min(...quality.map((q) => q.jacobianMin ?? 1)),
          aspectMax: Math.max(...quality.map((q) => q.aspectMax ?? 0)),
          straightened: quality.reduce((sum, q) => sum + (q.straightened ?? 0), 0),
        };
        return { elements, nodes: (report.bodies ?? []).reduce((sum, b) => sum + (b.nodes ?? 0), 0), quality: worst, ...(recovered.length ? { recovered } : {}) };
      })) &&
      (await stage("static", async () => {
        const solved = await engine.call("solve.run", { doc: ctx.doc, study: "Campaign" });
        const summary = await engine.call("results.summary", { doc: ctx.doc, study: "Campaign" });
        const max = summary.fields?.displacement?.max;
        if (!Number.isFinite(max) || max <= 0) throw fail(`displacement ${max}, and no message`, true);
        return { unknowns: summary.unknowns ?? solved.unknowns, method: summary.method ?? solved.method, maxDisplacement: max };
      }));
    if (go) {
      await stage("modal", async () => {
        await engine.call("study.save", { doc: ctx.doc, study: study("Campaign modes", "modal", ctx.fixed, ctx.loaded) });
        const solved = await engine.call("solve.run", { doc: ctx.doc, study: "Campaign modes" });
        const modes = (solved.modes ?? []).map((m) => (typeof m === "number" ? m : m.frequency));
        if (modes.length === 0 || !modes.every(Number.isFinite)) throw fail(`modes ${JSON.stringify(modes).slice(0, 80)}, and no message`, true);
        return { frequencies: modes.map((f) => Number(f.toPrecision(4))) };
      });
    }
  } catch (error) {
    result.stages.import = { status: "crash", message: String(error.message), stderr: engine.stderr.slice(-400) };
  }
  memory.stop();
  engine.kill();
  return result;
}

const LEVEL_CLASS = { 1: "simple", 2: "medium", 3: "complex" };

const classOf = (r) => {
  if (r.level !== undefined) return LEVEL_CLASS[r.level] ?? `level ${r.level}`;
  const imp = r.stages.import ?? {};
  if (imp.status !== "ok") return "-";
  if ((imp.assembly?.parts ?? 0) > 1 || imp.solids > 1) return "assembly";
  return imp.faces < 50 ? "simple" : imp.faces < 300 ? "medium" : "complex";
};

// --- Report ----------------------------------------------------------------------------------

function summarize(outDir) {
  const rows = readFileSync(path.join(outDir, "results.jsonl"), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
  const count = (pred) => rows.filter(pred).length;
  const failedAt = (r) => STAGES.find((s) => r.stages[s] && r.stages[s].status !== "ok");
  const anyStatus = (r, status) => Object.values(r.stages).some((s) => s.status === status);
  const silent = count((r) => Object.values(r.stages).some((s) => s.silent));
  const over = count((r) => (r.peakMiB ?? 0) > CAP_MIB);
  const totals = {
    files: rows.length,
    importFail: count((r) => failedAt(r) === "import"),
    invalid: count((r) => failedAt(r) === "check"),
    displayFail: count((r) => failedAt(r) === "display"),
    meshFail: count((r) => failedAt(r) === "mesh"),
    solveFail: count((r) => failedAt(r) === "static" || failedAt(r) === "modal"),
    silent,
    crash: count((r) => anyStatus(r, "crash")),
    timeout: count((r) => anyStatus(r, "timeout")),
    over2GiB: over,
    allOk: count((r) => STAGES.every((s) => r.stages[s]?.status === "ok")),
  };
  const line = `${totals.files} files, ${totals.importFail} import fail, ${totals.meshFail} mesh fail, ${totals.solveFail} solve fail, ${totals.silent} silent, ${totals.crash} crash` + ` (also ${totals.invalid} invalid, ${totals.displayFail} display fail, ${totals.timeout} timeout, ${totals.over2GiB} over 2 GiB, ${totals.allOk} all stages ok)`;
  const kinds = new Map();
  for (const r of rows) {
    const s = failedAt(r);
    if (!s) continue;
    const k = kindOf(s, r.stages[s]);
    const entry = kinds.get(k) ?? { kind: k, count: 0, files: [] };
    entry.count++;
    if (!r.private) entry.files.push(r.id);
    kinds.set(k, entry);
  }
  const grouped = [...kinds.values()].sort((a, b) => b.count - a.count);
  const cell = (r, s) => {
    const x = r.stages[s];
    if (!x) return "";
    const extra = s === "mesh" && x.elements ? ` ${x.elements} el` : s === "display" && x.triangles ? ` ${x.triangles} tri` : "";
    return `${x.status === "ok" ? "ok" : x.status.toUpperCase()}${x.silent ? " SILENT" : ""} ${x.seconds}s ${x.peakMiB}M${extra}`;
  };
  const shown = rows.filter((r) => !r.private);
  const md = [
    `# STEP campaign`,
    ``,
    `Engine ${rows[0]?.engine ?? "?"}, ${new Date().toISOString().slice(0, 16)}. Stage cells: status, seconds, peak resident MiB (engine and meshers), so far in the file's process.`,
    ``,
    `**${line}**`,
    ``,
    `## Failure kinds`,
    ``,
    `| count | first failing stage and message | files |`,
    `|---|---|---|`,
    ...grouped.map((g) => `| ${g.count} | ${g.kind.replace(/\|/g, "/")} | ${g.files.slice(0, 6).join(", ")}${g.files.length > 6 ? ", ..." : ""} |`),
    ``,
    `## Files`,
    ``,
    `| file | class | bodies | faces | ${STAGES.join(" | ")} | 2 GiB |`,
    `|---|---|---|---|${STAGES.map(() => "---").join("|")}|---|`,
    ...shown.map((r) => `| ${r.id} | ${r.class} | ${r.stages.import?.solids ?? ""} | ${r.stages.import?.faces ?? ""} | ${STAGES.map((s) => cell(r, s)).join(" | ")} | ${(r.peakMiB ?? 0) > CAP_MIB ? `over at ${r.over2GiBAt}` : "fits"} |`),
    ``,
    rows.length > shown.length ? `Private files (local-step/): ${rows.length - shown.length}, counted above, not listed.` : ``,
  ].join("\n");
  writeFileSync(path.join(outDir, "results.md"), md + "\n");
  const publicRows = rows.map((r) => (r.private ? { private: true, class: r.class, failedAt: failedAt(r) ?? null } : r));
  writeFileSync(path.join(outDir, "results.json"), JSON.stringify({ totals, summary: line, kinds: grouped, files: publicRows }, null, 1) + "\n");
  console.log(line);
  for (const g of grouped.slice(0, 12)) console.log(`  ${g.count} x ${g.kind}`);
}

async function main() {
  if (args.summary) return summarize(args.summary);
  const outDir = args.out;
  mkdirSync(outDir, { recursive: true });
  const jsonl = path.join(outDir, "results.jsonl");
  writeFileSync(jsonl, "");
  const only = args.only ? new RegExp(args.only) : null;
  const files = corpusFiles(args.corpus, args.local ?? "/work/local-step").filter((f) => !only || only.test(f.id));
  const probe = new Engine(args.engine, args.mesher);
  const hello = await probe.call("hello", {}).catch(() => ({}));
  probe.kill();
  const fileLimit = Number(args["file-timeout"] ?? 1440);
  for (const [i, f] of files.entries()) {
    const started = performance.now();
    const r = await withLimit(runFile(f.file, args.engine, args.mesher), fileLimit).catch(() => ({ stages: { import: { status: "timeout", message: "file limit" } } }));
    r.id = f.private ? `private-${i}` : f.id;
    r.private = f.private;
    if (f.level !== undefined) r.level = f.level;
    r.engine = hello.engineVersion;
    r.class = classOf(r);
    r.peakMiB = Math.max(0, ...Object.values(r.stages).map((s) => s.peakMiB ?? 0));
    const over = STAGES.find((s) => (r.stages[s]?.peakMiB ?? 0) > CAP_MIB);
    if (over) r.over2GiBAt = over;
    r.seconds = Number(((performance.now() - started) / 1000).toFixed(1));
    if (f.private) for (const s of Object.values(r.stages)) delete s.stderr;
    appendFileSync(jsonl, JSON.stringify(r) + "\n");
    const failed = STAGES.find((s) => r.stages[s] && r.stages[s].status !== "ok");
    console.log(`${i + 1}/${files.length} ${r.id}: ${failed ? `${failed} ${r.stages[failed].status}` : "ok"} ${r.seconds}s ${r.peakMiB}M`);
  }
  summarize(outDir);
}

await main();
