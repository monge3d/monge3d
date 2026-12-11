// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later

// The accuracy campaign of the simulation: verification cases with known answers (cases.mjs), each
// part built by features as the interface builds it, given its material, mesh, constraints and loads
// through the study API, solved at the automatic mesh size and at half of it, and each result read at
// the place its reference gives. Usage:
//   node sim.mjs --engine <monge3d-engine> --mesher <monge3d-mesher> --out <dir> [--only <regex>]
//                [--levels default,refined] [--case-timeout <s>]
//   node sim.mjs --summary <dir> [--out <dir>]   rewrites results.md and results.json from results.jsonl
// One engine per case and level, so that the memory reported is that run's own.
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { Engine, parseArgs, sampler, withLimit } from "./lib.mjs";
import { CASES, UNMODELLED } from "./cases.mjs";

const args = parseArgs(process.argv.slice(2));
const CASE_LIMIT = Number(args["case-timeout"] ?? 1200);
const LEVELS = (args.levels ?? "default,refined").split(",");
const ONLY = args.only ? new RegExp(args.only) : null;

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dist = (a, b) => Math.hypot(...sub(a, b));
const round = (x, digits = 4) => (Number.isFinite(x) ? Number(x.toPrecision(digits)) : null);

/** Per face of a tessellation: name, area, centre, area-weighted normal, bounding box and kind of surface. */
async function facesOf(engine, doc) {
  const mesh = await engine.tessellate(doc);
  const names = (await engine.call("doc.names", { doc })).faces;
  const kinds = new Map();
  for (const kind of ["plane", "cylinder", "cone", "sphere", "torus", "other"]) {
    for (const id of (await engine.call("select.query", { doc, kind: "face", surface: [kind] })).ids ?? []) kinds.set(id, kind);
  }
  const p = mesh.positions;
  const n = mesh.normals;
  const out = [];
  for (let k = 0; k < mesh.faceRanges.length; k += 3) {
    const [id, first, count] = [mesh.faceRanges[k], mesh.faceRanges[k + 1], mesh.faceRanges[k + 2]];
    let area = 0;
    const centre = [0, 0, 0];
    const normal = [0, 0, 0];
    const lo = [Infinity, Infinity, Infinity];
    const hi = [-Infinity, -Infinity, -Infinity];
    for (let t = first; t < first + count; t += 3) {
      const v = [mesh.indices[t], mesh.indices[t + 1], mesh.indices[t + 2]];
      const [a, b, c] = v.map((i) => [p[3 * i], p[3 * i + 1], p[3 * i + 2]]);
      const u = sub(b, a);
      const w = sub(c, a);
      const s = Math.hypot(u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]) / 2;
      area += s;
      for (let i = 0; i < 3; i++) {
        centre[i] += (s * (a[i] + b[i] + c[i])) / 3;
        normal[i] += (s * (n[3 * v[0] + i] + n[3 * v[1] + i] + n[3 * v[2] + i])) / 3;
        lo[i] = Math.min(lo[i], a[i], b[i], c[i]);
        hi[i] = Math.max(hi[i], a[i], b[i], c[i]);
      }
    }
    const length = Math.hypot(...normal);
    out.push({ id, name: names[id - 1], kind: kinds.get(id) ?? "other", area, centre: centre.map((x) => x / area), normal: normal.map((x) => x / (length || 1)), lo, hi });
  }
  return out;
}

/** What a case reads its faces and results with. */
function contextOf(engine, doc, faces) {
  const ctx = {
    engine,
    doc,
    faces,
    /** The names of the faces that pass `test`; at least one, or the case is wrong. */
    face(what, test) {
      const found = faces.filter(test).map((f) => f.name);
      if (found.length === 0) throw new Error(`no face is ${what}`);
      return found;
    },
    /** Plane faces whose outward normal is `axis` (+x, -y...) at coordinate `at` along it. */
    plane(axis, at, tolerance = 1e-3) {
      const i = "xyz".indexOf(axis[1]);
      const sign = axis[0] === "-" ? -1 : 1;
      return ctx.face(`the plane ${axis} at ${at}`, (f) => f.kind === "plane" && f.normal[i] * sign > 0.99 && Math.abs(f.centre[i] - at) <= tolerance * Math.max(1, Math.abs(at)));
    },
  };
  return ctx;
}

