// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later

// The drawing campaign: every part of the corpus on one sheet, as the interface would lay it out: front,
// top and right views, an isometric view, a section through the middle of the front view, a detail of
// its centre, hidden lines turned on and off; the sheet exported in PDF, SVG and DXF and each file read
// back by the readers below, which share no code with the engine's writers. Usage:
//   node drawing.mjs --engine <monge3d-engine> --mesher <monge3d-mesher> --out <dir> [--only <regex>]
//                    [--corpus <dir>] [--local <dir>] [--stage-timeout <s>] [--file-budget <s>]
//   node drawing.mjs --summary <dir>       rewrites results.md and results.json from results.jsonl
// Checks, each counted apart from the stages: the visible lines of a view span the part's projected box;
// a section's regions add up to the area of the solid's cut, worked out from the tessellation; hidden lines
// leave the visible ones alone; two projections agree; no open end in the visible lines; the three files
// finite, on their sheet, and SVG and DXF holding as many items on each layer.
// Never a verdict: it lists what fails, grouped by kind.
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { corpusFiles, cross, dot, Engine, kindOf, parseArgs, quantile, round, sampler, scrubbed, sub, withLimit } from "./lib.mjs";

const args = parseArgs(process.argv.slice(2));
const STAGE_LIMIT = Number(args["stage-timeout"] ?? 240);
const FILE_BUDGET = Number(args["file-budget"] ?? 900);
const STAGES = ["import", "tessellate", "views", "hidden", "section", "detail", "project", "pdf", "svg", "dxf"];
const CHECKS = ["box", "sectionArea", "hiddenKeepsVisible", "hiddenOffEmpty", "stable", "openEnds", "pdfRead", "svgRead", "dxfRead", "svgDxfAgree", "explosion"];
const VIEWS = ["front", "top", "right", "iso"];
const SHEET = { size: "A0", orientation: "landscape", projection: "third", units: "mm", scale: 1 };
const SHEET_SIZE = [1189, 841];
const EXPORT = { pdf: 1, svg: 0, dxf: 2 };
const VISIBLE = ["visibleSharp", "visibleSmooth", "visibleSilhouette"];
const HIDDEN = ["hiddenSharp", "hiddenSmooth", "hiddenSilhouette"];

// --- Geometry of the lines ----------------------------------------------------------------------

/** A curve as points along it: whole circles and ellipses closed, arcs from their start to their end. */
function samples(c) {
  if (c.type === "line") return [c.start, c.end];
  if (c.type === "polyline") return c.points;
  const radial = c.type === "circle" ? [c.radius, c.radius] : [c.majorRadius, c.minorRadius];
  const rot = c.rotation ?? 0;
  const at = (t) => {
    const [x, y] = [radial[0] * Math.cos(t), radial[1] * Math.sin(t)];
    return [c.center[0] + x * Math.cos(rot) - y * Math.sin(rot), c.center[1] + x * Math.sin(rot) + y * Math.cos(rot)];
  };
  let [a, b] = [c.startAngle, c.endAngle];
  // Degrees or radians: whichever puts the first sample on the curve's start.
  const off = (t) => Math.hypot(...sub([...at(t), 0], [...c.start, 0]));
  if (off((a * Math.PI) / 180) < off(a)) [a, b] = [(a * Math.PI) / 180, (b * Math.PI) / 180];
  if (b <= a) b += 2 * Math.PI;
  const n = Math.max(8, Math.ceil(((b - a) / (2 * Math.PI)) * 64));
  return Array.from({ length: n + 1 }, (_, i) => at(a + ((b - a) * i) / n));
}

const finiteCurve = (c) => samples(c).every((p) => Number.isFinite(p[0]) && Number.isFinite(p[1]));

function boxOf2(points) {
  const lo = [Infinity, Infinity];
  const hi = [-Infinity, -Infinity];
  for (const p of points) for (let k = 0; k < 2; k++) [lo[k], hi[k]] = [Math.min(lo[k], p[k]), Math.max(hi[k], p[k])];
  return [lo, hi];
}

