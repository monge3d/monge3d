// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, check, expectStatus, field, file, more, okAndWait, settled } from "./helpers.js";

/**
 * Several parts placed by one Add Component, as Part to Place takes them: three parts selected
 * in the Loaded Parts with Ctrl and Shift, all three previewed, placed side by side along X without
 * overlapping, then one Undo takes the three away and one Redo brings them back.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function addmany(page, shot) {
  const parts = page.getByLabel("Part Navigator");
  const tree = page.getByRole("tree", { name: "Components" });
  const row = (/** @type {string} */ name) => tree.getByRole("treeitem").filter({ hasText: name });
  const origin = async (/** @type {string} */ name) => (await row(name).getAttribute("data-origin")) ?? "";
  await parts.getByText("The part is empty").waitFor();
  await settled(page);

  const block = async (/** @type {string} */ name, /** @type {string[]} */ sizes) => {
    await more(page, "Block");
    await field(page, "Length (XC)", sizes[0]);
    await field(page, "Width (YC)", sizes[1]);
    await field(page, "Height (ZC)", sizes[2]);
    await okAndWait(page, "Block (1)");
    await file(page, "Save As");
    await page.getByRole("dialog", { name: "Save As" }).getByLabel("Name").fill(name);
    const saved = page.waitForEvent("download");
    await button(page, "OK").click();
    await saved;
  };
  await block("mcasing", ["120", "80", "40"]);
  for (const [name, sizes] of /** @type {[string, string[]][]} */ ([
    ["mbolt", ["10", "10", "50"]],
    ["mplate", ["60", "60", "5"]],
  ])) {
    await file(page, "New");
    await parts.getByText("The part is empty").waitFor();
    await block(name, sizes);
  }

  await file(page, "New Assembly");
  await page.getByRole("tab", { name: "Assemblies", exact: true }).click();
  await button(page, "Add Component").click();
  const add = page.getByRole("dialog", { name: "Add Component" });
  const list = add.getByRole("listbox", { name: "Loaded Parts" });
  await list.getByRole("option", { name: "mcasing", exact: true }).click();
  await list.getByRole("option", { name: "mplate", exact: true }).click({ modifiers: ["Shift"] });
  const selected = await list.getByRole("option", { selected: true }).allTextContents();
  check(selected.length === 3, `Shift should select the three parts, it selected ${selected.join(", ")}`);
  await list.getByRole("option", { name: "mbolt", exact: true }).click({ modifiers: ["Control"] });
  check((await list.getByRole("option", { selected: true }).count()) === 2, "Ctrl should take the bolt out of the selection");
  await list.getByRole("option", { name: "mbolt", exact: true }).click({ modifiers: ["Control"] });
  check(await add.getByLabel("Component Name").isDisabled(), "Component Name should be greyed with several parts");
  await page.waitForTimeout(600);
  await shot("addmany-preview");

  await button(page, "OK").click();
  await expectStatus(page, "3 components added to the assembly");
  for (const name of ["mcasing", "mbolt", "mplate"]) await row(name).waitFor();
  await settled(page);
  // In the order of the selection, the bolt taken out and back last: the casing ends at 120, the plate
  // starts 30 beyond (a quarter of the longer, 120) and ends at 210, the bolt starts 15 beyond (a quarter of 60).
  const origins = [await origin("mcasing"), await origin("mplate"), await origin("mbolt")];
  check(origins.join(" ") === "0,0,0 150,0,0 225,0,0", `the three should stand side by side along X, they are at ${origins.join(" ")}`);
  await shot("addmany-placed");

  await page.keyboard.press("Control+z");
  await row("mcasing").waitFor({ state: "detached" });
  check((await row("mbolt").count()) + (await row("mplate").count()) === 0, "one Undo should take the three components away");
  await page.keyboard.press("Control+y");
  for (const name of ["mcasing", "mbolt", "mplate"]) await row(name).waitFor();
  await settled(page);
  await shot("addmany-redone");
}
