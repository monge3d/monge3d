// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The loopback server of the desktop shell: serves the interface built by `vite build` and carries
// its engine requests to `monge3d-engine --serve`, through the handler of the development server.
import { timingSafeEqual } from "node:crypto";
import { createReadStream, existsSync, statSync } from "node:fs";
import { createServer } from "node:http";
import path from "node:path";

import { engineHandler } from "../../ui/dev/engineHttp.js";
import { isolationHeaders, pageSecurityPolicy } from "../../ui/dev/pagePolicy.js";

const types = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".zip": "application/zip",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".ttf": "font/ttf",
  ".woff2": "font/woff2",
  ".wasm": "application/wasm",
};

/** @typedef {(request: import("node:http").IncomingMessage, response: import("node:http").ServerResponse) => void} Handler */

/**
 * Serves the interface built by `vite build` from `uiRoot`, its pages with their security policy.
 * @param {string} uiRoot
 * @returns {Handler}
 */
export function staticHandler(uiRoot) {
  const root = path.resolve(uiRoot);
  return (request, response) => {
    if (request.method !== "GET" && request.method !== "HEAD") {
      response.writeHead(405).end();
      return;
    }
    let pathname;
    try {
      pathname = decodeURIComponent(new URL(request.url ?? "/", "http://localhost").pathname);
    } catch {
      response.writeHead(400).end();
      return;
    }
    const file = path.join(root, path.normalize(pathname === "/" ? "/index.html" : pathname));
    if (!file.startsWith(root + path.sep) || !existsSync(file) || !statSync(file).isFile()) {
      response.writeHead(404).end();
      return;
    }
    const type = types[/** @type {keyof typeof types} */ (path.extname(file).toLowerCase())] ?? "application/octet-stream";
    // Vite names the files under assets/ after their content.
    const cache = pathname.startsWith("/assets/") ? "public, max-age=31536000, immutable" : "no-store";
    const headers = { "Content-Type": type, "Cache-Control": cache, "Content-Length": statSync(file).size, ...isolationHeaders };
    if (type.startsWith("text/html")) /** @type {Record<string, string | number>} */ (headers)["Content-Security-Policy"] = pageSecurityPolicy;
    response.writeHead(200, headers);
    if (request.method === "HEAD") response.end();
    else createReadStream(file).pipe(response);
  };
}

/**
 * @param {{ uiRoot: string, engine: import("../../ui/dev/engineProcess.js").EngineProcess, token: string }} options
 *   token: a request without it in `X-Monge3d-Token` is refused, so that only the shell, and no
 *   page of a browser on the same machine, reaches the engine through the loopback port.
 */
export function createAppServer({ uiRoot, engine, token }) {
  const toEngine = engineHandler(engine);
  const serveFile = staticHandler(uiRoot);

  const expected = Buffer.from(token);
  /** @param {string | string[] | undefined} given */
  function tokenMatches(given) {
    if (typeof given !== "string") return false;
    const actual = Buffer.from(given);
    return actual.length === expected.length && timingSafeEqual(actual, expected);
  }

  const server = createServer((request, response) => {
    if (!tokenMatches(request.headers["x-monge3d-token"])) {
      response.writeHead(403).end();
      return;
    }
    const url = request.url ?? "/";
    if (url === "/engine" || url.startsWith("/engine/")) {
      request.url = url.slice("/engine".length) || "/";
      toEngine(request, response);
    } else serveFile(request, response);
  });
  return server;
}
