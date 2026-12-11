// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later

// The sketch solver campaign: sketches made here (polygons, slots, chains of arcs, patterns, linkages)
// and taken from the planar faces of the corpus, given in a seeded random order the constraints and
// dimensions their geometry already holds, then dragged, dimensioned again by small and large steps,
// and given conflicting and redundant constraints. Each solve is read against equations written here:
// residuals, degrees of freedom by the rank of a numeric Jacobian, no jump to another branch after a
// small change, a conflict named, time. The sketch lives in a part as a feature too, and every step
// is undone and redone there. A failing solve is shrunk to the fewest constraints that keep it. Usage:
//   node sketch.mjs --engine <monge3d-engine> --mesher <monge3d-mesher> --out <dir> [--corpus <dir>]
//                   [--seeds <n>] [--only <regex>] [--sample <n>] [--budget <s>] [--solve-timeout <s>]
//   node sketch.mjs --engine ... --replay <repro.json or dir>   exits 1 when one fails again
import { appendFileSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { corpusFiles, Engine, hash, parseArgs, pick, quantile, random, round, scrubbed, shuffled, withLimit } from "./lib.mjs";

const args = parseArgs(process.argv.slice(2));
const SEEDS = Number(args.seeds ?? 3);
const SAMPLE = Number(args.sample ?? 24);
const BUDGET = Number(args.budget ?? 3000);
const SOLVE_LIMIT = Number(args["solve-timeout"] ?? 30);
const MINIMIZE = Number(args.minimize ?? 60);
const IMPORT_LIMIT = 300;
// The Jacobian is ranked here in plain arithmetic: beyond this many unknowns it costs more than the solve.
const RANK_LIMIT = 400;
const SLOW_SECONDS = 1;
const only = args.only ? new RegExp(args.only) : null;
const started = performance.now();
const elapsed = () => (performance.now() - started) / 1000;

// --- Geometry of a sketch as the engine writes it ---------------------------------------------

const DIMENSIONS = new Set(["length", "distance", "radius", "diameter", "angle", "hdistance", "vdistance"]);

class View {
  constructor(sketch) {
    this.sketch = sketch;
    this.byId = new Map(sketch.entities.map((e) => [e.id, e]));
    this.points = sketch.entities.filter((e) => e.type === "point");
    this.lines = sketch.entities.filter((e) => e.type === "line");
    this.rounds = sketch.entities.filter((e) => e.type === "circle" || e.type === "arc");
    const xs = this.points.map((p) => p.x).concat(0);
    const ys = this.points.map((p) => p.y).concat(0);
    this.scale = Math.max(Math.hypot(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)), 1);
  }
  at(id) {
    if (id === 0) return [0, 0];
    const p = this.byId.get(id);
    return [p.x, p.y];
  }
  ends(line) {
    const l = this.byId.get(line);
    return [this.at(l.p1), this.at(l.p2)];
  }
  centre(round) {
    return this.at(this.byId.get(round).center);
  }
  radius(round) {
    const r = this.byId.get(round);
    if (r.type === "circle") return r.radius;
    const c = this.at(r.center);
    const a = this.at(r.p1);
    return Math.hypot(a[0] - c[0], a[1] - c[1]);
  }
}

const d2 = (a, b) => [b[0] - a[0], b[1] - a[1]];
const len = (v) => Math.hypot(v[0], v[1]);
const crossOf = (a, b) => a[0] * b[1] - a[1] * b[0];
const dotOf = (a, b) => a[0] * b[0] + a[1] * b[1];
const toLine = (p, [a, b]) => crossOf(d2(a, b), d2(a, p)) / Math.max(len(d2(a, b)), 1e-300);

/**
 * The equations of one constraint as residuals, in lengths or, for directions, sines and cosines;
 * null for a type not written here, whose sketch is then left out of the checks that need them.
 */
function residuals(v, c) {
  const r = c.refs;
  const P = (k) => v.at(r[k]);
  const L = (k) => v.ends(r[k]);
  const D = (k) => d2(...L(k));
  const unitCross = (a, b) => crossOf(a, b) / Math.max(len(a) * len(b), 1e-300);
  const unitDot = (a, b) => dotOf(a, b) / Math.max(len(a) * len(b), 1e-300);
  const isLine = (k) => v.byId.get(r[k])?.type === "line";
  switch (c.type) {
    case "coincident": return [P(0)[0] - P(1)[0], P(0)[1] - P(1)[1]];
    case "horizontal": return [D(0)[1]];
    case "vertical": return [D(0)[0]];
    case "parallel": return [unitCross(D(0), D(1)) * v.scale];
    case "perpendicular": return [unitDot(D(0), D(1)) * v.scale];
    case "equal": return [len(D(0)) - len(D(1))];
    case "collinear": return [unitCross(D(0), D(1)) * v.scale, toLine(L(1)[0], L(0))];
    case "equalRadius": return [v.radius(r[0]) - v.radius(r[1])];
    case "concentric": return [v.centre(r[0])[0] - v.centre(r[1])[0], v.centre(r[0])[1] - v.centre(r[1])[1]];
    case "tangent": {
      const [line, round] = isLine(0) ? [0, 1] : [1, 0];
      return [Math.abs(toLine(v.centre(r[round]), L(line))) - v.radius(r[round])];
    }
    case "pointOnLine": return [toLine(P(0), L(1))];
    case "pointOnCircle": return [len(d2(P(0), v.centre(r[1]))) - v.radius(r[1])];
    case "midpoint": {
      const [a, b] = L(1);
      return [P(0)[0] - (a[0] + b[0]) / 2, P(0)[1] - (a[1] + b[1]) / 2];
    }
    case "symmetricY": return [P(0)[0] + P(1)[0], P(0)[1] - P(1)[1]];
    case "symmetricX": return [P(0)[0] - P(1)[0], P(0)[1] + P(1)[1]];
    case "distance": return [len(d2(P(0), P(1))) - Math.abs(c.value)];
    case "length": return [len(D(0)) - Math.abs(c.value)];
    case "hdistance": return [Math.abs(P(0)[0] - P(1)[0]) - Math.abs(c.value)];
    case "vdistance": return [Math.abs(P(0)[1] - P(1)[1]) - Math.abs(c.value)];
    case "radius": return [v.radius(r[0]) - Math.abs(c.value)];
    case "diameter": return [2 * v.radius(r[0]) - Math.abs(c.value)];
    case "angle": return [(unitDot(D(0), D(1)) - Math.cos((c.value * Math.PI) / 180)) * v.scale];
    default: return null;
  }
}

