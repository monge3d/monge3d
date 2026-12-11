// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { file } from "./helpers.js";
import { start, tour } from "./looktour.js";

/**
 * The visual review of `looktour` in the light, blueprint and paper themes.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string, options?: object) => Promise<void>} shot
 */
export default async function looktheme(page, shot) {
  await start(page);
  for (const name of ["light", "blueprint", "paper"]) {
    await file(page, "Preferences");
    const preferences = page.getByRole("dialog", { name: "Preferences" });
    await preferences.getByLabel("Theme").selectOption(name);
    await preferences.getByRole("button", { name: "Close" }).last().click();
    await tour(page, shot, name);
  }
}
