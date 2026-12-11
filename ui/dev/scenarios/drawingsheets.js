// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, check, expectStatus, field, more, okAndWait, settled, newFile } from "./helpers.js";

/**
 * Several sheets and view update control. A block and its drawing; New Sheet adds an A4 portrait
 * sheet named Details, made Work-Active, with a view of its own; double-click on Sheet 1 opens it
 * again. The front view's Settings turn Automatic Update off; the block made longer in its own
 * window leaves that view as it was, marked Out of Date in the navigator and on the sheet, while the
 * view of Details follows the model; Update Views brings it up to date, and Undo takes the update back.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function drawingsheets(page, shot) {
  const navigator = page.getByLabel("Part Navigator");
  const dialog = page.getByRole("dialog");
  const sheet = page.getByTestId("drawing-sheet");
  const tree = page.getByRole("tree", { name: "Drawing" });
  const windows = page.getByRole("tablist", { name: "Open parts" }).getByRole("tab");
  await navigator.getByText("The part is empty").waitFor();
  await settled(page);

  await more(page, "Block");
  await field(page, "Length (XC)", "100");
  await field(page, "Width (YC)", "60");
  await field(page, "Height (ZC)", "40");
  await okAndWait(page, "Block (1)");
  await newFile(page, "A3 - Size", "Drawing");
  await sheet.waitFor();

  /** Window coordinates of a point of the sheet, in millimetres from its lower left corner. */
  const at = async (/** @type {number} */ x, /** @type {number} */ y) =>
    page.evaluate(
      ([px, py]) => {
        const host = document.querySelector('[data-testid="drawing-sheet"]');
        const svg = host?.querySelector("svg");
        const height = Number(host?.getAttribute("data-sheet-size")?.split("x")[1]);
        const point = svg.createSVGPoint();
        point.x = px;
        point.y = height - py;
        const screen = point.matrixTransform(svg.getScreenCTM());
        return { x: screen.x, y: screen.y };
      },
      [x, y],
    );
  const clickSheet = async (/** @type {number} */ x, /** @type {number} */ y) => {
    const point = await at(x, y);
    await page.mouse.move(point.x - 6, point.y - 4);
    await page.mouse.move(point.x, point.y, { steps: 3 });
    await page.waitForTimeout(300);
    await page.mouse.down();
    await page.mouse.up();
  };
  const baseView = async (/** @type {number} */ x, /** @type {number} */ y, /** @type {string} */ name) => {
    await button(page, "Base View").click();
    await page.getByRole("dialog", { name: "Base View" }).waitFor();
    await dialog.getByLabel("Model View to Use").selectOption("front");
    await dialog.getByLabel("Scale").selectOption("1:1");
    await clickSheet(x, y);
    await sheet.locator(`[data-view-name="${name}"] [data-category]`).first().waitFor({ state: "attached" });
    await page.getByRole("dialog", { name: "Projected View" }).waitFor();
    await page.keyboard.press("Escape");
  };
  const viewWidth = async (/** @type {string} */ name) => (await sheet.locator(`[data-view-name="${name}"] [data-category="visibleSharp"]`).first().evaluate((node) => node.closest("[data-view-name]")?.getBoundingClientRect().width ?? 0)) || 0;

  await baseView(150, 190, "FRONT@1");

  // New Sheet: A4 portrait, named Details; it becomes the Work-Active sheet.
  await button(page, "New Sheet").click();
  await dialog.getByLabel("Standard Size").selectOption("A4");
  await dialog.getByLabel("Orientation").selectOption("portrait");
  await dialog.getByLabel("Name").fill("Details");
  await button(page, "OK").click();
  await page.waitForFunction(() => document.querySelector('[data-testid="drawing-sheet"]')?.getAttribute("data-sheet-size") === "210x297");
  await tree.getByRole("treeitem", { name: "Details" }).getByText("(Work-Active)").waitFor();
  await baseView(105, 200, "FRONT@2");
  await page.mouse.move(5, 300);
  await shot("second-sheet");

  // The title block numbers the sheets n/N.
  const frameTexts = async () => (await sheet.locator("text").allTextContents()).join(" ");
  check((await frameTexts()).includes("2/2"), "the title block of the second sheet should read 2/2");

  // Double-click opens Sheet 1 again.
  await tree.getByRole("treeitem", { name: "Sheet 1" }).dblclick();
  await page.waitForFunction(() => document.querySelector('[data-testid="drawing-sheet"]')?.getAttribute("data-sheet-size") === "420x297");
  await sheet.locator('[data-view-name="FRONT@1"] [data-category]').first().waitFor({ state: "attached" });
  check((await frameTexts()).includes("1/2"), "the title block of the first sheet should read 1/2");

  // Settings of FRONT@1: Automatic Update off.
  await tree.getByRole("treeitem", { name: /"FRONT@1"/ }).click({ button: "right" });
  await page.getByRole("menuitem", { name: "Settings…" }).click();
  await dialog.getByRole("checkbox", { name: "Automatic Update" }).uncheck();
  await shot("automatic-update-off");
  await button(page, "OK").click();
  await settled(page);
  const before = await viewWidth("FRONT@1");

  // The block 150 long, in its own window.
  await windows.first().click();
  await navigator.getByText("Block (1)").dblclick();
  await field(page, "Length (XC)", "150");
  await button(page, "OK").click();
  await settled(page);
  await windows.nth(1).click();
  await sheet.waitFor();

  // FRONT@1 keeps what it showed, marked Out of Date; the view of Details follows the model.
  await tree.getByRole("treeitem", { name: /"FRONT@1" \(Out of Date\)/ }).waitFor();
  await tree.getByRole("treeitem", { name: "Sheet 1" }).getByText("(Out of Date)").waitFor();
  await page.getByTestId("sheet-out-of-date").waitFor();
  await tree.getByRole("treeitem", { name: "Drawing (Out of Date)" }).waitFor();
  // The Home tab of the drawing fits the window: its last group ends inside it.
  const outside = await page.evaluate(() => [...document.querySelectorAll("button")].filter((each) => { const box = each.getBoundingClientRect(); return box.width > 0 && box.right > window.innerWidth + 0.5; }).map((each) => `${each.getAttribute("aria-label") ?? each.textContent} at ${Math.round(each.getBoundingClientRect().right)}`));
  check(outside.length === 0, `every button of the drawing ribbon should fit 1440 pixels: ${outside.join(", ")}`);
  check(Math.abs((await viewWidth("FRONT@1")) - before) < 1, "a view whose Automatic Update is off should keep what it showed");
  check((await tree.getByRole("treeitem", { name: /"FRONT@2" \(Out of Date\)/ }).count()) === 0, "a view that follows the model is never out of date");
  await page.mouse.move(5, 300);
  await shot("out-of-date");

  // Update Views: the view shows the block 150 long, nothing is out of date any more.
  await button(page, "Update").click();
  await expectStatus(page, "1 view updated");
  await page.getByTestId("sheet-out-of-date").waitFor({ state: "detached" });
  await page.waitForFunction((width) => {
    const node = document.querySelector('[data-testid="drawing-sheet"] [data-view-name="FRONT@1"]');
    return (node?.getBoundingClientRect().width ?? 0) > width * 1.3;
  }, before);
  await page.mouse.move(5, 300);
  await shot("updated");

  // Update Views again: nothing to update. Undo takes the update back.
  await button(page, "Update").click();
  await expectStatus(page, "No view to update");
  await page.keyboard.press("Control+z");
  await page.getByTestId("sheet-out-of-date").waitFor();
  await shot("update-undone");
}
