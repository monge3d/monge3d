// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { readFile } from "node:fs/promises";

import { button, check, expectStatus, field, file, hoverUntil, more, okAndWait, settled, unpackAll } from "./helpers.js";

/**
 * Closing a component and opening it again. An assembly shows a plate, a pin and a washer twice each.
 * Close > Part on a plate unloads both plates: listed greyed, not drawn. The plate file is then made
 * thicker, as if changed by someone else, and Open > Component reads it: both plates come back,
 * thicker. The washer, changed since it was saved, is closed from the graphics window: the question
 * to save it comes first, Save and Close writes its file, and its empty check box opens it again.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function assemblyclose(page, shot) {
  const parts = page.getByLabel("Part Navigator");
  const tree = page.getByRole("tree", { name: "Components" });
  const rows = (/** @type {string} */ name) => tree.getByRole("treeitem").filter({ hasText: name });
  const unloaded = (/** @type {string} */ name) => tree.locator('li[data-loaded="false"]').filter({ hasText: name });
  const menuOf = async (/** @type {import("playwright").Locator} */ row) => {
    await row.click({ button: "right" });
    return page.getByRole("menu", { name: "Context menu" });
  };
  const cascade = async (/** @type {import("playwright").Locator} */ menu, /** @type {string} */ entry, /** @type {string} */ choice) => {
    await menu.getByRole("menuitem", { name: new RegExp(`^${entry}\\s*▸`) }).hover();
    await page.getByRole("menu", { name: entry }).getByRole("menuitem", { name: choice, exact: true }).click();
  };
  await parts.getByText("The part is empty").waitFor();
  await settled(page);

  const block = async (/** @type {string[]} */ sizes) => {
    await more(page, "Block");
    await field(page, "Length (XC)", sizes[0]);
    await field(page, "Width (YC)", sizes[1]);
    await field(page, "Height (ZC)", sizes[2]);
  };
  const saveAs = async (/** @type {string} */ name) => {
    await file(page, "Save As");
    await page.getByRole("dialog", { name: "Save As" }).getByLabel("Name").fill(name);
    const saved = page.waitForEvent("download");
    await button(page, "OK").click();
    return readFile((await (await saved).path()) ?? "", "utf8");
  };
  await block(["100", "100", "10"]);
  await okAndWait(page, "Block (1)");
  const plateFile = await saveAs("plate");
  await file(page, "New");
  await parts.getByText("The part is empty").waitFor();
  await block(["10", "10", "30"]);
  await okAndWait(page, "Block (1)");
  await saveAs("pin");
  await file(page, "New");
  await parts.getByText("The part is empty").waitFor();
  await block(["30", "30", "4"]);
  await okAndWait(page, "Block (1)");
  await saveAs("washer");
  // A change no file holds.
  await block(["10", "10", "8"]);
  await okAndWait(page, "Block (2)");

  await file(page, "New Assembly");
  await unpackAll(page);
  await page.getByRole("tab", { name: "Assemblies", exact: true }).click();
  await button(page, "Add Component").click();
  const add = page.getByRole("dialog", { name: "Add Component" });
  const list = add.getByRole("listbox", { name: "Loaded Parts" });
  await list.getByRole("option", { name: "plate", exact: true }).click();
  await list.getByRole("option", { name: "pin", exact: true }).click({ modifiers: ["Control"] });
  await list.getByRole("option", { name: "washer", exact: true }).click({ modifiers: ["Control"] });
  await add.getByLabel("Count").fill("2");
  await button(page, "OK").click();
  for (const name of ["plate", "pin", "washer"]) await page.waitForFunction(([text]) => [...document.querySelectorAll("li[data-component-id]")].filter((each) => each.textContent?.includes(text)).length === 2, [name]);
  await settled(page);
  await shot("loaded");

  // Close > Part on one plate: the part is saved, so no question; both plates are unloaded.
  await cascade(await menuOf(rows("plate").first()), "Close", "Part");
  await expectStatus(page, "plate closed: 2 components are not loaded");
  check((await unloaded("plate").count()) === 2, "both plates should be listed as not loaded");
  check(!(await page.getByRole("checkbox", { name: "Show plate" }).first().isChecked()), "the check box of an unloaded plate should be empty");
  await settled(page);
  await shot("plate-closed");

  // The plate file made 25 thick meanwhile, then Open > Component on a plate reads it.
  const thicker = JSON.parse(plateFile);
  for (const feature of thicker.features) if (feature.type === "block") feature.params.dz = 25;
  const chooser = page.waitForEvent("filechooser");
  await cascade(await menuOf(rows("plate").nth(1)), "Open", "Component");
  await (await chooser).setFiles({ name: "plate.mprt", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(thicker)) });
  await expectStatus(page, "plate opened from plate.mprt");
  check((await unloaded("plate").count()) === 0, "both plates should be loaded again");
  await settled(page);
  await shot("plate-reopened");

  // The washer closed from the graphics window: it has changes, so the question comes first.
  const on = await hoverUntil(page, /^component:washer:face:\d+$/, 12);
  await page.mouse.click(on.x, on.y, { button: "right" });
  await cascade(page.getByRole("menu", { name: "Context menu" }), "Close", "Part");
  const question = page.getByRole("alertdialog", { name: "Close Part" });
  await question.getByText("washer has changes that are not saved to a file").waitFor();
  await shot("save-question");
  const written = page.waitForEvent("download");
  await question.getByRole("button", { name: "Save and Close" }).click();
  const washerFile = await readFile((await (await written).path()) ?? "", "utf8");
  check(JSON.parse(washerFile).features.length === 2, "the washer should be saved with its second block");
  await expectStatus(page, "washer closed: 2 components are not loaded");
  await settled(page);
  await shot("washer-closed");

  // Its empty check box opens it again.
  const again = page.waitForEvent("filechooser");
  await page.getByRole("checkbox", { name: "Show washer" }).first().click();
  await (await again).setFiles({ name: "washer.mprt", mimeType: "application/json", buffer: Buffer.from(washerFile) });
  await expectStatus(page, "washer opened from washer.mprt");
  check((await tree.locator('li[data-loaded="false"]').count()) === 0, "every component should be loaded again");
  await settled(page);
  await shot("all-loaded");
}
