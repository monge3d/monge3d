// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { readFileSync } from "node:fs";
import { fileURLToPath, URL } from "node:url";

/** The identity scripts/build-info wrote at the root of the checkout, or null without it. */
export function buildInfo() {
  try {
    return JSON.parse(readFileSync(new URL("../../.build-info.json", import.meta.url), "utf8"));
  } catch {
    return null;
  }
}

/** The version of `ui/package.json`. */
export function projectVersion() {
  return JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")).version;
}

/** The pages of the interface build: the application, and the splash window of the desktop shell shown before it. */
export function pageInputs() {
  return { main: fileURLToPath(new URL("../index.html", import.meta.url)), splash: fileURLToPath(new URL("../splash.html", import.meta.url)), batch: fileURLToPath(new URL("../batch.html", import.meta.url)), mcp: fileURLToPath(new URL("../mcp.html", import.meta.url)) };
}
