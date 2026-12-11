// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, check, field, file, frames, hoverUntil, more, okAndWait, orient, settled, unpackAll } from "./helpers.js";

/**
 * The columns of the Assembly Navigator. A plate saved to a file and a pin changed since it was saved are placed
 * twice each: Modified marks the pins only. A Fix on a plate makes its Position
 * Fixed, the others staying unconstrained; Reference Only on a pin shows in Info. The header menu adds the Display Set
 * column, reading Model, and the Count column, which the browser keeps, a click on the name header sorts the components by name and a second one the
 * other way, and Include Constraints hides the Constraints folder. Saving the assembly clears every Modified mark.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function assemblynavcolumns(page, shot) {
  const parts = page.getByLabel("Part Navigator");
  const navigator = page.getByLabel("Assembly Navigator");
  const tree = page.getByRole("tree", { name: "Components" });
  const header = navigator.getByTestId("navigator-columns");
  const rows = (/** @type {string} */ name) => tree.locator("li[data-component-id]").filter({ has: page.getByRole("checkbox", { name: `Show ${name}`, exact: true }) });
  const order = async () => (await tree.locator("li[data-component-id] input[type=checkbox]").evaluateAll((each) => each.map((box) => box.getAttribute("aria-label")?.slice(5)))).join(",");
  const cells = async (/** @type {string} */ column) => (await tree.locator(`li[data-component-id] [data-column="${column}"]`).evaluateAll((each) => each.map((cell) => cell.textContent))).join(",");
  const headerMenu = async (/** @type {string} */ entry, /** @type {string} [choice] */ choice) => {
    await header.click({ button: "right" });
    const menu = page.getByRole("menu", { name: "Context menu" });
    if (!choice) return menu.getByRole("menuitem", { name: new RegExp(`${entry}$`) }).click();
    await menu.getByRole("menuitem", { name: new RegExp(`^${entry}\\s*▸`) }).hover();
    await page.getByRole("menu", { name: entry }).getByRole("menuitem", { name: new RegExp(`(^|✓ ?)${choice}$`) }).click();
  };
  await parts.getByText("The part is empty").waitFor();
  await page.evaluate(() => ["monge3d.assemblyNavigatorColumns", "monge3d.assemblyNavigatorView"].forEach((key) => window.localStorage.removeItem(key)));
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
    await saved;
  };
  await block(["100", "100", "10"]);
  await okAndWait(page, "Block (1)");
  await saveAs("ncplate");
  await file(page, "New");
  await parts.getByText("The part is empty").waitFor();
  await block(["10", "10", "30"]);
  await okAndWait(page, "Block (1)");
  await saveAs("ncpin");
  await block(["4", "4", "40"]);
  await okAndWait(page, "Block (2)");

  await file(page, "New Assembly");
  await unpackAll(page);
  await page.getByRole("tab", { name: "Assemblies", exact: true }).click();
  await button(page, "Add Component").click();
  const add = page.getByRole("dialog", { name: "Add Component" });
  const list = add.getByRole("listbox", { name: "Loaded Parts" });
  await list.getByRole("option", { name: "ncplate", exact: true }).click();
  await list.getByRole("option", { name: "ncpin", exact: true }).click({ modifiers: ["Control"] });
  await add.getByLabel("Count").fill("2");
  await add.getByLabel("Assembly Location").selectOption("absolute");
  await button(page, "OK").click();
  await add.waitFor({ state: "detached" });
  await page.waitForFunction(() => document.querySelectorAll("li[data-component-id]").length === 4);
  await page.waitForFunction(() => document.querySelectorAll('li[data-component-id] [data-modified="true"]').length === 2, null, { timeout: 10000 });

  const headers = await header.getByRole("button").allTextContents();
  check(headers.join(",") === "Descriptive Part Name,Info,Mod,Pos", `the default columns should be shown: ${headers.join(",")}`);
  check((await rows("ncpin").locator('[data-modified="true"]').count()) === 2, "both pins should read Modified");
  check((await rows("ncplate").locator('[data-modified="true"]').count()) === 0, "no plate should read Modified");

  // A Fix on a plate.
  await button(page, "Assembly Constraints").click();
  const constraints = page.getByRole("dialog", { name: "Assembly Constraints" });
  await constraints.getByRole("radio", { name: "Fix" }).click();
  await orient(page, "Top");
  await settled(page);
  await hoverUntil(page, /^component:ncplate:face:\d+$/, 16);
  await page.mouse.down();
  await page.mouse.up();
  await frames(page);
  await constraints.getByText("Component ncplate").waitFor();
  await button(page, "OK").click();
  await constraints.waitFor({ state: "detached" });
  await page.waitForFunction(() => document.querySelectorAll('li[data-component-id] [data-position="fixed"]').length === 1, null, { timeout: 10000 });
  check((await tree.locator('[data-position="unconstrained"]').count()) === 3, "the other three should stay unconstrained");

  // Reference Only on a pin.
  await rows("ncpin").first().click({ button: "right" });
  await page.getByRole("menu", { name: "Context menu" }).getByRole("menuitem", { name: "Properties" }).click();
  const properties = page.getByRole("dialog", { name: "Component Properties" });
  await properties.getByRole("tab", { name: "Assembly", exact: true }).click();
  await properties.getByRole("checkbox", { name: "Reference Only" }).check();
  await button(page, "OK").click();
  await properties.waitFor({ state: "detached" });
  await tree.locator('[data-info="referenceOnly"]').waitFor();
  check((await tree.locator('[data-info="referenceOnly"]').count()) === 1, "one pin should be marked Reference Only");
  await orient(page, "Trimetric");
  await page.keyboard.press("Control+f");
  await settled(page);
  await shot("default-columns");

  // The Display Set and Count columns, kept by the browser.
  await headerMenu("Columns", "Display Set");
  await tree.locator('[data-column="referenceSet"]').first().waitFor();
  check((await cells("referenceSet")) === "Model,Model,Model,Model", `every component should show Model: ${await cells("referenceSet")}`);
  await headerMenu("Columns", "Count");
  await tree.locator('[data-column="count"]').first().waitFor();
  check((await cells("count")) === "1,1,1,1", `each piece part should count 1: ${await cells("count")}`);
  const kept = await page.evaluate(() => window.localStorage.getItem("monge3d.assemblyNavigatorColumns"));
  check(kept === JSON.stringify(["info", "modified", "position", "referenceSet", "count"]), `the columns should be kept: ${kept}`);

  // Sorting by name, then the other way, then back to the order of creation.
  const created = await order();
  const name = header.getByRole("button", { name: "Descriptive Part Name", exact: true });
  await name.click();
  check((await order()) === "ncpin,ncpin,ncplate,ncplate", `the components should be sorted by name: ${await order()}`);
  check((await name.getAttribute("data-sort")) === "ascending", "the header should say it sorts ascending");
  await settled(page);
  await shot("sorted");
  await name.click();
  check((await order()) === "ncplate,ncplate,ncpin,ncpin", `the components should be sorted the other way: ${await order()}`);
  await name.click();
  check((await order()) === created, `the order of creation should come back: ${await order()}`);

  // Position sorts the fixed plate first.
  const position = header.getByRole("button", { name: "Position", exact: true });
  await position.click();
  check((await tree.locator("li[data-component-id]").first().locator('[data-position="fixed"]').count()) === 1, "the fixed plate should come first");
  // The order taken at the click stays while the facts it was sorted by change.
  const fixedFirst = await order();
  await position.click();
  check((await position.getAttribute("data-sort")) === "descending", "a second click should sort the other way");
  await position.click();
  check((await order()) === created, `the order of creation should come back after Position: ${await order()}`);
  check(fixedFirst.startsWith("ncplate"), `the fixed plate should lead the Position sort: ${fixedFirst}`);

  // Include Constraints off hides the Constraints folder.
  const folder = navigator.getByRole("button", { name: /Constraints$/ });
  await folder.waitFor();
  await headerMenu("Include Constraints");
  await folder.waitFor({ state: "detached" });
  await settled(page);
  await shot("constraints-hidden");
  await headerMenu("Include Constraints");
  await folder.waitFor();
  await headerMenu("Columns", "Count");
  await headerMenu("Columns", "Display Set");
  await tree.locator('[data-column="count"]').first().waitFor({ state: "detached" });
  check((await header.getByRole("button").count()) === 4, "the default columns should be back");

  // Saving the assembly saves the pins with it: Modified clears without any part changing.
  check((await navigator.getByTestId("assembly-root").locator('[data-modified="true"]').count()) === 1, "the assembly never saved should read Modified");
  await saveAs("ncassembly");
  await page.waitForFunction(() => document.querySelectorAll('[aria-label="Assembly Navigator"] [data-modified="true"]').length === 0, null, { timeout: 10000 });
  await settled(page);
  await shot("saved");
}