/** The equations every arc carries alone: its end on the circle of its start. */
const arcResiduals = (v) => v.sketch.entities.filter((e) => e.type === "arc").map((a) => len(d2(v.at(a.center), v.at(a.p2))) - len(d2(v.at(a.center), v.at(a.p1))));

function allResiduals(sketch) {
  const v = new View(sketch);
  const out = arcResiduals(v);
  for (const c of sketch.constraints) {
    const r = residuals(v, c);
    if (!r) return null;
    out.push(...r);
  }
  return out;
}

/** The unknowns of a sketch: x and y of each point, the radius of each circle. */
function unknowns(sketch) {
  const out = [];
  for (const e of sketch.entities) {
    if (e.type === "point") out.push([e, "x"], [e, "y"]);
    else if (e.type === "circle") out.push([e, "radius"]);
  }
  return out;
}

/** Unknowns less the rank of the Jacobian of the equations, by central differences and elimination with full pivoting. */
function freedom(sketch) {
  const vars = unknowns(sketch);
  if (vars.length > RANK_LIMIT) return null;
  const copy = structuredClone(sketch);
  const cvars = unknowns(copy);
  const base = allResiduals(copy);
  if (!base) return null;
  const scale = new View(copy).scale;
  const h = 1e-6 * scale;
  const rows = base.length;
  const J = Array.from({ length: rows }, () => new Float64Array(vars.length));
  for (const [k, [e, key]] of cvars.entries()) {
    const was = e[key];
    e[key] = was + h;
    const up = allResiduals(copy);
    e[key] = was - h;
    const down = allResiduals(copy);
    e[key] = was;
    for (let i = 0; i < rows; i++) J[i][k] = (up[i] - down[i]) / (2 * h);
  }
  let rank = 0;
  const used = new Uint8Array(vars.length);
  const live = new Uint8Array(rows).fill(1);
  let top = 0;
  for (const row of J) for (const x of row) top = Math.max(top, Math.abs(x));
  const tol = Math.max(top, 1) * 1e-7;
  for (;;) {
    let best = tol;
    let bi = -1;
    let bk = -1;
    for (let i = 0; i < rows; i++) {
      if (!live[i]) continue;
      for (let k = 0; k < vars.length; k++) if (!used[k] && Math.abs(J[i][k]) > best) [best, bi, bk] = [Math.abs(J[i][k]), i, k];
    }
    if (bi < 0) break;
    rank++;
    live[bi] = 0;
    used[bk] = 1;
    for (let i = 0; i < rows; i++) {
      if (!live[i] || J[i][bk] === 0) continue;
      const f = J[i][bk] / J[bi][bk];
      for (let k = 0; k < vars.length; k++) J[i][k] -= f * J[bi][k];
    }
  }
  return { dof: vars.length - rank, equations: rows, rank };
}

/** The signs of the corners between lines that share a point, which a small change keeps. */
function corners(sketch) {
  const v = new View(sketch);
  const byPoint = new Map();
  for (const l of v.lines) for (const p of [l.p1, l.p2]) byPoint.set(p, [...(byPoint.get(p) ?? []), l]);
  const out = new Map();
  for (const [p, lines] of byPoint) {
    for (let i = 0; i < lines.length; i++) {
      for (let j = i + 1; j < lines.length; j++) {
        const away = (l) => d2(v.at(p), v.at(l.p1 === p ? l.p2 : l.p1));
        const a = away(lines[i]);
        const b = away(lines[j]);
        const s = crossOf(a, b) / Math.max(len(a) * len(b), 1e-300);
        out.set(`${p}:${lines[i].id}:${lines[j].id}`, s);
      }
    }
  }
  return out;
}

function flipOf(before, after) {
  const a = corners(before);
  const b = corners(after);
  for (const [k, s] of a) {
    const t = b.get(k);
    if (t !== undefined && Math.abs(s) > 0.05 && Math.abs(t) > 0.05 && Math.sign(s) !== Math.sign(t)) return k;
  }
  return null;
}

function displacement(before, after) {
  const was = new Map(before.entities.filter((e) => e.type === "point").map((p) => [p.id, p]));
  let most = 0;
  for (const p of after.entities) {
    const q = p.type === "point" && was.get(p.id);
    if (q) most = Math.max(most, Math.hypot(p.x - q.x, p.y - q.y));
    else if (p.type === "circle") most = Math.max(most, Math.abs(p.radius - before.entities.find((e) => e.id === p.id).radius));
  }
  return most;
}

// --- Sketches ---------------------------------------------------------------------------------

class Builder {
  constructor(label) {
    this.label = label;
    this.entities = [];
    this.next = 1;
  }
  point(x, y) {
    const id = this.next++;
    this.entities.push({ id, type: "point", x, y });
    return id;
  }
  line(p1, p2) {
    const id = this.next++;
    this.entities.push({ id, type: "line", p1, p2 });
    return id;
  }
  circle(center, radius) {
    const id = this.next++;
    this.entities.push({ id, type: "circle", center, radius });
    return id;
  }
  arc(center, p1, p2) {
    const id = this.next++;
    this.entities.push({ id, type: "arc", center, p1, p2 });
    return id;
  }
  polyline(points, closed = true) {
    const ids = points.map(([x, y]) => this.point(x, y));
    const lines = [];
    for (let i = 0; i < ids.length - (closed ? 0 : 1); i++) lines.push(this.line(ids[i], ids[(i + 1) % ids.length]));
    return { ids, lines };
  }
  done() {
    return { label: this.label, sketch: { entities: this.entities, constraints: [] } };
  }
}

