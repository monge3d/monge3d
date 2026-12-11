// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The server of a self-hosted instance (docs/SELF-HOSTING.md): the interface and the engine of the
// desktop shell, behind a shared secret, for a browser on another machine.
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { createServer } from "node:http";

import { engineHandler, maxRequestBytes } from "../../ui/dev/engineHttp.js";
import { staticHandler } from "../desktop/server.mjs";

const cookieName = "monge3d_session";
const cookieDays = 30;

const loginPage = `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Monge3D</title>
<style>body{font:15px system-ui,sans-serif;background:#1d1f21;color:#e6e6e6;display:grid;place-items:center;min-height:100vh;margin:0}
form{display:grid;gap:10px;width:260px}input,button{font:inherit;padding:6px 8px}</style></head>
<body><form method="post" action="/login"><label for="token">Token</label><input id="token" name="token" type="password" autocomplete="current-password" autofocus required><button type="submit">Sign in</button></form></body></html>
`;
const loginPolicy = "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'";

/** @param {string} origin */
function hostOf(origin) {
  try {
    return new URL(origin).host;
  } catch {
    return null;
  }
}

/** @param {string} a @param {string} b */
function sameText(a, b) {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

/**
 * @typedef {{ ensure(): string, restart(): void, dispose(): void, pending: unknown[] }} Engine
 * @param {{
 *   uiRoot: string, token: string, createEngine: () => Engine,
 *   maxEngines?: number, idleMs?: number, now?: () => number,
 * }} options
 *   A signed-in browser gets an engine of its own, started at its first request, and all its tabs
 *   share it. An engine idle for `idleMs` is stopped: the page gives its documents to the next one,
 *   as after any restart of the engine. Beyond `maxEngines` running, a new browser is refused.
 */
export function createSelfHostedServer({ uiRoot, token, createEngine, maxEngines = 2, idleMs = 30 * 60 * 1000, now = Date.now }) {
  if (token.length < 16) throw new Error("the token must hold at least 16 characters");
  const serveFile = staticHandler(uiRoot);
  /** @type {Map<string, { engine: Engine, handler: ReturnType<typeof engineHandler>, last: number }>} */
  const engines = new Map();

  /** The cookie names the browser and proves the token was given: the token itself never leaves the login. */
  const sign = (/** @type {string} */ id) => createHmac("sha256", token).update(id).digest("hex");

  /** @param {import("node:http").IncomingMessage} request */
  function browserOf(request) {
    for (const part of (request.headers.cookie ?? "").split(";")) {
      const [name, value] = part.trim().split("=");
      if (name !== cookieName || !value) continue;
      const [id, mac] = value.split(".");
      if (id && mac && /^[0-9a-f]{32}$/.test(id) && sameText(mac, sign(id))) return id;
    }
    return null;
  }

  function reap() {
    for (const [id, entry] of engines) {
      if (entry.engine.pending.length === 0 && now() - entry.last >= idleMs) {
        entry.engine.dispose();
        engines.delete(id);
      }
    }
  }
  const reaper = setInterval(reap, Math.min(60_000, Math.max(1000, idleMs / 4)));
  reaper.unref();

  /** @param {import("node:http").IncomingMessage} request @param {import("node:http").ServerResponse} response */
  function login(request, response) {
    let body = "";
    let refused = false;
    request.setEncoding("utf8");
    request.on("data", (chunk) => {
      body += chunk;
      if (body.length > 4096 && !refused) {
        refused = true;
        response.writeHead(413, { Connection: "close" }).end();
      }
    });
    request.on("end", () => {
      if (refused) return;
      const given = new URLSearchParams(body).get("token") ?? "";
      if (!sameText(given, token)) {
        response.writeHead(403, { "Content-Type": "text/html; charset=utf-8", "Content-Security-Policy": loginPolicy, "Cache-Control": "no-store" });
        response.end(loginPage);
        return;
      }
      const id = randomBytes(16).toString("hex");
      response.writeHead(303, {
        Location: "/",
        "Cache-Control": "no-store",
        "Set-Cookie": `${cookieName}=${id}.${sign(id)}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${cookieDays * 86400}`,
      });
      response.end();
    });
  }

  const server = createServer((request, response) => {
    response.setHeader("X-Content-Type-Options", "nosniff");
    response.setHeader("X-Frame-Options", "DENY");
    response.setHeader("Referrer-Policy", "no-referrer");
    const url = request.url ?? "/";
    const path = url.split("?")[0];
    // A form or a script of another site may send a request without reading its answer.
    if (request.method !== "GET" && request.method !== "HEAD") {
      const origin = request.headers.origin;
      if (origin === undefined || hostOf(origin) !== request.headers.host) {
        response.writeHead(403).end();
        return;
      }
    }
    if (path === "/login") {
      if (request.method === "POST") login(request, response);
      else if (request.method === "GET" || request.method === "HEAD") {
        response.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Content-Security-Policy": loginPolicy, "Cache-Control": "no-store" });
        response.end(request.method === "HEAD" ? undefined : loginPage);
      } else response.writeHead(405).end();
      return;
    }
    const browser = browserOf(request);
    if (!browser) {
      request.resume();
      if (request.method === "GET" || request.method === "HEAD") response.writeHead(303, { Location: "/login", "Cache-Control": "no-store" }).end();
      else response.writeHead(401).end();
      return;
    }
    if (path === "/engine" || path.startsWith("/engine/")) {
      let entry = engines.get(browser);
      if (!entry) {
        if (engines.size >= maxEngines) reap();
        if (engines.size >= maxEngines) {
          request.resume();
          response.writeHead(503, { "Content-Type": "text/plain; charset=utf-8", Connection: "close" });
          response.end(`${maxEngines} engines are running already`);
          return;
        }
        const engine = createEngine();
        // Each bridge holds one largest request at once, not two as alone: the memory goes to the engines.
        entry = { engine, handler: engineHandler(/** @type {never} */ (engine), { inFlight: maxRequestBytes }), last: now() };
        engines.set(browser, entry);
      }
      const used = entry;
      used.last = now();
      response.on("close", () => (used.last = now()));
      request.url = url.slice("/engine".length) || "/";
      used.handler(request, response);
      return;
    }
    serveFile(request, response);
  });
  // The interface speaks to the engine by plain requests: nothing here upgrades a connection.
  server.on("upgrade", (_request, socket) => {
    socket.end("HTTP/1.1 404 Not Found\r\nConnection: close\r\nContent-Length: 0\r\n\r\n");
  });
  function stopEngines() {
    clearInterval(reaper);
    for (const { engine } of engines.values()) engine.dispose();
    engines.clear();
  }
  server.on("close", stopEngines);
  return Object.assign(server, { engineCount: () => engines.size, reap, stopEngines });
}
