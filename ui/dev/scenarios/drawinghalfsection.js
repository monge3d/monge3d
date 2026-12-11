// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { readFile } from "node:fs/promises";

import { button, check, field, file, more, okAndWait, settled, newFile, typePoint } from "./helpers.js";

/**
 * Section View methods Half and Revolved, and Detail View of type Rectangle by Center and
 * Corner, edited back to Circular: a block with two holes through it; a top view; SECTION A-A, half
 * of it cut on the right of the large hole, placed below; SECTION B-B, revolved about the large hole
 * through the small one, placed to the right; DETAIL C, a rectangle round the large hole, then
 * reopened from its right-click menu and turned into a circle; the SVG export holds the three labels.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function drawinghalfsection(page, shot) {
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
  const cylinder = async (/** @type {number} */ x, /** @type {number} */ y, /** @type {number} */ diameter, /** @type {string} */ name) => {
    await more(page, "Cylinder");
    await field(page, "Diameter", String(diameter));
    await field(page, "Height", "30");
    await typePoint(page, "Specify Point", [String(x), String(y), "0"], dialog);
    await dialog.getByLabel("Boolean", { exact: true }).selectOption("subtract");
    await okAndWait(page, name);
  };
  await cylinder(50, 30, 20, "Cylinder (2)");
  await cylinder(25, 15, 8, "Cylinder (3)");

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
  const onTop = (/** @type {string} */ query) => sheet.locator(`[data-view-name="TOP@1"] ${query}`);

  await button(page, "Base View").click();
  await dialog.getByLabel("Model View to Use").selectOption("top");
  await moveTo(150, 215);
  await sheet.locator("[data-preview] [data-category]").first().waitFor({ state: "attached" });
  await clickSheet(150, 215);
  await page.getByRole("dialog", { name: "Projected View" }).waitFor();
  await page.keyboard.press("Escape");
  await page.waitForFunction(() => document.querySelectorAll('[data-testid="drawing-sheet"] [data-view-name="TOP@1"] [data-category]').length > 4);
  const top = await extent('[data-view-name="TOP@1"] > g');
  const sheetOf = (/** @type {number} */ x, /** @type {number} */ y) => [top.left + x, top.bottom + y];
  const large = sheetOf(50, 30);
  const small = sheetOf(25, 15);

  // SECTION A-A, Half: the cut point snapped to the centre of the large hole, the right half cut, placed below.
  await page.mouse.click(5, 300);
  await clickSheet(top.left + 5, top.bottom + 5);
  await button(page, "Section View").click();
  await page.getByRole("dialog", { name: "Section View" }).waitFor();
  await dialog.getByLabel("Method").selectOption("half");
  await dialog.getByLabel("Sectioned Half").selectOption("high");
  await moveTo(large[0] + 0.4, large[1] - 0.3);
  await sheet.locator('[data-section-preview] [data-snap="center"]').waitFor({ state: "attached" });
  await clickSheet(large[0] + 0.4, large[1] - 0.3);
  await moveTo(150, 145);
  await moveTo(150, 150);
  await sheet.locator("[data-preview] [data-category]").first().waitFor({ state: "attached" });
  await shot("half-placing");
  await clickSheet(150, 150);
  await page.waitForFunction(() => document.querySelectorAll('[data-testid="drawing-sheet"] [data-view-type="section"] [data-layer="HATCH"]').length > 5, undefined, { timeout: 20000 });
  await page.waitForFunction(() => document.querySelectorAll('[data-testid="drawing-sheet"] [data-view-name="TOP@1"] polygon[data-layer="SECTION"]').length === 1, undefined, { timeout: 15000 });
  check((await onTop('[data-layer="SECTION"]').filter({ hasText: "A" }).count()) === 1, "a half section line should carry one letter");
  const halfView = await extent('[data-view-name="SECTION@2"] > g');
  const hatched = await page.evaluate(() => {
    const lines = [...document.querySelectorAll('[data-testid="drawing-sheet"] [data-view-name="SECTION@2"] [data-layer="HATCH"]')];
    return lines.map((line) => /** @type {SVGGraphicsElement} */ (line).getBBox().x);
  });
  check(hatched.every((x) => x >= halfView.left + 50 - 0.5), "only the right half of SECTION A-A should be hatched");

  // SECTION B-B, Revolved: the rotation point at the large hole, the second leg through the small one, placed to the right.
  await dialog.getByLabel("Method").selectOption("revolved");
  await clickSheet(large[0], large[1]);
  await dialog.locator("[data-section-points]").getByText("Pick a point of the second leg").waitFor();
  await clickSheet(small[0], small[1]);
  await moveTo(265, 210);
  await moveTo(270, 215);
  await sheet.locator("[data-preview] [data-category]").first().waitFor({ state: "attached" });
  await shot("revolved-placing");
  await clickSheet(270, 215);
  await page.waitForFunction(() => [...document.querySelectorAll('[data-testid="drawing-sheet"] [data-view-type="section"] text')].some((text) => text.textContent === "SECTION B-B"), undefined, { timeout: 20000 });
  await page.waitForFunction(() => document.querySelectorAll('[data-testid="drawing-sheet"] [data-view-name="TOP@1"] polygon[data-layer="SECTION"]').length === 3, undefined, { timeout: 15000 });
  await dialog.getByRole("button", { name: "Close", exact: true }).last().click();
  await page.mouse.move(5, 300);
  await settled(page);
  await shot("two-sections");

  // DETAIL C, Rectangle by Center and Corner, round the large hole, at 2:1.
  const grab = await at(top.left + 5, top.bottom + 5);
  await page.mouse.click(grab.x, grab.y, { button: "right" });
  await page.getByRole("menu", { name: "Context menu" }).getByRole("menuitem", { name: "Add Detail View" }).click();
  await page.getByRole("dialog", { name: "Detail View" }).waitFor();
  await dialog.getByLabel("Type", { exact: true }).selectOption("centerCorner");
  await clickSheet(large[0], large[1]);
  await dialog.locator("[data-detail-step]").getByText("Pick a corner").waitFor();
  await clickSheet(large[0] + 16, large[1] + 12);
  await moveTo(325, 130);
  await moveTo(330, 135);
  await shot("rectangle-placing");
  await clickSheet(330, 135);
  await page.waitForFunction(() => document.querySelectorAll('[data-testid="drawing-sheet"] [data-view-type="detail"] [data-category]').length > 0, undefined, { timeout: 20000 });
  await dialog.getByRole("button", { name: "Close", exact: true }).last().click();
  await page.mouse.move(5, 300);
  await settled(page);
  check((await sheet.locator('[data-view-type="detail"] text').filter({ hasText: "DETAIL C (2:1)" }).count()) === 1, "the detail view should be labelled DETAIL C (2:1)");
  const closedOnTop = async () => onTop('path[data-layer="SECTION"]').evaluateAll((paths) => paths.filter((path) => (path.getAttribute("d") ?? "").endsWith("Z")).length);
  check((await closedOnTop()) === 1, "the rectangle should be drawn on the parent");
  for (const name of ['Half Section "SECTION@2"', 'Revolved Section "SECTION@3"', 'Detail "DETAIL@4"']) {
    check((await navigator.getByText(name, { exact: true }).count()) === 1, `the Part Navigator should list ${name}`);
  }
  await shot("rectangle");

  // Reopened from its right-click menu: Circular, a centre and a radius, OK.
  const detail = await extent('[data-view-type="detail"] > g');
  const inside = await at((detail.left + detail.right) / 2, detail.top - 3);
  await page.mouse.click(inside.x, inside.y, { button: "right" });
  await page.getByRole("menu", { name: "Context menu" }).getByRole("menuitem", { name: "Edit…" }).click();
  await page.getByRole("dialog", { name: "Detail View" }).waitFor();
  await dialog.getByLabel("Type", { exact: true }).selectOption("circular");
  await clickSheet(large[0], large[1]);
  await clickSheet(large[0] + 14, large[1]);
  await dialog.getByRole("button", { name: "OK" }).click();
  await page.waitForFunction(() => document.querySelectorAll('[data-testid="drawing-sheet"] [data-view-name="TOP@1"] circle[data-layer="SECTION"]').length === 1, undefined, { timeout: 15000 });
  check((await closedOnTop()) === 0, "the rectangle should have given way to the circle");
  await page.mouse.move(5, 300);
  await settled(page);
  await sheet.locator('g[aria-label="Frame"]').waitFor({ state: "attached" });
  await shot("edited");

  await file(page, "Export");
  const saved = page.waitForEvent("download");
  await page.getByRole("menu", { name: "Context menu" }).getByRole("menuitem", { name: "SVG", exact: true }).click();
  const content = await readFile(await (await saved).path(), "utf8");
  check(content.includes(">SECTION A-A</text>") && content.includes(">SECTION B-B</text>") && content.includes(">DETAIL C (2:1)</text>"), "the SVG should hold the three labels");
}