function polygon(rng) {
  const n = 3 + Math.floor(rng() * 10);
  const side = 5 + rng() * 60;
  const b = new Builder(`polygon ${n}`);
  // A regular polygon with its first side on the x axis from the origin: its constraints can fix it whole.
  const pts = [[0, 0]];
  for (let k = 1; k < n; k++) {
    const a = ((k - 1) * 2 * Math.PI) / n;
    pts.push([pts[k - 1][0] + side * Math.cos(a), pts[k - 1][1] + side * Math.sin(a)]);
  }
  b.polyline(pts);
  return b.done();
}

function irregular(rng) {
  const n = 4 + Math.floor(rng() * 9);
  const b = new Builder(`irregular ${n}`);
  const r = 10 + rng() * 50;
  const pts = Array.from({ length: n }, (_, k) => {
    const a = (k * 2 * Math.PI) / n + rng() * 0.3;
    const rr = r * (0.6 + 0.4 * rng());
    return [Math.round(rr * Math.cos(a) * 4) / 4, Math.round(rr * Math.sin(a) * 4) / 4];
  });
  b.polyline(pts);
  return b.done();
}

function slot(rng) {
  const b = new Builder("slot");
  const [w, r] = [10 + rng() * 60, 2 + rng() * 10];
  const c1 = b.point(0, 0);
  const c2 = b.point(w, 0);
  const [a, bb, c, d] = [b.point(0, -r), b.point(w, -r), b.point(w, r), b.point(0, r)];
  b.line(a, bb);
  b.arc(c2, bb, c);
  b.line(c, d);
  b.arc(c1, d, a);
  if (rng() < 0.5) b.circle(c1, r / 2);
  return b.done();
}

function arcChain(rng) {
  const n = 2 + Math.floor(rng() * 6);
  const b = new Builder(`arc chain ${n}`);
  const r = 5 + rng() * 20;
  // Half circles along x, alternately above and below: each meets the next tangent at its end.
  let start = b.point(0, 0);
  for (let k = 0; k < n; k++) {
    const c = b.point(2 * r * k + r, 0);
    const end = b.point(2 * r * (k + 1), 0);
    if (k % 2 === 0) b.arc(c, end, start);
    else b.arc(c, start, end);
    start = end;
  }
  return b.done();
}

function grid(rng, big) {
  const [rows, cols] = big ? [8 + Math.floor(rng() * 6), 10 + Math.floor(rng() * 6)] : [1 + Math.floor(rng() * 3), 2 + Math.floor(rng() * 3)];
  const b = new Builder(`pattern ${rows}x${cols}`);
  const [w, h, gap] = [4 + rng() * 6, 3 + rng() * 5, 2 + rng() * 3];
  for (let i = 0; i < rows; i++) {
    for (let j = 0; j < cols; j++) {
      const [x, y] = [j * (w + gap), i * (h + gap)];
      b.polyline([[x, y], [x + w, y], [x + w, y + h], [x, y + h]]);
    }
  }
  return b.done();
}

function holes(rng) {
  const n = 3 + Math.floor(rng() * 8);
  const b = new Builder(`bolt circle ${n}`);
  const [R, r] = [20 + rng() * 40, 2 + rng() * 4];
  const c = b.point(0, 0);
  b.circle(c, R + 3 * r);
  for (let k = 0; k < n; k++) {
    const a = (k * 2 * Math.PI) / n;
    b.circle(b.point(R * Math.cos(a), R * Math.sin(a)), r);
  }
  return b.done();
}

/** A four-bar linkage: the ground and three links, one freedom left once they are dimensioned. */
function fourBar(rng) {
  const b = new Builder("four-bar");
  const [g, crank, coupler, rocker] = [40 + rng() * 20, 10 + rng() * 5, 45 + rng() * 10, 30 + rng() * 10];
  const A = b.point(0, 0);
  const D = b.point(g, 0);
  const a0 = Math.PI / 3;
  const B = [crank * Math.cos(a0), crank * Math.sin(a0)];
  // C at the crossing of the circles about B and D, on the upper branch.
  const dx = g - B[0];
  const dy = -B[1];
  const dd = Math.hypot(dx, dy);
  const t = (coupler * coupler - rocker * rocker + dd * dd) / (2 * dd);
  const hh = Math.sqrt(Math.max(coupler * coupler - t * t, 0));
  const C = [B[0] + (t * dx) / dd - (hh * dy) / dd, B[1] + (t * dy) / dd + (hh * dx) / dd];
  const Bi = b.point(...B);
  const Ci = b.point(...C);
  b.line(A, D);
  b.line(A, Bi);
  b.line(Bi, Ci);
  b.line(Ci, D);
  const out = b.done();
  out.mechanism = { driver: Bi, pivot: [0, 0], radius: crank };
  return out;
}

function sliderCrank(rng) {
  const b = new Builder("slider-crank");
  const [crank, rod] = [10 + rng() * 10, 40 + rng() * 20];
  const A = b.point(0, 0);
  const a0 = Math.PI / 4;
  const B = [crank * Math.cos(a0), crank * Math.sin(a0)];
  const C = [B[0] + Math.sqrt(rod * rod - B[1] * B[1]), 0];
  const Bi = b.point(...B);
  const Ci = b.point(...C);
  const guide = b.point(rod * 2, 0);
  b.line(A, Bi);
  b.line(Bi, Ci);
  b.line(A, guide);
  const out = b.done();
  out.mechanism = { driver: Bi, pivot: [0, 0], radius: crank };
  return out;
}

const MADE = [
  ["polygon", polygon],
  ["irregular", irregular],
  ["slot", slot],
  ["arcs", arcChain],
  ["pattern", (rng) => grid(rng, false)],
  ["large", (rng) => grid(rng, true)],
  ["holes", holes],
  ["four-bar", fourBar],
  ["slider", sliderCrank],
];

/**
 * The constraints the geometry holds as it is, in no order: what a designer would add to it. The
 * shapes made here hold many; those taken from a face hold what their drawing gave them.
 */