/** Results of one solved study, read at surface nodes or on sections. */
function readerOf(engine, doc, study) {
  let surface = null;
  const values = new Map();
  const r = {
    async positions() {
      surface ??= (await engine.call("mesh.surface", { doc, study })).positions;
      const out = [];
      for (let i = 0; i < surface.length; i += 3) out.push([surface[i], surface[i + 1], surface[i + 2]]);
      return out;
    },
    async field(name) {
      if (!values.has(name)) values.set(name, (await engine.call("results.field", { doc, study, field: name })).values);
      return values.get(name);
    },
    /** The surface nodes where `where(point)` holds, with the field's value at each. */
    async at(name, where) {
      const [points, field] = [await r.positions(), await r.field(name)];
      const out = [];
      points.forEach((pt, i) => where(pt) && out.push({ point: pt, value: field[i] }));
      if (out.length === 0) throw new Error(`no surface node of the mesh is where ${name} is read`);
      return out;
    },
    async mean(name, where) {
      const found = await r.at(name, where);
      return { value: found.reduce((s, f) => s + f.value, 0) / found.length, nodes: found.length };
    },
    async extreme(name, where, sense = 1) {
      const found = await r.at(name, where);
      return { value: found.reduce((best, f) => (sense * f.value > sense * best ? f.value : best), -sense * Infinity), nodes: found.length };
    },
    /** The value of the surface node nearest `point`, and how far it is. */
    async nearest(name, point) {
      const [points, field] = [await r.positions(), await r.field(name)];
      let best = 0;
      points.forEach((pt, i) => dist(pt, point) < dist(points[best], point) && (best = i));
      return { value: field[best], nodes: 1, offset: dist(points[best], point) };
    },
    /** On the section by the plane through `origin` normal to `normal`, the values where `where` holds, averaged. */
    async section(name, origin, normal, where) {
      const cut = await engine.call("results.section", { doc, study, field: name, origin, normal });
      const picked = [];
      for (let i = 0; i < cut.values.length; i++) {
        const pt = [cut.positions[3 * i], cut.positions[3 * i + 1], cut.positions[3 * i + 2]];
        if (where(pt)) picked.push(cut.values[i]);
      }
      if (picked.length === 0) throw new Error(`no point of the section reads ${name}`);
      return { value: picked.reduce((s, v) => s + v, 0) / picked.length, nodes: picked.length };
    },
  };
  return r;
}

