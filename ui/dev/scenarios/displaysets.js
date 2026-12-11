// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, check, clickAt, expectStatus, field, file, more, okAndWait, screenOf, settled, tab, unpackAll, typePoint } from "./helpers.js";

/**
 * Display sets of a part with two bodies: Model edited to leave the second body out, Entire Part and
 * Empty shown as fixed, a set BIG of the second body; then the part placed twice in an assembly,
 * one component given Entire Part from its menu in the graphics window, the other BIG from the
 * Display Set column of the Assembly Navigator, and the change undone.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function displaysets(page, shot) {
  const parts = page.getByLabel("Part Navigator");
  const navigator = page.getByLabel("Assembly Navigator");
  const tree = page.getByRole("tree", { name: "Components" });
  const header = navigator.getByTestId("navigator-columns");
  const rows = tree.locator("li[data-component-id]");
  const cells = async () => (await tree.locator('li[data-component-id] [data-column="referenceSet"]').evaluateAll((each) => each.map((cell) => cell.textContent))).join(",");
  await parts.getByText("The part is empty").waitFor();
  await page.evaluate(() => ["monge3d.assemblyNavigatorColumns", "monge3d.assemblyNavigatorView"].forEach((key) => window.localStorage.removeItem(key)));
  await settled(page);

  // Two bodies: a tall block and, beside it, a low one.
  await more(page, "Block");
  await field(page, "Length (XC)", "20");
  await field(page, "Width (YC)", "20");
  await field(page, "Height (ZC)", "30");
  await okAndWait(page, "Block (1)");
  await more(page, "Block");
  const block = page.getByRole("dialog", { name: "Block" });
  await typePoint(page, "Specify Point", ["40", null, null], block);
  await field(page, "Length (XC)", "20");
  await field(page, "Width (YC)", "20");
  await field(page, "Height (ZC)", "10");
  await block.getByLabel("Boolean", { exact: true }).selectOption("none");
  await okAndWait(page, "Block (2)");

  // Model is edited: the low block taken out.
  await page.getByRole("tab", { name: "Application", exact: true }).click();
  await button(page, "Assemblies").click();
  await page.getByRole("tab", { name: "Assemblies", exact: true }).click();
  await button(page, "Display Sets").click();
  const setsDialog = page.getByRole("dialog", { name: "Display Sets" });
  await setsDialog.getByRole("option", { name: "Model", exact: true }).click();
  const second = setsDialog.getByRole("checkbox", { name: /Block \(2\).* in the display set/ });
  check(await second.isChecked(), "Model should hold the second body at first");
  await second.click();
  await expectStatus(page, "Model updated");
  await page.waitForFunction(() => {
    const box = /** @type {HTMLInputElement | null} */ ([...document.querySelectorAll('[role="dialog"] input[type=checkbox]')].find((each) => /Block \(2\)/.test(each.getAttribute("aria-label") ?? "")) ?? null);
    return box !== null && !box.checked;
  });
  check(await setsDialog.getByRole("checkbox", { name: /Block \(1\).* in the display set/ }).isChecked(), "Model should still hold the first body");
  await settled(page);
  await shot("model-edited");

  // Entire Part and Empty cannot be edited.
  await setsDialog.getByRole("option", { name: "Entire Part", exact: true }).click();
  check(await second.isDisabled(), "the objects of Entire Part should not be editable");
  check(await setsDialog.getByRole("button", { name: "Add Selected" }).isDisabled(), "Add Selected should be off for Entire Part");
  await settled(page);
  await shot("entire-part-fixed");
  await setsDialog.getByRole("option", { name: "Empty", exact: true }).click();

  // A set of its own: the low block only.
  await parts.getByText("Block (2)").click();
  await setsDialog.getByLabel("Display Set Name").fill("BIG");
  await setsDialog.getByRole("button", { name: "Add New" }).click();
  await expectStatus(page, "Reference set BIG added");
  await setsDialog.getByRole("option", { name: /BIG/ }).waitFor();
  await setsDialog.getByText("Close", { exact: true }).click();

  await file(page, "Save As");
  await page.getByRole("dialog", { name: "Save As" }).getByLabel("Name").fill("twin");
  const saved = page.waitForEvent("download");
  await button(page, "OK").click();
  await saved;

  // Placed twice, the second 60 along YC.
  await file(page, "New Assembly");
  await unpackAll(page);
  await page.getByRole("tab", { name: "Assemblies", exact: true }).click();
  for (let count = 1; count <= 2; count++) {
    await button(page, "Add Component").click();
    await page.getByRole("dialog", { name: "Add Component" }).getByRole("option", { name: "twin" }).click();
    await button(page, "OK").click();
    await page.waitForFunction((wanted) => document.querySelectorAll("li[data-component-id]").length === wanted, count);
  }
  await rows.nth(1).click();
  await button(page, "Move Component").click();
  const move = page.getByRole("dialog", { name: "Move Component" });
  await move.getByLabel("Motion").selectOption("distance");
  await move.getByLabel("Specify Vector").selectOption("+Y");
  await move.getByLabel("Distance").fill("60");
  await button(page, "Apply").click();
  await page.waitForFunction(() => document.querySelectorAll("li[data-component-id]")[1]?.getAttribute("data-origin") === "0,60,0");
  await button(page, "Cancel").click();

  // The Display Set column: both show Model, the tall block only.
  await header.click({ button: "right" });
  await page.getByRole("menu", { name: "Context menu" }).getByRole("menuitem", { name: /^Columns\s*▸/ }).hover();
  await page.getByRole("menu", { name: "Columns" }).getByRole("menuitem", { name: /(^|✓ ?)Display Set$/ }).click();
  await tree.locator('[data-column="referenceSet"]').first().waitFor();
  check((await cells()) === "Model,Model", `both components should show Model: ${await cells()}`);
  await page.keyboard.press("Escape");
  await tab(page, "View");
  await button(page, "Fit").first().click();
  await tab(page, "Home");
  await settled(page);
  await shot("assembly-model");

  // From the graphics window: the second component, by its tall block, shows Entire Part.
  const tall = await screenOf(page, [10, 70, 30]);
  await clickAt(page, tall.x, tall.y, { button: "right" });
  const menu = page.getByRole("menu", { name: "Context menu" });
  await menu.getByRole("menuitem", { name: /Replace Display Set/ }).hover();
  const cascade = page.getByRole("menu", { name: "Replace Display Set" });
  await cascade.getByRole("menuitem", { name: /BIG/ }).waitFor();
  await settled(page);
  await shot("replace-from-view");
  await cascade.getByRole("menuitem", { name: /Entire Part/ }).click();
  await expectStatus(page, "twin shows Entire Part");
  await page.waitForFunction(() => document.querySelectorAll('li[data-component-id] [data-column="referenceSet"]')[1]?.textContent === "Entire Part");
  check((await cells()) === "Model,Entire Part", `the second component should show Entire Part: ${await cells()}`);
  await settled(page);
  await shot("second-entire-part");

  // From the navigator: the first component shows BIG, the low block only.
  await tree.getByRole("button", { name: "Display Set of twin" }).first().click();
  await page.getByRole("menu", { name: "Context menu" }).getByRole("menuitem", { name: /BIG/ }).click();
  await expectStatus(page, "twin shows BIG");
  await page.waitForFunction(() => document.querySelectorAll('li[data-component-id] [data-column="referenceSet"]')[0]?.textContent === "BIG");
  check((await cells()) === "BIG,Entire Part", `the first component should show BIG: ${await cells()}`);
  await settled(page);
  await shot("first-big-from-navigator");

  // Undone: the first shows Model again.
  await page.keyboard.press("Control+z");
  await page.waitForFunction(() => document.querySelectorAll('li[data-component-id] [data-column="referenceSet"]')[0]?.textContent === "Model");
  check((await cells()) === "Model,Entire Part", `undo should bring Model back: ${await cells()}`);
  await settled(page);
  await shot("set-change-undone");
}