/** Ends of visible curves that meet neither another end nor another curve (a T where a line goes behind). */
function openEnds(curves, tol) {
  const segments = [];
  curves.forEach((c, id) => {
    const s = samples(c);
    for (let i = 0; i + 1 < s.length; i++) segments.push({ id, a: s[i], b: s[i + 1] });
  });
  const cell = Math.max(tol * 8, 1e-6);
  const grid = new Map();
  const key = (x, y) => `${Math.floor(x / cell)},${Math.floor(y / cell)}`;
  for (const seg of segments) {
    const [lo, hi] = boxOf2([seg.a, seg.b]);
    const span = Math.max((hi[0] - lo[0]) / cell, (hi[1] - lo[1]) / cell);
    if (span > 64) {
      // Long segments go in a list of their own, checked against every end.
      (grid.get("long") ?? grid.set("long", []).get("long")).push(seg);
      continue;
    }
    for (let x = Math.floor((lo[0] - tol) / cell); x <= Math.floor((hi[0] + tol) / cell); x++)
      for (let y = Math.floor((lo[1] - tol) / cell); y <= Math.floor((hi[1] + tol) / cell); y++) {
        const k = `${x},${y}`;
        (grid.get(k) ?? grid.set(k, []).get(k)).push(seg);
      }
  }
  const distance = (p, { a, b }) => {
    const d = [b[0] - a[0], b[1] - a[1]];
    const len = d[0] * d[0] + d[1] * d[1];
    const t = len > 0 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * d[0] + (p[1] - a[1]) * d[1]) / len)) : 0;
    return Math.hypot(p[0] - a[0] - t * d[0], p[1] - a[1] - t * d[1]);
  };
  let open = 0;
  curves.forEach((c, id) => {
    if (Math.hypot(c.start[0] - c.end[0], c.start[1] - c.end[1]) <= tol) return;
    for (const p of [c.start, c.end]) {
      const near = [...(grid.get(key(p[0], p[1])) ?? []), ...(grid.get("long") ?? [])];
      if (!near.some((seg) => seg.id !== id && distance(p, seg) <= tol)) open++;
    }
  });
  return open;
}

const countsOf = (laid) => Object.fromEntries(Object.entries(laid.curves).map(([k, v]) => [k, v.length]));
const lengthOf = (laid, cats) => cats.reduce((sum, k) => sum + (laid.curves[k] ?? []).reduce((s, c) => s + (c.length ?? 0), 0), 0);
const visibleOf = (laid) => VISIBLE.flatMap((k) => laid.curves[k] ?? []);

// --- Geometry of the tessellation ---------------------------------------------------------------

function triangles(mesh) {
  const p = mesh.positions;
  const n = mesh.normals;
  const out = [];
  for (let t = 0; t < mesh.indices.length; t += 3) {
    const ids = [mesh.indices[t], mesh.indices[t + 1], mesh.indices[t + 2]];
    const v = ids.map((i) => [p[3 * i], p[3 * i + 1], p[3 * i + 2]]);
    let normal = cross(sub(v[1], v[0]), sub(v[2], v[0]));
    // The winding of a reversed face may not follow its outward normal; the vertex normals do.
    const given = ids.reduce((s, i) => [s[0] + n[3 * i], s[1] + n[3 * i + 1], s[2] + n[3 * i + 2]], [0, 0, 0]);
    if (dot(normal, given) < 0) [v[1], v[2]] = [v[2], v[1]];
    normal = cross(sub(v[1], v[0]), sub(v[2], v[0]));
    out.push({ v, normal });
  }
  return out;
}

/** The area of the cut of the closed tessellation by the plane `x . n = c`: each triangle that crosses it gives an oriented segment. */
function sectionArea(tris, n, c) {
  let twice = 0;
  for (const { v, normal } of tris) {
    const d = v.map((x) => dot(x, n) - c);
    const cut = [];
    for (let i = 0; i < 3; i++) {
      const [a, b] = [i, (i + 1) % 3];
      if ((d[a] < 0 && d[b] >= 0) || (d[a] >= 0 && d[b] < 0)) {
        const t = d[a] / (d[a] - d[b]);
        cut.push(v[a].map((x, k) => x + t * (v[b][k] - x)));
      }
    }
    if (cut.length !== 2) continue;
    let [p, q] = cut;
    if (dot(sub(q, p), cross(n, normal)) < 0) [p, q] = [q, p];
    twice += dot(cross(p, q), n);
  }
  return Math.abs(twice) / 2;
}

