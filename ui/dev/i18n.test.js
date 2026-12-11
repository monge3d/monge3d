// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { engineMessages, shownInInterface } from "./i18n.js";

const here = path.dirname(new URL(import.meta.url).pathname);
const read = (name) => JSON.parse(readFileSync(path.resolve(here, "../src/i18n", name), "utf8"));
const labels = read("fr.json");
const messages = read("fr-messages.json");
/** The untranslated strings each file is allowed: a file may lose some, never gain any. */
const gaps = read("gaps.json");

/** @param {{ file: string, translated: boolean }[]} items */
function counts(items) {
  /** @type {Record<string, number>} */
  const per = {};
  for (const item of items) if (!item.translated) per[item.file] = (per[item.file] ?? 0) + 1;
  return Object.fromEntries(Object.entries(per).sort(([a], [b]) => a.localeCompare(b)));
}

const known = (item) => (item.kind === "message" ? item.text in messages || item.text in labels : item.text in labels);
const shown = shownInInterface().map((item) => ({ ...item, via: item.translated, translated: item.translated !== null && known(item) }));
const engine = engineMessages().map((item) => ({ ...item, translated: item.text in messages }));
const now = { ui: counts(shown), engine: counts(engine) };

// The counts of this run, for refreshing gaps.json once strings were translated.
mkdirSync(path.resolve(here, "../../.logs"), { recursive: true });
writeFileSync(path.resolve(here, "../../.logs/i18n-gaps.json"), `${JSON.stringify(now, null, 1)}\n`);
const untranslated = [...shown, ...engine].filter((item) => !item.translated).map(({ file, text, kind, via }) => ({ file, text, kind: kind ?? "message", via: via ?? "engine" }));
writeFileSync(path.resolve(here, "../../.logs/i18n-untranslated.json"), `${JSON.stringify(untranslated, null, 1)}\n`);

/** @param {"ui" | "engine"} side @param {{ file: string, text: string, translated: boolean }[]} items */
function grown(side, items) {
  return Object.entries(now[side])
    .filter(([file, count]) => count > (gaps[side][file] ?? 0))
    .map(([file, count]) => `${file}: ${count} untranslated, ${gaps[side][file] ?? 0} allowed; not translated: ${items.filter((item) => item.file === file && !item.translated).map((item) => JSON.stringify(item.text)).join(", ")}`);
}

describe("every string the interface shows", () => {
  it("goes through the translation layer and has its French, or is a gap already listed", () => {
    expect(grown("ui", shown), "add the French to ui/src/i18n/fr.json (labels) or fr-messages.json (messages), and pass the text through t() or tm()").toEqual([]);
  });

  it("is mostly found: the extraction still sees the ribbon and the dialogs", () => {
    expect(shown.filter((item) => item.file === "panels/Ribbon.tsx").length).toBeGreaterThan(300);
    console.log(`interface strings translated: ${shown.filter((item) => item.translated).length} / ${shown.length}`);
  });
});

describe("every message the engine sends", () => {
  it("has its French in fr-messages.json, or is a gap already listed", () => {
    expect(grown("engine", engine), "add the French to ui/src/i18n/fr-messages.json, `{}` for each value put in").toEqual([]);
  });

  it("is found by the extraction", () => {
    expect(engine.length).toBeGreaterThan(1500);
    console.log(`engine messages translated: ${engine.filter((item) => item.translated).length} / ${engine.length}`);
  });
});
