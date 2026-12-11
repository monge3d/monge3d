// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { spawn } from "node:child_process";

/** Status of a progress frame: see the protocol's "Progress". */
const progressStatus = 2;
/** The operation that asks the engine to stop a request: see the protocol's "Interrupting a request". */
const cancelOperation = 12;

/**
 * The frame that asks the engine to stop request `id`, its byte count first.
 * @param {number} id
 */
export function cancelFrame(id) {
  const frame = Buffer.alloc(12);
  frame.writeUInt32LE(8, 0);
  frame.writeUInt32LE(id, 4);
  frame.writeUInt16LE(cancelOperation, 8);
  frame.writeUInt16LE(0, 10);
  return frame;
}

/**
 * Whether a frame is a progress frame, readable or not: such a frame is never a response.
 * @param {Uint8Array} payload
 */
export function isProgressFrame(payload) {
  if (payload.byteLength < 6) return false;
  return new DataView(payload.buffer, payload.byteOffset, payload.byteLength).getUint16(4, true) === progressStatus;
}

/**
 * @typedef {{ seq: number, body: string, kept: boolean, error: string | null, surface: unknown }} BodyEvent
 * @typedef {{ request: number, stage: string, done: number, total: number, meshing?: string[], residual?: number, part?: string, event?: Omit<BodyEvent, "seq"> }} ProgressReport
 */

/**
 * The report a progress frame carries, or null for a response or an unreadable report. A frame naming a
 * body done carries it as `event`.
 * @param {Uint8Array} payload
 * @returns {ProgressReport | null}
 */
export function progressOf(payload) {
  if (payload.byteLength < 12) return null;
  const view = new DataView(payload.buffer, payload.byteOffset, payload.byteLength);
  if (view.getUint16(4, true) !== progressStatus) return null;
  const length = view.getUint32(8, true);
  try {
    const report = JSON.parse(Buffer.from(payload.buffer, payload.byteOffset + 12, length).toString("utf8"));
    /** @type {ProgressReport} */
    const read = { request: view.getUint32(0, true), stage: String(report.stage), done: Number(report.done) || 0, total: Number(report.total) || 0 };
    if (Array.isArray(report.meshing)) read.meshing = report.meshing.map(String);
    if (typeof report.part === "string") read.part = report.part;
    if (typeof report.residual === "number") read.residual = report.residual;
    if (typeof report.body === "string") read.event = { body: report.body, kept: report.kept === true, error: typeof report.error === "string" ? report.error : null, surface: report.surface ?? null };
    return read;
  } catch {
    return null;
  }
}

/**
 * Runs the engine as a child process and exchanges frames with it: a
 * little-endian u32 byte count followed by that many bytes, one response per
 * request and in the same order, the progress frames of a request before its response. A dead engine is restarted on the next request;
 * its bodies are lost and the requests it had not answered are rejected.
 */
export class EngineProcess {
  /** @param {string} binary */
  constructor(binary) {
    this.binary = binary;
    /** @type {import("node:child_process").ChildProcessWithoutNullStreams | null} */
    this.child = null;
    /** @type {{ id: number, resolve: (payload: Uint8Array) => void, reject: (error: Error) => void }[]} */
    this.pending = [];
    /** Names the engine process in use: it changes when the engine is started again, and its documents are then gone. */
    this.session = "";
    this.starts = 0;
    /**
     * The last progress report of the request being answered, as the engine sends it before the response.
     * @type {{ request: number, stage: string, done: number, total: number } | null}
     */
    this.progress = null;
    /**
     * The bodies done by the request being answered, numbered across requests so that a reader asks
     * only for those it has not seen: the last report alone would lose those that come between reads.
     * @type {BodyEvent[]}
     */
    this.events = [];
    this.eventCount = 0;
  }

  /** Makes sure an engine is running and says which one. */
  ensure() {
    if (!this.child) this.start();
    return this.session;
  }

  /** Stops the engine; the next request starts another, without the documents of this one. */
  restart() {
    const child = this.child;
    this.child = null;
    this.progress = null;
    this.events = [];
    for (const { reject } of this.pending.splice(0)) reject(new Error("the engine was restarted"));
    child?.kill();
  }

  /**
   * @param {Uint8Array} payload
   * @returns {Promise<Uint8Array>}
   */
  request(payload) {
    return new Promise((resolve, reject) => {
      const child = this.child ?? this.start();
      const id = payload.byteLength >= 4 ? new DataView(payload.buffer, payload.byteOffset, payload.byteLength).getUint32(0, true) : 0;
      this.pending.push({ id, resolve, reject });
      const size = Buffer.alloc(4);
      size.writeUInt32LE(payload.byteLength);
      child.stdin.write(size);
      child.stdin.write(payload);
    });
  }

  /**
   * Asks the engine to stop every request it has not answered yet. The engine never answers a Cancel:
   * nothing is added to `pending`. Returns how many were asked to stop.
   */
  cancel() {
    if (!this.child) return 0;
    for (const { id } of this.pending) this.child.stdin.write(cancelFrame(id));
    return this.pending.length;
  }

  dispose() {
    this.child?.kill();
  }

  start() {
    // A console program started from a windowed one gets its own console window on Windows.
    const child = spawn(this.binary, ["--serve"], { stdio: ["pipe", "pipe", "inherit"], windowsHide: true });
    this.child = child;
    this.session = `${process.pid.toString(36)}-${Date.now().toString(36)}-${++this.starts}`;
    // Concatenated once a frame is whole: joining at each chunk is quadratic in a frame of tens of megabytes.
    /** @type {Buffer[]} */
    let chunks = [];
    let total = 0;
    child.stdout.on("data", (/** @type {Buffer} */ chunk) => {
      chunks.push(chunk);
      total += chunk.length;
      while (total >= 4) {
        if (chunks[0].length < 4) chunks = [Buffer.concat(chunks, total)];
        const size = chunks[0].readUInt32LE(0);
        if (total < 4 + size) break;
        const received = chunks.length === 1 ? chunks[0] : Buffer.concat(chunks, total);
        // Copied so that the payload owns its buffer and starts at offset 0,
        // which the receiving side relies on to read typed arrays in place.
        const payload = new Uint8Array(size);
        payload.set(received.subarray(4, 4 + size));
        const rest = received.subarray(4 + size);
        chunks = rest.length > 0 ? [rest] : [];
        total = rest.length;
        if (isProgressFrame(payload)) {
          const progress = progressOf(payload);
          if (progress) {
            const { event, ...report } = progress;
            if (event) this.events.push({ seq: ++this.eventCount, ...event });
            this.progress = report;
          }
          continue;
        }
        this.progress = null;
        this.events = [];
        this.pending.shift()?.resolve(payload);
      }
    });
    const fail = (/** @type {string} */ reason) => {
      if (this.child !== child) return;
      this.child = null;
      this.progress = null;
      this.events = [];
      for (const { reject } of this.pending.splice(0)) reject(new Error(reason));
    };
    child.on("error", (error) => fail(`the engine could not be started: ${error.message}`));
    child.on("exit", (code, signal) => fail(`the engine stopped (${signal ?? `exit ${code}`})`));
    child.stdin.on("error", () => {});
    return child;
  }
}
