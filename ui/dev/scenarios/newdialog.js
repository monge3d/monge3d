// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, check, field, more, newFile, okAndWait, settled, tab } from "./helpers.js";

/**
 * File > New and Application tab: the dialog by Ctrl+N on its Model tab, Assembly selected,
 * the Drawing tab with its sizes and the part to draw; a drawing on A3 of the displayed block;
 * Application > Modeling back to the part, Drafting back to its drawing; a second part whose
 * Drafting opens New on the Drawing tab, made on A4; the Assemblies application toggled.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function newdialog(page, shot) {
  const navigator = page.getByLabel("Part Navigator");
  const sheet = page.locator('[data-testid="drawing-sheet"]:not([data-kept-window] *)');
  const tabs = page.getByRole("tablist", { name: "Ribbon tabs" });
  const dialog = page.getByRole("dialog", { name: "New" });
  const windowTab = (/** @type {RegExp} */ name) => page.locator('[aria-label="Graphics windows"] [role="tab"]').filter({ hasText: name });
  await navigator.getByText("The part is empty").waitFor();
  await settled(page);

  await more(page, "Block");
  await field(page, "Length (XC)", "80");
  await field(page, "Width (YC)", "50");
  await field(page, "Height (ZC)", "30");
  await okAndWait(page, "Block (1)");

  // Ctrl+N: the Model tab, Model selected, the next free name.
  await page.locator("main").click({ position: { x: 5, y: 5 } });
  await page.keyboard.press("Control+n");
  await dialog.waitFor();
  check((await dialog.getByRole("tab", { name: "Model" }).getAttribute("aria-selected")) === "true", "New should open on the Model tab");
  check((await dialog.getByRole("textbox", { name: "Name" }).inputValue()) === "model2", "the new model should be named model2");
  await shot("model-tab");
  await dialog.getByRole("row").filter({ hasText: "Assembly" }).click();
  check((await dialog.getByRole("textbox", { name: "Name" }).inputValue()) === "assembly1", "the Assembly template should name the file assembly1");
  await shot("assembly-template");

  // The Drawing tab: the ISO sizes, A3 selected, the displayed part to draw.
  await dialog.getByRole("tab", { name: "Drawing" }).click();
  check((await dialog.getByRole("row").filter({ hasText: "Size" }).count()) === 5, "the Drawing tab should list A0 to A4");
  check((await dialog.getByRole("row", { selected: true }).textContent())?.includes("A3 - Size") === true, "A3 should be selected first");
  check((await dialog.getByLabel("Part to create a drawing of").locator("option:checked").textContent()) === "model1", "the displayed part should be the part to draw");
  check((await dialog.getByRole("textbox", { name: "Name" }).inputValue()) === "model1_dwg1", "the drawing should be named after its part");
  await shot("drawing-tab");
  await dialog.getByRole("button", { name: "OK" }).click();
  await sheet.waitFor();
  check((await sheet.getAttribute("data-sheet-size")) === "420x297", "the A3 template should give an A3 landscape sheet");
  await page.waitForTimeout(300);
  await shot("drawing-a3");

  // Application tab: Drafting current; Modeling displays the part, Drafting its drawing again.
  await tab(page, "Application");
  const design = page.getByRole("group", { name: "Design" });
  check((await design.getByRole("button", { name: "Drafting" }).getAttribute("aria-pressed")) === "true", "Drafting should be current in a drawing");
  await shot("application-drafting");
  await button(page, "Modeling").click();
  await sheet.waitFor({ state: "detached" });
  // Each part shows again the tab it was left on.
  await tab(page, "Application");
  check((await design.getByRole("button", { name: "Modeling" }).getAttribute("aria-pressed")) === "true", "Modeling should be current in the part");
  await settled(page);
  await shot("application-modeling");
  await button(page, "Drafting").click();
  await sheet.waitFor();
  check((await windowTab(/^model1_dwg1/).getAttribute("aria-selected")) === "true", "Drafting should display the open drawing of the part");

  // A second part: Drafting proposes New on the Drawing tab with that part; A4 stands upright.
  await newFile(page, "Model");
  await navigator.getByText("The part is empty").waitFor();
  await tab(page, "Application");
  await button(page, "Drafting").click();
  await dialog.waitFor();
  check((await dialog.getByRole("tab", { name: "Drawing" }).getAttribute("aria-selected")) === "true", "Drafting from a part without a drawing should open New on the Drawing tab");
  check((await dialog.getByLabel("Part to create a drawing of").locator("option:checked").textContent()) === "model2", "the part Drafting started from should be chosen");
  await dialog.getByRole("row").filter({ hasText: "A4 - Size" }).click();
  await shot("drafting-proposes-new");
  await dialog.getByRole("button", { name: "OK" }).click();
  await sheet.waitFor();
  await page.waitForFunction(() => document.querySelector('[data-testid="drawing-sheet"]:not([data-kept-window] *)')?.getAttribute("data-sheet-size") === "210x297");
  await windowTab(/^model2_dwg1/).waitFor();
  await page.waitForTimeout(300);
  await shot("drawing-a4");

  // Assemblies: an add-on over Modeling, toggled from the Application tab.
  await windowTab(/^model1\*?×?$/).first().click();
  await sheet.waitFor({ state: "detached" });
  await tab(page, "Application");
  check((await tabs.getByRole("tab", { name: "Assemblies" }).count()) === 0, "the Assemblies tab should wait for the Assemblies application");
  await button(page, "Assemblies").click();
  await tabs.getByRole("tab", { name: "Assemblies" }).waitFor();
  await settled(page);
  await shot("assemblies-on");
  await button(page, "Assemblies").click();
  await tabs.getByRole("tab", { name: "Assemblies" }).waitFor({ state: "detached" });
}
