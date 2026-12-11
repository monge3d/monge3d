// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

/** The interpreter's files, under their own names: its loader finds them beside itself. */
export const PYODIDE_FILES = {
  "pyodide.mjs": "text/javascript",
  "pyodide.asm.mjs": "text/javascript",
  "pyodide.asm.wasm": "application/wasm",
  "python_stdlib.zip": "application/zip",
  "pyodide-lock.json": "application/json",
};

const folder = () => path.dirname(createRequire(import.meta.url).resolve("pyodide/package.json"));

/** The wheels of the interpreter's distribution kept in the tree, which its npm package does not carry. */
export const WHEELS_FOLDER = fileURLToPath(new URL("../vendor/pyodide/", import.meta.url));

/**
 * The wheels kept, each checked against the SHA-256 the pinned package's own lock list gives it, so
 * that the npm archive's integrity covers them too. A wheel the list does not name, or names with
 * other bytes, stops the build.
 *
 * @returns {Map<string, Buffer>}
 */
export function checkedWheels() {
  /** @type {{ packages: Record<string, { file_name: string; sha256: string }> }} */
  const lock = JSON.parse(readFileSync(path.join(folder(), "pyodide-lock.json"), "utf8"));
  const known = new Map(Object.values(lock.packages).map((each) => [each.file_name, each.sha256]));
  const wheels = new Map();
  for (const name of readdirSync(WHEELS_FOLDER).filter((each) => each.endsWith(".whl"))) {
    const bytes = readFileSync(path.join(WHEELS_FOLDER, name));
    const sum = createHash("sha256").update(bytes).digest("hex");
    if (known.get(name) !== sum) throw new Error(`${name} is not the wheel pyodide-lock.json names (${sum})`);
    wheels.set(name, bytes);
  }
  return wheels;
}

/**
 * Serves and builds Python's interpreter at `pyodide/` beside the pages, from the pinned package,
 * with the wheels kept: nothing is fetched from elsewhere, and a page loads it only on its first
 * Python run, a wheel only when a journal imports it.
 *
 * @returns {import("vite").Plugin}
 */
export function pyodideFiles() {
  let base = "/";
  /** @type {Map<string, Buffer> | null} */
  let wheels = null;
  return {
    name: "pyodide-files",
    configResolved(config) {
      base = config.base;
    },
    configureServer(server) {
      server.middlewares.use((request, response, next) => {
        const prefix = `${base}pyodide/`;
        const name = request.url?.startsWith(prefix) ? request.url.slice(prefix.length).split("?")[0] : undefined;
        if (!name) return next();
        if (Object.hasOwn(PYODIDE_FILES, name)) {
          response.setHeader("Content-Type", PYODIDE_FILES[/** @type {keyof typeof PYODIDE_FILES} */ (name)]);
          return response.end(readFileSync(path.join(folder(), name)));
        }
        wheels ??= checkedWheels();
        const wheel = wheels.get(name);
        if (!wheel) return next();
        response.setHeader("Content-Type", "application/zip");
        response.end(wheel);
      });
    },
    generateBundle() {
      for (const name of Object.keys(PYODIDE_FILES)) this.emitFile({ type: "asset", fileName: `pyodide/${name}`, source: readFileSync(path.join(folder(), name)) });
      for (const [name, bytes] of checkedWheels()) this.emitFile({ type: "asset", fileName: `pyodide/${name}`, source: bytes });
    },
  };
}
