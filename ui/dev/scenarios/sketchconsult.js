// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, check, clickAt, expectStatus, file, finishSketch, more, okAndWait, pick, settled, sketchOn, tab, viewportBox } from "./helpers.js";

/**
 * Another window consulted while a sketch is open: two parts side by side, a line started in a
 * sketch of the second; a click on the first part's window shows it with the band naming the part
 * of the sketch; a distance measured there and its value copied, Extrude greyed with the reason;
 * Return to Sketch, and the line's second click ends the line started before.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function sketchconsult(page, shot) {
  const parts = page.getByLabel("Part Navigator");
  const tabs = page.getByRole("tablist", { name: "Open parts" });
  const band = page.getByRole("status", { name: "Sketch in progress" });
  const windowOf = (/** @type {string} */ doc) => page.locator(`[aria-label="Graphics windows"] section[data-window-doc="${doc}"]`);
  const expectSelected = async (/** @type {RegExp} */ name) => {
    await page.waitForFunction((source) => {
      const list = document.querySelector('[role="tablist"][aria-label="Open parts"]');
      return list?.getAttribute("aria-busy") === "false" && new RegExp(source).test(list.querySelector('[role="tab"][aria-selected="true"]')?.getAttribute("aria-label") ?? "");
    }, name.source);
    await settled(page);
  };

  await parts.getByText("The part is empty").waitFor();
  await settled(page);

  // Part A, a block; part B, empty, beside it.
  await more(page, "Block");
  await okAndWait(page, "Block (1)");
  const docA = (await tabs.getByRole("tab", { selected: true }).getAttribute("data-doc")) ?? "";
  await file(page, "New");
  await parts.getByText("The part is empty").waitFor();
  const docB = (await tabs.getByRole("tab", { selected: true }).getAttribute("data-doc")) ?? "";
  await tab(page, "View");
  await button(page, "Window Layout").click();
  await page.getByRole("menu", { name: "Context menu" }).getByRole("menuitem", { name: "2 Tabbed Groups, Side by Side", exact: true }).click();
  await page.waitForFunction(() => document.querySelectorAll('[aria-label="Graphics windows"] section canvas').length === 2);
  await expectSelected(/^model2/);
  await tab(page, "Home");

  // A sketch in part B, a line started: its first point placed.
  await sketchOn(page, /^datum:XY/);
  const { cx, cy } = await viewportBox(page);
  await button(page, "Line").click();
  await page.keyboard.down("Alt");
  await clickAt(page, cx - 80, cy + 30);
  await page.mouse.move(cx + 40, cy - 20);
  await page.keyboard.up("Alt");
  await shot("line-started");

  // A click in part A's window: consulted, the band names part B.
  const boxA = (await windowOf(docA).boundingBox()) ?? { x: 0, y: 0, width: 0, height: 0 };
  await page.mouse.click(boxA.x + boxA.width / 2, boxA.y + boxA.height - 30);
  await expectSelected(/^model1/);
  await band.waitFor();
  check((await band.innerText()).includes("Sketch in progress in model2"), `the band should name the sketch's part: ${await band.innerText()}`);
  await tab(page, "Home");
  const extrude = button(page, "Extrude");
  check(await extrude.isDisabled(), "Extrude should be greyed while the sketch waits");
  check(((await extrude.getAttribute("title")) ?? "").startsWith("Sketch in progress in model2"), `Extrude should say why it is greyed: ${await extrude.getAttribute("title")}`);
  await page.keyboard.press("Control+z");
  await expectStatus(page, /Sketch in progress in model2/);
  await shot("consulted");

  // A distance measured in part A, its value copied.
  await tab(page, "Analysis");
  await button(page, "Measure").click();
  const measuring = page.getByRole("dialog", { name: "Measure" });
  await measuring.waitFor();
  await pick(page, /^edge:edge\(box:1:xmax\|box:1:ymin\)/, 8);
  const results = measuring.getByLabel("Results", { exact: true });
  await results.getByText(/mm/).first().waitFor({ timeout: 8000 });
  await measuring.getByRole("button", { name: /^Copy / }).first().click();
  await expectStatus(page, /copied|clipboard refused/);
  await shot("measured");

  // Return to Sketch: part B with its line still following the pointer; the second click ends it.
  await band.getByRole("button", { name: "Return to Sketch" }).click();
  await expectSelected(/^model2/);
  await band.waitFor({ state: "detached" });
  await button(page, "Finish Sketch").waitFor();
  check((await windowOf(docB).getAttribute("data-active")) === "true", "part B's window should be active again");
  await page.keyboard.down("Alt");
  await page.mouse.move(cx + 60, cy - 30);
  await clickAt(page, cx + 100, cy - 40);
  await page.keyboard.up("Alt");
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  const lines = await page.getByRole("region", { name: "Sketch Navigator" }).getByRole("tree", { name: "Sketch Objects" }).getByRole("treeitem", { name: /^Line \d+$/ }).count();
  check(lines === 1, `the line started before should be ended by the click after the return, the sketch holds ${lines} lines`);
  await shot("line-finished");
  await finishSketch(page);
  await parts.getByText("Sketch (1)", { exact: true }).waitFor();
}
