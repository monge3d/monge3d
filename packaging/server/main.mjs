// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Entry point of the self-hosted server image (docker/Dockerfile.server). Settings: see docs/SELF-HOSTING.md.
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { EngineProcess } from "../../ui/dev/engineProcess.js";
import { createSelfHostedServer } from "./server.mjs";

const env = process.env;
const here = path.dirname(fileURLToPath(import.meta.url));

/** @param {string} text @returns {never} */
function fail(text) {
  console.error(`monge3d-server: ${text}`);
  process.exit(2);
}

/** @param {string} name @param {number} fallback */
function count(name, fallback) {
  const value = env[name] === undefined || env[name] === "" ? fallback : Number(env[name]);
  if (!Number.isInteger(value) || value < 1) fail(`${name} must be a positive whole number`);
  return value;
}

let token = env.MONGE3D_SERVER_TOKEN ?? "";
if (!token && env.MONGE3D_SERVER_TOKEN_FILE) {
  try {
    token = readFileSync(env.MONGE3D_SERVER_TOKEN_FILE, "utf8").trim();
  } catch (error) {
    fail(`cannot read MONGE3D_SERVER_TOKEN_FILE: ${error instanceof Error ? error.message : String(error)}`);
  }
}
if (token.length < 16) fail("set MONGE3D_SERVER_TOKEN (or MONGE3D_SERVER_TOKEN_FILE) to a secret of at least 16 characters");

const binary = env.MONGE3D_ENGINE ?? path.join(here, "engine", "monge3d-engine");
const server = createSelfHostedServer({
  uiRoot: env.MONGE3D_UI ?? path.join(here, "ui"),
  token,
  createEngine: () => new EngineProcess(binary),
  maxEngines: count("MONGE3D_MAX_ENGINES", 2),
  idleMs: count("MONGE3D_ENGINE_IDLE_MINUTES", 30) * 60_000,
});
const port = count("MONGE3D_SERVER_PORT", 8080);
const host = env.MONGE3D_SERVER_HOST ?? "0.0.0.0";
server.listen(port, host, () => console.log(`monge3d-server: listening on ${host}:${port}`));

for (const signal of /** @type {const} */ (["SIGTERM", "SIGINT"])) {
  process.on(signal, () => {
    server.stopEngines();
    server.close();
    server.closeAllConnections();
    process.exit(0);
  });
}
