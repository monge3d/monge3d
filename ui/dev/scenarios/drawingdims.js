// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { readFile } from "node:fs/promises";

import { button, check, field, file, more, okAndWait, settled, newFile, typePoint } from "./helpers.js";

/**
 * Dimensions on a drawing sheet, as Rapid Dimension: a drilled block, a front view and the view
 * from above; Rapid gives the length from the top edge of the front view, the width from an edge of
 * the top view and the diameter of the hole from its circle, each previewed while the cursor moves
 * and placed by a click, the command staying for the next one. A text is dragged, another typed
 * over; the block made longer in the model, the length dimension follows it on the drawing.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function drawingdims(page, shot) {
  const navigator = page.getByLabel("Part Navigator");
  const dialog = page.getByRole("dialog");
  const sheet = page.getByTestId("drawing-sheet");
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
  /** The extent of a view on the sheet, in millimetres, y up. */
  const extent = async (/** @type {string} */ selector) =>
    page.evaluate((query) => {
      const host = document.querySelector('[data-testid="drawing-sheet"]');
      const height = Number(host?.getAttribute("data-sheet-size")?.split("x")[1]);
      const box = /** @type {SVGGraphicsElement} */ (document.querySelector(`[data-testid="drawing-sheet"] ${query}`)).getBBox();
      return { left: box.x, right: box.x + box.width, bottom: height - box.y - box.height, top: height - box.y };
    }, selector);
  const dimensions = sheet.locator("[data-dimension]");
  const dimensionOf = (/** @type {string} */ type) => sheet.locator(`[data-dimension-type="${type}"]`);

  // A front view and, first angle, the view from above below it.
  await button(page, "Base View").click();
  await dialog.getByLabel("Model View to Use").selectOption("front");
  await moveTo(150, 195);
  await sheet.locator("[data-preview] [data-category]").first().waitFor({ state: "attached" });
  await clickSheet(150, 195);
  await page.getByRole("dialog", { name: "Projected View" }).waitFor();
  await moveTo(150, 95);
  await page.waitForTimeout(400);
  await moveTo(150, 100);
  await sheet.locator("[data-preview] [data-category]").first().waitFor({ state: "attached" });
  await clickSheet(150, 100);
  await page.waitForFunction(() => document.querySelectorAll('[data-testid="drawing-sheet"] [data-view-type="projected"] [data-category]').length > 4);
  await page.keyboard.press("Escape");
  await page.mouse.move(5, 300);
  const front = await extent('[data-view-name="FRONT@1"] > g');
  const top = await extent('[data-view-type="projected"] > g');
  check(Math.abs(front.right - front.left - 100) < 0.5, `the front view should be 100 mm long, got ${front.right - front.left}`);

  // Rapid: the top edge of the front view, a horizontal dimension previewed above it, then placed.
  await button(page, "Quick").click();
  await page.getByRole("dialog", { name: "Quick Dimension" }).waitFor();
  check((await dialog.getByLabel("Method").inputValue()) === "inferred", "Rapid should start with the Inferred method");
  const middle = (front.left + front.right) / 2;
  await moveTo(middle + 10, front.top);
  await sheet.locator('[data-pick="curve"]').waitFor({ state: "attached" });
  await shot("preselect-edge");
  await clickSheet(middle + 10, front.top);
  await dialog.locator("[data-first-object]").getByText(/^Line in FRONT@1/).waitFor();
  await moveTo(middle, front.top + 10);
  await moveTo(middle, front.top + 14);
  await sheet.locator("[data-dimension-preview] [data-arrow]").first().waitFor({ state: "attached" });
  await shot("length-preview");
  await clickSheet(middle, front.top + 14);
  await dimensionOf("horizontal").waitFor({ state: "attached" });
  check((await dimensionOf("horizontal").getAttribute("data-text")) === "100", `the length should read 100, got ${await dimensionOf("horizontal").getAttribute("data-text")}`);
  check((await page.getByRole("dialog", { name: "Quick Dimension" }).count()) === 1, "Rapid should stay for the next dimension");

  // The width, from the right edge of the top view.
  const across = (top.bottom + top.top) / 2;
  await clickSheet(top.right, across + 8);
  await moveTo(top.right + 14, across);
  await sheet.locator("[data-dimension-preview] [data-arrow]").first().waitFor({ state: "attached" });
  await clickSheet(top.right + 14, across);
  await dimensionOf("vertical").waitFor({ state: "attached" });
  check((await dimensionOf("vertical").getAttribute("data-text")) === "60", `the width should read 60, got ${await dimensionOf("vertical").getAttribute("data-text")}`);

  // The hole: its circle in the top view, its centre offered as a snap near the middle.
  const centre = [(top.left + top.right) / 2, across];
  await moveTo(centre[0] + 0.3, centre[1] + 0.3);
  await sheet.locator('[data-pick="center"]').waitFor({ state: "attached" });
  await shot("centre-snap");
  await clickSheet(centre[0] + 12, centre[1]);
  await moveTo(centre[0] + 30, centre[1] + 22);
  await sheet.locator("[data-dimension-preview] [data-arrow]").first().waitFor({ state: "attached" });
  await shot("diameter-preview");
  await clickSheet(centre[0] + 30, centre[1] + 22);
  await dimensionOf("diameter").waitFor({ state: "attached" });
  check((await dimensionOf("diameter").getAttribute("data-text")) === "Ø24", `the hole should read Ø24, got ${await dimensionOf("diameter").getAttribute("data-text")}`);
  await dialog.getByRole("button", { name: "Close", exact: true }).last().click();
  await page.mouse.move(5, 300);
  check((await dimensions.count()) === 3, "three dimensions should be on the sheet");
  await shot("three-dimensions");

  // Drag the text of the length: it moves, and the dimension is laid out again there.
  const lengthText = dimensionOf("horizontal").locator("[data-dimension-text]");
  const before = await lengthText.boundingBox();
  check(Boolean(before), "the length should have a text");
  const from = { x: (before?.x ?? 0) + (before?.width ?? 0) / 2, y: (before?.y ?? 0) + (before?.height ?? 0) / 2 };
  const step = (await at(1, 0)).x - (await at(0, 0)).x;
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + 25 * step, from.y - 6 * step, { steps: 6 });
  await page.mouse.up();
  await page.waitForTimeout(600);
  await settled(page);
  const after = await lengthText.boundingBox();
  check(Boolean(before && after && after.x - before.x > 20 && before.y - after.y > 5), "the text of the length should have moved right and up");
  await shot("text-moved");

  // Double-click the width: its edit dialog, its text typed over; then Delete and Undo.
  const widthText = dimensionOf("vertical").locator("[data-dimension-text]");
  await widthText.dblclick();
  const edit = page.getByRole("dialog", { name: "Edit Dimension" });
  await edit.getByLabel("Override Text").fill("60 h7");
  await shot("text-editing");
  await edit.getByRole("button", { name: "OK" }).click();
  await page.waitForFunction(() => document.querySelector('[data-dimension-type="vertical"]')?.getAttribute("data-text") === "60 h7");
  await page.mouse.move(5, 300);
  await shot("text-overridden");
  await dimensionOf("diameter").locator("[data-dimension-text]").click();
  await page.keyboard.press("Delete");
  await page.waitForFunction(() => document.querySelectorAll("[data-dimension]").length === 2);
  await page.keyboard.press("Control+z");
  await page.waitForFunction(() => document.querySelectorAll("[data-dimension]").length === 3);

  // The block made 120 long in the model: back on the drawing, the length reads 120.
  await page.locator('[aria-label="Graphics windows"] [role="tab"]').filter({ hasText: /^model1\*?×?$/ }).click();
  await navigator.getByText("Block (1)", { exact: true }).waitFor();
  await navigator.getByText("Block (1)", { exact: true }).dblclick();
  await page.getByRole("dialog", { name: "Block" }).waitFor();
  await field(page, "Length (XC)", "120");
  await button(page, "OK").click();
  await page.getByRole("dialog", { name: "Block" }).waitFor({ state: "detached" });
  await settled(page);
  await page.locator('[aria-label="Graphics windows"] [role="tab"]').filter({ hasText: /^model1_dwg/ }).click();
  await page.waitForFunction(() => document.querySelector('[data-dimension-type="horizontal"]')?.getAttribute("data-text") === "120", undefined, { timeout: 15000 });
  check((await dimensionOf("vertical").getAttribute("data-text")) === "60 h7", "the override should stay");
  check((await dimensionOf("diameter").getAttribute("data-text")) === "Ø24", "the hole should still read Ø24");
  await page.mouse.move(5, 300);
  await page.waitForTimeout(400);
  await shot("length-follows-model");

  // File > Export of the sheet: PDF, AutoCAD DXF and SVG, each a file written by the engine.
  const menu = page.getByRole("menu", { name: "Context menu" });
  for (const [label, extension, start] of [["PDF", "pdf", "%PDF-1.4"], ["AutoCAD DXF", "dxf", "  0\nSECTION"], ["SVG", "svg", "<?xml"]]) {
    await file(page, "Export");
    if (label === "PDF") await shot("export-menu");
    const saved = page.waitForEvent("download");
    await menu.getByRole("menuitem", { name: label, exact: true }).click();
    const download = await saved;
    const content = await readFile(await download.path(), extension === "pdf" ? "latin1" : "utf8");
    check(download.suggestedFilename().endsWith(`.${extension}`), `the ${label} export should be named .${extension}, not ${download.suggestedFilename()}`);
    check(content.length > 0 && content.startsWith(start), `the ${label} export should start with ${JSON.stringify(start)}`);
    if (extension === "svg") check(content.includes(">120</text>") && content.includes(">Ø24</text>"), "the SVG should hold the dimensions as the sheet shows them");
  }
}
