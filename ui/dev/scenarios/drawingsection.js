// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { readFile } from "node:fs/promises";

import { button, check, field, file, more, okAndWait, settled, newFile, typePoint } from "./helpers.js";

/**
 * Section and detail views, as Section View (Simple/Stepped, dynamic section line) and Detail
 * View (Circular): a block with a hole through it and a blind pocket; a top view; SECTION A-A, a
 * simple cut through the pocket placed below, the cut point snapped to its centre; SECTION B-B, a
 * stepped cut through the hole and the pocket placed to the right; DETAIL C of the section A-A at
 * 2:1, from the right-click menu of the view; SECTION B-B edited by the handles of its line; the SVG
 * export holds the hatch and the labels.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function drawingsection(page, shot) {
  const navigator = page.getByLabel("Part Navigator");
  const dialog = page.getByRole("dialog");
  const sheet = page.getByTestId("drawing-sheet");
  await navigator.getByText("The part is empty").waitFor();
  await settled(page);

  await more(page, "Block");
  await field(page, "Length (XC)", "100");
  await field(page, "Width (YC)", "60");
  await field(page, "Height (ZC)", "30");
  await okAndWait(page, "Block (1)");
  const cylinder = async (/** @type {number} */ x, /** @type {number} */ y, /** @type {number} */ z, /** @type {number} */ diameter, /** @type {number} */ height, /** @type {string} */ name) => {
    await more(page, "Cylinder");
    await field(page, "Diameter", String(diameter));
    await field(page, "Height", String(height));
    await typePoint(page, "Specify Point", [String(x), String(y), String(z)], dialog);
    await dialog.getByLabel("Boolean", { exact: true }).selectOption("subtract");
    await okAndWait(page, name);
  };
  // A hole through, and a pocket 15 deep from the top.
  await cylinder(25, 20, 0, 12, 30, "Cylinder (2)");
  await cylinder(70, 40, 15, 20, 15, "Cylinder (3)");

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

  // The top view, centred at (150, 215), clear of the dialog: the block spans x 100 to 200 and y 185 to 245 of the sheet.
  await button(page, "Base View").click();
  await dialog.getByLabel("Model View to Use").selectOption("top");
  await moveTo(150, 215);
  await sheet.locator("[data-preview] [data-category]").first().waitFor({ state: "attached" });
  await clickSheet(150, 215);
  await page.getByRole("dialog", { name: "Projected View" }).waitFor();
  await page.keyboard.press("Escape");
  await page.waitForFunction(() => document.querySelectorAll('[data-testid="drawing-sheet"] [data-view-name="TOP@1"] [data-category]').length > 4);
  const top = await extent('[data-view-name="TOP@1"] > g');
  check(Math.abs(top.right - top.left - 100) < 0.5 && Math.abs(top.top - top.bottom - 60) < 0.5, `the top view should be 100 x 60, got ${top.right - top.left} x ${top.top - top.bottom}`);
  const sheetOf = (/** @type {number} */ x, /** @type {number} */ y) => [top.left + x, top.bottom + y];

  // SECTION A-A: the view selected is the parent, the cut point snapped to the centre of the pocket, the view placed below.
  await page.mouse.click(5, 300);
  await clickSheet(top.left + 5, top.bottom + 5);
  await button(page, "Section View").click();
  await page.getByRole("dialog", { name: "Section View" }).waitFor();
  await dialog.locator("[data-parent-view]").getByText("TOP@1").waitFor();
  const pocket = sheetOf(70, 40);
  await moveTo(pocket[0] + 0.4, pocket[1] - 0.3);
  await sheet.locator('[data-section-preview] [data-snap="center"]').waitFor({ state: "attached" });
  await shot("cut-point-snap");
  await clickSheet(pocket[0] + 0.4, pocket[1] - 0.3);
  await moveTo(150, 145);
  await moveTo(150, 150);
  await sheet.locator("[data-preview] [data-category]").first().waitFor({ state: "attached" });
  await shot("section-placing");
  await clickSheet(150, 150);
  await page.waitForFunction(() => document.querySelectorAll('[data-testid="drawing-sheet"] [data-view-type="section"] [data-layer="HATCH"]').length > 10, undefined, { timeout: 20000 });
  check((await sheet.locator('[data-view-type="section"] text').filter({ hasText: "SECTION A-A" }).count()) === 1, "the section view should be labelled SECTION A-A");
  await page.waitForFunction(() => document.querySelectorAll('[data-testid="drawing-sheet"] [data-view-name="TOP@1"] [data-layer="SECTION"]').length > 0, undefined, { timeout: 15000 });
  check((await sheet.locator('[data-view-name="TOP@1"] [data-layer="SECTION"]').filter({ hasText: "A" }).count()) === 2, "the section line should carry its letter at both ends");
  check((await sheet.locator('[data-view-name="TOP@1"] polygon[data-layer="SECTION"]').count()) === 2, "the section line should have two arrows on the parent");

  // SECTION B-B, stepped: the hole, then the pocket, then a click to the right of the parent.
  await dialog.getByLabel("Method").selectOption("stepped");
  const hole = sheetOf(25, 20);
  await clickSheet(hole[0], hole[1]);
  await clickSheet(pocket[0], pocket[1]);
  await dialog.locator("[data-section-points]").getByText("2 points").waitFor();
  await moveTo(265, 210);
  await moveTo(270, 215);
  await sheet.locator("[data-preview] [data-category]").first().waitFor({ state: "attached" });
  await shot("stepped-placing");
  await clickSheet(270, 215);
  await page.waitForFunction(() => document.querySelectorAll('[data-testid="drawing-sheet"] [data-view-type="section"]').length === 2, undefined, { timeout: 20000 });
  await page.waitForFunction(() => [...document.querySelectorAll('[data-testid="drawing-sheet"] [data-view-type="section"] text')].some((text) => text.textContent === "SECTION B-B"), undefined, { timeout: 20000 });
  await dialog.getByRole("button", { name: "Close", exact: true }).last().click();
  await page.mouse.move(5, 300);
  await settled(page);
  await shot("two-sections");

  // DETAIL C of SECTION A-A, from the right-click menu of the view: centre at the floor of the pocket, a radius, placed at 2:1.
  const sectionA = await extent('[data-view-name="SECTION@2"] > g');
  await moveTo(sectionA.left + 70, sectionA.top - 5);
  const point = await at(sectionA.left + 70, sectionA.top - 5);
  await page.mouse.click(point.x, point.y, { button: "right" });
  await page.getByRole("menu", { name: "Context menu" }).getByRole("menuitem", { name: "Add Detail View" }).click();
  await page.getByRole("dialog", { name: "Detail View" }).waitFor();
  // Below a top view, the section is seen from +y with z down: the pocket opens at its bottom, its floor halfway up.
  const floor = [sectionA.left + 60, (sectionA.top + sectionA.bottom) / 2];
  await clickSheet(floor[0], floor[1]);
  await dialog.locator("[data-detail-step]").getByText("Pick a point of the boundary").waitFor();
  await moveTo(floor[0] + 9, floor[1]);
  await clickSheet(floor[0] + 10, floor[1]);
  await moveTo(315, 130);
  await moveTo(320, 135);
  await shot("detail-placing");
  await clickSheet(320, 135);
  await page.waitForFunction(() => document.querySelectorAll('[data-testid="drawing-sheet"] [data-view-type="detail"] [data-category]').length > 0, undefined, { timeout: 20000 });
  await dialog.getByRole("button", { name: "Close", exact: true }).last().click();
  await page.mouse.move(5, 300);
  await settled(page);
  check((await sheet.locator('[data-view-type="detail"] text').filter({ hasText: "DETAIL C (2:1)" }).count()) === 1, "the detail view should be labelled DETAIL C (2:1)");
  check((await sheet.locator('[data-view-type="detail"] [data-layer="HATCH"]').count()) > 0, "the detail of a section should carry its hatch");
  for (const name of ['Section "SECTION@2"', 'Section "SECTION@3"', 'Detail "DETAIL@4"']) {
    check((await navigator.getByText(name, { exact: true }).count()) === 1, `the Part Navigator should list ${name}`);
  }
  await shot("detail");

  // Section A-A dragged: it stays below its parent, its detail stays where it was put.
  const detailBefore = await extent('[data-view-type="detail"] > g');
  const grab = await at(sectionA.left + 10, (sectionA.top + sectionA.bottom) / 2);
  await page.mouse.move(grab.x, grab.y);
  await page.mouse.down();
  const away = await at(sectionA.left + 40, (sectionA.top + sectionA.bottom) / 2 - 20);
  await page.mouse.move(away.x, away.y, { steps: 6 });
  await page.mouse.up();
  await page.waitForFunction((top) => {
    const host = document.querySelector('[data-testid="drawing-sheet"]');
    const height = Number(host?.getAttribute("data-sheet-size")?.split("x")[1]);
    const box = /** @type {SVGGraphicsElement | null} */ (host?.querySelector('[data-view-name="SECTION@2"] > g'))?.getBBox();
    return box && !host?.querySelector('[data-view-name="SECTION@2"][transform]') && height - box.y < top - 15;
  }, sectionA.top, { timeout: 15000 });
  const movedA = await extent('[data-view-name="SECTION@2"] > g');
  check(Math.abs(movedA.left - sectionA.left) < 0.5 && movedA.top < sectionA.top - 15, "section A-A should move down only, aligned with its parent");
  await page.waitForFunction(() => document.querySelectorAll('[data-testid="drawing-sheet"] [data-view-type="detail"] [data-category]').length > 0, undefined, { timeout: 15000 });
  const detailAfter = await extent('[data-view-type="detail"] > g');
  check(Math.abs(detailAfter.left - detailBefore.left) < 0.5, `the detail view should stay where it was put: ${JSON.stringify([detailBefore, detailAfter])}`);
  await page.mouse.move(5, 300);
  await shot("section-moved");

  // SECTION B-B edited by the handles of its line: a segment dragged, one added then deleted, the arrows turned over.
  const sectionB = await extent('[data-view-name="SECTION@3"] > g');
  const inB = await at((sectionB.left + sectionB.right) / 2, (sectionB.top + sectionB.bottom) / 2);
  await page.mouse.click(inB.x, inB.y, { button: "right" });
  await page.getByRole("menu", { name: "Context menu" }).getByRole("menuitem", { name: "Edit…" }).click();
  await page.getByRole("dialog", { name: "Section View" }).waitFor();
  await sheet.locator('[data-section-handle="1"]').waitFor({ state: "attached" });
  check((await sheet.locator("[data-section-arrows]").count()) === 1, "the section line edited should show a handle for its arrows");
  await shot("line-handles");
  const centreOf = async (/** @type {string} */ selector) => {
    const box = await sheet.locator(selector).boundingBox();
    if (!box) throw new Error(`no ${selector} on the sheet`);
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  };
  const dragFrom = async (/** @type {string} */ selector, /** @type {{x: number, y: number}} */ to) => {
    const from = await centreOf(selector);
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(to.x, to.y, { steps: 6 });
    await page.mouse.up();
    await settled(page);
  };
  const viewOutline = async () => JSON.stringify(await extent('[data-view-name="SECTION@3"] > g'));
  const before = await viewOutline();
  // The pocket segment moved 6 mm off its centre: the section cuts the pocket narrower and the view follows.
  await dragFrom('[data-section-handle="1"]', await at(pocket[0] + 6, pocket[1] + 2));
  await page.waitForFunction(() => document.querySelectorAll('[data-testid="drawing-sheet"] [data-view-name="SECTION@3"] [data-layer="HATCH"]').length > 0, undefined, { timeout: 20000 });
  await shot("segment-moved");
  await dialog.getByLabel("Segments").selectOption("add");
  const between = sheetOf(48, 50);
  await clickSheet(between[0], between[1]);
  await dialog.locator("[data-section-points]").getByText("3 points").waitFor();
  await sheet.locator('[data-section-handle="2"]').waitFor({ state: "attached" });
  await settled(page);
  await shot("segment-added");
  await dialog.getByLabel("Segments").selectOption("remove");
  const added = await centreOf('[data-section-handle="2"]');
  await page.mouse.click(added.x, added.y);
  await dialog.locator("[data-section-points]").getByText("2 points").waitFor();
  await settled(page);
  // The arrows dragged across the line: the cut direction turns over.
  const arrows = await centreOf("[data-section-arrows]");
  const lineStart = await centreOf('[data-section-handle="0"]');
  await dragFrom("[data-section-arrows]", { x: 2 * lineStart.x - arrows.x, y: arrows.y });
  await dialog.getByLabel("Reverse Cut Direction").isChecked().then((reversed) => check(reversed, "dragging the arrows across the line should reverse the cut"));
  await page.waitForFunction(() => document.querySelectorAll('[data-testid="drawing-sheet"] [data-view-name="SECTION@3"] [data-layer="HATCH"]').length > 0, undefined, { timeout: 20000 });
  await shot("arrows-turned");
  check((await viewOutline()) !== before, "the section view should follow its line");
  await okAndWait(page, 'Section "SECTION@3"');
  await page.mouse.move(5, 300);
  await settled(page);

  // File > Export > SVG: the hatch, the section lines and the labels are in the file.
  await file(page, "Export");
  const saved = page.waitForEvent("download");
  await page.getByRole("menu", { name: "Context menu" }).getByRole("menuitem", { name: "SVG", exact: true }).click();
  const content = await readFile(await (await saved).path(), "utf8");
  check(content.includes('<g id="HATCH"') && content.includes(">SECTION A-A</text>") && content.includes(">SECTION B-B</text>") && content.includes(">DETAIL C (2:1)</text>"), "the SVG should hold the hatch and the labels");
  check(/stroke-dasharray="[\d.]+ [\d.]+ [\d.]+ [\d.]+"/.test(content), "the SVG should draw the section lines long dashed dotted");
}
