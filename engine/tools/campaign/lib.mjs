// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later

// What the campaigns share: the wire of the engine protocol, the memory sampler, the corpus and the
// grouping of messages into kinds.
import { spawn } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
export const LINEAR_DEFLECTION = 0.08;
export const STL_CHORD = 0.08;

export function parseArgs(list) {
  const out = {};
  for (let i = 0; i < list.length; i++) {
    const key = list[i].replace(/^--/, "");
    out[key] = list[i + 1] !== undefined && !list[i + 1].startsWith("--") ? list[++i] : "true";
  }
  return out;
}

// --- Wire ------------------------------------------------------------------------------------

function stringBytes(text) {
  const bytes = Buffer.from(text, "utf8");
  const padded = Buffer.alloc(4 + Math.ceil(bytes.length / 4) * 4);
  padded.writeUInt32LE(bytes.length, 0);
  bytes.copy(padded, 4);
  return padded;
}

class Reader {
  constructor(buffer, offset = 0) {
    this.b = buffer;
    this.o = offset;
  }
  u32() {
    const v = this.b.readUInt32LE(this.o);
    this.o += 4;
    return v;
  }
  string() {
    const n = this.u32();
    const s = this.b.toString("utf8", this.o, this.o + n);
    this.o += Math.ceil(n / 4) * 4;
    return s;
  }
  bytes() {
    const n = this.u32();
    const out = Buffer.from(this.b.subarray(this.o, this.o + n));
    this.o += Math.ceil(n / 4) * 4;
    return out;
  }
  array(kind) {
    const n = this.u32();
    const out = kind === "f32" ? new Float32Array(n) : new Uint32Array(n);
    for (let i = 0; i < n; i++) out[i] = kind === "f32" ? this.b.readFloatLE(this.o + 4 * i) : this.b.readUInt32LE(this.o + 4 * i);
    this.o += 4 * n;
    return out;
  }
}

export class Engine {
  constructor(binary, mesher, env = {}) {
    this.child = spawn(binary, ["--serve"], { stdio: ["pipe", "pipe", "pipe"], env: { ...process.env, MONGE3D_MESHER: mesher, ...env } });
    this.pending = new Map();
    this.buffer = Buffer.alloc(0);
    this.chunks = [];
    this.held = 0;
    this.wanted = 0;
    this.next = 1;
    this.exit = null;
    this.stderr = "";
    this.reports = [];
    this.child.stdout.on("data", (chunk) => this.receive(chunk));
    this.child.stderr.on("data", (chunk) => {
      const text = chunk.toString("utf8");
      this.stderr = (this.stderr + text).slice(-4000);
      for (const line of text.split("\n")) if (/^(assembly|factor|iterative|modal): /.test(line)) this.reports.push(line);
    });
    this.child.stdin.on("error", () => {});
    this.child.on("exit", (code, signal) => {
      this.exit = { code, signal };
      for (const { reject } of this.pending.values()) reject(Object.assign(new Error("engine exit"), { crash: this.exit }));
      this.pending.clear();
    });
  }
  receive(chunk) {
    // Joined once a frame is whole: joining at each chunk is quadratic in a mesh of tens of megabytes.
    this.chunks.push(chunk);
    this.held += chunk.length;
    if (this.held < this.wanted) return;
    this.buffer = Buffer.concat([this.buffer, ...this.chunks]);
    this.chunks = [];
    this.held = 0;
    this.wanted = 0;
    while (this.buffer.length >= 4) {
      const n = this.buffer.readUInt32LE(0);
      if (this.buffer.length < 4 + n) {
        this.wanted = 4 + n - this.buffer.length;
        return;
      }
      const frame = this.buffer.subarray(4, 4 + n);
      this.buffer = this.buffer.subarray(4 + n);
      const id = frame.readUInt32LE(0);
      const status = frame.readUInt16LE(4);
      if (status === 2) continue;
      const waiting = this.pending.get(id);
      if (!waiting) continue;
      this.pending.delete(id);
      waiting.resolve({ status, flags: frame.readUInt16LE(6), reader: new Reader(frame, 8) });
    }
  }
  request(op, body) {
    if (this.exit) return Promise.reject(Object.assign(new Error("engine exit"), { crash: this.exit }));
    // Above a frame of the engine, the leading bytes go first in pieces (operation 14), each answered empty.
    const PIECE = 64 * 1024 * 1024;
    if (body.length > PIECE) {
      const whole = this.next++;
      const pieces = [];
      let at = 0;
      for (; body.length - at > PIECE; at += PIECE) {
        const piece = Buffer.alloc(4);
        piece.writeUInt32LE(whole, 0);
        pieces.push(this.send(this.next++, 14, Buffer.concat([piece, body.subarray(at, at + PIECE)]), []));
      }
      return this.send(whole, op, body.subarray(at), pieces);
    }
    return this.send(this.next++, op, body, []);
  }
  async send(id, op, body, pieces) {
    for (const piece of await Promise.all(pieces)) if (piece.status !== 0) throw Object.assign(new Error("refused"), { refusal: piece.reader.string() });
    const header = Buffer.alloc(12);
    header.writeUInt32LE(8 + body.length, 0);
    header.writeUInt32LE(id, 4);
    header.writeUInt16LE(op, 8);
    header.writeUInt16LE(0, 10);
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.child.stdin.write(Buffer.concat([header, body]));
    });
  }
  async call(method, params) {
    const reply = await this.request(1, stringBytes(JSON.stringify({ method, params })));
    if (reply.status !== 0) throw Object.assign(new Error("refused"), { refusal: reply.reader.string(), tainted: (reply.flags & 1) !== 0 });
    return JSON.parse(reply.reader.string());
  }
  async tessellate(doc) {
    const body = Buffer.alloc(16);
    body.writeUInt32LE(doc, 0);
    body.writeUInt32LE(0, 4);
    body.writeDoubleLE(LINEAR_DEFLECTION, 8);
    const reply = await this.request(3, body);
    if (reply.status !== 0) throw Object.assign(new Error("refused"), { refusal: reply.reader.string() });
    const r = reply.reader;
    const mesh = { faceRanges: r.array("u32"), edgeRanges: r.array("u32"), positions: r.array("f32") };
    mesh.normals = r.array("f32");
    mesh.indices = r.array("u32");
    mesh.edgePositions = r.array("f32");
    return mesh;
  }
  /** A request answered by one file, as the export opcodes answer. */
  async file(op, body) {
    const reply = await this.request(op, body);
    if (reply.status !== 0) throw Object.assign(new Error("refused"), { refusal: reply.reader.string(), tainted: (reply.flags & 1) !== 0 });
    return reply.reader.bytes();
  }
  kill() {
    if (!this.exit) this.child.kill("SIGKILL");
  }
}

