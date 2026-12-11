// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Usage: node scripts/desktop/ui-licenses.mjs <licenses folder>
// Writes the licence texts of what the built interface carries: <folder>/ui/<package>.txt for each
// production package pnpm lists, and <folder>/pyodide/ the notices of the Python interpreter it
// ships in ui/pyodide/. Node only: the server image's build stage has no jq. Used by
// scripts/desktop/stage.sh (Windows and Linux packages) and docker/Dockerfile.server.
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const out = process.argv[2];
if (!out) throw new Error("usage: ui-licenses.mjs <licenses folder>");
mkdirSync(path.join(out, "ui"), { recursive: true });
mkdirSync(path.join(out, "pyodide"), { recursive: true });

/** @type {Record<string, { name: string; paths: string[] }[]>} */
const report = JSON.parse(execFileSync("pnpm", ["--dir", path.join(repo, "ui"), "licenses", "list", "--prod", "--json"], { encoding: "utf8", maxBuffer: 64 << 20 }));
let count = 0;
for (const each of Object.values(report).flat()) {
  const dir = each.paths[0];
  const found = readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && /^(licen[cs]e|copying)/i.test(entry.name))
    .map((entry) => entry.name)
    .sort();
  let file = found.length > 0 ? path.join(dir, found[0]) : undefined;
  // The pyodide npm package carries no licence file; MPL-2.0 is its declared licence.
  if (!file && each.name === "pyodide") file = path.join(repo, "LICENSES/MPL-2.0.txt");
  if (!file) throw new Error(`no licence file in ${dir} for ${each.name}`);
  copyFileSync(file, path.join(out, "ui", `${each.name.replace(/[/@]/g, "_")}.txt`));
  count += 1;
}

const vendored = path.join(repo, "ui/vendor/pyodide/licenses");
for (const name of readdirSync(vendored)) copyFileSync(path.join(vendored, name), path.join(out, "pyodide", name));
copyFileSync(path.join(repo, "LICENSES/PSF-2.0.txt"), path.join(out, "pyodide", "CPython-PSF-2.0.txt"));
console.log(`ok    licences of ${count} interface packages and of Pyodide`);
