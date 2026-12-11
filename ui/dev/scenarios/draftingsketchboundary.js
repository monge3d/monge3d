// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, check, field, frames, more, newFile, okAndWait, settled, typePoint } from "./helpers.js";

/**
 * Sketch curves of a view as boundaries: on a block with a blind hole, the front view's sketch holds
 * two rectangles; a crosshatch by a point inside the one beside the part, then a break-out section
 * whose boundary is the loop of the other, picked by one of its lines, down to the axis of the hole.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function draftingsketchboundary(page, shot) {
  const navigator = page.getByLabel("Part Navigator");
  const dialog = page.getByRole("dialog");
  const sheet = page.getByTestId("drawing-sheet");
  const menu = page.getByRole("menu", { name: "Context menu" });
  await navigator.getByText("The part is empty").waitFor();
  await settled(page);

  await more(page, "Block");
  await field(page, "Length (XC)", "100");
  await field(page, "Width (YC)", "60");
  await field(page, "Height (ZC)", "40");
  await okAndWait(page, "Block (1)");
  // A blind hole 12 across and 20 deep from the middle of the top.
  await more(page, "Cylinder");
  await field(page, "Diameter", "12");
  await field(page, "Height", "20");
  await typePoint(page, "Specify Point", ["50", "30", "20"], dialog);
  await dialog.getByLabel("Boolean", { exact: true }).selectOption("subtract");
  await okAndWait(page, "Cylinder (2)");

  await newFile(page, "A3 - Size", "Drawing");
  await sheet.waitFor();

  /** Window coordinates of a point of the sheet, in millimetres from its lower left corner. */
  const at = async (/** @type {number} */ x, /** @type {number} */ y) =>
    page.evaluate(
      ([px, py]) => {
        const host = document.querySelector('[data-testid="drawing-sheet"]');
        const svg = host?.querySelector("svg");
        const tall = Number(host?.getAttribute("data-sheet-size")?.split("x")[1]);
        const point = svg.createSVGPoint();
        point.x = px;
        point.y = tall - py;
        const screen = point.matrixTransform(svg.getScreenCTM());
        return { x: screen.x, y: screen.y };
      },
      [x, y],
    );
  const moveTo = async (/** @type {number} */ x, /** @type {number} */ y) => {
    const point = await at(x, y);
    await page.mouse.move(point.x - 6, point.y - 4);
    await page.mouse.move(point.x, point.y, { steps: 3 });
  };
  const clickSheet = async (/** @type {number} */ x, /** @type {number} */ y) => {
    await moveTo(x, y);
    await page.mouse.down();
    await page.mouse.up();
    await frames(page);
  };
  const rightClick = async (/** @type {number} */ x, /** @type {number} */ y, /** @type {string} */ item) => {
    await moveTo(x, y);
    const point = await at(x, y);
    await page.mouse.click(point.x, point.y, { button: "right" });
    await menu.getByRole("menuitem", { name: item, exact: true }).click();
  };
  const leaveTool = async () => {
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
  };

  // The front view at 1:1 centred at (150, 200), the block from (100, 180) to (200, 220); the view from above centred at (150, 110), the hole at its centre.
  await button(page, "Base View").click();
  await page.getByRole("dialog", { name: "Base View" }).waitFor();
  await dialog.getByLabel("Model View to Use").selectOption("front");
  await dialog.getByLabel("Scale").selectOption("1:1");
  await moveTo(150, 200);
  await sheet.locator("[data-preview] [data-category]").first().waitFor({ state: "attached" });
  await clickSheet(150, 200);
  await page.getByRole("dialog", { name: "Projected View" }).waitFor();
  await moveTo(150, 105);
  await page.waitForTimeout(400);
  await moveTo(150, 110);
  await sheet.locator("[data-preview] [data-category]").first().waitFor({ state: "attached" });
  await clickSheet(150, 110);
  await page.waitForFunction(() => document.querySelectorAll('[data-testid="drawing-sheet"] [data-view-type="projected"] [data-category]').length > 4);
  await page.keyboard.press("Escape");
  await page.mouse.move(5, 300);
  const viewId = await sheet.locator('[data-view-name="FRONT@1"]').getAttribute("data-view");

  // The front view's sketch: a rectangle over the hole, inside the block, and one beside the view.
  await rightClick(150, 200, "Active Sketch View");
  await button(page, "Sketch").click();
  await button(page, "Finish Sketch").waitFor();
  await sheet.locator(`[data-sketch-editing="${viewId}"]`).waitFor({ state: "attached" });
  await button(page, "Rectangle").click();
  await clickSheet(130, 188);
  await clickSheet(170, 214);
  await leaveTool();
  await button(page, "Rectangle").click();
  await clickSheet(220, 185);
  await clickSheet(250, 205);
  await leaveTool();
  await sheet.locator(`[data-sketch-editing="${viewId}"][data-sketch-curves="8"]`).waitFor({ state: "attached" });
  await button(page, "Finish Sketch").click();
  await button(page, "Sketch").waitFor();
  await sheet.locator(`[data-sketch="${viewId}"][data-sketch-curves="8"]`).waitFor({ state: "attached" });

  // Crosshatch, Point in Region, inside the rectangle beside the part: the sketch closes the region.
  await button(page, "Crosshatch").click();
  await menu.getByRole("menuitem", { name: "Crosshatch", exact: true }).click();
  await page.getByRole("dialog", { name: "Crosshatch" }).waitFor();
  await clickSheet(235, 195);
  await page.waitForFunction(() => document.querySelectorAll('[data-testid="drawing-sheet"] [data-annotation-kind="crosshatch"] [data-item="line"]').length > 5, undefined, { timeout: 15000 });
  await dialog.getByRole("button", { name: "Close", exact: true }).last().click();
  await page.mouse.move(5, 300);
  const lines = await sheet.locator('[data-annotation-kind="crosshatch"] [data-item="line"]').count();
  // 20 high at 3 mm and 45 degrees, across a 30 x 20 rectangle: about (30 + 20) / (3 x 1.414) lines.
  check(lines >= 10 && lines <= 14, `the crosshatch should fill the sketch rectangle (${lines} lines)`);
  await page.waitForTimeout(300);
  await shot("sketch-crosshatch");

  // Break-Out Section: a click on the bottom line of the inner rectangle takes its loop as the boundary.
  await rightClick(110, 215, "Break-Out Section");
  await page.getByRole("dialog", { name: "Break-Out Section" }).waitFor();
  await clickSheet(150, 188);
  await dialog.locator("[data-breakout-boundary]").getByText("Sketch curves (4)").waitFor();
  check((await dialog.getByLabel("Curve").count()) === 0, "a boundary from the sketch should offer no curve type");
  // The depth: the centre of the hole in the view from above.
  await clickSheet(150.3, 110.2);
  await dialog.locator("[data-breakout-depth]").getByText("Arc centre").waitFor();
  await shot("sketch-breakout-dialog");
  await dialog.getByRole("button", { name: "OK" }).click();
  await page.waitForFunction(() => document.querySelectorAll('[data-testid="drawing-sheet"] [data-view-name="FRONT@1"] [data-layer="HATCH"]').length > 5, undefined, { timeout: 20000 });
  await page.mouse.move(5, 300);
  await page.waitForTimeout(300);
  await shot("sketch-breakout");
}