function infer(sketch, rng) {
  const v = new View(sketch);
  const eps = 1e-7 * v.scale;
  const out = [];
  const near = (a, b) => Math.abs(a - b) < eps;
  for (const p of v.points) if (near(p.x, 0) && near(p.y, 0)) out.push({ type: "coincident", refs: [p.id, 0] });
  const dirs = new Map(v.lines.map((l) => [l.id, d2(...v.ends(l.id))]));
  for (const l of v.lines) {
    const d = dirs.get(l.id);
    if (Math.abs(d[1]) < eps) out.push({ type: "horizontal", refs: [l.id] });
    else if (Math.abs(d[0]) < eps) out.push({ type: "vertical", refs: [l.id] });
    out.push({ type: "length", refs: [l.id], value: len(d) });
  }
  for (const r of v.rounds) out.push({ type: rng() < 0.5 ? "radius" : "diameter", refs: [r.id], value: (r.type === "circle" ? r.radius : v.radius(r.id)) * 1 });
  for (const c of out) if (c.type === "diameter") c.value *= 2;
  const pairs = (list, limit) => {
    const all = [];
    for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) all.push([list[i], list[j]]);
    return shuffled(rng, all).slice(0, limit);
  };
  for (const [a, b] of pairs(v.lines, 3 * v.lines.length)) {
    const [da, db] = [dirs.get(a.id), dirs.get(b.id)];
    const s = crossOf(da, db) / (len(da) * len(db));
    const c = dotOf(da, db) / (len(da) * len(db));
    if (near(len(da), len(db))) out.push({ type: "equal", refs: [a.id, b.id] });
    if (Math.abs(s) < 1e-9) out.push({ type: "parallel", refs: [a.id, b.id] });
    else if (Math.abs(c) < 1e-9) out.push({ type: "perpendicular", refs: [a.id, b.id] });
    const shared = [a.p1, a.p2].some((p) => p === b.p1 || p === b.p2);
    if (shared && Math.abs(s) > 0.05) out.push({ type: "angle", refs: [a.id, b.id], value: (Math.acos(Math.max(-1, Math.min(1, c))) * 180) / Math.PI });
  }
  for (const [a, b] of pairs(v.rounds, 3 * v.rounds.length)) {
    if (near(v.radius(a.id), v.radius(b.id))) out.push({ type: "equalRadius", refs: [a.id, b.id] });
    const [ca, cb] = [v.centre(a.id), v.centre(b.id)];
    if (a.center !== b.center && near(ca[0], cb[0]) && near(ca[1], cb[1])) out.push({ type: "concentric", refs: [a.id, b.id] });
  }
  for (const l of v.lines) {
    for (const r of v.rounds) {
      const touches = r.type === "circle" || [r.p1, r.p2].some((p) => p === l.p1 || p === l.p2);
      if (touches && Math.abs(Math.abs(toLine(v.centre(r.id), v.ends(l.id))) - v.radius(r.id)) < eps) out.push({ type: "tangent", refs: [l.id, r.id] });
    }
  }
  const free = v.points.filter((p) => !v.lines.some((l) => l.p1 === p.id || l.p2 === p.id) && !v.rounds.some((r) => r.center === p.id));
  for (const p of free) for (const l of v.lines) if (Math.abs(toLine([p.x, p.y], v.ends(l.id))) < eps) out.push({ type: "pointOnLine", refs: [p.id, l.id] });
  const byPlace = new Map(v.points.map((p) => [`${round(p.x, 9)},${round(p.y, 9)}`, p]));
  for (const p of v.points) {
    const q = byPlace.get(`${round(-p.x, 9)},${round(p.y, 9)}`);
    if (q && q.id > p.id && Math.abs(p.x) > eps) out.push({ type: "symmetricY", refs: [p.id, q.id] });
  }
  for (const [a, b] of pairs(v.points, Math.min(6, v.points.length))) {
    const k = rng();
    if (k < 0.4) out.push({ type: "distance", refs: [a.id, b.id], value: len(d2([a.x, a.y], [b.x, b.y])) });
    else if (k < 0.7 && Math.abs(a.x - b.x) > eps) out.push({ type: "hdistance", refs: [a.id, b.id], value: a.x - b.x });
    else if (Math.abs(a.y - b.y) > eps) out.push({ type: "vdistance", refs: [a.id, b.id], value: a.y - b.y });
  }
  return shuffled(rng, out);
}

/** The candidate as the sketch holds it now, or null when it no longer holds there. */
function measured(sketch, c) {
  const v = new View(sketch);
  const out = { ...c };
  if (DIMENSIONS.has(c.type)) {
    const zero = residuals(v, { ...c, value: 0 });
    const signed = c.type === "hdistance" ? v.at(c.refs[0])[0] - v.at(c.refs[1])[0] : c.type === "vdistance" ? v.at(c.refs[0])[1] - v.at(c.refs[1])[1] : null;
    if (c.type === "angle") {
      const [a, b] = [d2(...v.ends(c.refs[0])), d2(...v.ends(c.refs[1]))];
      const cos = dotOf(a, b) / (len(a) * len(b));
      if (Math.abs(cos) > 0.999) return null;
      out.value = (Math.acos(cos) * 180) / Math.PI;
    } else out.value = signed ?? zero[0];
    if (!(Math.abs(out.value) > 1e-6 * v.scale)) return null;
    return out;
  }
  const r = residuals(v, out);
  return r && r.every((x) => Math.abs(x) < 1e-7 * v.scale) ? out : null;
}

// --- Solving and judging ----------------------------------------------------------------------

let engine = null;
function fresh() {
  engine?.kill();
  engine = new Engine(args.engine, args.mesher);
  return engine.call("hello", {});
}

function failureOf(error) {
  if (error.timeout) return { status: "timeout" };
  if (error.crash) return { status: "crash", message: error.crash.signal ? `engine killed by ${error.crash.signal}` : `engine exited with ${error.crash.code}` };
  if (error.refusal !== undefined) return { status: "refused", message: error.refusal };
  return { status: "harness", message: error.message };
}

