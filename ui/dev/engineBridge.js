// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { engineHandler } from "./engineHttp.js";
import { EngineProcess } from "./engineProcess.js";

/**
 * Development-only bridge: lets a browser reach an engine running next to the development server.
 * The packaged application serves the same handler from `packaging/desktop/server.mjs`.
 *
 * @param {string} binary
 * @returns {import("vite").Plugin}
 */
export function engineBridge(binary) {
  // Only `dev/capture.js` sets it, in its own process: the server that compose.yaml publishes never
  // has it, since any visitor could then stop the engine (`engineHandler`'s `restartable`).
  const bench = process.env.MONGE3D_BENCH === "1";
  const engine = new EngineProcess(binary);
  return {
    name: "engine-bridge",
    configureServer(server) {
      server.httpServer?.on("close", () => engine.dispose());
      server.middlewares.use("/engine", engineHandler(engine, { restartable: bench }));
    },
  };
}
