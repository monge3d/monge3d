// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, check, settled, tab } from "./helpers.js";

/**
 * Floating windows. In a browser, Float Tab, Float Tabbed Group, Float All and Dock to Main are
 * absent from the menu of a tab and from View > Window. With the development hook that draws a
 * floating frame inside the page, as the desktop opens it in a window of its own: a second window
 * of the part floated, made active; a click in the main frame makes its window active, a click in
 * the floating one takes it back; Dock to Main from the floating tab's menu, then Float All and the
 * close button of the floating frame, which docks its windows.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function floatwindows(page, shot) {
  await page.getByLabel("Part Navigator").getByText("The part is empty").waitFor();
  await settled(page);
  const main = page.getByLabel("Graphics windows", { exact: true });
  const mainTabs = main.getByRole("tab");
  const menu = page.getByRole("menu", { name: "Context menu" });
  const FLOATING = ["Float Tab", "Float Tabbed Group", "Float All", "Dock to Main"];

  // A browser page has no second frame: the commands are not offered at all.
  await mainTabs.first().click({ button: "right" });
  await menu.waitFor();
  for (const name of FLOATING) check((await menu.getByRole("menuitem", { name, exact: true }).count()) === 0, `${name} should be absent from the tab menu in a browser`);
  check(await menu.getByRole("menuitem", { name: "Maximize", exact: true }).isVisible(), "the tab menu should offer Maximize");
  await shot("browser-tab-menu");
  await page.keyboard.press("Escape");
  await menu.waitFor({ state: "detached" });
  await tab(page, "View");
  for (const name of FLOATING) check((await button(page, name).count()) === 0, `${name} should be absent from View > Window in a browser`);
  await button(page, "New Window").click();
  await page.waitForFunction(() => document.querySelectorAll('[aria-label="Graphics windows"] [role="tab"]').length === 2);
  await settled(page);
  const ids = await mainTabs.evaluateAll((tabs) => tabs.map((each) => each.getAttribute("data-window") ?? ""));
  const [firstId, secondId] = ids;
  await shot("two-windows");

  // The hook: a floating frame drawn inside the page.
  await page.evaluate(() => /** @type {any} */ (window).__monge3dFloat.inPage(true));
  await main.locator(`[role="tab"][data-window="${firstId}"]`).click({ button: "right" });
  await menu.waitFor();
  for (const name of ["Float Tab", "Float Tabbed Group", "Float All"]) check(await menu.getByRole("menuitem", { name, exact: true }).isVisible(), `the tab menu should offer ${name}`);
  check((await menu.getByRole("menuitem", { name: "Dock to Main", exact: true }).count()) === 0, "Dock to Main belongs to a floating frame");
  await menu.getByRole("menuitem", { name: "Float Tab", exact: true }).click();
  const float = page.getByLabel("Floating window 1");
  await float.locator(`section[data-group][data-window="${firstId}"] canvas`).waitFor();
  await float.locator(`section[data-group][data-window="${firstId}"][data-active="true"]`).waitFor();
  check((await mainTabs.count()) === 1, "the floated tab should leave the main frame");
  await settled(page);
  await shot("floated-active");

  // One active window across frames: a click in a frame makes its window the active one.
  const mainWindow = main.locator(`section[data-group][data-window="${secondId}"]`);
  const box = await mainWindow.boundingBox();
  check(box !== null, "the main frame should show its window");
  await page.mouse.click(box.x + box.width * 0.2, box.y + box.height * 0.5);
  await main.locator(`section[data-group][data-window="${secondId}"][data-active="true"]`).waitFor();
  check((await float.locator('section[data-active="true"]').count()) === 0, "the floating window should no longer be active");
  await settled(page);
  await shot("main-active");
  const floatBox = await float.locator(`section[data-group][data-window="${firstId}"] canvas`).boundingBox();
  check(floatBox !== null, "the floating window should show its graphics");
  await page.mouse.click(floatBox.x + floatBox.width / 2, floatBox.y + floatBox.height / 2);
  await float.locator(`section[data-group][data-window="${firstId}"][data-active="true"]`).waitFor();
  check((await mainWindow.getAttribute("data-active")) === "false", "the main frame's window should no longer be active");
  await settled(page);
  await shot("float-active-again");

  // The menu of a floating tab opens in its frame: Dock to Main, no Maximize nor Float All.
  await float.getByRole("tab").first().click({ button: "right" });
  const floatMenu = float.getByRole("menu", { name: "Context menu" });
  await floatMenu.waitFor();
  check((await floatMenu.getByRole("menuitem", { name: "Maximize", exact: true }).count()) === 0, "Maximize belongs to the main frame");
  check((await floatMenu.getByRole("menuitem", { name: "Float All", exact: true }).count()) === 0, "Float All belongs to the main frame");
  await shot("float-tab-menu");
  await floatMenu.getByRole("menuitem", { name: "Dock to Main", exact: true }).click();
  await float.waitFor({ state: "detached" });
  check((await mainTabs.count()) === 2, "Dock to Main should bring the tab back");
  await settled(page);

  // Float All keeps the arrangement in one frame; its close button docks every window.
  await tab(page, "View");
  await button(page, "Float All").click();
  const all = page.getByLabel("Floating window 1");
  await all.getByRole("tab").nth(1).waitFor();
  await page.getByLabel("Every window floats").waitFor();
  await settled(page);
  await shot("float-all");
  await all.getByRole("button", { name: "Close floating window" }).click();
  await all.waitFor({ state: "detached" });
  check((await mainTabs.count()) === 2, "closing the floating frame should dock its windows");
  await settled(page);
  await shot("docked-back");
  await page.evaluate(() => /** @type {any} */ (window).__monge3dFloat.inPage(false));
}
