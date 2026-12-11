// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, check, field, more, newFile, okAndWait, pick, settled, tab, typePoint } from "./helpers.js";

/**
 * The drawing of a flat pattern: a base Tab 40 x 30 with a Flange on a top edge and its Flat Pattern. In the
 * graphics window the pattern's centre line is a red chain, its tangent lines thin magenta; FLAT-PATTERN#1 is a
 * model view of the PMI Navigator that looks square at it. On an A3 drawing, a Base View with Model View to Use
 * FLAT-PATTERN#1 draws the pattern alone, the bend label "1 UP 90° R1" on its centre line; Bend Table lists the
 * bend beside it; a longer flange lengthens the view.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function sheetmetalDrawing(page, shot) {
  const navigator = page.getByLabel("Part Navigator");
  const row = (/** @type {string} */ name) => navigator.getByText(name, { exact: true });
  const dialog = page.getByRole("dialog");
  await navigator.getByText("The part is empty").waitFor();
  await settled(page);

  await tab(page, "Curve");
  await more(page, "Rectangle");
  await dialog.getByLabel("Type", { exact: true }).selectOption("originAndSize");
  await typePoint(page, "Specify Origin", [0, 0, 0]);
  await field(page, "Width", "40");
  await field(page, "Height", "30");
  await okAndWait(page, "Rectangle (1)");

  await tab(page, "Application");
  await button(page, "Sheet Metal").click();
  await page.getByRole("tab", { name: "Sheet Metal", exact: true, selected: true }).waitFor();
  await row("Rectangle (1)").click();
  await button(page, "Tab").click();
  await okAndWait(page, "SB Tab (2)");
  await button(page, "Flange").click();
  await pick(page, /^edge:edge\(.*tab:2:end/, 8);
  await dialog.getByText("Bend Relief").waitFor();
  await okAndWait(page, "SB Flange (3)");
  await button(page, "Flat Pattern").click();
  await dialog.getByText("Upward Face").waitFor();
  await okAndWait(page, "Flat Pattern (4)");
  await page.mouse.move(5, 300);
  await settled(page);
  await shot("sheetmetal-pattern-curves");

  // FLAT-PATTERN#1 among the model views: made the work view, the window looks square at the pattern.
  await tab(page, "Application");
  await button(page, "PMI").click();
  const pmiNavigator = page.getByLabel("PMI Navigator", { exact: true });
  await pmiNavigator.getByText("FLAT-PATTERN#1", { exact: true }).dblclick();
  await pmiNavigator.getByText("FLAT-PATTERN#1 (Work)").waitFor();
  await page.mouse.move(5, 300);
  await settled(page);
  await shot("sheetmetal-pattern-model-view");

  const sheet = page.getByTestId("drawing-sheet");
  await newFile(page, "A3 - Size", "Drawing");
  await sheet.waitFor();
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
  const extent = async (/** @type {string} */ selector) =>
    page.evaluate((query) => {
      const host = document.querySelector('[data-testid="drawing-sheet"]');
      const height = Number(host?.getAttribute("data-sheet-size")?.split("x")[1]);
      const box = /** @type {SVGGraphicsElement} */ (document.querySelector(`[data-testid="drawing-sheet"] ${query}`)).getBBox();
      return { left: box.x, right: box.x + box.width, bottom: height - box.y - box.height, top: height - box.y };
    }, selector);

  await button(page, "Base View").click();
  await page.getByRole("dialog", { name: "Base View" }).waitFor();
  await dialog.getByLabel("Model View to Use").selectOption("FLAT-PATTERN#1");
  await dialog.getByLabel("Scale").selectOption("2:1");
  await shot("sheetmetal-base-view-dialog");
  const point = await at(170, 150);
  await page.mouse.move(point.x - 6, point.y - 4);
  await page.mouse.move(point.x, point.y, { steps: 3 });
  await page.mouse.down();
  await page.mouse.up();
  const items = '[data-view-name^="FLAT-PATTERN#1"] [data-view-items]';
  await sheet.locator(`${items} [stroke="#ff0000"]`).first().waitFor({ state: "attached", timeout: 15000 });
  await page.keyboard.press("Escape");
  await page.mouse.move(5, 300);
  await settled(page);
  check((await sheet.locator('[data-view-name^="FLAT-PATTERN#1"] [data-category]').count()) === 0, "the flat pattern view should draw no edge of the formed body");
  check((await sheet.locator(`${items} [stroke="#ff0000"][stroke-dasharray]`).count()) === 1, "the bend-up centre line should be a red chain");
  check((await sheet.locator(`${items} [stroke="#ff00ff"]`).count()) === 2, "the two bend tangent lines should be magenta");
  const label = sheet.locator(`${items} text`).filter({ hasText: "1 UP 90° R1" });
  check((await label.count()) === 1, "the bend label should stand on the centre line");
  await shot("sheetmetal-flat-pattern-view");

  await button(page, "Bend Table").click();
  const header = sheet.locator(`${items} text`).filter({ hasText: "BEND DIRECTION" });
  await header.waitFor({ state: "attached", timeout: 15000 });
  const before = await extent(items);
  await page.mouse.move(5, 300);
  await settled(page);
  await shot("sheetmetal-bend-table");

  // The flange made 40 long in the part: the view grows by 2 x 15 at 2:1 past the bend, whichever end the view keeps, its label and table follow.
  const windowTab = (/** @type {RegExp} */ name) => page.locator('[aria-label="Graphics windows"] [role="tab"]').filter({ hasText: name });
  await windowTab(/^model1\*?×?$/).click();
  await page.getByRole("tab", { name: "Part Navigator" }).click();
  await row("SB Flange (3)").dblclick();
  await dialog.getByText("Bend Relief").waitFor();
  await field(page, "Length", "40");
  await button(page, "OK").click();
  await dialog.getByText("Bend Relief").waitFor({ state: "detached" });
  await settled(page);
  await windowTab(/^model1_dwg/).click();
  await sheet.waitFor();
  await page.waitForFunction(
    (span) => {
      const views = [...document.querySelectorAll('[data-testid="drawing-sheet"] [data-view-name^="FLAT-PATTERN#1"] [data-view-items]')];
      const box = /** @type {SVGGraphicsElement | undefined} */ (views[0])?.getBBox();
      return box !== undefined && box.height > span + 25;
    },
    before.top - before.bottom,
    { timeout: 15000 },
  );
  check((await header.count()) === 1, "the Bend Table should stay beside the view");
  await page.mouse.move(5, 300);
  await settled(page);
  await shot("sheetmetal-flat-pattern-follows");
}
