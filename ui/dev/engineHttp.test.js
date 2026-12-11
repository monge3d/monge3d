// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import http from "node:http";
import { URL } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { engineHandler } from "./engineHttp.js";
import { cancelFrame, isProgressFrame, progressOf } from "./engineProcess.js";

/** An engine that answers each request with its size. */
const echo = { ensure: () => "s1", request: async (body) => Buffer.from(String(body.length)), restart: () => {} };

describe("the HTTP bridge to the engine", () => {
  /** @type {http.Server[]} */
  const servers = [];
  /** @type {(options?: { limit?: number, inFlight?: number, restartable?: boolean }, engine?: object) => Promise<string>} */
  const serve = (options, engine = echo) =>
    new Promise((resolve) => {
      const server = http.createServer(engineHandler(/** @type {any} */ (engine), options)).listen(0, "127.0.0.1", () => {
        const address = /** @type {import("node:net").AddressInfo} */ (server.address());
        resolve(`http://127.0.0.1:${address.port}/engine`);
      });
      servers.push(server);
    });
  let url = "";
  beforeAll(async () => {
    url = await serve();
  });
  afterAll(() => servers.forEach((server) => server.close()));

  it("carries a request of tens of megabytes, as a STEP file of an assembly makes", async () => {
    const body = Buffer.alloc(45_000_000, 65);
    const response = await fetch(url, { method: "POST", body });
    expect(response.status).toBe(200);
    expect(await response.text()).toBe("45000000");
  });

  it("answers a request over its limit with a reason instead of cutting the connection", async () => {
    const small = await serve({ limit: 1024 * 1024 });
    const response = await fetch(small, { method: "POST", body: Buffer.alloc(3 * 1024 * 1024, 65) });
    expect(response.status).toBe(413);
    expect(await response.text()).toBe("the request exceeds the limit of 1 MB");
  });

  it("reads to its end a request sent without a length before answering that it is too large", async () => {
    const small = await serve({ limit: 1024 * 1024 });
    expect(await post(small, { chunks: 6, size: 512 * 1024 })).toEqual({ status: 413, text: "the request exceeds the limit of 1 MB" });
  });

  it("holds only so much at once over all requests", async () => {
    const busy = await serve({ limit: 8 * 1024 * 1024, inFlight: 1024 * 1024 });
    expect((await post(busy, { chunks: 4, size: 512 * 1024 })).status).toBe(503);
    expect((await post(busy, { chunks: 1, size: 512 * 1024 })).status).toBe(200);
  });

  it("refuses a request sent by a page of another site", async () => {
    expect((await post(url, { chunks: 1, size: 16, headers: { Origin: "http://example.com" } })).status).toBe(403);
    const port = new URL(url).port;
    expect(await post(url, { chunks: 1, size: 16, headers: { Origin: `http://127.0.0.1:${port}` } })).toEqual({ status: 200, text: "16" });
  });

  it("restarts a sound engine only for the bench, and any engine that marked a response tainted", async () => {
    let flags = 0;
    let restarts = 0;
    const engine = {
      ensure: () => "s1",
      request: async () => Buffer.from([1, 0, 0, 0, 0, 0, flags, 0]),
      restart: () => void restarts++,
    };
    const app = await serve({}, engine);
    const restart = (/** @type {string} */ target) => fetch(new URL("/restart", target), { method: "POST" }).then((response) => response.status);
    expect(await restart(app)).toBe(409);
    await fetch(app, { method: "POST", body: Buffer.alloc(8) });
    expect(await restart(app)).toBe(409);
    flags = 1;
    await fetch(app, { method: "POST", body: Buffer.alloc(8) });
    expect(await restart(app)).toBe(204);
    expect(await restart(app)).toBe(409);
    expect(restarts).toBe(1);
    expect(await restart(await serve({ restartable: true }, engine))).toBe(204);
  });

  it("restarts only the engine the page names, and taints it only for the bench, where the mark lasts", async () => {
    let restarts = 0;
    const engine = {
      ensure: () => "s1",
      request: async () => Buffer.from([1, 0, 0, 0, 0, 0, 0, 0]),
      restart: () => void restarts++,
    };
    const post = (/** @type {string} */ target, /** @type {string} */ path, /** @type {Record<string, string>} */ headers = {}) => fetch(new URL(path, target), { method: "POST", headers });
    const app = await serve({}, engine);
    expect((await post(app, "/taint")).status).toBe(404);
    expect(restarts).toBe(0);
    const bench = await serve({ restartable: true }, engine);
    expect((await post(bench, "/restart", { "X-Engine-Session": "s0" })).status).toBe(409);
    expect(restarts).toBe(0);
    expect((await post(bench, "/taint")).status).toBe(204);
    for (let k = 0; k < 2; k++) {
      const answer = new Uint8Array(await (await fetch(bench, { method: "POST", body: Buffer.alloc(8) })).arrayBuffer());
      expect(answer[6] & 1).toBe(1);
    }
    expect((await post(bench, "/restart", { "X-Engine-Session": "s1" })).status).toBe(204);
    expect(restarts).toBe(1);
    const answer = new Uint8Array(await (await fetch(bench, { method: "POST", body: Buffer.alloc(8) })).arrayBuffer());
    expect(answer[6] & 1).toBe(0);
  });
});

