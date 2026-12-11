// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { readFile } from "node:fs/promises";

import { button, check, field, file, more, okAndWait, settled, newFile, typePoint } from "./helpers.js";

/**
 * Crosshatch and Area Fill on a drilled block: a crosshatch by a point inside the face of the top
 * view, leaving the hole and a note inside unhatched; an area fill in colour inside the circle of
 * the hole picked as boundary curve; the crosshatch edited by double-click (pattern, angle), one
 * deleted and undone, and the sheet exported to SVG with the colour.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function drawingcrosshatch(page, shot) {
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
  await more(page, "Cylinder");
  await field(page, "Diameter", "24");
  await field(page, "Height", "40");
  await typePoint(page, "Specify Point", ["50", "30", null], dialog);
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
  const extent = async (/** @type {string} */ selector) =>
    page.evaluate((query) => {
      const host = document.querySelector('[data-testid="drawing-sheet"]');
      const height = Number(host?.getAttribute("data-sheet-size")?.split("x")[1]);
      const box = /** @type {SVGGraphicsElement} */ (document.querySelector(`[data-testid="drawing-sheet"] ${query}`)).getBBox();
      return { left: box.x, right: box.x + box.width, bottom: height - box.y - box.height, top: height - box.y };
    }, selector);
  const annotationOf = (/** @type {string} */ kind) => sheet.locator(`[data-annotation-kind="${kind}"]`);
  const count = async (/** @type {number} */ expected) => page.waitForFunction((n) => document.querySelectorAll('[data-testid="drawing-sheet"] [data-annotation]').length === n, expected, { timeout: 15000 });
  const closeDialog = async () => {
    await dialog.getByRole("button", { name: "Close", exact: true }).last().click();
    await page.mouse.move(5, 300);
  };

  // The view from above, alone.
  await button(page, "Base View").click();
  await dialog.getByLabel("Model View to Use").selectOption("top");
  await moveTo(180, 160);
  await sheet.locator("[data-preview] [data-category]").first().waitFor({ state: "attached" });
  await clickSheet(180, 160);
  await page.getByRole("dialog", { name: "Projected View" }).waitFor();
  await page.keyboard.press("Escape");
  await page.mouse.move(5, 300);
  await page.waitForFunction(() => document.querySelectorAll('[data-testid="drawing-sheet"] [data-view-type="base"] [data-category]').length > 4);
  const view = await extent('[data-view-type="base"] > g');
  const centre = [(view.left + view.right) / 2, (view.bottom + view.top) / 2];

  // A note inside the face, which the crosshatch leaves clear.
  await button(page, "Note").click();
  await page.getByRole("dialog", { name: "Note" }).waitFor();
  await dialog.getByLabel("Note text").fill("SECTION FACE");
  await moveTo(view.left + 6, view.top - 6);
  await sheet.locator("[data-annotation-preview] [data-item]").first().waitFor({ state: "attached" });
  await clickSheet(view.left + 6, view.top - 6);
  await count(1);
  await closeDialog();

  // Crosshatch, Point in Region: a click in the face between the outline and the hole.
  await button(page, "Crosshatch").click();
  await menu.getByRole("menuitem", { name: "Crosshatch", exact: true }).click();
  await page.getByRole("dialog", { name: "Crosshatch" }).waitFor();
  await shot("crosshatch-dialog");
  await clickSheet(view.right - 10, centre[1]);
  await count(2);
  await annotationOf("crosshatch").locator("[data-item]").first().waitFor({ state: "attached" });
  await closeDialog();
  const lines = await annotationOf("crosshatch").locator('[data-item="line"]').count();
  check(lines > 30, `the crosshatch should draw its lines (${lines})`);
  check((await navigator.getByRole("treeitem", { name: /^Crosshatch \(Iron \/ General Use, 3 mm, 45°\)/ }).count()) === 1, "the Part Navigator should list the crosshatch");
  await page.waitForTimeout(300);
  await shot("crosshatch");

  // Area Fill, Boundary Curves: the circle of the hole, in colour.
  await button(page, "Crosshatch").click();
  await menu.getByRole("menuitem", { name: "Area Fill", exact: true }).click();
  await page.getByRole("dialog", { name: "Area Fill" }).waitFor();
  await dialog.getByLabel("Mode").selectOption("curves");
  await dialog.getByLabel("Color").fill("#c03030");
  await clickSheet(centre[0], centre[1] + 12);
  await page.waitForFunction(() => document.querySelector("[data-boundary-curves]")?.textContent === "1 selected");
  await shot("areafill-dialog");
  await dialog.getByRole("button", { name: "Create" }).click();
  await count(3);
  await closeDialog();
  check((await annotationOf("areaFill").locator('[data-item="fill"]').count()) === 1, "the area fill should draw one fill of its loops");
  check((await annotationOf("areaFill").locator('[fill="#c03030"]').count()) === 1, "the area fill should be red");
  check((await navigator.getByRole("treeitem", { name: /^Area Fill \(Solid\)/ }).count()) === 1, "the Part Navigator should list the area fill");
  await page.waitForTimeout(300);
  await shot("areafill");

  // Double-click a line of the crosshatch: Zinc, Lead at 30 degrees.
  await annotationOf("crosshatch").locator("[data-hit]").nth(6).dblclick();
  await page.getByRole("dialog", { name: "Crosshatch" }).waitFor();
  await dialog.getByLabel("Pattern").selectOption("lead");
  await dialog.getByLabel("Angle").fill("30");
  await button(page, "OK").click();
  await navigator.getByRole("treeitem", { name: /^Crosshatch \(Zinc, Lead, 3 mm, 30°\)/ }).waitFor();
  await page.mouse.move(5, 300);

  // Delete the area fill, then undo.
  await annotationOf("areaFill").locator("[data-hit]").first().click({ force: true });
  await page.waitForFunction(() => document.querySelector('[data-testid="drawing-sheet"] [data-annotation-kind="areaFill"]')?.getAttribute("stroke") !== document.querySelector('[data-testid="drawing-sheet"] [data-annotation-kind="crosshatch"]')?.getAttribute("stroke"));
  await page.keyboard.press("Delete");
  await count(2);
  await page.keyboard.press("Control+z");
  await count(3);
  await page.mouse.move(5, 300);
  await page.waitForTimeout(400);
  await shot("edited");

  // The SVG export holds the hatch and the colour.
  await file(page, "Export");
  const saved = page.waitForEvent("download");
  await menu.getByRole("menuitem", { name: "SVG", exact: true }).click();
  const content = await readFile(await (await saved).path(), "utf8");
  check(content.includes('fill="#c03030"'), "the SVG should fill the area in its colour");
  check(content.includes("SECTION FACE"), "the SVG should hold the note");
  check(/<g id="HATCH"[^>]*>\n<line /.test(content), "the SVG should draw the crosshatch on the HATCH layer");
}