function projectedBox(positions, right, up) {
  const lo = [Infinity, Infinity];
  const hi = [-Infinity, -Infinity];
  for (let i = 0; i < positions.length; i += 3) {
    const x = [positions[i], positions[i + 1], positions[i + 2]];
    const uv = [dot(x, right), dot(x, up)];
    for (let k = 0; k < 2; k++) [lo[k], hi[k]] = [Math.min(lo[k], uv[k]), Math.max(hi[k], uv[k])];
  }
  return [lo, hi];
}

// --- Readers of the files ----------------------------------------------------------------------

const badNumber = /\b(nan|-?inf(inity)?)\b/i;

/** Uncompressed PDF: its pages, path operators and every coordinate of the content streams on the MediaBox. */
function readPdf(bytes) {
  const text = bytes.toString("latin1");
  const out = { ok: true, problems: [] };
  if (!text.startsWith("%PDF-")) out.problems.push("no %PDF header");
  const start = text.match(/startxref\s+(\d+)\s+%%EOF\s*$/);
  if (!start || !text.startsWith("xref", Number(start[1]))) out.problems.push("startxref does not point at the xref");
  const box = text.match(/\/MediaBox \[0 0 ([\d.]+) ([\d.]+)\]/);
  // The pages draw in millimetres under a `cm` from points.
  const [w, h] = box ? [(Number(box[1]) * 25.4) / 72, (Number(box[2]) * 25.4) / 72] : [Infinity, Infinity];
  out.pages = (text.match(/\/Type \/Page\b/g) ?? []).length;
  out.ops = { m: 0, l: 0, c: 0, re: 0, f: 0, S: 0, Tj: 0 };
  let outside = 0;
  const streams = /<< \/Length (\d+) >>\nstream\n/g;
  for (let m; (m = streams.exec(text)); ) {
    const length = Number(m[1]);
    const body = text.slice(m.index + m[0].length, m.index + m[0].length + length);
    if (!text.startsWith("endstream", m.index + m[0].length + length) && !text.startsWith("\nendstream", m.index + m[0].length + length)) out.problems.push("a stream's /Length is wrong");
    if (/BT|\bre\b| m\n/.test(body) === false) continue;
    if (badNumber.test(body)) out.problems.push("NaN or infinity in a content stream");
    const stack = [];
    for (const token of body.replace(/\(([^\\)]|\\.)*\)|<[0-9A-Fa-f]*>/g, " () ").split(/\s+/)) {
      if (/^-?[\d.]+$/.test(token)) {
        stack.push(Number(token));
        continue;
      }
      if (token in out.ops) out.ops[token]++;
      if (token === "m" || token === "l" || token === "c") {
        for (let i = 0; i + 1 < stack.length; i += 2) if (stack[i] < -1 || stack[i] > w + 1 || stack[i + 1] < -1 || stack[i + 1] > h + 1) outside++;
      }
      stack.length = 0;
    }
  }
  if (outside > 0) out.problems.push(`${outside} path points off the page`);
  if (out.ops.m === 0) out.problems.push("no path drawn");
  out.ok = out.problems.length === 0;
  return out;
}

