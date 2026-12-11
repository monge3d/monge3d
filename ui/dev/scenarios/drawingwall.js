// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { readFile } from "node:fs/promises";

import { button, check, field, file, more, okAndWait, settled, newFile, typePoint } from "./helpers.js";

/**
 * Arc Length and Thickness dimensions: a block with a corner cut away by a cylinder of 40 and
 * a hole of 20. Placing the base view from above chains into Projected View, which Escape ends.
 * From the More menu of the Dimension group, Arc Length on the cut corner reads 31.42 with its arc
 * symbol above the value; Thickness from the left edge to the hole reads 20 along the normal of
 * the edge. The hole made smaller in the model, the wall reads 22.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function drawingwall(page, shot) {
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
  for (const [diameter, x, y, name] of [["40", "100", "60", "Cylinder (2)"], ["20", "30", "30", "Cylinder (3)"]]) {
    await more(page, "Cylinder");
    await field(page, "Diameter", diameter);
    await field(page, "Height", "40");
    await typePoint(page, "Specify Point", [x, y, null], dialog);
    await dialog.getByLabel("Boolean", { exact: true }).selectOption("subtract");
    await okAndWait(page, name);
  }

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
  const moveTo = async (/** @type {number} */ x, /** @type {number} */ y) => {
    const point = await at(x, y);
    await page.mouse.move(point.x - 6, point.y - 4);
    await page.mouse.move(point.x, point.y, { steps: 3 });
  };
  const clickSheet = async (/** @type {number} */ x, /** @type {number} */ y) => {
    await moveTo(x, y);
    await page.mouse.down();
    await page.mouse.up();
  };
  const dimensions = sheet.locator("[data-dimension]");
  const dimensionOf = (/** @type {string} */ type) => sheet.locator(`[data-dimension-type="${type}"]`);
  const moreDimensions = async (/** @type {string} */ name) => {
    await page.getByTitle(/^More Dimensions/).click();
    await menu.getByRole("menuitem", { name, exact: true }).click();
    await page.getByRole("dialog", { name }).waitFor();
  };

  // The view from above: placed, it chains into Projected View from it, which Escape ends.
  await button(page, "Base View").click();
  await dialog.getByLabel("Model View to Use").selectOption("top");
  await moveTo(200, 150);
  await sheet.locator("[data-preview] [data-category]").first().waitFor({ state: "attached" });
  await clickSheet(200, 150);
  await page.getByRole("dialog", { name: "Projected View" }).waitFor();
  await moveTo(200, 70);
  await page.waitForTimeout(400);
  await shot("projected-after-base");
  await page.keyboard.press("Escape");
  await page.getByRole("dialog", { name: "Projected View" }).waitFor({ state: "detached" });
  await page.mouse.move(5, 300);
  const box = await page.evaluate(() => {
    const host = document.querySelector('[data-testid="drawing-sheet"]');
    const height = Number(host?.getAttribute("data-sheet-size")?.split("x")[1]);
    const view = /** @type {SVGGraphicsElement} */ (document.querySelector('[data-testid="drawing-sheet"] [data-view-type="base"] > g')).getBBox();
    return { left: view.x, right: view.x + view.width, bottom: height - view.y - view.height, top: height - view.y };
  });
  check((await sheet.locator("[data-view-type]").count()) === 1, "Escape should end Projected View without a second view");
  const scale = (box.right - box.left) / 100;
  check(Math.abs(box.top - box.bottom - 60 * scale) < 0.5, `the view should be 100 by 60 at its scale, got ${box.right - box.left} by ${box.top - box.bottom}`);

  // Arc Length: the corner cut by the cylinder of 40, an arc of R20 about the top right corner, a quarter: 10 pi.
  await moreDimensions("Arc Length Dimension");
  const c = [box.right, box.top];
  const s = Math.SQRT1_2;
  await moveTo(c[0] - 20 * scale * s, c[1] - 20 * scale * s);
  await sheet.locator('[data-pick="curve"]').waitFor({ state: "attached" });
  await clickSheet(c[0] - 20 * scale * s, c[1] - 20 * scale * s);
  await dialog.locator("[data-first-object]").getByText(/^Arc in /).waitFor();
  await moveTo(c[0] - 32 * scale * s, c[1] - 30 * scale * s);
  await moveTo(c[0] - 32 * scale * s, c[1] - 32 * scale * s);
  await sheet.locator("[data-dimension-preview] [data-arrow]").first().waitFor({ state: "attached" });
  await shot("arc-length-preview");
  await clickSheet(c[0] - 32 * scale * s, c[1] - 32 * scale * s);
  await dimensionOf("arcLength").waitFor({ state: "attached" });
  check((await dimensionOf("arcLength").getAttribute("data-text")) === "31.42", `the arc length should read 31.42, got ${await dimensionOf("arcLength").getAttribute("data-text")}`);
  check((await dimensionOf("arcLength").locator("[data-arc-symbol]").count()) === 1, "the arc length should carry the arc symbol");
  await dialog.getByRole("button", { name: "Close", exact: true }).last().click();

  // Thickness: the left edge picked level with the hole, then the hole: along the normal of the edge, 20 of wall.
  await moreDimensions("Thickness Dimension");
  const level = box.bottom + 30 * scale;
  await clickSheet(box.left, level);
  await dialog.locator("[data-first-object]").getByText(/^Line in /).waitFor();
  await clickSheet(box.left + 30 * scale, box.bottom + 20 * scale);
  await moveTo(box.left - 16, level + 2);
  await moveTo(box.left - 18, level);
  await sheet.locator("[data-dimension-preview] [data-arrow]").first().waitFor({ state: "attached" });
  await shot("thickness-preview");
  await clickSheet(box.left - 18, level);
  await dimensionOf("thickness").waitFor({ state: "attached" });
  check((await dimensionOf("thickness").getAttribute("data-text")) === "20", `the wall should read 20, got ${await dimensionOf("thickness").getAttribute("data-text")}`);
  await dialog.getByRole("button", { name: "Close", exact: true }).last().click();
  await page.mouse.move(5, 300);
  check((await dimensions.count()) === 2, "two dimensions should be on the sheet");
  await shot("arc-length-and-thickness");
  const middle = await at((box.left + box.right) / 2 - 10, (box.bottom + box.top) / 2);
  await page.mouse.move(middle.x, middle.y);
  for (let step = 0; step < 6; step += 1) await page.mouse.wheel(0, -240);
  await page.waitForTimeout(400);
  await page.mouse.move(5, 300);
  await shot("zoomed");

  // Double-click: the edit dialog, its text typed over; Delete, then Undo.
  await dimensionOf("arcLength").locator("[data-dimension-text]").dblclick();
  await page.getByRole("dialog", { name: "Edit Dimension" }).getByLabel("Override Text").fill("31.4 CAM");
  await button(page, "OK").click();
  await page.waitForFunction(() => document.querySelector('[data-dimension-type="arcLength"]')?.getAttribute("data-text") === "31.4 CAM");
  await dimensionOf("thickness").locator("[data-dimension-text]").click();
  await page.keyboard.press("Delete");
  await page.waitForFunction(() => document.querySelectorAll("[data-dimension]").length === 1);
  await page.keyboard.press("Control+z");
  await page.waitForFunction(() => document.querySelectorAll("[data-dimension]").length === 2);

  // The hole made 16 in the model: back on the drawing, the wall reads 22.
  await page.locator('[aria-label="Graphics windows"] [role="tab"]').filter({ hasText: /^model1\*?×?$/ }).click();
  await navigator.getByText("Cylinder (3)", { exact: true }).waitFor();
  await navigator.getByText("Cylinder (3)", { exact: true }).dblclick();
  await page.getByRole("dialog", { name: "Cylinder" }).waitFor();
  await field(page, "Diameter", "16");
  await button(page, "OK").click();
  await page.getByRole("dialog", { name: "Cylinder" }).waitFor({ state: "detached" });
  await settled(page);
  await page.locator('[aria-label="Graphics windows"] [role="tab"]').filter({ hasText: /^model1_dwg/ }).click();
  await page.waitForFunction(() => document.querySelector('[data-dimension-type="thickness"]')?.getAttribute("data-text") === "22", undefined, { timeout: 15000 });
  await page.mouse.move(5, 300);
  await page.waitForTimeout(400);
  await shot("wall-follows-model");

  // The SVG export draws both, the arc symbol as an arc of its own.
  await file(page, "Export");
  const saved = page.waitForEvent("download");
  await menu.getByRole("menuitem", { name: "SVG", exact: true }).click();
  const content = await readFile(await (await saved).path(), "utf8");
  check(content.includes(">31.4 CAM</text>") && content.includes(">22</text>"), "the SVG should hold both dimensions as the sheet shows them");
}
