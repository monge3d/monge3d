// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, URL } from "node:url";

import { buildIndex } from "../src/help/search.ts";
import { journalReference } from "./journalDocs.js";

const VIRTUAL = "virtual:monge3d-help";
const RESOLVED = `\0${VIRTUAL}`;
const SHOTS_URL = "/help/shots/";
/** `extrude.fr.md` translates `extrude.md` and is not a page of its own (decision on the help layout). */
const TRANSLATION = /\.([a-z]{2})\.md$/;
/** `STYLE.md` tells writers how a page is written; it is not a page. */
const NOT_A_PAGE = new Set(["STYLE.md"]);

/** `docs/help` of the checkout. */
export const helpRoot = () => fileURLToPath(new URL("../../docs/help/", import.meta.url));

/** @param {string} directory @param {string} [prefix] @returns {string[]} paths relative to `directory`, with `/` */
function filesUnder(directory, prefix = "") {
  if (!existsSync(directory)) return [];
  return readdirSync(directory).flatMap((name) => {
    const full = path.join(directory, name);
    return statSync(full).isDirectory() ? filesUnder(full, `${prefix}${name}/`) : [`${prefix}${name}`];
  });
}

/** The pages and the shots present, parsed and counted: what the help panel searches, offline. */
export function readHelp(root = helpRoot()) {
  const markdown = filesUnder(root).filter((file) => file.endsWith(".md") && !file.startsWith("shots/") && !NOT_A_PAGE.has(file));
  const files = markdown.filter((file) => !TRANSLATION.test(file)).map((file) => ({ id: file.replace(/\.md$/, ""), source: readFileSync(path.join(root, file), "utf8") }));
  const ids = new Set(files.map((file) => file.id));
  const translated = markdown.flatMap((file) => {
    const id = file.replace(TRANSLATION, "");
    const language = TRANSLATION.exec(file)?.[1];
    return language && ids.has(id) ? [{ id, language, source: readFileSync(path.join(root, file), "utf8") }] : [];
  });
  const shots = filesUnder(path.join(root, "shots"))
    .filter((file) => file.endsWith(".png"))
    .map((file) => `shots/${file}`);
  return buildIndex([...files, ...journalReference(files.map((file) => file.id))], shots, translated);
}

/**
 * Ships `docs/help` with the interface: the index as the module `virtual:monge3d-help`, and the
 * shots as files under `help/shots/`, served by the development server from the checkout.
 *
 * @returns {import("vite").Plugin}
 */
export function helpPages(root = helpRoot()) {
  const shotsRoot = path.join(root, "shots");
  return {
    name: "monge3d-help",
    resolveId: (id) => (id === VIRTUAL ? RESOLVED : null),
    load(id) {
      if (id !== RESOLVED) return null;
      return `export default ${JSON.stringify(readHelp(root))};`;
    },
    configureServer(server) {
      server.watcher.add(root);
      const reload = (/** @type {string} */ file) => {
        if (!file.startsWith(root)) return;
        const module = server.moduleGraph.getModuleById(RESOLVED);
        if (module) server.moduleGraph.invalidateModule(module);
      };
      server.watcher.on("change", reload);
      server.watcher.on("add", reload);
      server.middlewares.use(SHOTS_URL, (request, response, next) => {
        const name = decodeURIComponent((request.url ?? "").split("?")[0] ?? "");
        const file = path.resolve(shotsRoot, `.${path.posix.normalize(`/${name}`)}`);
        if (!file.startsWith(shotsRoot + path.sep) || !file.endsWith(".png") || !existsSync(file)) return next();
        response.setHeader("Content-Type", "image/png");
        response.end(readFileSync(file));
      });
    },
    generateBundle() {
      for (const file of filesUnder(shotsRoot).filter((name) => name.endsWith(".png"))) {
        this.emitFile({ type: "asset", fileName: `help/shots/${file}`, source: readFileSync(path.join(shotsRoot, file)) });
      }
    },
  };
}