// --- Numbers ----------------------------------------------------------------------------------

export const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const norm = (a) => Math.hypot(a[0], a[1], a[2]);
export const unit = (a) => {
  const n = norm(a);
  return n > 0 ? a.map((x) => x / n) : null;
};
export const round = (x, digits = 4) => (Number.isFinite(x) ? Number(x.toPrecision(digits)) : null);
export const median = (list) => {
  if (list.length === 0) return null;
  const s = [...list].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
};
export const quantile = (list, q) => {
  if (list.length === 0) return null;
  const s = [...list].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor(q * s.length))];
};

/** The same numbers for the same seed, on every machine (mulberry32). */
export function random(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
export const hash = (text) => [...text].reduce((h, c) => Math.imul(h ^ c.charCodeAt(0), 16777619) >>> 0, 2166136261);
export const pick = (rng, list) => list[Math.floor(rng() * list.length)];
export function shuffled(rng, list) {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/** Evenly spread picks of a list, its first one included. */
export function spread(list, count) {
  if (list.length <= count) return [...list];
  const out = [];
  for (let k = 0; k < count; k++) out.push(list[Math.floor((k * list.length) / count)]);
  return out;
}

// --- Memory ----------------------------------------------------------------------------------

function kib(file, key) {
  try {
    const m = readFileSync(file, "utf8").match(new RegExp(`^${key}:\\s+(\\d+)`, "m"));
    return m ? Number(m[1]) : 0;
  } catch {
    return 0;
  }
}

function tree(pid) {
  const out = [pid];
  try {
    for (const task of readdirSync(`/proc/${pid}/task`)) {
      for (const child of readFileSync(`/proc/${pid}/task/${task}/children`, "utf8").split(/\s+/).filter(Boolean)) out.push(...tree(Number(child)));
    }
  } catch {}
  return out;
}

/** The resident memory of the engine and its meshers, in MiB, sampled; the engine's own peak is exact. */
export function sampler(pid) {
  let peak = 0;
  const sample = () => {
    peak = Math.max(peak, tree(pid).reduce((sum, p) => sum + kib(`/proc/${p}/status`, "VmRSS"), 0) / 1024);
  };
  const timer = setInterval(sample, 200);
  return {
    take() {
      sample();
      const value = Math.max(peak, kib(`/proc/${pid}/status`, "VmHWM") / 1024);
      peak = 0;
      return Math.round(value);
    },
    stop: () => clearInterval(timer),
  };
}

export function withLimit(promise, seconds) {
  let timer;
  return Promise.race([promise, new Promise((_, reject) => (timer = setTimeout(() => reject(Object.assign(new Error("timeout"), { timeout: true })), seconds * 1000)))]).finally(() => clearTimeout(timer));
}

/** Per face of a tessellation: its area and the centre of its triangles. */
export function faceGeometry(mesh) {
  const faces = new Map();
  const p = mesh.positions;
  for (let k = 0; k < mesh.faceRanges.length; k += 3) {
    const [id, first, count] = [mesh.faceRanges[k], mesh.faceRanges[k + 1], mesh.faceRanges[k + 2]];
    let area = 0;
    const c = [0, 0, 0];
    for (let t = first; t < first + count; t += 3) {
      const [a, b, d] = [mesh.indices[t] * 3, mesh.indices[t + 1] * 3, mesh.indices[t + 2] * 3];
      const u = [p[b] - p[a], p[b + 1] - p[a + 1], p[b + 2] - p[a + 2]];
      const v = [p[d] - p[a], p[d + 1] - p[a + 1], p[d + 2] - p[a + 2]];
      const s = Math.hypot(u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]) / 2;
      area += s;
      for (let i = 0; i < 3; i++) c[i] += (s * (p[a + i] + p[b + i] + p[d + i])) / 3;
    }
    faces.set(id, { area, centre: area > 0 ? c.map((x) => x / area) : c });
  }
  return faces;
}

// --- Corpus ----------------------------------------------------------------------------------

export function corpusFiles(corpusDir, localDir) {
  const out = [];
  const manifest = readFileSync(path.join(here, "manifest.tsv"), "utf8").split("\n").filter((l) => l && !l.startsWith("#"));
  for (const line of manifest) {
    const [id, klass] = line.split("\t");
    const file = path.join(corpusDir, `${id}.step`);
    if (existsSync(file)) out.push({ id, file, manifestClass: klass, private: false });
  }
  const walk = (dir, prefix, isPrivate) => {
    if (!existsSync(dir)) return;
    for (const name of readdirSync(dir).sort()) {
      const full = path.join(dir, name);
      if (statSync(full).isDirectory()) walk(full, `${prefix}${name}/`, isPrivate);
      else if (/\.(step|stp)$/i.test(name)) out.push({ id: `${prefix}${name}`, file: full, private: isPrivate });
    }
  };
  const generated = path.join(corpusDir, "generated");
  walk(generated, "generated/", false);
  // The step-parts manifest grades each part it built from level 1 to 3: that is its class.
  try {
    const parts = JSON.parse(readFileSync(path.join(generated, "manifest.json"), "utf8")).parts ?? [];
    const levels = new Map(parts.filter((p) => p.file).map((p) => [`generated/${p.file}`, p.level]));
    for (const f of out) if (levels.has(f.id)) f.level = levels.get(f.id);
  } catch {}
  walk(localDir, "local/", true);
  return out;
}

/** An error message with its numbers and names taken out, so that one kind of failure is one line. */
export function kindOf(stageName, record) {
  return `${stageName} ${record.status}: ${scrubbed(record.message ?? "")}`;
}

export const scrubbed = (message) =>
  message.replace(/"[^"]*"|'[^']*'/g, "<name>").replace(/\b\d+(:[\w,#]+)*\b/g, "#").replace(/\d+(\.\d+)?(e[-+]?\d+)?/gi, "#").slice(0, 140);

// --- Snapshots and their comparison ---------------------------------------------------------

function boxOf(positions) {
  if (positions.length === 0) return null;
  const lo = [Infinity, Infinity, Infinity];
  const hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < positions.length; i += 3) {
    for (let k = 0; k < 3; k++) {
      lo[k] = Math.min(lo[k], positions[i + k]);
      hi[k] = Math.max(hi[k], positions[i + k]);
    }
  }
  return [lo, hi];
}