/**
 * A POST in chunks, without a length unless the headers give one.
 * @param {string} target
 * @param {{ chunks: number, size: number, headers?: Record<string, string> }} options
 * @returns {Promise<{ status: number | undefined, text: string }>}
 */
function post(target, { chunks, size, headers = {} }) {
  return new Promise((resolve, reject) => {
    const request = http.request(target, { method: "POST", headers }, (response) => {
      let text = "";
      response.setEncoding("utf8");
      response.on("data", (part) => (text += part));
      response.on("end", () => resolve({ status: response.statusCode, text }));
    });
    request.on("error", reject);
    for (let k = 0; k < chunks; k++) request.write(Buffer.alloc(size, 65));
    request.end();
  });
}

describe("progress of the request being answered", () => {
  /** @type {http.Server[]} */
  const servers = [];
  afterAll(() => servers.forEach((server) => server.close()));
  /** @param {object} engine @returns {Promise<string>} */
  const serve = (engine) =>
    new Promise((resolve) => {
      const server = http.createServer(engineHandler(/** @type {any} */ (engine))).listen(0, "127.0.0.1", () => {
        const address = /** @type {import("node:net").AddressInfo} */ (server.address());
        resolve(`http://127.0.0.1:${address.port}/engine`);
      });
      servers.push(server);
    });

  it("is read by GET, and is empty while the engine reports nothing", async () => {
    /** @type {{ progress: object | null }} */
    const engine = { ...echo, progress: null };
    const url = await serve(engine);
    expect((await fetch(`${url}/progress`)).status).toBe(204);
    engine.progress = { request: 7, stage: "building", done: 3, total: 40 };
    const response = await fetch(`${url}/progress`);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ request: 7, stage: "building", done: 3, total: 40 });
  });

  it("gives the bodies done after the count the reader has seen", async () => {
    const engine = { ...echo, progress: { request: 7, stage: "meshing", done: 2, total: 3 }, eventCount: 2, events: [{ seq: 1, body: "a" }, { seq: 2, body: "b" }] };
    const url = await serve(engine);
    expect(await (await fetch(`${url}/progress`)).json()).toEqual(engine.progress);
    expect((await (await fetch(`${url}/progress?after=1`)).json()).events).toEqual([{ seq: 2, body: "b" }]);
    expect((await (await fetch(`${url}/progress?after=0`)).json()).events).toHaveLength(2);
    // A count beyond the bridge's own comes from a bridge started before it: everything it holds is new.
    expect((await (await fetch(`${url}/progress?after=9`)).json()).events).toHaveLength(2);
  });

  it("reads the body a frame names done, and the bodies under way", () => {
    const text = Buffer.from(JSON.stringify({ stage: "meshing", done: 1, total: 2, meshing: ["2:1"], body: "1:1", surface: { positions: [] } }));
    const frame = Buffer.alloc(12 + text.length);
    frame.writeUInt32LE(9, 0);
    frame.writeUInt16LE(2, 4);
    frame.writeUInt32LE(text.length, 8);
    text.copy(frame, 12);
    expect(progressOf(new Uint8Array(frame))).toEqual({ request: 9, stage: "meshing", done: 1, total: 2, meshing: ["2:1"], event: { body: "1:1", kept: false, error: null, surface: { positions: [] } } });
  });

  it("reads the part a save frame names", () => {
    const text = Buffer.from(JSON.stringify({ stage: "saving", done: 1, total: 4, part: "bolt" }));
    const frame = Buffer.alloc(12 + text.length);
    frame.writeUInt32LE(9, 0);
    frame.writeUInt16LE(2, 4);
    frame.writeUInt32LE(text.length, 8);
    text.copy(frame, 12);
    expect(progressOf(new Uint8Array(frame))).toEqual({ request: 9, stage: "saving", done: 1, total: 4, part: "bolt" });
  });

  it("keeps the residual of an iteration of the solver", () => {
    const text = Buffer.from(JSON.stringify({ stage: "solving", done: 17, total: 5000, residual: 0.003 }));
    const frame = Buffer.alloc(12 + text.length);
    frame.writeUInt32LE(9, 0);
    frame.writeUInt16LE(2, 4);
    frame.writeUInt32LE(text.length, 8);
    text.copy(frame, 12);
    expect(progressOf(new Uint8Array(frame))).toEqual({ request: 9, stage: "solving", done: 17, total: 5000, residual: 0.003 });
  });

  it("is told apart from a response by the status of the frame", () => {
    const text = Buffer.from(JSON.stringify({ stage: "transferring", done: 42, total: 100 }));
    const frame = Buffer.alloc(12 + Math.ceil(text.length / 4) * 4);
    frame.writeUInt32LE(9, 0);
    frame.writeUInt16LE(2, 4);
    frame.writeUInt32LE(text.length, 8);
    text.copy(frame, 12);
    expect(progressOf(new Uint8Array(frame))).toEqual({ request: 9, stage: "transferring", done: 42, total: 100 });
    frame.writeUInt16LE(0, 4);
    expect(progressOf(new Uint8Array(frame))).toBeNull();
    expect(isProgressFrame(new Uint8Array(frame))).toBe(false);
  });

  it("never takes a progress frame with an unreadable report for a response", () => {
    const text = Buffer.from("{not json");
    const frame = Buffer.alloc(12 + text.length);
    frame.writeUInt32LE(9, 0);
    frame.writeUInt16LE(2, 4);
    frame.writeUInt32LE(text.length, 8);
    text.copy(frame, 12);
    expect(progressOf(new Uint8Array(frame))).toBeNull();
    expect(isProgressFrame(new Uint8Array(frame))).toBe(true);
  });
});