/** One solve, timed: the answer, or the failure of the call. */
async function solve(sketch, drag) {
  const t0 = performance.now();
  try {
    const answer = await withLimit(engine.call("sketch.solve", { sketch, ...(drag ? { drag } : {}), status: true }), SOLVE_LIMIT);
    return { answer, seconds: (performance.now() - t0) / 1000 };
  } catch (error) {
    const failed = failureOf(error);
    if (failed.status === "timeout" || failed.status === "crash") await fresh();
    return { failed, seconds: (performance.now() - t0) / 1000 };
  }
}

const RESIDUAL = 1e-6;

/**
 * What a solve must give for its kind of step: "holds" (the constraints already hold: solved, nothing
 * moves), "small" (solved on the same branch), "large" (solved or the conflict named), "conflict"
 * (not solved, the new constraint named, nothing moved), "redundant" (solved, a repeat named),
 * "drag" (solved, a free point where it was taken). Answers the faults found, empty when none.
 */
function judge(kind, before, got, extra = {}) {
  const faults = [];
  if (got.failed) return [{ check: "answer", status: got.failed.status, message: got.failed.message }];
  const a = got.answer;
  const after = { entities: a.sketch.entities, constraints: before.constraints };
  const scale = new View(before).scale;
  if (got.seconds > SLOW_SECONDS && before.entities.length < 200) faults.push({ check: "time", status: "slow", message: `${round(got.seconds, 3)} s for ${before.entities.length} entities` });
  if (a.solved) {
    const res = allResiduals(after);
    const worst = res ? Math.max(0, ...res.map(Math.abs)) : null;
    if (worst !== null && worst > RESIDUAL * scale) faults.push({ check: "residual", status: "unsolved", message: `solved but an equation is off by ${round(worst / scale, 3)} of the sketch` });
    if (!extra.noRank) {
      const f = freedom(after);
      if (f && f.dof !== a.dof) faults.push({ check: "dof", status: "dof", message: `${a.dof} degrees of freedom reported, ${f.dof} counted` });
    }
  }
  const moved = displacement(before, after);
  if (kind === "holds") {
    if (!a.solved) faults.push({ check: "solved", status: "refused", message: `constraints that hold refused, failed ${(a.failed ?? []).length}` });
    else if (moved > 1e-6 * scale) faults.push({ check: "still", status: "moved", message: `constraints that hold moved the sketch by ${round(moved / scale, 3)} of its size` });
  } else if (kind === "small") {
    if (!a.solved) {
      if (!extra.repeats) faults.push({ check: "solved", status: "refused", message: `a small change refused` });
    } else {
      const flip = flipOf(before, after);
      if (flip) faults.push({ check: "flip", status: "flip", message: `a corner turned over after a small change` });
      else if (moved > 50 * extra.step + 1e-6 * scale) faults.push({ check: "flip", status: "jump", message: `a small change moved the sketch by ${round(moved / extra.step, 3)} times the change` });
    }
  } else if (kind === "large") {
    if (!a.solved && !(a.failed ?? []).length) faults.push({ check: "named", status: "unnamed", message: "not solved and no constraint named" });
  } else if (kind === "conflict") {
    if (a.solved) faults.push({ check: "named", status: "accepted", message: "a conflicting constraint solved" });
    else {
      if (!(a.failed ?? []).includes(extra.added)) faults.push({ check: "named", status: "unnamed", message: "the conflicting constraint is not among those named" });
      if (moved > 1e-9 * scale) faults.push({ check: "still", status: "moved", message: "a sketch not solved was moved" });
    }
  } else if (kind === "redundant") {
    if (!a.solved) faults.push({ check: "solved", status: "refused", message: "a repeated constraint refused" });
    else if (!(a.redundant ?? []).length) faults.push({ check: "named", status: "unnamed", message: "a repeated constraint not named redundant" });
    else if (moved > 1e-6 * scale) faults.push({ check: "still", status: "moved", message: "a repeated constraint moved the sketch" });
  } else if (kind === "drag") {
    if (!a.solved) faults.push({ check: "solved", status: "refused", message: "a drag refused" });
    else {
      const flip = flipOf(before, after);
      if (flip) faults.push({ check: "flip", status: "flip", message: "a corner turned over in a small drag" });
      const p = a.sketch.entities.find((e) => e.id === extra.drag.point);
      const miss = Math.hypot(p.x - extra.drag.x, p.y - extra.drag.y);
      const asked = Math.hypot(extra.drag.x - before.entities.find((e) => e.id === extra.drag.point).x, extra.drag.y - before.entities.find((e) => e.id === extra.drag.point).y);
      if (extra.free && miss > 1e-6 * scale) faults.push({ check: "drag", status: "drag", message: `a free point stopped ${round(miss / Math.max(asked, 1e-300), 2)} of the drag short of its place` });
      if (extra.fixed && moved > 1e-6 * scale) faults.push({ check: "drag", status: "drag", message: "a fully constrained sketch moved in a drag" });
    }
  }
  return faults;
}

// --- The part the sketch lives in, for undo and redo ------------------------------------------

async function undoCheck(states) {
  const doc = (await engine.call("doc.create", {})).doc;
  try {
    return await undoSteps(doc, states);
  } finally {
    if (!engine.exit) await withLimit(engine.call("doc.close", { doc }), SOLVE_LIMIT).catch(() => {});
  }
}

async function undoSteps(doc, states) {
  const plane = { type: "datum", name: "XY" };
  const recorded = [];
  let id = null;
  for (const s of states) {
    const params = { plane, entities: s.entities, constraints: s.constraints };
    if (id === null) id = (await withLimit(engine.call("feature.add", { doc, type: "sketch", params }), SOLVE_LIMIT)).id;
    else await withLimit(engine.call("feature.update", { doc, id, params }), SOLVE_LIMIT);
    recorded.push(await paramsOf(doc, id));
  }
  for (let i = recorded.length - 1; i >= 1; i--) {
    await withLimit(engine.call("doc.undo", { doc }), SOLVE_LIMIT);
    if ((await paramsOf(doc, id)) !== recorded[i - 1]) return { check: "undo", status: "undo", message: `undo to state ${i - 1} of ${recorded.length - 1} differs` };
  }
  for (let i = 1; i < recorded.length; i++) {
    await withLimit(engine.call("doc.redo", { doc }), SOLVE_LIMIT);
    if ((await paramsOf(doc, id)) !== recorded[i]) return { check: "undo", status: "redo", message: `redo to state ${i} of ${recorded.length - 1} differs` };
  }
  return null;
}

