// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, check, field, more, okAndWait, settled, newFile, typePoint } from "./helpers.js";

/**
 * A drawing of a part, as non-master drawing: a drilled block, File > New, Drawing tab, A3, opening the
 * drawing in a window of its own on an A3 sheet with its border and title block; Edit Sheet; Base
 * View of the front, placed by a click while its preview follows the cursor; two projected views
 * chained from it, right and below in first angle; the navigator listing them; a zoom about the
 * cursor and Fit; a view dragged, deleted, and brought back by Undo; the ISO frame and title block the
 * engine draws, zoomed; Populate Title Block, the labels in French; Borders and Zones with trimming
 * marks; the sheet turned A4 portrait.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function drawingsheet(page, shot) {
  const navigator = page.getByLabel("Part Navigator");
  const dialog = page.getByRole("dialog");
  const sheet = page.getByTestId("drawing-sheet");
  const tree = page.getByRole("tree", { name: "Drawing" });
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

  // File > New, Drawing tab, A3: a window of its own, an A3 landscape sheet in first angle.
  await newFile(page, "A3 - Size", "Drawing");
  await sheet.waitFor();
  check((await sheet.getAttribute("data-sheet-size")) === "420x297", "a new drawing should start on an A3 landscape sheet");
  await tree.getByRole("treeitem", { name: "Sheet 1" }).waitFor();
  await page.waitForTimeout(300);
  await shot("new-drawing");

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
  const viewCurves = (/** @type {string} */ name) => sheet.locator(`[data-view-name="${name}"] [data-category]`);

  // Edit Sheet: A3, landscape, 1:1, first angle.
  await button(page, "Edit Sheet").click();
  await dialog.getByLabel("Standard Size").waitFor();
  check((await dialog.getByLabel("Standard Size").inputValue()) === "A3", "the sheet should be A3");
  check((await dialog.getByLabel("Projection").inputValue()) === "first", "the ISO default should be first angle");
  await shot("edit-sheet");
  await button(page, "Cancel").click();

  // Base View: FRONT at 1:1, the preview following the cursor, placed by a click.
  await button(page, "Base View").click();
  await page.getByRole("dialog", { name: "Base View" }).waitFor();
  await dialog.getByLabel("Model View to Use").selectOption("front");
  await dialog.getByLabel("Scale").selectOption("1:1");
  await moveTo(150, 190);
  await sheet.locator("[data-preview] [data-category]").first().waitFor({ state: "attached" });
  await moveTo(140, 185);
  await moveTo(150, 190);
  await shot("base-view-preview");
  await clickSheet(150, 190);
  await viewCurves("FRONT@1").first().waitFor({ state: "attached" });
  check((await sheet.locator('[data-view-name="FRONT@1"] [data-category="visibleSharp"]').count()) >= 4, "the front view should draw the outline of the block");
  const source = await viewCurves("FRONT@1").first().getAttribute("data-source");
  check(Boolean(source && source.includes("occurrence")), `each curve should carry its source, got ${source}`);

  // Projected View chains from it: right of the front view, then below it.
  await page.getByRole("dialog", { name: "Projected View" }).waitFor();
  await moveTo(285, 190);
  await sheet.locator("[data-preview] [data-category]").first().waitFor({ state: "attached" });
  await moveTo(290, 190);
  await shot("projected-preview-right");
  await clickSheet(290, 190);
  await tree.getByRole("treeitem", { name: /^Projected "ORTHO@/ }).first().waitFor();
  await moveTo(150, 95);
  await page.waitForTimeout(400);
  await moveTo(150, 100);
  await sheet.locator("[data-preview] [data-category]").first().waitFor({ state: "attached" });
  await shot("projected-preview-below");
  await clickSheet(150, 100);
  await page.waitForFunction(() => document.querySelectorAll('[data-testid="drawing-sheet"] [data-view-type="projected"]').length === 2);
  await page.keyboard.press("Escape");
  await sheet.locator('[data-view-type="projected"] [data-category]').nth(4).waitFor({ state: "attached" });
  await page.mouse.move(5, 300);
  await page.waitForTimeout(300);
  check((await tree.getByRole("treeitem").count()) === 5, "the navigator should list the drawing, its sheet and three views");
  // First angle: the view from the left, seen across the block's 60 mm width, sits to the right of the front view.
  const rightBox = await sheet.locator('[data-view-type="projected"]').first().boundingBox();
  const frontBox = await sheet.locator('[data-view-name="FRONT@1"]').boundingBox();
  check(Boolean(rightBox && frontBox && rightBox.x > frontBox.x + frontBox.width), "the first projected view should be right of the front view");
  check(Boolean(rightBox && frontBox && rightBox.width < frontBox.width), "the view from the left is narrower than the front view");
  await shot("three-views");

  // Hover shows a view's border; a click selects it in the sheet and the navigator.
  // Clicks on the sheet accumulate: the view placed last is let go of first.
  await page.keyboard.press("Escape");
  await moveTo(150, 100);
  await sheet.locator('[data-view-border="hover"]').waitFor();
  await shot("hover-border");
  await clickSheet(150, 100);
  await sheet.locator('[data-view-border="selected"]').waitFor();
  check((await tree.getByRole("treeitem", { selected: true }).getAttribute("aria-label"))?.startsWith("Projected") === true, "the view clicked should be selected in the navigator");

  // Zoom about the cursor with the wheel, then Fit.
  await moveTo(150, 190);
  for (let index = 0; index < 4; index++) await page.mouse.wheel(0, -120);
  await page.waitForTimeout(200);
  await shot("zoomed");
  await button(page, "Fit sheet").click();

  // Drag the front view: its projected views follow; Delete takes one away, Undo brings it back.
  const before = await sheet.locator('[data-view-type="projected"]').first().boundingBox();
  const from = await at(150, 190);
  const to = await at(140, 200);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 5 });
  await page.mouse.up();
  await page.waitForTimeout(600);
  await settled(page);
  const after = await sheet.locator('[data-view-type="projected"]').first().boundingBox();
  check(Boolean(before && after && Math.abs(after.y - before.y) > 3), "the projected view should follow its parent");
  await shot("dragged");
  await page.keyboard.press("Escape");
  await clickSheet(150, 100);
  await page.keyboard.press("Delete");
  await page.waitForFunction(() => document.querySelectorAll('[data-testid="drawing-sheet"] [data-view-type="projected"]').length === 1);
  await page.keyboard.press("Control+z");
  await page.waitForFunction(() => document.querySelectorAll('[data-testid="drawing-sheet"] [data-view-type="projected"]').length === 2);
  await page.waitForTimeout(400);
  await shot("undone");

  // The frame the engine draws: ISO 5457 zones and centring marks, the ISO 7200 title block.
  const frameText = (/** @type {RegExp} */ text) => sheet.locator('[aria-label="Frame"] text').filter({ hasText: text });
  await frameText(/^1:1$/).first().waitFor({ state: "attached" });
  check((await frameText(/^Identification number$/).count()) === 1, "the title block should carry the ISO 7200 fields");
  check((await frameText(/^Steel \(default\)$/).count()) === 1, "a part without material should say the steel its mass is of");
  check((await frameText(/^R$/).count()) === 0 && (await frameText(/^F$/).count()) === 2, "an A3 has six rows of zones, A to F, on both sides");
  const zoomOn = async (/** @type {number} */ x, /** @type {number} */ y) => {
    await moveTo(x, y);
    for (let index = 0; index < 3; index++) await page.mouse.wheel(0, -120);
    await page.waitForTimeout(300);
  };
  await zoomOn(405, 12);
  await shot("title-block-a3");
  await button(page, "Fit sheet").click();

  // Populate Title Block, from the Drawing Format group: typed cells, the others locked.
  await button(page, "Populate Title Block").click();
  const populate = page.getByRole("dialog", { name: "Populate Title Block" });
  await populate.getByLabel("Revision").waitFor();
  check(await populate.getByLabel("Scale").isDisabled(), "the scale comes from the sheet and is locked");
  await populate.getByLabel("Revision").fill("A");
  await populate.getByLabel("Created by").fill("J. Doe");
  await populate.getByLabel("Material").fill("S235JR");
  await shot("populate-title-block");
  await button(page, "OK").click();
  await frameText(/^J\. Doe$/).first().waitFor({ state: "attached" });
  // A double-click on the title block opens it again: the labels in French.
  const block = await at(300, 30);
  await page.mouse.dblclick(block.x, block.y);
  await populate.getByLabel("Language").waitFor();
  await populate.getByLabel("Language").selectOption("fr");
  await button(page, "OK").click();
  await frameText(/^Échelle$/).first().waitFor({ state: "attached" });
  await zoomOn(405, 12);
  await shot("title-block-fr");
  await button(page, "Fit sheet").click();

  // Borders and Zones: trimming marks in the corners.
  await button(page, "Borders and Zones").click();
  const borders = page.getByRole("dialog", { name: "Borders and Zones" });
  await borders.getByLabel("Create Trimming Marks").check();
  await shot("borders-and-zones");
  await button(page, "OK").click();
  await page.waitForFunction(() => document.querySelectorAll('[data-testid="drawing-sheet"] [aria-label="Frame"] polygon').length === 4);

  // A4 portrait: four columns, six rows, the title block across the whole frame.
  await button(page, "Edit Sheet").click();
  await dialog.getByLabel("Standard Size").selectOption("A4");
  await dialog.getByLabel("Orientation").selectOption("portrait");
  await button(page, "OK").click();
  await page.waitForFunction(() => document.querySelector('[data-testid="drawing-sheet"]')?.getAttribute("data-sheet-size") === "210x297");
  await frameText(/^A4$/).nth(1).waitFor({ state: "attached" });
  check((await frameText(/^5$/).count()) === 0 && (await frameText(/^4$/).count()) === 2, "an A4 portrait has four columns of zones");
  await page.waitForTimeout(300);
  await shot("a4-portrait");
  await zoomOn(195, 12);
  await shot("title-block-a4");
  await button(page, "Fit sheet").click();

  // The part displayed, then the page reloaded: the drawing's tab, not displayed since, is still known as a drawing.
  const drawingTab = page.locator('[aria-label="Graphics windows"] [role="tab"]').filter({ hasText: /^model1_dwg/ });
  await page.locator('[aria-label="Graphics windows"] [role="tab"]').filter({ hasText: /^model1\*?×?$/ }).click();
  await page.waitForTimeout(800);
  await page.reload();
  await page.getByLabel("Part Navigator").getByText("Cylinder (2)", { exact: true }).waitFor();
  await page.waitForFunction(() => [...document.querySelectorAll('[aria-label="Graphics windows"] [role="tab"]')].some((tab) => tab.getAttribute("title")?.startsWith("Drawing model1_dwg")));
  check((await drawingTab.count()) === 1, "the drawing tab should come back after a reload");
  await settled(page);
  await shot("reloaded-drawing-tab");
  await drawingTab.click();
  await sheet.locator('[data-view-type="projected"]').nth(1).waitFor({ state: "attached" });
  await tree.getByRole("treeitem", { name: "Sheet 1" }).waitFor();
  check((await page.getByRole("tab", { name: "Assemblies", exact: true }).count()) === 0, "a drawing sheet has no Assemblies tab");
  check((await page.getByRole("tab", { name: "Curve", exact: true }).count()) === 0, "a drawing sheet has no Curve tab");
  await page.getByLabel("Part Navigator").getByRole("tree", { name: "Drawing" }).waitFor();
  check((await page.getByLabel("Selection Scope").count()) === 0, "a drawing shows no selection scope of an assembly");
  await page.waitForTimeout(400);
  await shot("drawing-displayed-again");
}