const rgb = (c) => (Array.isArray(c) ? c.map((x) => Math.round(x * 1000) / 1000).join(",") : "");

function looksOf(list) {
  return list.map((l) => {
    const a = l.attributes ?? {};
    const faces = (l.visual?.faces ?? []).map((f) => `${f.id - l.firstFace + 1}:${rgb(f.material?.color)}`).sort();
    return `${rgb(a.color)}|${a.translucency ?? 0}|${faces.join(";")}`;
  });
}

export async function partSnapshot(engine, doc, stl = false) {
  const state = await engine.call("doc.state", { doc });
  const names = await engine.call("doc.names", { doc });
  const looks = (await engine.call("doc.looks", { doc })).bodies ?? [];
  const listed = (await engine.call("pmi.list", { doc }).catch(() => ({ pmi: [] }))).pmi ?? [];
  const pmi = listed.length;
  const pmiKinds = {};
  for (const p of listed) {
    const kind = [p.type, p.method ?? p.characteristic].filter(Boolean).join(" ");
    pmiKinds[kind] = (pmiKinds[kind] ?? 0) + 1;
  }
  const bodies = (state.bodies ?? []).map((b) => ({ name: b.name, facet: Boolean(b.facet), ...(b.stats ?? {}) }));
  const snap = {
    units: state.units,
    features: (state.features ?? []).map((f) => ({ id: f.id, type: f.type, error: f.error ?? "" })),
    bodies,
    box: bodies.length ? boxOf((await engine.tessellate(doc)).positions) : null,
    names: { faces: names.faces ?? [], edges: names.edges ?? [], vertices: names.vertices ?? [] },
    looks: looksOf(looks),
    pmi,
    pmiKinds,
  };
  if (stl) {
    const boxes = [];
    for (const b of bodies) {
      const m = await engine.call("measure.body", { doc, body: b.name }).catch(() => ({}));
      Object.assign(b, { closed: m.closed, triangles: m.triangles, measuredVolume: m.volume, measuredArea: m.area });
      if (m.box) boxes.push(m.box);
    }
    // The box of the triangles themselves: a facet body past the display limit is drawn decimated.
    if (boxes.length > 0 && boxes.length === bodies.length) {
      snap.box = [[0, 1, 2].map((k) => Math.min(...boxes.map((x) => x[0][k]))), [0, 1, 2].map((k) => Math.max(...boxes.map((x) => x[1][k])))];
    }
  }
  return snap;
}