async function paramsOf(doc, id) {
  const state = await withLimit(engine.call("doc.state", { doc }), SOLVE_LIMIT);
  const f = state.features.find((x) => x.id === id);
  return JSON.stringify({ e: f.params.entities, c: f.params.constraints, error: f.error ?? "" });
}

// --- One walk ---------------------------------------------------------------------------------

const dims = (s) => s.constraints.filter((c) => DIMENSIONS.has(c.type));
const withValue = (s, id, value) => ({ ...s, constraints: s.constraints.map((c) => (c.id === id ? { ...c, value } : c)) });

async function walk(made, rng, result) {
  let sketch = structuredClone(made.sketch);
  let nextConstraint = 1;
  const states = [structuredClone(sketch)];
  const record = (step, kind, before, got, extra) => {
    const faults = judge(kind, before, got, extra);
    const ranked = !!got.answer?.solved && !extra?.noRank && unknowns(before).length <= RANK_LIMIT && allResiduals(before) !== null;
    result.solves.push({ step, kind, seconds: round(got.seconds, 4), entities: before.entities.length, constraints: before.constraints.length, solved: got.answer?.solved ?? null, dof: got.answer?.dof ?? null, ranked });
    for (const f of faults) result.failures.push({ ...f, step, kind, repro: { sketch: before, drag: extra?.drag ?? null, kind, extra: { ...extra, drag: undefined } } });
    return faults;
  };
  const accept = (got) => {
    sketch = { entities: got.answer.sketch.entities, constraints: sketch.constraints };
    states.push(structuredClone(sketch));
  };
  const candidates = infer(sketch, rng);
  const big = sketch.entities.length > 300;
  for (const found of candidates) {
    if (elapsed() > BUDGET) break;
    // Drags and changed dimensions moved the sketch since the candidates were found: a dimension
    // takes the value it measures now, and a relation that no longer holds is left out.
    const c = measured(sketch, found);
    if (!c) continue;
    const before = { entities: sketch.entities, constraints: [...sketch.constraints, { id: nextConstraint++, ...c }] };
    // A large sketch is solved every tenth constraint, the last one included: one solve costs it seconds.
    if (big && found !== candidates.at(-1) && rng() > 0.1) {
      sketch = before;
      continue;
    }
    const got = await solve(before);
    record("constrain", "holds", before, got, { noRank: big });
    if (got.answer?.solved) {
      sketch = before;
      accept(got);
    } else {
      sketch = { ...sketch };
    }
    if (big) continue;
    const roll = rng();
    const ds = dims(sketch);
    if (roll < 0.15 && ds.length) {
      const d = pick(rng, ds);
      const factor = 1 + (rng() < 0.5 ? -1 : 1) * 0.01;
      const value = d.type === "angle" ? Math.min(Math.max(d.value * factor, 1), 179) : d.value * factor;
      const b = withValue(sketch, d.id, value);
      const g = await solve(b);
      const step = d.type === "angle" ? (Math.abs(value - d.value) * Math.PI * new View(b).scale) / 180 : Math.abs(value - d.value);
      // Over-constrained, the constraints repeat one another: a change of one of them may contradict the others.
      const f = freedom(sketch);
      record(`small ${d.type}`, "small", b, g, { step, repeats: !f || f.equations > f.rank });
      if (g.answer?.solved) {
        sketch = b;
        accept(g);
      }
    } else if (roll < 0.25 && ds.length) {
      const d = pick(rng, ds);
      const factor = pick(rng, [0.3, 0.5, 2, 3]);
      const value = d.type === "angle" ? Math.min(Math.max(d.value * factor, 5), 175) : d.value * factor;
      const b = withValue(sketch, d.id, value);
      const g = await solve(b);
      record(`large ${d.type}`, "large", b, g);
      if (g.answer?.solved) {
        sketch = b;
        accept(g);
      }
    } else if (roll < 0.4) {
      const pts = sketch.entities.filter((e) => e.type === "point");
      const p = pick(rng, pts);
      const s = new View(sketch).scale;
      const status = (await solve(sketch)).answer?.status;
      const ps = status?.points?.find((x) => x.id === p.id);
      const drag = { point: p.id, x: p.x + (rng() - 0.5) * 0.02 * s, y: p.y + (rng() - 0.5) * 0.02 * s };
      const g = await solve(sketch, drag);
      record("drag", "drag", sketch, g, { drag, free: ps?.dof === 2, fixed: status && status.points.every((x) => x.dof === 0) });
      if (g.answer?.solved) accept(g);
    } else if (roll < 0.5 && ds.length) {
      const d = pick(rng, ds.filter((x) => x.type === "length" || x.type === "radius" || x.type === "diameter" || x.type === "distance"));
      if (d) {
        const added = nextConstraint++;
        const b = { entities: sketch.entities, constraints: [...sketch.constraints, { ...d, id: added, value: d.value * 1.5 + 1 }] };
        record("conflict", "conflict", b, await solve(b), { added });
      }
    } else if (roll < 0.6 && sketch.constraints.length) {
      const d = pick(rng, sketch.constraints);
      const b = { entities: sketch.entities, constraints: [...sketch.constraints, { ...d, id: nextConstraint++ }] };
      record("redundant", "redundant", b, await solve(b));
    }
  }
  if (made.mechanism) await drive(made, sketch, rng, record);
  result.constraints = sketch.constraints.length;
  const last = await solve(sketch);
  result.dof = last.answer?.dof ?? null;
  result.solvedAtEnd = last.answer?.solved ?? null;
  const kept = states.length > 30 ? states.filter((_, i) => i % Math.ceil(states.length / 30) === 0 || i === states.length - 1) : states;
  try {
    const u = await undoCheck(kept);
    if (u) result.failures.push({ ...u, step: "undo", kind: "undo" });
    else result.undo = "ok";
  } catch (error) {
    result.failures.push({ check: "undo", ...failureOf(error), step: "undo", kind: "undo" });
    if (engine.exit || error.timeout) await fresh();
  }
}

