// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, check, dialogAside, expectStatus, field, frames, more, newFile, okAndWait, settled, typeDimension } from "./helpers.js";

/**
 * Sketch in Drafting with the part sketcher: Home > Sketch opens the Sketch tab of the ribbon on the
 * sheet; a rectangle and a circle, a Quick Dimension on the rectangle, the circle dragged by its
 * centre, Finish; the sheet shows the dimension, whose text is dragged, and Display Constraint
 * Symbols shows the symbols; the sketch reopens with its dimension. Active Sketch View on the front view: a
 * line made parallel to the bottom edge of the view, which a click takes in as a reference, and
 * dimensioned 15 from it.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function draftingsketch(page, shot) {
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

  await newFile(page, "A3 - Size", "Drawing");
  await sheet.waitFor();
  const height = Number((await sheet.getAttribute("data-sheet-size"))?.split("x")[1]);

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
  const clickSheet = async (/** @type {number} */ x, /** @type {number} */ y) => {
    const point = await at(x, y);
    await page.mouse.move(point.x - 6, point.y - 4);
    await page.mouse.move(point.x, point.y, { steps: 3 });
    await page.mouse.down();
    await page.mouse.up();
    await frames(page);
  };
  const editing = (/** @type {string} */ owner, /** @type {number} */ curves) => sheet.locator(`[data-sketch-editing="${owner}"][data-sketch-curves="${curves}"]`).waitFor({ state: "attached" });
  const leaveTool = async () => {
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
  };

  // A front view at 1:1 centred at (150, 180): the bottom edge of the block runs from (100, 160) to (200, 160).
  await button(page, "Base View").click();
  await page.getByRole("dialog", { name: "Base View" }).waitFor();
  await dialogAside(page, "Base View");
  await dialog.getByLabel("Model View to Use").selectOption("front");
  await dialog.getByLabel("Scale").selectOption("1:1");
  await clickSheet(150, 180);
  await sheet.locator('[data-view-name="FRONT@1"] [data-category]').first().waitFor({ state: "attached" });
  await page.getByRole("dialog", { name: "Projected View" }).waitFor();
  await dialog.getByRole("button", { name: "Close", exact: true }).last().click();
  const viewId = await sheet.locator('[data-view-name="FRONT@1"]').getAttribute("data-view");

  // Home > Sketch: the ribbon becomes that of the part sketcher, on the sheet.
  await button(page, "Sketch").click();
  await button(page, "Finish Sketch").waitFor();
  for (const name of ["Profile", "Rectangle", "Line", "Arc", "Circle", "Fillet", "Quick Trim", "Quick Dimension", "Geometric Constraints"]) {
    check(await button(page, name).isVisible(), `the Sketch tab should offer ${name}`);
  }
  check(!(await button(page, "Orient to Sketch").isVisible()), "a sketch of a sheet has no view to orient");
  await sheet.locator('[data-sketch-editing="sheet"]').waitFor({ state: "attached" });
  await shot("sheet-sketch-ribbon");

  await button(page, "Rectangle").click();
  await clickSheet(260, 60);
  await clickSheet(330, 110);
  await editing("sheet", 4);
  await button(page, "Circle").click();
  await clickSheet(60, 60);
  await clickSheet(75, 60);
  await editing("sheet", 5);
  await leaveTool();

  // Quick Dimension: the bottom of the rectangle, placed below it, 80 wide. The first dimension of a
  // sketch scales it about its origin (decision 656): the circle's centre goes to 60 x 80 / 70.
  await button(page, "Quick Dimension").click();
  await clickSheet(295, 60);
  await clickSheet(295, 45);
  await typeDimension(page, "80");
  await page.getByRole("button", { name: "Dimension 80", exact: true }).waitFor();
  await leaveTool();

  // The circle dragged by its centre.
  const from = await at(480 / 7, 480 / 7);
  const to = await at(70, 72);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 10 });
  await page.mouse.up();
  await frames(page);
  await page.waitForTimeout(300);
  await shot("sheet-sketch-constrained");

  await button(page, "Finish Sketch").click();
  await button(page, "Sketch").waitFor();
  const onSheet = sheet.locator('[data-sketch="sheet"][data-sketch-curves="5"]');
  await onSheet.waitFor({ state: "attached" });
  check((await onSheet.getAttribute("data-sketch-solved")) === "true", "the sketch of the sheet should be solved");
  await page.waitForFunction(
    ([cx, cy]) => [...document.querySelectorAll('[data-testid="drawing-sheet"] [data-sketch="sheet"] circle')].some((circle) => Math.abs(Number(circle.getAttribute("cx")) - cx) < 2 && Math.abs(Number(circle.getAttribute("cy")) - cy) < 2),
    [70, height - 72],
  );
  await shot("sheet-sketch-finished");

  // Finished, the sketch shows its dimension as a drawing dimension, whose text drags.
  const shown = sheet.locator('[data-sketch="sheet"] [data-sketch-dimension] [data-dimension-text]');
  await sheet.locator('[data-sketch="sheet"] [data-sketch-dimension][data-text="80"]').waitFor({ state: "attached" });
  const placed = await shown.getAttribute("transform");
  const grip = await shown.boundingBox();
  check(grip !== null, "the text of the sketch dimension should be on the sheet");
  await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2);
  await page.mouse.down();
  await page.mouse.move(grip.x + grip.width / 2 + 30, grip.y + grip.height / 2 + 25, { steps: 8 });
  await page.mouse.up();
  await page.waitForFunction(
    ([before]) => document.querySelector('[data-testid="drawing-sheet"] [data-sketch="sheet"] [data-sketch-dimension] [data-dimension-text]')?.getAttribute("transform") !== before,
    [placed],
  );
  await shot("sheet-sketch-dimension-moved");

  // Display Constraint Symbols, from the sheet's menu.
  const empty = await at(30, 250);
  await page.mouse.click(empty.x, empty.y, { button: "right" });
  await page.getByRole("menuitem", { name: "Display Constraint Symbols" }).click();
  await sheet.locator('[data-sketch="sheet"] [data-sketch-symbol]').first().waitFor({ state: "attached" });
  await shot("sheet-sketch-symbols");

  // On a sheet in inches, the sketch dimension is written in inches like the others.
  await button(page, "Edit Sheet").click();
  await page.getByRole("dialog", { name: "Edit Sheet" }).waitFor();
  await dialog.getByLabel("Units").selectOption("in");
  await button(page, "OK").click();
  await page.getByRole("dialog", { name: "Edit Sheet" }).waitFor({ state: "detached" });
  await sheet.locator('[data-sketch="sheet"] [data-sketch-dimension][data-text="3.15"]').waitFor({ state: "attached" });
  await settled(page);
  await shot("sheet-sketch-inches");
  await button(page, "Edit Sheet").click();
  await page.getByRole("dialog", { name: "Edit Sheet" }).waitFor();
  await dialog.getByLabel("Units").selectOption("mm");
  await button(page, "OK").click();
  await page.getByRole("dialog", { name: "Edit Sheet" }).waitFor({ state: "detached" });
  await sheet.locator('[data-sketch="sheet"] [data-sketch-dimension][data-text="80"]').waitFor({ state: "attached" });

  // Opened again, the sketch has its dimension; left without a change.
  await button(page, "Sketch").click();
  await page.getByRole("button", { name: "Dimension 80", exact: true }).waitFor();
  await button(page, "Exit Sketch").click();
  await button(page, "Sketch").waitFor();

  // Active Sketch View: the front view.
  const centre = await at(150, 180);
  await page.mouse.click(centre.x, centre.y, { button: "right" });
  await page.getByRole("menuitem", { name: "Active Sketch View", exact: true }).click();
  await button(page, "Sketch").click();
  await button(page, "Finish Sketch").waitFor();
  await sheet.locator(`[data-sketch-editing="${viewId}"]`).waitFor({ state: "attached" });
  // Clear of the axes of the view's sketch, which run through the origin of the part.
  await button(page, "Line").click();
  await clickSheet(115, 140);
  await clickSheet(185, 140);
  await editing(String(viewId), 1);
  await leaveTool();

  // The line, then the bottom edge of the view, which the click takes in: Parallel from the shortcut toolbar.
  await clickSheet(150, 140);
  const edge = await at(150, 160);
  await page.mouse.move(edge.x, edge.y, { steps: 3 });
  await frames(page);
  await sheet.locator("[data-sketch-edge-hover]").waitFor({ state: "attached" });
  await shot("view-edge-hover");
  await page.mouse.down();
  await page.mouse.up();
  await editing(String(viewId), 2);
  await page.getByRole("toolbar", { name: "Shortcut toolbar" }).getByRole("button", { name: "Parallel" }).click();
  await leaveTool();

  // 15 from the edge: the line moves up to it.
  await button(page, "Quick Dimension").click();
  await clickSheet(150, 140);
  await clickSheet(150, 160);
  await clickSheet(230, 150);
  await typeDimension(page, "15");
  await page.getByRole("button", { name: "Dimension 15", exact: true }).waitFor();
  await leaveTool();
  await page.waitForTimeout(300);
  await shot("view-sketch-constrained");
  // The edge adds no freedom: the line keeps its position along it and its length.
  await expectStatus(page, /Sketch needs 2 constraints/);

  await button(page, "Finish Sketch").click();
  await button(page, "Sketch").waitFor();
  await sheet.locator(`[data-sketch="${viewId}"][data-sketch-curves="1"]`).waitFor({ state: "attached" });
  await page.waitForFunction(
    ([selector, expected]) => {
      const line = document.querySelector(selector);
      return line !== null && Math.abs(Number(line.getAttribute("y1")) - expected) < 0.01 && Math.abs(Number(line.getAttribute("y2")) - expected) < 0.01;
    },
    [`[data-testid="drawing-sheet"] [data-sketch="${viewId}"] [data-sketch-entity] line`, height - 145],
  );
  check((await sheet.locator('[data-sketch="sheet"]').getAttribute("data-sketch-curves")) === "5", "the sheet should keep its own sketch");
  await shot("view-sketch-finished");

  // The view's menu gives the active sketch view back to the sheet.
  await page.mouse.click(centre.x, centre.y, { button: "right" });
  await page.getByRole("menuitem", { name: "Active Sketch View: Sheet" }).click();
}
