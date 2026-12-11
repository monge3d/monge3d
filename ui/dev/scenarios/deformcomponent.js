// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, check, field, file, more, okAndWait, orient, settled, tab, unpackAll } from "./helpers.js";

/**
 * Deformable components. A plate len x 10 x 10 with len = 40, placed twice in an assembly that holds
 * span = 70. The first plate is given len = 20 on the Deform tab of its properties: it is drawn shorter,
 * marked in the Assembly Navigator, and weighs 2000 mm³ while the second keeps 4000. The second is driven
 * by span; span changed to 90 in the assembly, it follows.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function deformcomponent(page, shot) {
  const parts = page.getByLabel("Part Navigator");
  const tree = page.getByRole("tree", { name: "Components" });
  const rows = tree.locator("li[data-component-id]");
  const dialog = page.getByRole("dialog", { name: "Component Properties" });
  const expressions = page.getByRole("dialog", { name: "Expressions" });
  const openExpressions = async () => {
    await tab(page, "Tools");
    await button(page, "Expressions").click();
    await expressions.waitFor();
  };
  const closeExpressions = async () => {
    await expressions.getByRole("button", { name: "Close", exact: true }).last().click();
    await expressions.waitFor({ state: "detached" });
    await tab(page, "Home");
  };
  const createExpression = async (/** @type {string} */ name, /** @type {string} */ formula) => {
    await openExpressions();
    await expressions.getByLabel("New expression name").fill(name);
    await expressions.getByLabel("New expression formula").fill(formula);
    await expressions.getByRole("button", { name: "Create", exact: true }).click();
    await expressions.getByLabel(`Value of ${name}`).getByText(formula).waitFor();
    await closeExpressions();
  };
  const properties = async (/** @type {number} */ row) => {
    await rows.nth(row).click({ button: "right" });
    await page.getByRole("menu", { name: "Context menu" }).getByRole("menuitem", { name: "Properties" }).click();
    await dialog.waitFor();
  };
  const weightOf = async (/** @type {number} */ row) => {
    await properties(row);
    await dialog.getByRole("tab", { name: "Weight", exact: true }).click();
    const volume = dialog.getByLabel("Volume");
    await volume.waitFor();
    const measured = Number((await volume.textContent())?.split(" ")[0]);
    await button(page, "Cancel").click();
    await dialog.waitFor({ state: "detached" });
    return measured;
  };
  await parts.getByText("The part is empty").waitFor();
  await settled(page);

  await createExpression("len", "40");
  await more(page, "Block");
  await field(page, "Length (XC)", "len");
  await field(page, "Width (YC)", "10");
  await field(page, "Height (ZC)", "10");
  await okAndWait(page, "Block (1)");
  await file(page, "Save As");
  await page.getByRole("dialog", { name: "Save As" }).getByLabel("Name").fill("dfplate");
  const saved = page.waitForEvent("download");
  await button(page, "OK").click();
  await saved;

  await file(page, "New Assembly");
  await unpackAll(page);
  await page.getByRole("tab", { name: "Assemblies", exact: true }).click();
  const add = page.getByRole("dialog", { name: "Add Component" });
  for (let added = 0; added < 2; added++) {
    await button(page, "Add Component").click();
    await add.getByRole("option", { name: "dfplate", exact: true }).click();
    await add.getByLabel("Assembly Location").selectOption("absolute");
    await button(page, "OK").click();
    await add.waitFor({ state: "detached" });
  }
  await page.waitForFunction(() => document.querySelectorAll("li[data-component-id]").length === 2);
  await rows.nth(1).click();
  await button(page, "Move Component").click();
  const move = page.getByRole("dialog", { name: "Move Component" });
  await move.getByLabel("Motion").selectOption("distance");
  await move.getByLabel("Specify Vector").selectOption("+Y");
  await move.getByLabel("Distance").fill("30");
  await button(page, "OK").click();
  await move.waitFor({ state: "detached" });
  await page.waitForFunction(() => [...document.querySelectorAll("li[data-component-id]")].some((li) => li.getAttribute("data-origin") === "0,30,0"));
  await createExpression("span", "70");
  await page.getByRole("tab", { name: "Assemblies", exact: true }).click();
  await orient(page, "Trimetric");
  await page.keyboard.press("Control+f");
  await settled(page);

  // The first plate: len = 20 of its own.
  await properties(0);
  await dialog.getByRole("tab", { name: "Deform", exact: true }).click();
  const len = dialog.getByLabel("Value of len");
  await len.waitFor();
  check((await len.getAttribute("placeholder")) === "40", `the part's own value should show under the field: ${await len.getAttribute("placeholder")}`);
  await len.fill("20");
  await settled(page);
  await shot("deform-tab");
  // Any expression of the part, those the engine named for the block's values too, listed by kind and by text.
  const automatic = dialog.getByLabel(/^Value of p\d+$/);
  check((await automatic.count()) >= 3, `the values of the block should be listed as expressions: ${await automatic.count()}`);
  const show = dialog.getByLabel("Show", { exact: true });
  await show.selectOption("named");
  await len.waitFor();
  check((await automatic.count()) === 0, "Named Expressions should leave out the names the engine gave");
  await show.selectOption("unused");
  await dialog.getByLabel("Value of len", { exact: true }).waitFor({ state: "detached" });
  check((await automatic.count()) >= 3, "the expressions of the block's values are read by no formula");
  await shot("deform-filter-unused");
  await show.selectOption("used");
  await len.waitFor();
  check((await automatic.count()) === 0, "only len is read by a formula");
  await show.selectOption("all");
  await dialog.getByLabel("Filter", { exact: true }).fill("len");
  await len.waitFor();
  check((await automatic.count()) === 1, "the text filter should keep len and the expression whose formula reads it");
  await shot("deform-filter-text");
  await dialog.getByLabel("Filter", { exact: true }).fill("");
  check((await len.inputValue()) === "20", "filtering should keep the value typed");
  await button(page, "OK").click();
  await dialog.waitFor({ state: "detached" });
  await page.waitForFunction(() => document.querySelectorAll('li[data-component-id] [data-deformed="true"]').length === 1);
  await page.keyboard.press("Control+f");
  await settled(page);
  await shot("one-deformed");
  const first = await weightOf(0);
  const second = await weightOf(1);
  check(Math.abs(first - 2000) < 0.5, `the deformed plate should be 2000 mm³: ${first}`);
  check(Math.abs(second - 4000) < 0.5, `the other plate should keep 4000 mm³: ${second}`);

  // The second plate driven by span, which then changes; Deform Component of its context menu opens the Deform tab.
  await rows.nth(1).click({ button: "right" });
  const menu = page.getByRole("menu", { name: "Context menu" });
  await menu.getByRole("menuitem", { name: /^Deform Component/ }).waitFor();
  await shot("deform-component-menu");
  await menu.getByRole("menuitem", { name: /^Deform Component/ }).click();
  await dialog.waitFor();
  check((await dialog.getByRole("tab", { name: "Deform", exact: true }).getAttribute("aria-selected")) === "true", "Deform Component should open the Deform tab");
  await dialog.getByLabel("Value of len").fill("span");
  await button(page, "OK").click();
  await dialog.waitFor({ state: "detached" });
  await page.waitForFunction(() => document.querySelectorAll('li[data-component-id] [data-deformed="true"]').length === 2);
  check(Math.abs((await weightOf(1)) - 7000) < 0.5, "the driven plate should be 7000 mm³");
  await openExpressions();
  await expressions.getByRole("button", { name: "Formula of span" }).dblclick();
  await expressions.getByRole("textbox", { name: "Formula of span" }).fill("90");
  await expressions.getByRole("textbox", { name: "Formula of span" }).press("Enter");
  await expressions.getByLabel("Value of span").getByText("90").waitFor();
  await closeExpressions();
  await page.getByRole("tab", { name: "Assemblies", exact: true }).click();
  const driven = await weightOf(1);
  check(Math.abs(driven - 9000) < 0.5, `the driven plate should follow span to 9000 mm³: ${driven}`);
  await page.keyboard.press("Control+f");
  await settled(page);
  await shot("driven");
}
