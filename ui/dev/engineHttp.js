// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later

import { URL } from "node:url";

// The engine's own limit of a frame, `maxFrameBytes`: a STEP file of tens of megabytes is one request.
export const maxRequestBytes = 256 * 1024 * 1024;

/** @param {string} origin */
function hostOf(origin) {
  try {
    return new URL(origin).host;
  } catch {
    return null;
  }
}

/**
 * Carries one engine request per HTTP POST, for the development server and for the desktop shell of
 * the packaged application. All browser tabs share the same engine session. `request.url` is the
 * path below the mount point ("/engine").
 *
 * @param {import("./engineProcess.js").EngineProcess} engine
 * @param {{ restartable?: boolean, limit?: number, inFlight?: number }} [options] restartable: for the visual bench
 *   only, "/restart" stops the engine at any time and "/taint" marks it tainted; never on a server others reach. Without it, "/restart" is honoured only once the engine has
 *   marked a response tainted (a fault of the geometry library it survived), so that the page can start a sound
 *   engine at an idle moment and reload its documents; a page of the same host could otherwise stop the engine
 *   of another tab at will. limit: the largest
 *   request, in bytes. inFlight: the most bytes held at once over all requests being received or carried out.
 * @returns {(request: import("node:http").IncomingMessage, response: import("node:http").ServerResponse) => void}
 */
export function engineHandler(engine, { restartable = false, limit = maxRequestBytes, inFlight = 2 * maxRequestBytes } = {}) {
  let held = 0;
  /** The engine process, named as `ensure` names it, that marked a response tainted: one started since is sound. */
  /** @type {string | null} */
  let tainted = null;
  return (request, response) => {
    // Read while a request is being answered, for a progress bar: 204 when the engine has nothing to report.
    // With `?after=<n>`, the bodies done after the n-th seen come too, as `events`.
    if (request.method === "GET" && /\/progress(\?after=\d+)?$/.test(request.url ?? "")) {
      const progress = engine.progress ?? null;
      if (!progress) {
        response.writeHead(204, { "Cache-Control": "no-store" }).end();
        return;
      }
      const after = /\?after=(\d+)$/.exec(request.url ?? "");
      // A count beyond the bridge's own was read from a bridge started before this one.
      const seen = after && Number(after[1]) <= (engine.eventCount ?? 0) ? Number(after[1]) : 0;
      const events = after ? (engine.events ?? []).filter((event) => event.seq > seen) : [];
      response.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" });
      response.end(JSON.stringify(after ? { ...progress, events } : progress));
      return;
    }
    if (request.method !== "POST") {
      response.writeHead(405).end();
      return;
    }
    // A page of another site may POST here without reading the answer: the engine would still act on it.
    const origin = request.headers.origin;
    if (origin !== undefined && hostOf(origin) !== request.headers.host) {
      response.writeHead(403).end();
      return;
    }
    /** @type {Buffer[]} */
    const chunks = [];
    let size = 0;
    let refused = false;
    let released = false;
    const release = () => {
      if (!released) held -= size;
      released = true;
    };
    response.on("close", release);
    /** @param {number} status @param {string} text */
    const refuse = (status, text) => {
      refused = true;
      release();
      chunks.length = 0;
      // Answered rather than cut, and the body read to its end: a connection closed while the page still
      // sends reaches it as a bare network failure, without the answer.
      request.resume();
      response.writeHead(status, { "Content-Type": "text/plain; charset=utf-8", Connection: "close" });
      response.end(text);
    };
    const tooLarge = `the request exceeds the limit of ${Math.round(limit / 1024 / 1024)} MB`;
    if (Number(request.headers["content-length"] ?? 0) > limit) {
      refuse(413, tooLarge);
      return;
    }
    request.on("data", (chunk) => {
      if (refused) return;
      size += chunk.length;
      held += chunk.length;
      if (size > limit) refuse(413, tooLarge);
      else if (held > inFlight) refuse(503, "the engine is receiving too much at once");
      else chunks.push(chunk);
    });
    request.on("end", () => {
      if (refused) return;
      if (request.url === "/taint") {
        if (!restartable) {
          response.writeHead(404).end();
          return;
        }
        // The engine is taken as tainted, as after a fault it survived.
        tainted = engine.ensure();
        response.writeHead(204).end();
        return;
      }
      if (request.url === "/cancel") {
        const named = request.headers["x-engine-session"];
        if (named && named !== engine.session) {
          response.writeHead(409, { "Content-Type": "text/plain; charset=utf-8" });
          response.end("the engine named was already restarted");
          return;
        }
        engine.cancel();
        response.writeHead(204).end();
        return;
      }
      if (request.url === "/restart") {
        const running = engine.ensure();
        // A page restarts the engine its own documents live in, never one started since for another page.
        const named = request.headers["x-engine-session"];
        if ((named && named !== running) || (!restartable && tainted !== running)) {
          response.writeHead(409, { "Content-Type": "text/plain; charset=utf-8" });
          response.end(named && named !== running ? "the engine named was already restarted" : "the engine is sound and is not restarted");
          return;
        }
        tainted = null;
        engine.restart();
        response.writeHead(204).end();
        return;
      }
      // A page names the engine its document lives in. After a restart that engine is gone, and
      // the same document number may be another page's part: the request is not carried out.
      const session = engine.ensure();
      const expected = request.headers["x-engine-session"];
      if (expected && expected !== session) {
        // Answered as a success with a mark: a browser logs any other status as an error of the page.
        response.writeHead(200, { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store", "X-Engine-Restarted": session });
        response.end("the engine was restarted");
        return;
      }
      engine.request(Buffer.concat(chunks)).then(
        (payload) => {
          // The second u16 of the response header, flag 1: see the protocol's "Messages".
          if (payload.byteLength >= 8) {
            if ((payload[6] & 1) !== 0) tainted = session;
            else if (tainted === session) payload[6] |= 1;
          }
          response.writeHead(200, { "Content-Type": "application/octet-stream", "Cache-Control": "no-store", "X-Engine-Session": session });
          response.end(payload);
        },
        (error) => {
          response.writeHead(502, { "Content-Type": "text/plain; charset=utf-8" });
          response.end(error.message);
        },
      );
    });
  };
}
