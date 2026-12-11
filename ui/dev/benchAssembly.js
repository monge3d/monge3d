// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { spawn, execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { performance } from "node:perf_hooks";

// Bench tool, not a gate: opens a STEP assembly through the engine protocol as the interface does
// and prints what each step costs. The engine writes its own per-stage split (read, transfer,
// per-part rewrite, build, mesh, save) to stderr, since this tool sets MONGE3D_TIMINGS.
//
// Usage: node dev/benchAssembly.js <engine binary> <file.step> [--reopen]
//        node dev/benchAssembly.js <engine binary> --synth "parts=24 occurrences=3 subassemblies=4 copies=2 detail=4" [--reopen]
// --synth runs `synth-step`, built beside the engine, into a temporary file removed at the end.
// --reopen saves the assembly, as the autosave does, and opens it again in a fresh engine.

const args = process.argv.slice(2);
const reopen = args.includes("--reopen");
const positional = args.filter((a) => a !== "--reopen");
const [bin, second, third] = positional;
if (!bin || !second) {
  console.error("usage: node dev/benchAssembly.js <engine binary> (<file.step> | --synth \"parts=N occurrences=M subassemblies=S copies=C detail=D\") [--reopen]");
  process.exit(2);
}

let file = second;
let scratch = "";
if (second === "--synth") {
  scratch = mkdtempSync(path.join(tmpdir(), "bench-asm-"));
  file = path.join(scratch, "synthetic.step");
  const flags = (third ?? "").split(/\s+/).filter(Boolean).flatMap((pair) => {
    const [key, value] = pair.split("=");
    return [`--${key}`, value ?? ""];
  });
  console.log(`synth-step ${execFileSync(path.join(path.dirname(bin), "synth-step"), [file, ...flags], { encoding: "utf8" }).trim()}`);
}

const t = () => performance.now();
const ms = (from) => `${(t() - from).toFixed(0)} ms`;

/** @param {string} binary */
function session(binary) {
  const engine = spawn(binary, ["--serve"], { stdio: ["pipe", "pipe", "inherit"], env: { ...process.env, MONGE3D_TIMINGS: process.env.MONGE3D_TIMINGS ?? "1" } });
  /** @type {Buffer[]} */
  let chunks = [];
  let held = 0;
  /** @type {Array<{ resolve: (message: Buffer) => void, reject: (error: Error) => void }>} */
  const waiting = [];
  const fail = (/** @type {string} */ reason) => {
    for (const { reject } of waiting.splice(0)) reject(new Error(reason));
  };
  engine.on("error", (error) => fail(`the engine could not be started: ${error.message}`));
  engine.on("exit", (code, signal) => fail(`the engine stopped (${signal ?? `exit ${code}`})`));
  engine.stdin.on("error", () => {});
  let id = 0;
  // Chunks are joined only once a whole frame is there: joining at every chunk is quadratic on a 70 MB reply.
  engine.stdout.on("data", (/** @type {Buffer} */ chunk) => {
    chunks.push(chunk);
    held += chunk.length;
    for (;;) {
      if (held < 4) return;
      if (chunks.length > 1 && chunks[0].length < 4) chunks = [Buffer.concat(chunks)];
      const n = chunks[0].readUInt32LE(0);
      if (held < 4 + n) return;
      const all = chunks.length === 1 ? chunks[0] : Buffer.concat(chunks);
      const frame = all.subarray(4, 4 + n);
      // A progress frame (status 2) precedes the response and answers nothing.
      if (frame.length < 6 || frame.readUInt16LE(4) !== 2) waiting.shift()?.resolve(frame);
      const rest = all.subarray(4 + n);
      chunks = rest.length > 0 ? [rest] : [];
      held = rest.length;
    }
  });
  const send = (/** @type {number} */ op, /** @type {Buffer} */ body) => {
    const head = Buffer.alloc(8);
    head.writeUInt32LE(++id, 0);
    head.writeUInt16LE(op, 4);
    const message = Buffer.concat([head, body]);
    const frame = Buffer.alloc(4);
    frame.writeUInt32LE(message.length, 0);
    engine.stdin.write(Buffer.concat([frame, message]));
    return new Promise((resolve, reject) => waiting.push({ resolve, reject }));
  };
  const text = (/** @type {string} */ s) => {
    const b = Buffer.from(s, "utf8");
    const l = Buffer.alloc(4);
    l.writeUInt32LE(b.length, 0);
    return Buffer.concat([l, b, Buffer.alloc((4 - (b.length % 4)) % 4)]);
  };
  return {
    pid: engine.pid,
    async call(/** @type {string} */ method, /** @type {object} */ params) {
      const r = /** @type {Buffer} */ (await send(1, text(JSON.stringify({ method, params }))));
      const len = r.readUInt32LE(8);
      const body = r.subarray(12, 12 + len).toString("utf8");
      if (r.readUInt16LE(4) !== 0) throw new Error(`${method}: ${body}`);
      return { json: JSON.parse(body), bytes: r.length };
    },
    /** Meshes of several parts in one request, as the page asks them: triangles of each. */
    async tessellateParts(/** @type {number[]} */ docs, /** @type {{ linear: number; relative: number; angular: number }} */ tolerance) {
      const b = Buffer.alloc(4 + 4 * docs.length + 24);
      b.writeUInt32LE(docs.length, 0);
      docs.forEach((doc, k) => b.writeUInt32LE(doc, 4 + 4 * k));
      let at = 4 + 4 * docs.length;
      for (const value of [tolerance.linear, tolerance.relative, tolerance.angular]) {
        b.writeDoubleLE(value, at);
        at += 8;
      }
      const r = /** @type {Buffer} */ (await send(11, b));
      if (r.readUInt16LE(4) !== 0) throw new Error(`tessellateParts: ${r.subarray(12).toString("utf8")}`);
      // Each mesh: faceRanges, edgeRanges, positions, normals, indices, edgePositions, bodyRanges.
      at = 8;
      return {
        bytes: r.length,
        triangles: docs.map(() => {
          let indices = 0;
          for (let k = 0; k < 7; k++) {
            const n = r.readUInt32LE(at);
            if (k === 4) indices = n;
            at += 4 + n * 4;
          }
          return indices / 3;
        }),
      };
    },
    rss() {
      const s = readFileSync(`/proc/${engine.pid}/status`, "utf8");
      const g = (/** @type {string} */ k) => Number(s.match(new RegExp(`${k}:\\s+(\\d+)`))?.[1] ?? 0) / 1024;
      return `rss ${g("VmRSS").toFixed(0)} MB, peak ${g("VmHWM").toFixed(0)} MB`;
    },
    close() {
      engine.stdin.end();
    },
  };
}

