// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, check, field, file, frames, more, okAndWait, pick, settled, tab } from "./helpers.js";

/**
 * The four themes of Preferences on a drilled block, each with a dialog open so that the panels,
 * the title bar, the selection step and the graphics window are seen together, then Extrude, Edge
 * Blend with an edge held and Hole in every theme, so that the dialogs are seen in each palette; the
 * ribbon with a gallery open and a right-click menu in every theme too.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function themes(page, shot) {
  const navigator = page.getByLabel("Part Navigator");
  const viewport = page.locator('[data-testid="viewport"]');
  await navigator.getByText("The part is empty").waitFor();
  await settled(page);

  await more(page, "Block");
  await field(page, "Length (XC)", "80");
  await field(page, "Width (YC)", "60");
  await field(page, "Height (ZC)", "40");
  await okAndWait(page, "Block (1)");

  for (const [name, top] of [["dark", "rgb(38, 44, 52)"], ["light", "rgb(181, 183, 185)"], ["blueprint", "rgb(14, 34, 62)"], ["paper", "rgb(196, 190, 178)"]]) {
    await file(page, "Preferences");
    const preferences = page.getByRole("dialog", { name: "Preferences" });
    await preferences.getByLabel("Theme").selectOption(name);
    await preferences.getByRole("button", { name: "Close" }).last().click();

    // The ribbon with its More gallery open, then a right-click menu with headings, shortcuts and separators.
    await tab(page, "Home");
    await button(page, "More").click();
    const menu = page.getByRole("menu", { name: "Context menu" });
    await menu.waitFor();
    await frames(page);
    await shot(`theme-${name}-ribbon`);
    await page.keyboard.press("Escape");
    await menu.waitFor({ state: "detached" });
    await navigator.getByText("Block (1)", { exact: true }).first().click({ button: "right" });
    await menu.waitFor();
    await frames(page);
    await shot(`theme-${name}-menu`);
    await page.keyboard.press("Escape");
    await menu.waitFor({ state: "detached" });

    await more(page, "Cylinder");
    await frames(page);
    const background = await viewport.evaluate((node) => node.style.background);
    check(background.includes(top), `the ${name} theme should shade the graphics window from ${top}, it is ${background}`);
    await shot(`theme-${name}`);
    await page.getByRole("dialog").getByRole("button", { name: "Cancel" }).click();

    // An empty active step, a step holding an object, a hole's fields.
    await more(page, "Extrude");
    await frames(page);
    await shot(`theme-${name}-extrude`);
    await page.getByRole("dialog").getByRole("button", { name: "Cancel" }).click();
    await more(page, "Edge Blend");
    await pick(page, /^edge:/, 12);
    await page.getByRole("dialog", { name: "Edge Blend" }).getByText("Select Edge (1)").waitFor();
    await frames(page);
    await shot(`theme-${name}-edge-blend`);
    await page.getByRole("dialog").getByRole("button", { name: "Cancel" }).click();
    await more(page, "Hole");
    await frames(page);
    await shot(`theme-${name}-hole`);
    await page.getByRole("dialog").getByRole("button", { name: "Cancel" }).click();
  }
}