async function runCase(c, level, engineBin, mesherBin) {
  const engine = new Engine(engineBin, mesherBin);
  const memory = sampler(engine.child.pid);
  const record = { case: c.id, level, status: "ok" };
  try {
    await withLimit(
      (async () => {
        await engine.call("hello", {});
        const { doc } = await engine.call("doc.create", { name: c.id });
        for (const [type, params] of c.features) await engine.call("feature.add", { doc, type, params });
        const material = { category: "Verification", color: [0.6, 0.6, 0.6], ...c.material };
        await engine.call("material.save", { doc, material });
        await engine.call("material.assign", { doc, part: true, bodies: [], material: material.name });
        const state = await engine.call("doc.state", { doc });
        const ctx = contextOf(engine, doc, await facesOf(engine, doc));
        ctx.bodies = state.bodies.map((b) => b.name);
        const study = { name: "Verification", ...c.study(ctx) };
        await engine.call("study.save", { doc, study });
        if (level !== "default") {
          // Neither `defaultSize` nor the size a report gives is that of the elements of a thin body, which
          // the automatic mesh puts two deep across its thickness: the size halved is the edge of the regular
          // tetrahedron of the default mesh's mean volume, V = h^3 / (6 sqrt 2).
          const first = await engine.call("mesh.generate", { doc, study: study.name });
          const used = Math.min(...(first.bodies ?? []).filter((b) => b.elements > 0).map((b) => Math.cbrt((6 * Math.SQRT2 * b.volume) / b.elements)));
          await engine.call("mesh.clear", { doc, study: study.name });
          const refined = c.refine ? c.refine(study.mesh, used, ctx) : { ...study.mesh, size: used / 2 };
          study.mesh = refined;
          await engine.call("study.save", { doc, study });
        }
        const t0 = performance.now();
        const meshed = await engine.call("mesh.generate", { doc, study: study.name });
        const t1 = performance.now();
        if ((meshed.failed ?? []).length) throw new Error(`mesh: ${meshed.failed.map((f) => f.message).join("; ")}`);
        const solved = await engine.call("solve.run", { doc, study: study.name });
        const t2 = performance.now();
        const bodies = meshed.bodies ?? [];
        Object.assign(record, {
          size: Math.min(...bodies.map((b) => b.size).filter(Number.isFinite)),
          meshSettings: study.mesh,
          elements: bodies.reduce((s, b) => s + (b.elements ?? 0), 0),
          nodes: bodies.reduce((s, b) => s + (b.nodes ?? 0), 0),
          unknowns: solved.unknowns,
          method: solved.method,
          meshSeconds: round((t1 - t0) / 1000, 3),
          solveSeconds: round((t2 - t1) / 1000, 3),
        });
        if (solved.contact) record.contact = { iterations: solved.contact.iterations };
        const reader = readerOf(engine, doc, study.name);
        reader.summary = solved;
        record.measures = [];
        for (const m of c.measures) {
          const tolerance = m.tolerance?.[level] ?? (level === "default" ? 2 : 0.5);
          const entry = { name: m.name, unit: m.unit, reference: m.reference, tolerance };
          try {
            const read = await m.read(reader, ctx);
            const value = read.value * (m.scale ?? 1);
            const error = m.reference === 0 ? value : ((value - m.reference) / Math.abs(m.reference)) * 100;
            Object.assign(entry, { value: round(value, 6), error: round(error, 4), nodes: read.nodes, ...(read.offset !== undefined ? { offset: round(read.offset, 3) } : {}), within: Math.abs(error) <= tolerance });
          } catch (error) {
            Object.assign(entry, { failed: String(error.refusal ?? error.message) });
          }
          record.measures.push(entry);
        }
      })(),
      CASE_LIMIT,
    );
  } catch (error) {
    record.status = error.timeout ? "timeout" : error.crash ? "crash" : "failed";
    record.message = String(error.refusal ?? error.message).slice(0, 400);
    if (error.crash) record.stderr = engine.stderr.slice(-600);
  } finally {
    record.memoryMiB = memory.take();
    memory.stop();
    engine.kill();
  }
  return record;
}

const fmt = (x) => (x === null || x === undefined ? "" : Math.abs(x) >= 1e4 || (Math.abs(x) < 1e-2 && x !== 0) ? x.toExponential(3) : String(round(x, 5)));

