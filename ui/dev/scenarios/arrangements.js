// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, check, expectStatus, field, file, more, okAndWait, settled, typePoint } from "./helpers.js";

/**
 * Arrangements and reference sets: a base and a lifter of two bodies placed in an assembly;
 * the lifter made individually positioned, a second arrangement in which it stands higher, the
 * two arrangements swapped from the list of the Assemblies tab; then a reference set of the lifter
 * that holds one of its bodies, shown by its component through Replace Reference Set, and Model
 * again.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function arrangements(page, shot) {
  const parts = page.getByLabel("Part Navigator");
  const tree = page.getByRole("tree", { name: "Components" });
  const row = (/** @type {string} */ name) => tree.getByRole("treeitem").filter({ hasText: name });
  const origin = async (/** @type {string} */ name) => (await row(name).getAttribute("data-origin")) ?? "";
  const expectOrigin = async (/** @type {string} */ name, /** @type {string} */ expected) => {
    await page.waitForFunction((value) => [...document.querySelectorAll("li[data-component-id]")].some((each) => each.getAttribute("data-origin") === value), expected);
    check((await origin(name)) === expected, `${name} should be at ${expected}, it is at ${await origin(name)}`);
  };
  const menuOf = async (/** @type {string} */ name) => {
    await row(name).click({ button: "right" });
    return page.getByRole("menu", { name: "Context menu" });
  };
  const saveAs = async (/** @type {string} */ name) => {
    await file(page, "Save As");
    await page.getByRole("dialog", { name: "Save As" }).getByLabel("Name").fill(name);
    const saved = page.waitForEvent("download");
    await button(page, "OK").click();
    await saved;
  };
  await parts.getByText("The part is empty").waitFor();
  await settled(page);

  // The base: one block. The lifter: two blocks side by side, two bodies.
  await more(page, "Block");
  await field(page, "Length (XC)", "120");
  await field(page, "Width (YC)", "80");
  await field(page, "Height (ZC)", "20");
  await okAndWait(page, "Block (1)");
  await saveAs("base");
  await file(page, "New");
  await parts.getByText("The part is empty").waitFor();
  await more(page, "Block");
  await field(page, "Length (XC)", "20");
  await field(page, "Width (YC)", "20");
  await field(page, "Height (ZC)", "30");
  await okAndWait(page, "Block (1)");
  await more(page, "Block");
  const dialog = page.getByRole("dialog", { name: "Block" });
  await typePoint(page, "Specify Point", ["40", null, null], dialog);
  await field(page, "Length (XC)", "20");
  await field(page, "Width (YC)", "20");
  await field(page, "Height (ZC)", "10");
  await dialog.getByLabel("Boolean", { exact: true }).selectOption("none");
  await okAndWait(page, "Block (2)");
  await saveAs("lifter");

  await file(page, "New Assembly");
  await page.getByRole("tab", { name: "Assemblies", exact: true }).click();
  for (const name of ["base", "lifter"]) {
    await button(page, "Add Component").click();
    await page.getByRole("dialog", { name: "Add Component" }).getByRole("option", { name }).click();
    await button(page, "OK").click();
    await row(name).waitFor();
  }
  await settled(page);

  // The lifter onto the base, in every arrangement: it is not yet individually positioned.
  await row("lifter").click();
  await button(page, "Move Component").click();
  const move = page.getByRole("dialog", { name: "Move Component" });
  const lift = async (/** @type {string} */ distance) => {
    await move.getByLabel("Motion").selectOption("distance");
    await move.getByLabel("Specify Vector").selectOption("+Z");
    await move.getByLabel("Distance").fill(distance);
    await button(page, "Apply").click();
  };
  await lift("20");
  await expectOrigin("lifter", "0,0,20");
  await button(page, "Cancel").click();

  // Individually Positioned, from the menu of the component.
  await (await menuOf("lifter")).getByRole("menuitem", { name: /Individually Positioned/ }).click();
  await expectStatus(page, "lifter positioned by arrangement");

  // Arrangements: a new one, used; the lifter raised in it only.
  await button(page, "Arrangements").click();
  const arranging = page.getByRole("dialog", { name: "Arrangements" });
  await arranging.getByRole("button", { name: "New" }).click();
  await expectStatus(page, "Arrangement 2 created");
  await arranging.getByRole("option", { name: /Arrangement 2/ }).waitFor();
  await arranging.getByRole("button", { name: "Use" }).click();
  await expectStatus(page, "Arrangement 2 in use");
  await arranging.getByRole("button", { name: "Set as Default" }).click();
  await expectStatus(page, "Arrangement 2 is the default arrangement");
  await settled(page);
  await shot("arrangements-dialog");
  await arranging.getByText("Close", { exact: true }).click();

  await row("lifter").click();
  await button(page, "Move Component").click();
  await lift("40");
  await expectOrigin("lifter", "0,0,60");
  await button(page, "Cancel").click();
  await settled(page);
  await shot("arrangement-2-raised");

  // The list of the Assemblies tab swaps the arrangements: the lifter goes down and up again.
  const active = page.getByLabel("Active arrangement");
  await active.selectOption({ label: "Arrangement 1" });
  await expectStatus(page, "Arrangement 1 in use");
  await expectOrigin("lifter", "0,0,20");
  await expectOrigin("base", "0,0,0");
  await settled(page);
  await shot("arrangement-1-lowered");
  await active.selectOption({ label: "Arrangement 2" });
  await expectOrigin("lifter", "0,0,60");

  // A reference set of the lifter, made where the lifter is displayed: its first body only.
  await (await menuOf("lifter")).getByRole("menuitem", { name: "Make Displayed Part" }).click();
  await parts.getByText("Block (2)").waitFor();
  await page.getByRole("tab", { name: "Assemblies", exact: true }).click();
  await parts.getByText("Block (1)").click();
  await button(page, "Display Sets").click();
  const setsDialog = page.getByRole("dialog", { name: "Display Sets" });
  await setsDialog.getByLabel("Display Set Name").fill("SIMPLE");
  await setsDialog.getByRole("button", { name: "Add New" }).click();
  await expectStatus(page, "Reference set SIMPLE added");
  await setsDialog.getByRole("option", { name: /SIMPLE/ }).waitFor();
  check(await setsDialog.getByRole("checkbox", { name: /Block \(1\).* in the display set/ }).isChecked(), "SIMPLE should hold the body of Block (1)");
  check(!(await setsDialog.getByRole("checkbox", { name: /Block \(2\).* in the display set/ }).isChecked()), "SIMPLE should not hold the body of Block (2)");
  await settled(page);
  await shot("reference-sets-dialog");
  await setsDialog.getByText("Close", { exact: true }).click();
  await button(page, "Display Parent").click();
  await page.getByRole("tab", { name: "Assembly Navigator" }).click();
  await row("lifter").waitFor();

  // Replace Reference Set: SIMPLE draws only the taller block.
  const menu = await menuOf("lifter");
  await menu.getByRole("menuitem", { name: /Replace Display Set/ }).hover();
  const cascade = page.getByRole("menu", { name: "Replace Display Set" });
  await cascade.getByRole("menuitem", { name: /Model/ }).waitFor();
  await shot("replace-reference-set-menu");
  await cascade.getByRole("menuitem", { name: /SIMPLE/ }).click();
  await expectStatus(page, "lifter shows SIMPLE");
  await settled(page);
  await shot("lifter-simple");

  // Model again: both bodies.
  await (await menuOf("lifter")).getByRole("menuitem", { name: /Replace Display Set/ }).hover();
  await page.getByRole("menu", { name: "Replace Display Set" }).getByRole("menuitem", { name: /Model/ }).click();
  await expectStatus(page, "lifter shows Model");
  await settled(page);
  await shot("lifter-model");
}