/** The driving link of a linkage turned by small steps about its pivot, a full turn or until it locks. */
async function drive(made, sketch, rng, record) {
  const { driver, pivot, radius } = made.mechanism;
  let s = sketch;
  const p0 = s.entities.find((e) => e.id === driver);
  let a = Math.atan2(p0.y - pivot[1], p0.x - pivot[0]);
  const step = ((2 + rng() * 3) * Math.PI) / 180;
  for (let k = 0; k < Math.round((2 * Math.PI) / step); k++) {
    a += step;
    const drag = { point: driver, x: pivot[0] + radius * Math.cos(a), y: pivot[1] + radius * Math.sin(a) };
    const g = await solve(s, drag);
    const faults = record("drive", "drag", s, g, { drag, noRank: true });
    if (!g.answer?.solved || faults.length) break;
    s = { entities: g.answer.sketch.entities, constraints: s.constraints };
  }
}

// --- Sketches of the faces of the corpus ------------------------------------------------------

/** Every planar face of the part, up to `limit`, drawn on its own plane: its edges as lines, arcs and circles. */
async function faceSketches(entry, limit) {
  const out = [];
  const content = readFileSync(entry.file).toString("utf8");
  let doc = (await engine.call("doc.create", {})).doc;
  const imported = await withLimit(engine.call("doc.importStep", { doc, content, name: path.basename(entry.file) }), IMPORT_LIMIT);
  if (imported.assembly) {
    doc = (await engine.call("doc.create", {})).doc;
    await withLimit(engine.call("feature.add", { doc, type: "importedBody", params: { format: "step", content, expressionNames: {} } }), IMPORT_LIMIT);
  }
  const planes = (await engine.call("select.query", { doc, kind: "face", surface: ["plane"] })).ids ?? [];
  for (const face of planes.slice(0, limit)) {
    const projected = await withLimit(engine.call("sketch.project", { doc, plane: { type: "face", id: face }, objects: [{ type: "face", id: face }] }), SOLVE_LIMIT).catch((error) => {
      // A projection past its limit leaves the engine busy: the caller starts another.
      if (error.timeout) throw error;
      return null;
    });
    if (!projected?.curves?.length) continue;
    const b = new Builder(`face of ${entry.id}`);
    const scale = Math.max(1, ...projected.curves.flatMap((c) => [c.start, c.end, c.center].filter(Boolean).flatMap((p) => p.map(Math.abs))));
    const known = [];
    const at = (p) => {
      const found = known.find((k) => Math.hypot(k.p[0] - p[0], k.p[1] - p[1]) < 1e-7 * scale);
      if (found) return found.id;
      const id = b.point(p[0], p[1]);
      known.push({ p, id });
      return id;
    };
    for (const c of projected.curves) {
      if (c.type === "line") b.line(at(c.start), at(c.end));
      else if (c.type === "circle") b.circle(b.point(...c.center), c.radius);
      else if (c.type === "arc") b.arc(b.point(...c.center), at(c.start), at(c.end));
    }
    // A projection gives an arc's end a few ulps off its circle: the end goes back on it.
    for (const e of b.entities.filter((x) => x.type === "arc")) {
      const [c, p1, p2] = [e.center, e.p1, e.p2].map((id) => b.entities.find((x) => x.id === id));
      const r = Math.hypot(p1.x - c.x, p1.y - c.y);
      const d = Math.hypot(p2.x - c.x, p2.y - c.y);
      if (d > 0) [p2.x, p2.y] = [c.x + ((p2.x - c.x) * r) / d, c.y + ((p2.y - c.y) * r) / d];
    }
    if (b.entities.length > 2) out.push(b.done());
  }
  return out;
}

// --- Shrinking a fault to a repro -------------------------------------------------------------

async function reproduces(repro, failure) {
  const got = await solve(repro.sketch, repro.drag ?? undefined);
  return judge(repro.kind, repro.sketch, got, { ...repro.extra, drag: repro.drag }).some((f) => f.check === failure.check && f.status === failure.status);
}

async function minimize(repro, failure) {
  const until = performance.now() + MINIMIZE * 1000;
  let best = repro;
  let shrunk = true;
  while (shrunk && performance.now() < until) {
    shrunk = false;
    for (let i = 0; i < best.sketch.constraints.length && performance.now() < until; i++) {
      const c = best.sketch.constraints[i];
      if (c.id === best.extra?.added) continue;
      const fewer = { ...best, sketch: { ...best.sketch, constraints: best.sketch.constraints.filter((_, j) => j !== i) } };
      if (await reproduces(fewer, failure)) {
        best = fewer;
        shrunk = true;
        i--;
      }
    }
  }
  return best;
}

// --- Campaign ---------------------------------------------------------------------------------

const classOf = (f) => `${f.check} ${f.status}: ${scrubbed(f.message ?? "")}`;