/** SVG: the items of each layer group, and the coordinates of lines and of path moves and lines on the viewBox. */
function readSvg(bytes) {
  const text = bytes.toString("utf8");
  const out = { problems: [], layers: {} };
  const view = text.match(/viewBox="0 0 ([\d.]+) ([\d.]+)"/);
  if (!view) out.problems.push("no viewBox");
  const [w, h] = view ? [Number(view[1]), Number(view[2])] : [Infinity, Infinity];
  if (badNumber.test(text.replace(/<text[^>]*>[^<]*<\/text>/g, ""))) out.problems.push("NaN or infinity");
  let outside = 0;
  const off = (x, y) => x < -1 || x > w + 1 || y < -1 || y > h + 1;
  for (const g of text.matchAll(/<g id="([A-Z]+)"[^>]*>([\s\S]*?)<\/g>/g)) {
    const items = g[2].match(/<(line|path|text|polygon|polyline|circle|ellipse)\b[^>]*>/g) ?? [];
    out.layers[g[1]] = items.filter((i) => !i.startsWith("<text")).length;
    for (const item of items) {
      if (item.startsWith("<line")) {
        const n = ["x1", "y1", "x2", "y2"].map((a) => Number(item.match(new RegExp(` ${a}="([^"]+)"`))?.[1]));
        if (off(n[0], n[1]) || off(n[2], n[3])) outside++;
      } else if (item.startsWith("<path")) {
        for (const m of (item.match(/ d="([^"]*)"/)?.[1] ?? "").matchAll(/[ML]\s*(-?[\d.e+-]+)[ ,](-?[\d.e+-]+)/g)) if (off(Number(m[1]), Number(m[2]))) outside++;
      }
    }
  }
  if (outside > 0) out.problems.push(`${outside} points off the sheet`);
  if (!out.layers.VISIBLE) out.problems.push("no visible line");
  out.ok = out.problems.length === 0;
  return out;
}

/** DXF: the group codes of ENTITIES, counted by type and layer, every coordinate finite and on the sheet. */
function readDxf(bytes) {
  const lines = bytes.toString("utf8").split(/\r?\n/);
  const out = { problems: [], types: {}, layers: {} };
  if (lines.length % 2 === 0 && lines[lines.length - 1] !== "") out.problems.push("odd group code pairs");
  let inEntities = false;
  let current = null;
  let outside = 0;
  let bad = 0;
  const close = () => {
    if (!current) return;
    out.types[current.type] = (out.types[current.type] ?? 0) + 1;
    if (!["TEXT", "MTEXT"].includes(current.type)) out.layers[current.layer] = (out.layers[current.layer] ?? 0) + 1;
    current = null;
  };
  for (let i = 0; i + 1 < lines.length; i += 2) {
    const code = Number(lines[i].trim());
    const value = lines[i + 1].trim();
    if (!Number.isInteger(code)) {
      out.problems.push(`group code ${lines[i].trim().slice(0, 12)} at line ${i + 1}`);
      break;
    }
    if (code === 2 && value === "ENTITIES") inEntities = true;
    if (code === 0 && value === "ENDSEC") {
      close();
      inEntities = false;
    }
    if (!inEntities) continue;
    if (code === 0) {
      close();
      current = { type: value, layer: "" };
    } else if (current && code === 8) current.layer = value;
    else if (current && code >= 10 && code <= 59) {
      const x = Number(value);
      if (!Number.isFinite(x)) bad++;
      else if ((code === 10 || code === 20) && current.type !== "ELLIPSE" && (x < -1 || x > Math.max(...SHEET_SIZE) + 1)) outside++;
    }
  }
  close();
  if (bad > 0) out.problems.push(`${bad} numbers not finite`);
  if (outside > 0) out.problems.push(`${outside} points off the sheet`);
  if (!out.layers.VISIBLE) out.problems.push("no visible line");
  out.ok = out.problems.length === 0;
  return out;
}

// --- One file ----------------------------------------------------------------------------------

let live = null;

async function runFile(file) {
  const engine = new Engine(args.engine, args.mesher);
  live = engine;
  // A refusal can come as a status 0 reply carrying `error`: it is a refusal all the same.
  const send = engine.call.bind(engine);
  engine.call = async (method, params) => {
    const reply = await send(method, params);
    if (reply?.error) throw Object.assign(new Error("refused"), { refusal: String(reply.error) });
    return reply;
  };
  const memory = sampler(engine.child.pid);
  const result = { stages: {}, checks: {}, views: {} };
  const ctx = {};
  const content = readFileSync(file).toString("utf8");
  const fail = (message) => Object.assign(new Error(message), {});
  const check = (name, ok, detail) => {
    result.checks[name] = { ok: Boolean(ok), ...(detail ?? {}) };
  };
  const stage = async (name, body) => {
    const started = performance.now();
    const record = { status: "ok" };
    try {
      Object.assign(record, (await withLimit(body(), STAGE_LIMIT)) ?? {});
    } catch (error) {
      if (error.timeout) {
        record.status = "timeout";
        engine.kill();
      } else if (error.crash) {
        record.status = "crash";
        record.message = error.crash.signal ? `engine killed by ${error.crash.signal}` : `engine exited with ${error.crash.code}`;
        record.stderr = engine.stderr.split("\n").filter(Boolean).slice(-3).join(" | ").slice(0, 400);
      } else {
        record.status = "error";
        record.message = error.refusal ?? error.message;
      }
    }
    record.seconds = Number(((performance.now() - started) / 1000).toFixed(2));
    record.peakMiB = memory.take();
    result.stages[name] = record;
    return record.status === "ok";
  };
  const curves = (id) => engine.call("drawingView.curves", { doc: ctx.drawing, id });
  const add = async (view) => (await engine.call("drawingView.add", { doc: ctx.drawing, ...view })).id;
  // Sheet points of a view back to the view's own, full scale.
  const toView = (laid, p) => [(p[0] - laid.origin[0]) / laid.scale, (p[1] - laid.origin[1]) / laid.scale];

  try {
    await engine.call("hello", {});
    const ok =
      (await stage("import", async () => {
        const { doc } = await engine.call("doc.create", {});
        const imported = await engine.call("doc.importStep", { doc, content, name: path.basename(file) });
        ctx.doc = doc;
        if (imported.assembly) {
          ctx.doc = (await engine.call("doc.create", {})).doc;
          await engine.call("feature.add", { doc: ctx.doc, type: "importedBody", params: { format: "step", content, expressionNames: {} } });
        }
        const state = await engine.call("doc.state", { doc: ctx.doc });
        const failedFeature = (state.features ?? []).find((f) => f.error);
        if (failedFeature) throw fail(`feature refused: ${failedFeature.error}`);
        const solids = (state.bodies ?? []).filter((b) => b.stats?.volume > 0);
        if (solids.length === 0) throw fail("no solid body");
        ctx.edges = state.stats?.edges ?? 0;
        return { solids: solids.length, faces: state.stats?.faces ?? 0, edges: ctx.edges, assembly: Boolean(imported.assembly) };
      })) &&
      (await stage("tessellate", async () => {
        const mesh = await engine.tessellate(ctx.doc);
        ctx.positions = mesh.positions;
        ctx.tris = triangles(mesh);
        const lo = [Infinity, Infinity, Infinity];
        const hi = [-Infinity, -Infinity, -Infinity];
        for (let i = 0; i < mesh.positions.length; i += 3) for (let k = 0; k < 3; k++) [lo[k], hi[k]] = [Math.min(lo[k], mesh.positions[i + k]), Math.max(hi[k], mesh.positions[i + k])];
        ctx.diag = Math.hypot(...sub(hi, lo));
        if (!(ctx.diag > 0)) throw fail("empty tessellation");
        return { triangles: ctx.tris.length, diag: round(ctx.diag) };
      })) &&
      (await stage("views", async () => {
        const made = await engine.call("drawing.create", { part: ctx.doc, partName: "part", sheet: SHEET });
        ctx.drawing = made.doc;
        // Each view about 180 mm across on an A0 sheet; the origin of a view is the sheet point of the model's origin.
        ctx.scale = 180 / ctx.diag;
        const base = { front: "front", iso: "isometric" };
        const placeAt = (orientation, at) => {
          const [lo, hi] = projectedBox(ctx.positions, ...axesOf(orientation));
          return [at[0] - (ctx.scale * (lo[0] + hi[0])) / 2, at[1] - (ctx.scale * (lo[1] + hi[1])) / 2];
        };
        const options = { hidden: false };
        ctx.ids = {};
        ctx.ids.front = await add({ sheet: made.sheet, orientation: base.front, origin: placeAt("front", [350, 300]), scale: ctx.scale, options });
        const gap = ctx.scale * ctx.diag + 40;
        ctx.ids.top = await add({ type: "projected", parent: ctx.ids.front, side: "above", distance: gap, options });
        ctx.ids.right = await add({ type: "projected", parent: ctx.ids.front, side: "right", distance: gap, options });
        ctx.ids.iso = await add({ sheet: made.sheet, orientation: base.iso, origin: placeAt("isometric", [950, 640]), scale: ctx.scale, options });
        const out = {};
        for (const v of VIEWS) {
          const started = performance.now();
          const laid = await curves(ctx.ids[v]);
          result.views[v] = { seconds: round((performance.now() - started) / 1000, 3), counts: countsOf(laid) };
          ctx[v] = laid;
        }
        // The visible lines of each view span the projected box of the part's triangles, within their deflection.
        const tol = 0.1 + 0.002 * ctx.diag;
        let worst = 0;
        for (const v of VIEWS) {
          const laid = ctx[v];
          const points = visibleOf(laid).flatMap(samples).map((p) => toView(laid, p));
          if (points.length === 0) throw fail(`no visible line in the ${v} view`);
          const [lo, hi] = boxOf2(points);
          const [plo, phi] = projectedBox(ctx.positions, laid.right, laid.up);
          const off = Math.max(...[0, 1].flatMap((k) => [Math.abs(lo[k] - plo[k]), Math.abs(hi[k] - phi[k])]));
          result.views[v].boxOff = round(off);
          worst = Math.max(worst, off / tol);
          if (!visibleOf(laid).every(finiteCurve)) result.views[v].notFinite = true;
        }
        check("box", worst <= 1, { worst: round(worst) });
        const ends = Object.fromEntries(VIEWS.map((v) => [v, openEnds(visibleOf(ctx[v]), Math.max(0.05, 2 * (ctx[v].tolerance ?? 0) * ctx[v].scale))]));
        check("openEnds", Object.values(ends).every((n) => n === 0), ends);
        const total = VIEWS.reduce((s, v) => s + Object.values(result.views[v].counts).reduce((a, b) => a + b, 0), 0);
        check("explosion", total <= 4 * 20 * Math.max(ctx.edges, 1), { curves: total, edges: ctx.edges });
        return out;
      })) &&
      (await stage("hidden", async () => {
        const before = ctx.front;
        check("hiddenOffEmpty", HIDDEN.every((k) => (before.curves[k] ?? []).length === 0));
        await engine.call("drawingView.update", { doc: ctx.drawing, id: ctx.ids.front, options: { hidden: true } });
        const after = await curves(ctx.ids.front);
        const same = VISIBLE.every((k) => (after.curves[k] ?? []).length === (before.curves[k] ?? []).length);
        const lengthDiff = Math.abs(lengthOf(after, VISIBLE) - lengthOf(before, VISIBLE)) / Math.max(lengthOf(before, VISIBLE), 1e-9);
        check("hiddenKeepsVisible", same && lengthDiff < 1e-6, { lengthDiff: round(lengthDiff) });
        ctx.frontHidden = after;
        return { hidden: HIDDEN.reduce((s, k) => s + (after.curves[k] ?? []).length, 0) };
      })) &&
      (await stage("section", async () => {
        const laid = ctx.front;
        const [lo, hi] = projectedBox(ctx.positions, laid.right, laid.up);
        // Off the exact middle: a symmetric part has faces on it.
        const at = [lo[0] + 0.5137 * (hi[0] - lo[0]), (lo[1] + hi[1]) / 2];
        const id = await add({ type: "section", parent: ctx.ids.front, line: { points: [at] }, side: "left", distance: ctx.scale * ctx.diag + 40 });
        const cut = await curves(id);
        const regions = (cut.regions ?? []).reduce((s, r) => s + r.area, 0);
        const expected = sectionArea(ctx.tris, laid.right, at[0]);
        const rel = Math.abs(regions - expected) / Math.max(expected, 1e-9);
        check("sectionArea", expected > 0 ? rel < 0.02 : regions === 0, { engine: round(regions), mesh: round(expected), rel: round(rel) });
        return { regions: (cut.regions ?? []).length, curves: Object.values(countsOf(cut)).reduce((a, b) => a + b, 0) };
      })) &&
      (await stage("detail", async () => {
        const laid = ctx.front;
        const [lo, hi] = projectedBox(ctx.positions, laid.right, laid.up);
        const center = [(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2];
        const radius = Math.max(0.15 * Math.max(hi[0] - lo[0], hi[1] - lo[1]), 1e-3);
        const id = await add({ type: "detail", parent: ctx.ids.front, center, radius, origin: [950, 220], scale: 2 * ctx.scale });
        const d = await curves(id);
        const pts = Object.values(d.curves).flat().flatMap(samples);
        const reach = pts.reduce((m, p) => Math.max(m, Math.hypot(p[0] - 950, p[1] - 220)), 0);
        return { curves: pts.length ? Object.values(countsOf(d)).reduce((a, b) => a + b, 0) : 0, reachOverRadius: round(reach / (2 * ctx.scale * radius)) };
      })) &&
      (await stage("project", async () => {
        const a = await engine.call("drawing.project", { doc: ctx.doc, view: "front", options: { hidden: true } });
        const b = await engine.call("drawing.project", { doc: ctx.doc, view: "front", options: { hidden: true } });
        const all = [...VISIBLE, ...HIDDEN];
        const same = JSON.stringify(countsOf(a)) === JSON.stringify(countsOf(b)) && Math.abs(lengthOf(a, all) - lengthOf(b, all)) <= 1e-9 * Math.max(1, lengthOf(a, all));
        // The view laid on the sheet is that projection, scaled.
        const agree = JSON.stringify(countsOf(a)) === JSON.stringify(countsOf(ctx.frontHidden));
        check("stable", same && agree, { twice: same, sheet: agree });
        return {};
      }));
    if (ok) {
      const files = {};
      for (const format of ["pdf", "svg", "dxf"]) {
        const done = await stage(format, async () => {
          const body = Buffer.alloc(12);
          body.writeUInt32LE(ctx.drawing, 0);
          body.writeUInt32LE(0, 4);
          body.writeUInt32LE(EXPORT[format], 8);
          const bytes = await engine.file(10, body);
          const started = performance.now();
          const read = { pdf: readPdf, svg: readSvg, dxf: readDxf }[format](bytes);
          files[format] = read;
          check(`${format}Read`, read.ok, read.ok ? {} : { problems: read.problems.slice(0, 3) });
          return { bytes: bytes.length, readSeconds: round((performance.now() - started) / 1000, 3), ...(format === "pdf" ? { ops: read.ops } : { layers: read.layers ?? read.types }) };
        });
        if (!done) break;
      }
      if (files.svg && files.dxf) {
        const layers = ["VISIBLE", "HIDDEN", "SECTION", "HATCH"];
        const differ = layers.filter((l) => (files.svg.layers[l] ?? 0) !== (files.dxf.layers[l] ?? 0));
        check("svgDxfAgree", differ.length === 0, differ.length ? { svg: files.svg.layers, dxf: files.dxf.layers } : {});
      }
    }
  } catch (error) {
    result.stages.import ??= { status: "crash", message: String(error.message) };
    result.error = String(error.stack ?? error).slice(0, 400);
  } finally {
    memory.stop();
    engine.kill();
  }
  return result;
}

function axesOf(name) {
  const s2 = Math.SQRT1_2;
  const s6 = 1 / Math.sqrt(6);
  return name === "front" ? [[1, 0, 0], [0, 0, 1]] : [[s2, s2, 0], [-s6, s6, 2 * s6]];
}

// --- Report ------------------------------------------------------------------------------------

function summarize(outDir) {
  const rows = readFileSync(path.join(outDir, "results.jsonl"), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
  const failedAt = (r) => STAGES.find((s) => r.stages[s] && r.stages[s].status !== "ok");
  const reached = (s) => rows.filter((r) => r.stages[s]);
  const stageRows = STAGES.map((s) => {
    const list = reached(s);
    const ok = list.filter((r) => r.stages[s].status === "ok");
    const secs = ok.map((r) => r.stages[s].seconds);
    const mem = list.map((r) => r.stages[s].peakMiB ?? 0);
    const by = (st) => list.filter((r) => r.stages[s].status === st).length;
    return `| ${s} | ${list.length} | ${ok.length} | ${by("error")} | ${by("timeout")} | ${by("crash")} | ${quantile(secs, 0.5) ?? ""} | ${quantile(secs, 0.95) ?? ""} | ${Math.max(0, ...secs)} | ${quantile(mem, 0.5) ?? ""} | ${Math.max(0, ...mem)} |`;
  });
  const checkRows = CHECKS.map((c) => {
    const list = rows.filter((r) => r.checks?.[c]);
    const bad = list.filter((r) => !r.checks[c].ok);
    return `| ${c} | ${list.length} | ${list.length - bad.length} | ${bad.length} | ${bad.filter((r) => !r.private).slice(0, 5).map((r) => r.id).join(", ")} |`;
  });
  const kinds = new Map();
  for (const r of rows) {
    const s = failedAt(r);
    if (!s) continue;
    const k = kindOf(s, r.stages[s]);
    const e = kinds.get(k) ?? { kind: k, count: 0, files: [] };
    e.count++;
    if (!r.private) e.files.push(r.id);
    kinds.set(k, e);
  }
  const grouped = [...kinds.values()].sort((a, b) => b.count - a.count);
  const viewSecs = (v) => rows.filter((r) => r.views?.[v]).map((r) => r.views[v].seconds);
  const md = [
    `# Drawing campaign`,
    ``,
    `Engine ${rows[0]?.engine ?? "?"}, ${new Date().toISOString().slice(0, 16)}. ${rows.length} files, ${rows.filter((r) => !failedAt(r)).length} through every stage.`,
    ``,
    `## Stages`,
    ``,
    `| stage | reached | ok | error | timeout | crash | s p50 | s p95 | s max | MiB p50 | MiB max |`,
    `|---|---|---|---|---|---|---|---|---|---|---|`,
    ...stageRows,
    ``,
    `Hidden-line removal per view, seconds p50 / p95 / max: ${VIEWS.map((v) => `${v} ${quantile(viewSecs(v), 0.5)} / ${quantile(viewSecs(v), 0.95)} / ${Math.max(0, ...viewSecs(v))}`).join("; ")}.`,
    ``,
    `## Checks`,
    ``,
    `| check | made | ok | failed | first files failing |`,
    `|---|---|---|---|---|`,
    ...checkRows,
    ``,
    `## Failure kinds`,
    ``,
    `| count | first failing stage and message | files |`,
    `|---|---|---|`,
    ...grouped.map((g) => `| ${g.count} | ${g.kind.replace(/\|/g, "/")} | ${g.files.slice(0, 6).join(", ")}${g.files.length > 6 ? ", ..." : ""} |`),
  ].join("\n");
  writeFileSync(path.join(outDir, "results.md"), md + "\n");
  const publicRows = rows.map((r) => (r.private ? { private: true, failedAt: failedAt(r) ?? null } : r));
  writeFileSync(path.join(outDir, "results.json"), JSON.stringify({ files: publicRows }, null, 1) + "\n");
  console.log(md.split("\n").slice(0, 40).join("\n"));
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
  for (const [i, f] of files.entries()) {
    const started = performance.now();
    const r = await withLimit(runFile(f.file), FILE_BUDGET).catch(() => {
      live?.kill();
      return { stages: { import: { status: "timeout", message: "file budget" } }, checks: {} };
    });
    r.id = f.private ? `private-${i}` : f.id;
    r.private = f.private;
    r.engine = hello.engineVersion;
    r.seconds = Number(((performance.now() - started) / 1000).toFixed(1));
    r.peakMiB = Math.max(0, ...Object.values(r.stages).map((s) => s.peakMiB ?? 0));
    if (f.private) {
      for (const s of Object.values(r.stages)) {
        delete s.stderr;
        if (s.message) s.message = scrubbed(s.message);
      }
    }
    appendFileSync(jsonl, JSON.stringify(r) + "\n");
    const failed = failedAt(r);
    const bad = Object.entries(r.checks ?? {}).filter(([, c]) => !c.ok).map(([k]) => k);
    console.log(`${i + 1}/${files.length} ${r.id}: ${failed ? `${failed} ${r.stages[failed].status}` : "ok"}${bad.length ? ` checks ${bad.join(",")}` : ""} ${r.seconds}s ${r.peakMiB}M`);
  }
  summarize(outDir);
}

const failedAt = (r) => STAGES.find((s) => r.stages[s] && r.stages[s].status !== "ok");

await main();