describe("stopping the work of the engine", () => {
  /** @type {http.Server[]} */
  const servers = [];
  afterAll(() => servers.forEach((server) => server.close()));
  /** @param {object} engine @returns {Promise<string>} */
  const serve = (engine) =>
    new Promise((resolve) => {
      const server = http.createServer(engineHandler(/** @type {any} */ (engine))).listen(0, "127.0.0.1", () => {
        const address = /** @type {import("node:net").AddressInfo} */ (server.address());
        resolve(`http://127.0.0.1:${address.port}/engine`);
      });
      servers.push(server);
    });

  it("asks the running engine to stop, never one the page does not name", async () => {
    let cancels = 0;
    const engine = { ...echo, session: "s1", cancel: () => void cancels++ };
    const url = await serve(engine);
    const cancel = (/** @type {Record<string, string>} */ headers) => fetch(new URL("/cancel", url), { method: "POST", headers });
    expect((await cancel({ "X-Engine-Session": "s0" })).status).toBe(409);
    expect(cancels).toBe(0);
    expect((await cancel({ "X-Engine-Session": "s1" })).status).toBe(204);
    expect((await cancel({})).status).toBe(204);
    expect(cancels).toBe(2);
  });

  it("names the request to stop in a frame of the Cancel operation, which carries nothing else", () => {
    const frame = cancelFrame(0x01020304);
    expect(frame.byteLength).toBe(12);
    expect(frame.readUInt32LE(0)).toBe(8);
    expect(frame.readUInt32LE(4)).toBe(0x01020304);
    expect(frame.readUInt16LE(8)).toBe(12);
    expect(frame.readUInt16LE(10)).toBe(0);
  });
});