try {
  const content = readFileSync(file, "utf8");
  const load = readFileSync("/proc/loadavg", "utf8").split(" ").slice(0, 3).join(" ");
  console.log(`file ${(content.length / 1e6).toFixed(1)} MB, machine load ${load}`);
  const engine = session(bin);
  const { json: created } = await engine.call("doc.create", {});
  let a = t();
  const { json: imported, bytes: importBytes } = await engine.call("doc.importStep", { doc: created.doc, content, name: "bench" });
  console.log(`importStep ${ms(a)}, documents ${imported.documents.length}, counts ${JSON.stringify(imported.counts)}, problems ${imported.problems.length}, reply ${importBytes} B, ${engine.rss()}`);
  const root = imported.doc;
  a = t();
  const { json: asm, bytes: asmBytes } = await engine.call("assembly.state", { doc: root });
  console.log(`assembly.state ${ms(a)}, ${asmBytes} B, occurrences ${asm.occurrences?.length}, parts ${asm.parts?.length}`);
  a = t();
  const { bytes: rootStateBytes } = await engine.call("doc.state", { doc: root });
  console.log(`doc.state root ${ms(a)}, ${rootStateBytes} B`);

  // As the page meshes components (`meshParts`): batches of 16 at its component tolerance.
  const tolerance = { linear: 0.08, relative: 0.0005, angular: 0.5 };
  const meshed = asm.parts.filter((/** @type {any} */ part) => part.doc !== root && part.bodies).map((/** @type {any} */ part) => part.doc);
  /** @type {Map<number, number>} */
  const triangles = new Map();
  /** @type {number[]} */
  const perBatch = [];
  let meshBytes = 0;
  a = t();
  for (let first = 0; first < meshed.length; first += 16) {
    const batch = meshed.slice(first, first + 16);
    const one = t();
    const mesh = await engine.tessellateParts(batch, tolerance);
    perBatch.push(t() - one);
    meshBytes += mesh.bytes;
    batch.forEach((doc, k) => triangles.set(doc, mesh.triangles[k] ?? 0));
  }
  console.log(`tessellateParts ${triangles.size} parts in ${perBatch.length} batches ${ms(a)}, worst batch ${Math.max(0, ...perBatch).toFixed(0)} ms, ${(meshBytes / 1e6).toFixed(1)} MB`);
  let drawn = 0;
  let leaves = 0;
  for (const o of asm.occurrences) {
    const n = triangles.get(o.doc);
    if (n !== undefined) {
      drawn += n;
      leaves++;
    }
  }
  console.log(`drawn leaf occurrences ${leaves}, triangles per frame ${drawn}, distinct ${[...triangles.values()].reduce((s, x) => s + x, 0)}`);
  a = t();
  for (const part of asm.parts) {
    if (part.doc === root || !part.bodies) continue;
    await engine.call("doc.wireframe", { doc: part.doc });
    await engine.call("doc.state", { doc: part.doc });
    await engine.call("doc.names", { doc: part.doc });
  }
  console.log(`wireframe + state + names per part ${ms(a)}`);

  a = t();
  const saved = await engine.call("doc.save", { doc: root, pooled: true, knownContents: [] });
  console.log(`doc.save pooled ${ms(a)}, reply ${(saved.bytes / 1e6).toFixed(1)} MB`);
  // What the saved facets and the picture of the occurrences add to the texts a save carries.
  const kinds = { facets: 0, picture: 0, other: 0 };
  for (const text of Object.values(/** @type {Record<string, string>} */ (saved.json.contents))) {
    kinds[text.startsWith("monge3d-facets ") ? "facets" : text.startsWith("monge3d-picture ") ? "picture" : "other"] += text.length;
  }
  console.log(`saved texts: facets ${(kinds.facets / 1e6).toFixed(1)} MB, picture ${(kinds.picture / 1e6).toFixed(2)} MB, imported texts and stored forms ${(kinds.other / 1e6).toFixed(1)} MB, content ${(saved.json.content.length / 1e6).toFixed(2)} MB`);
  engine.close();

  if (reopen) {
    const fresh = session(bin);
    // The first picture of a reopening (`drawSavedPicture`): the file read for its facets, the picture and the facets decoded.
    a = t();
    const { json: peek } = await fresh.call("doc.facets", { content: saved.json.content });
    const texts = /** @type {Record<string, string>} */ (saved.json.contents);
    const pictureText = typeof peek.picture === "string" ? texts[peek.picture] ?? "" : "";
    const picture = pictureText ? JSON.parse(pictureText.slice(pictureText.indexOf("\n") + 1)) : { parts: [], occurrences: [] };
    let facetBytes = 0;
    for (const part of picture.parts) facetBytes += Buffer.from((texts[part.facets] ?? "").split("\n")[3] ?? "", "base64").length;
    const firstPicture = t() - a;
    console.log(`first picture from saved facets ${firstPicture.toFixed(0)} ms (doc.facets and decoding), ${picture.occurrences.length} occurrences of ${picture.parts.length} parts, ${(facetBytes / 1e6).toFixed(1)} MB of meshes`);
    fresh.close();
    // Time to an assembly drawn and selectable (loaded, its state, the mesh and the names of every part), opened lightweight and exact.
    for (const load of ["lightweight", "exact"]) {
      const again = session(bin);
      a = t();
      const loaded = await again.call("doc.load", { content: saved.json.content, contents: saved.json.contents, file: true, load });
      const loadMs = t() - a;
      const { json: reopened } = await again.call("assembly.state", { doc: loaded.json.doc });
      const docs = reopened.parts.filter((/** @type {any} */ part) => part.doc !== loaded.json.doc && part.bodies).map((/** @type {any} */ part) => part.doc);
      const b = t();
      for (let first = 0; first < docs.length; first += 16) await again.tessellateParts(docs.slice(first, first + 16), tolerance);
      const meshMs = t() - b;
      for (const doc of docs) await again.call("doc.names", { doc });
      console.log(`reopened ${load}: selectable in ${ms(a)} (doc.load ${loadMs.toFixed(0)} ms, meshes ${meshMs.toFixed(0)} ms), ${loaded.json.lightweight?.length ?? 0} parts lightweight, ${again.rss()}`);
      const leaf = reopened.occurrences.find((/** @type {any} */ occurrence) => occurrence.path.length > 0 && occurrence.faceCount > 0);
      if (load === "lightweight" && leaf) {
        a = t();
        await again.call("assembly.setWorkPart", { doc: loaded.json.doc, occurrence: leaf.path });
        console.log(`Make Work Part of a lightweight component ${ms(a)}, ${again.rss()}`);
      }
      again.close();
    }
  }
} finally {
  if (scratch) rmSync(scratch, { recursive: true, force: true });
}
