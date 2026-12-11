// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { readFile } from "node:fs/promises";

import { button, check, field, file, more, newFile, okAndWait, pick, settled, tab } from "./helpers.js";

/**
 * PMI inherited into drawing views: a block of 100 x 60 x 30 gets a note in the Front model view
 * and another in the Top model view, both without leader, their box from the WCS origin, and a
 * dimension of its top front edge in the Front model view. On an A3 drawing, a front view set to
 * Inherit PMI From Model View draws the front note and the dimension, reading 100, not the top note,
 * the note below the corner where the origin of the part falls; a top view set to All Parallel to
 * View draws the top note. The SVG export holds both notes. The block made 120 long and the front
 * note deleted in the part, the front view reads 120 and draws the note no more.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function drawingpmi(page, shot) {
  await page.getByLabel("Part Navigator").getByText("The part is empty").waitFor();
  await settled(page);
  await more(page, "Block");
  await field(page, "Length (XC)", "100");
  await field(page, "Width (YC)", "60");
  await field(page, "Height (ZC)", "30");
  await okAndWait(page, "Block (1)");
  await tab(page, "Application");
  await button(page, "PMI").click();
  const navigator = page.getByLabel("PMI Navigator", { exact: true });
  await navigator.getByText("Trimetric (Work)").waitFor();

  const note = async (/** @type {string} */ view, /** @type {string} */ text, /** @type {number} */ index) => {
    await navigator.getByText(view, { exact: true }).dblclick();
    await navigator.getByText(`${view} (Work)`).waitFor();
    await settled(page);
    await tab(page, "PMI");
    await button(page, "Note").click();
    const dialog = page.getByRole("dialog", { name: "Note" });
    await dialog.getByLabel("Note text").fill(text);
    await dialog.getByLabel("Annotation plane").waitFor();
    await dialog.getByRole("button", { name: "OK" }).click();
    await navigator.getByRole("treeitem", { name: new RegExp(`^Note \\(${index}\\) \\(${text}`) }).waitFor();
    if (await dialog.isVisible()) await dialog.getByRole("button", { name: "Cancel" }).click();
    await dialog.waitFor({ state: "detached" });
    await settled(page);
  };
  await note("Front", "FRONT NOTE", 1);
  await note("Top", "TOP NOTE", 2);
  await navigator.getByText("Front", { exact: true }).dblclick();
  await navigator.getByText("Front (Work)").waitFor();
  await settled(page);
  await tab(page, "PMI");
  await button(page, "Rapid").click();
  const rapid = page.getByRole("dialog", { name: "Rapid Dimension" });
  await pick(page, /^edge:edge\(box:1:(ymin\|box:1:zmax|zmax\|box:1:ymin)\)/, 8);
  await page.waitForFunction(() => document.querySelector('[role="dialog"] [aria-label="Measured value"]')?.textContent?.trim() === "100");
  await rapid.getByRole("button", { name: "OK" }).click();
  await navigator.getByRole("treeitem", { name: /^Linear \(1\) \(100\)/ }).waitFor();
  if (await rapid.isVisible()) await rapid.getByRole("button", { name: "Cancel" }).click();
  await rapid.waitFor({ state: "detached" });
  await settled(page);
  await shot("part-notes");

  const sheet = page.getByTestId("drawing-sheet");
  const dialog = page.getByRole("dialog");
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
  const baseView = async (/** @type {string} */ orientation, /** @type {number} */ x, /** @type {number} */ y) => {
    await button(page, "Base View").click();
    await page.getByRole("dialog", { name: "Base View" }).waitFor();
    await dialog.getByLabel("Model View to Use").selectOption(orientation);
    await dialog.getByLabel("Scale").selectOption("1:1");
    await moveTo(x, y);
    await sheet.locator("[data-preview] [data-category]").first().waitFor({ state: "attached" });
    await clickSheet(x, y);
    await page.getByRole("dialog", { name: "Projected View" }).waitFor();
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    await page.mouse.move(5, 300);
    await sheet.locator(`[data-view-name^="${orientation.toUpperCase()}"] [data-category]`).first().waitFor({ state: "attached", timeout: 15000 });
    await settled(page);
  };
  const inherit = async (/** @type {string} */ name, /** @type {string} */ choice) => {
    const outline = await extent(`[data-view-name^="${name}"] > g`);
    await moveTo(outline.left + 3, outline.top + 2);
    const point = await at(outline.left + (outline.right - outline.left) / 2, outline.top - 2);
    await page.mouse.move(point.x, point.y, { steps: 3 });
    await page.mouse.click(point.x, point.y, { button: "right" });
    await page.getByRole("menu", { name: "Context menu" }).getByRole("menuitem", { name: "Settings…" }).click();
    await page.getByRole("dialog", { name: /^Settings/ }).waitFor();
    await dialog.getByLabel("Inherit PMI").selectOption(choice);
    return outline;
  };

  await baseView("front", 120, 190);
  await baseView("top", 290, 190);
  check((await sheet.locator("[data-pmi]").count()) === 0, "a new view should inherit no PMI");

  // The front view inherits the PMI of the Front model view: the front note, not the top one.
  const front = await inherit("FRONT", "modelView");
  await shot("settings");
  await dialog.getByRole("button", { name: "OK" }).click();
  const frontNote = sheet.locator('[data-view-name^="FRONT"] [data-pmi="Note (1)"]');
  await frontNote.waitFor({ state: "attached", timeout: 15000 });
  await page.mouse.move(5, 300);
  await settled(page);
  check((await frontNote.locator("text").first().textContent()) === "FRONT NOTE", "the front view should draw the text of the front note");
  check((await sheet.locator('[data-view-name^="FRONT"] [data-pmi="Note (2)"]').count()) === 0, "the front view should not inherit the note of the Top model view");
  const drawn = await extent('[data-view-name^="FRONT"] [data-pmi="Note (1)"]');
  check(Math.abs(drawn.left - front.left) < 1.5, `the front note should start where the origin of the part falls, ${drawn.left} against ${front.left}`);
  check(drawn.top <= front.bottom + 1.5 && drawn.top > front.bottom - 10, `the front note should hang below that corner, its top at ${drawn.top}, the view's bottom at ${front.bottom}`);
  const dimensionTexts = (/** @type {string} */ view) =>
    page.evaluate((name) => [...document.querySelectorAll(`[data-testid="drawing-sheet"] [data-view-name^="${name}"] [data-pmi="Linear (1)"] text`)].map((text) => text.textContent?.trim()), view);
  check((await dimensionTexts("FRONT")).includes("100"), `the front view should draw the dimension reading 100, not ${(await dimensionTexts("FRONT")).join(",")}`);

  // The top view inherits every PMI parallel to it: the top note only, the front one being seen edge-on.
  await inherit("TOP", "parallel");
  await dialog.getByRole("button", { name: "OK" }).click();
  const topNote = sheet.locator('[data-view-name^="TOP"] [data-pmi="Note (2)"]');
  await topNote.waitFor({ state: "attached", timeout: 15000 });
  await page.mouse.move(5, 300);
  await settled(page);
  check((await topNote.locator("text").first().textContent()) === "TOP NOTE", "the top view should draw the text of the top note");
  check((await sheet.locator('[data-view-name^="TOP"] [data-pmi="Note (1)"]').count()) === 0, "the top view should leave out the note seen edge-on");
  await shot("inherited");

  // File > Export: the SVG holds them.
  await file(page, "Export");
  const saved = page.waitForEvent("download");
  await page.getByRole("menu", { name: "Context menu" }).getByRole("menuitem", { name: "SVG", exact: true }).click();
  const svg = await readFile(await (await saved).path(), "utf8");
  check(svg.includes(">FRONT NOTE<") && svg.includes(">TOP NOTE<"), "the SVG should hold the inherited notes");

  // In the part, the block made 120 long and the front note deleted: back on the drawing, the front view follows.
  const windowTab = (/** @type {RegExp} */ name) => page.locator('[aria-label="Graphics windows"] [role="tab"]').filter({ hasText: name });
  await windowTab(/^model1\*?×?$/).click();
  await page.getByRole("tab", { name: "Part Navigator" }).click();
  const partNavigator = page.getByLabel("Part Navigator");
  await partNavigator.getByText("Block (1)", { exact: true }).dblclick();
  await page.getByRole("dialog", { name: "Block" }).waitFor();
  await field(page, "Length (XC)", "120");
  await button(page, "OK").click();
  await page.getByRole("dialog", { name: "Block" }).waitFor({ state: "detached" });
  await settled(page);
  await page.getByRole("tab", { name: "PMI Navigator" }).click();
  const frontRow = navigator.getByRole("treeitem", { name: /^Note \(1\) \(FRONT NOTE/ });
  await frontRow.click({ button: "right" });
  await page.getByRole("menu", { name: "Context menu" }).getByRole("menuitem", { name: "Delete" }).click();
  await frontRow.waitFor({ state: "detached" });
  await settled(page);
  await windowTab(/^model1_dwg/).click();
  await page.waitForFunction(
    () => [...document.querySelectorAll('[data-testid="drawing-sheet"] [data-view-name^="FRONT"] [data-pmi="Linear (1)"] text')].some((text) => text.textContent?.trim() === "120"),
    undefined,
    { timeout: 15000 },
  );
  await frontNote.waitFor({ state: "detached", timeout: 15000 });
  check((await topNote.count()) === 1, "the top view should still draw the top note");
  await page.mouse.move(5, 300);
  await settled(page);
  await shot("follows-part");
}