function summarise(records, outDir) {
  const byCase = new Map();
  for (const r of records) {
    if (!byCase.has(r.case)) byCase.set(r.case, {});
    byCase.get(r.case)[r.level] = r;
  }
  const rows = [];
  const flagged = [];
  let md = "# Simulation accuracy campaign\n\n";
  md += "Error = (value - reference) / |reference|. A measure is flagged when its error passes its tolerance at that mesh.\n\n";
  md += "| Case | Measure | Reference | Default | Err % | Refined | Err % | Tol % (def/ref) | Elements (def/ref) | Solve s (def/ref) | MiB (def/ref) |\n|---|---|---|---|---|---|---|---|---|---|---|\n";
  for (const c of CASES) {
    const runs = byCase.get(c.id);
    if (!runs) continue;
    const d = runs.default;
    const f = runs.refined;
    const names = c.measures.map((m) => m.name);
    for (const name of names) {
      const md0 = d?.measures?.find((m) => m.name === name);
      const mf = f?.measures?.find((m) => m.name === name);
      const ref = (md0 ?? mf)?.reference ?? c.measures.find((m) => m.name === name).reference;
      const unit = c.measures.find((m) => m.name === name).unit;
      const cell = (run, m) => (run?.status !== "ok" ? run?.status ?? "" : m?.failed ? "failed" : fmt(m?.value));
      const err = (m) => (m && Number.isFinite(m.error) ? `${m.within ? "" : "**"}${fmt(m.error)}${m.within ? "" : "**"}` : "");
      md += `| ${c.id} | ${name} (${unit}) | ${fmt(ref)} | ${cell(d, md0)} | ${err(md0)} | ${cell(f, mf)} | ${err(mf)} | ${md0?.tolerance ?? ""}/${mf?.tolerance ?? ""} | ${d?.elements ?? ""}/${f?.elements ?? ""} | ${d?.solveSeconds ?? ""}/${f?.solveSeconds ?? ""} | ${d?.memoryMiB ?? ""}/${f?.memoryMiB ?? ""} |\n`;
      const row = { case: c.id, measure: name, unit, reference: ref, default: md0 ?? null, refined: mf ?? null };
      rows.push(row);
      for (const [level, m, run] of [["default", md0, d], ["refined", mf, f]]) {
        if (run && (run.status !== "ok" || m?.failed || m?.within === false)) flagged.push({ case: c.id, measure: name, level, error: m?.error ?? null, status: run.status, message: run.message ?? m?.failed });
      }
    }
  }
  md += "\n## Failed runs\n\n";
  for (const r of records.filter((r) => r.status !== "ok")) md += `- ${r.case} ${r.level}: ${r.status}: ${r.message}\n`;
  md += "\n## Not modelled\n\n";
  for (const u of UNMODELLED) md += `- ${u.id}: ${u.reason}\n`;
  md += "\n## Sources\n\n";
  for (const c of CASES) md += `- ${c.id}: ${c.title}. ${c.source}\n`;
  writeFileSync(path.join(outDir, "results.md"), md);
  writeFileSync(path.join(outDir, "results.json"), JSON.stringify({ rows, flagged: flagged.sort((a, b) => Math.abs(b.error ?? 1e9) - Math.abs(a.error ?? 1e9)), unmodelled: UNMODELLED }, null, 1) + "\n");
  return { measures: rows.length, flagged: flagged.length };
}

const outDir = args.out ?? args.summary;
if (!outDir) throw new Error("--out <dir> is needed");
mkdirSync(outDir, { recursive: true });
const jsonl = path.join(outDir, "results.jsonl");
if (args.summary) {
  const records = readFileSync(path.join(args.summary, "results.jsonl"), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
  const totals = summarise(records, outDir);
  console.log(`${totals.measures} measures, ${totals.flagged} flagged`);
} else {
  writeFileSync(jsonl, "");
  const cases = CASES.filter((c) => !ONLY || ONLY.test(c.id));
  const records = [];
  let done = 0;
  for (const c of cases) {
    for (const level of LEVELS) {
      const record = await runCase(c, level, args.engine, args.mesher);
      records.push(record);
      appendFileSync(jsonl, JSON.stringify(record) + "\n");
      const brief = (record.measures ?? []).map((m) => `${m.name} ${m.failed ? "failed" : `${fmt(m.error)}%`}`).join(", ");
      console.log(`${++done}/${cases.length * LEVELS.length} ${c.id} ${level}: ${record.status}${record.message ? ` (${record.message.slice(0, 160)})` : ""} ${brief} [${record.elements ?? "?"} el, ${record.solveSeconds ?? "?"} s, ${record.memoryMiB} MiB]`);
    }
  }
  const totals = summarise(records, outDir);
  console.log(`${cases.length} cases, ${totals.measures} measures, ${totals.flagged} flagged`);
}