const rel = (a, b) => Math.abs(a - b) / Math.max(Math.abs(a), Math.abs(b), 1e-12);
export const sum = (list, key) => list.reduce((s, x) => s + (x[key] ?? 0), 0);
const diag = (box) => (box ? Math.hypot(...box[1].map((x, k) => x - box[0][k])) : 0);
export const fmt = (x) => (typeof x === "number" ? Number(x.toPrecision(7)) : x);

function boxGap(a, b) {
  let gap = 0;
  for (let s = 0; s < 2; s++) for (let k = 0; k < 3; k++) gap = Math.max(gap, Math.abs(a[s][k] - b[s][k]));
  return gap;
}

/**
 * `mode`: `exact` (native, session, second generations), `step` (geometry within 1e-6, same topology),
 * `stl` (within the chordal tolerance, closed where the source was solid). `options.names` false leaves out
 * the names of bodies, faces, edges and vertices and the colours: a part rebuilt from its history beside its STEP.
 */
export function compareParts(a, b, mode, out, prefix = "", where = "", options = {}) {
  const fail = (check, detail) => out.push({ check: prefix + check, detail: where + detail });
  const tol = mode === "exact" ? 1e-9 : 1e-6;
  if (mode === "stl") {
    const [V, A, V2, A2] = [sum(a.bodies, "volume"), sum(a.bodies, "area"), sum(b.bodies, "volume"), sum(b.bodies, "area")];
    if (b.bodies.length === 0) return fail("nothing read back", "");
    if (Math.abs(V2 - V) > 1.5 * A * STL_CHORD + 1e-9 * Math.abs(V)) fail("volume beyond the chordal tolerance", `${fmt(V)} -> ${fmt(V2)} (allowed ${fmt(1.5 * A * STL_CHORD)})`);
    if (Math.abs(A2 - A) > 0.03 * A) fail("area beyond 3 %", `${fmt(A)} -> ${fmt(A2)}`);
    const open = b.bodies.filter((x) => x.closed === false).length;
    if (a.bodies.every((x) => x.volume > 0) && open > 0) fail("open mesh from a solid", `${open} of ${b.bodies.length} facet bodies open`);
    // An STL of several solids reads back as a facet body for each, in the order they were written.
    if (a.bodies.every((x) => x.volume > 0) && a.bodies.length !== b.bodies.length) fail("body count", `${a.bodies.length} -> ${b.bodies.length}`);
    else if (a.bodies.length === b.bodies.length && a.bodies.length > 1) {
      a.bodies.forEach((x, i) => {
        const y = b.bodies[i];
        if (Math.abs((y.volume ?? 0) - x.volume) > 1.5 * x.area * STL_CHORD + 1e-9 * Math.abs(x.volume)) fail("body volume beyond the chordal tolerance", `body ${i + 1}: ${fmt(x.volume)} -> ${fmt(y.volume)}`);
      });
    }
  } else {
    if (a.bodies.length !== b.bodies.length) fail("body count", `${a.bodies.length} -> ${b.bodies.length}`);
    const pairs = a.bodies.length === b.bodies.length ? a.bodies.map((x, i) => [x, b.bodies[i], `body ${i + 1}`]) : [[{ volume: sum(a.bodies, "volume"), area: sum(a.bodies, "area") }, { volume: sum(b.bodies, "volume"), area: sum(b.bodies, "area") }, "total"]];
    for (const [x, y, label] of pairs) {
      if (rel(x.volume ?? 0, y.volume ?? 0) > tol) fail("volume", `${label}: ${fmt(x.volume)} -> ${fmt(y.volume)}`);
      if (rel(x.area ?? 0, y.area ?? 0) > tol) fail("area", `${label}: ${fmt(x.area)} -> ${fmt(y.area)}`);
      if (label === "total") continue;
      // `splitEdges`: an edge cut in two by one more vertex is no difference; faces and edges less vertices are.
      const topo = options.splitEdges ? ["faces", "edges"].filter((k) => (k === "faces" ? x.faces !== y.faces : x.edges - x.vertices !== y.edges - y.vertices)) : ["faces", "edges", "vertices"].filter((k) => x[k] !== y[k]);
      if (topo.length) fail("topology", `${label}: ${topo.map((k) => `${k} ${x[k]} -> ${y[k]}`).join(", ")}`);
      if (x.valid && !y.valid) fail("validity", `${label} invalid`);
      if (options.names !== false && x.name !== y.name) fail("body names", `${label}: ${x.name} -> ${y.name}`);
    }
    for (const kind of options.names === false ? [] : ["faces", "edges", "vertices"]) {
      const [p, q] = [a.names[kind], b.names[kind]];
      const differ = p.length !== q.length ? Math.max(p.length, q.length) : p.filter((n, i) => n !== q[i]).length;
      if (differ) fail(`${kind.slice(0, -1)} names`, `${differ} of ${p.length} differ${p.length === q.length ? `, first ${p.find((n, i) => n !== q[i])} -> ${q[p.findIndex((n, i) => n !== q[i])]}` : ""}`);
    }
    if (options.names !== false && JSON.stringify(a.looks) !== JSON.stringify(b.looks)) fail("colours", `${JSON.stringify(a.looks).slice(0, 80)} -> ${JSON.stringify(b.looks).slice(0, 80)}`);
    if (a.units !== b.units) fail("units", `${a.units} -> ${b.units}`);
    if ((mode === "exact" || options.pmi) && a.pmi !== b.pmi) {
      const kinds = Object.keys({ ...a.pmiKinds, ...b.pmiKinds }).filter((k) => (a.pmiKinds?.[k] ?? 0) !== (b.pmiKinds?.[k] ?? 0));
      fail("pmi", `${a.pmi} -> ${b.pmi} (${kinds.map((k) => `${k} ${a.pmiKinds?.[k] ?? 0} -> ${b.pmiKinds?.[k] ?? 0}`).join(", ")})`);
    }
    if (mode === "exact" && options.features !== false && JSON.stringify(a.features) !== JSON.stringify(b.features)) fail("features", `${JSON.stringify(a.features).slice(0, 100)} -> ${JSON.stringify(b.features).slice(0, 100)}`);
  }
  if (a.box && b.box) {
    const allowed = mode === "exact" ? 1e-6 * diag(a.box) + 1e-9 : 2 * STL_CHORD + 1e-6 * diag(a.box);
    const gap = boxGap(a.box, b.box);
    if (gap > allowed) fail("bounding box", `moved by ${fmt(gap)} (allowed ${fmt(allowed)})`);
  }
}