function summarize(outDir) {
  const walks = readFileSync(path.join(outDir, "results.jsonl"), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
  const solves = walks.flatMap((w) => w.solves.map((s) => ({ ...s, source: w.source })));
  const failures = walks.flatMap((w) => w.failures.map((f) => ({ ...f, source: w.source, label: w.label })));
  const groups = new Map();
  for (const f of failures) {
    const k = `${f.kind} / ${classOf(f)}`;
    const g = groups.get(k) ?? { kind: k, count: 0, labels: new Set(), repro: null };
    g.count++;
    g.labels.add(f.label.replace(/ \d+(x\d+)?$/, ""));
    g.repro ??= f.reproFile ?? null;
    groups.set(k, g);
  }
  const ranked = [...groups.values()].sort((a, b) => b.count - a.count);
  // Per check, the solves it judged and those it failed.
  const checks = { answer: solves.length, solved: 0, residual: 0, dof: 0, still: 0, flip: 0, named: 0, drag: 0, time: solves.length };
  for (const s of solves) {
    if (s.solved) checks.residual++;
    if (s.ranked) checks.dof++;
    if (["holds", "small", "redundant", "drag"].includes(s.kind)) checks.solved++;
    if (["holds", "conflict", "redundant"].includes(s.kind)) checks.still++;
    if (["small", "drag"].includes(s.kind)) checks.flip++;
    if (["large", "conflict", "redundant"].includes(s.kind)) checks.named++;
    if (s.kind === "drag") checks.drag++;
  }
  const failedBy = (check) => failures.filter((f) => f.check === check).length;
  const rate = (check, n) => `${n ? round((100 * (n - failedBy(check))) / n, 4) : "-"} % of ${n}`;
  const bySize = [[0, 20], [20, 100], [100, 300], [300, 1e9]].map(([lo, hi]) => {
    const t = solves.filter((s) => s.entities >= lo && s.entities < hi).map((s) => s.seconds);
    return `| ${lo}-${hi === 1e9 ? "" : hi} | ${t.length} | ${quantile(t, 0.5) ?? ""} | ${quantile(t, 0.95) ?? ""} | ${t.length ? Math.max(...t) : ""} |`;
  });
  const undone = walks.filter((w) => w.undo === "ok").length;
  const line = `${walks.length} sketches (${walks.filter((w) => w.source === "corpus").length} from faces of the corpus), ${solves.length} solves, ${failures.length} faults`;
  const md = [
    `# Sketch solver campaign`,
    ``,
    `**${line}**`,
    ``,
    `| check | passed |`,
    `|---|---|`,
    ...Object.entries(checks).map(([k, n]) => `| ${k} | ${rate(k, n)} |`),
    `| undo/redo | ${round((100 * undone) / Math.max(walks.length, 1), 4)} % of ${walks.length} |`,
    ``,
    `## Faults`,
    ``,
    `| count | sketches | step / fault | repro |`,
    `|---|---|---|---|`,
    ...ranked.map((g) => `| ${g.count} | ${[...g.labels].join(", ")} | ${g.kind.replace(/\|/g, "/")} | ${g.repro ?? ""} |`),
    ``,
    `## Time per solve (s)`,
    ``,
    `| entities | solves | median | 95 % | max |`,
    `|---|---|---|---|---|`,
    ...bySize,
    ``,
  ].join("\n");
  writeFileSync(path.join(outDir, "results.md"), md);
  console.log(line);
  for (const g of ranked.slice(0, 20)) console.log(`  ${g.count} x ${g.kind}`);
}

async function main() {
  await fresh();
  if (args.replay) {
    const given = args.replay.split(",").flatMap((n) => (statSync(n).isDirectory() ? readdirSync(n).filter((x) => x.endsWith(".json")).sort().map((x) => path.join(n, x)) : [n]));
    let again = 0;
    for (const name of given) {
      const r = JSON.parse(readFileSync(name, "utf8"));
      const got = await reproduces(r.repro, r.failure);
      if (got) again++;
      console.log(`${path.basename(name)}: ${got ? "reproduced" : "not reproduced"}`);
    }
    engine.kill();
    process.exit(again ? 1 : 0);
  }
  const outDir = args.out;
  const reproDir = path.join(outDir, "repros");
  rmSync(reproDir, { recursive: true, force: true });
  mkdirSync(reproDir, { recursive: true });
  const jsonl = path.join(outDir, "results.jsonl");
  writeFileSync(jsonl, "");
  const kept = new Set();
  let n = 0;
  const run = async (source, made, rng, seed) => {
    const result = { source, label: made.label, seed, entities: made.sketch.entities.length, solves: [], failures: [] };
    const t = performance.now();
    await walk(made, rng, result).catch((error) => result.failures.push({ check: "answer", status: "harness", message: String(error?.stack ?? error).slice(0, 300), step: "walk", kind: "walk" }));
    for (const f of result.failures) {
      const k = `${made.label.replace(/ \d+(x\d+)?$/, "")} ${f.kind} ${classOf(f)}`;
      if (!f.repro || kept.has(k) || elapsed() > BUDGET) {
        delete f.repro;
        continue;
      }
      kept.add(k);
      const small = await minimize(f.repro, f);
      f.reproFile = `repros/${String(++n).padStart(3, "0")}-${f.check}-${f.status}.json`;
      writeFileSync(path.join(outDir, f.reproFile), JSON.stringify({ source: made.label, seed, failure: { check: f.check, status: f.status, message: f.message }, repro: small }) + "\n");
      delete f.repro;
    }
    result.seconds = round((performance.now() - t) / 1000);
    appendFileSync(jsonl, JSON.stringify(result) + "\n");
    console.log(`${seed} ${made.label}: ${result.solves.length} solves, ${result.failures.length} faults, ${result.seconds}s`);
  };
  outer: for (let seed = 1; seed <= SEEDS; seed++) {
    for (const [name, make] of MADE) {
      if (only && !only.test(name)) continue;
      for (let k = 0; k < (name === "large" ? 1 : 4); k++) {
        if (elapsed() > BUDGET) break outer;
        const rng = random(hash(`${name}#${seed}#${k}`));
        await run("made", make(rng), rng, seed);
      }
    }
  }
  if (args.corpus && (!only || only.test("corpus"))) {
    const all = corpusFiles(args.corpus, "/nonexistent").filter((f) => /simple|medium/.test(f.manifestClass ?? "") || f.id.startsWith("generated/"));
    const chosen = Array.from({ length: Math.min(SAMPLE, all.length) }, (_, k) => all[Math.floor((k * all.length) / Math.min(SAMPLE, all.length))]);
    for (const entry of chosen) {
      if (elapsed() > BUDGET) break;
      let sketches = [];
      try {
        sketches = await faceSketches(entry, 6);
      } catch (error) {
        console.log(`${entry.id}: ${failureOf(error).status}`);
        await fresh();
        continue;
      }
      for (const [k, made] of sketches.entries()) {
        if (elapsed() > BUDGET) break;
        const rng = random(hash(`${entry.id}#${k}`));
        await run("corpus", made, rng, 1);
      }
    }
  }
  engine.kill();
  summarize(outDir);
}

await main();
