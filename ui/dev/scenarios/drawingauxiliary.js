// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { readFile } from "node:fs/promises";

import { button, check, field, file, more, okAndWait, settled, newFile, typePoint } from "./helpers.js";

/**
 * Auxiliary view (Projected View along an inclined hinge line) and Point to Point section: a
 * block with two holes through it; a top view; Projected View with the hinge inferred from the cursor
 * down and to the left, snapped to 45 degrees, which makes VIEW A with its arrow on the parent; Section
 * View, Point to Point, through both holes, placed to the right, unfolded into one plane; the auxiliary
 * view reopened from its right-click menu with a hinge of 120 degrees; the SVG export holds both labels.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function drawingauxiliary(page, shot) {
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

  // The top view; Projected View chains from it, the hinge inferred down and to the left: an auxiliary view.
  await button(page, "Base View").click();
  await dialog.getByLabel("Model View to Use").selectOption("top");
  await moveTo(190, 215);
  await sheet.locator("[data-preview] [data-category]").first().waitFor({ state: "attached" });
  await clickSheet(190, 215);
  await page.getByRole("dialog", { name: "Projected View" }).waitFor();
  await page.waitForFunction(() => document.querySelectorAll('[data-testid="drawing-sheet"] [data-view-name="TOP@1"] [data-category]').length > 4);
  await moveTo(100, 125);
  await moveTo(95, 120);
  await sheet.locator("[data-preview] [data-category]").first().waitFor({ state: "attached" });
  await shot("auxiliary-placing");
  await clickSheet(95, 120);
  await page.waitForFunction(() => [...document.querySelectorAll('[data-testid="drawing-sheet"] text')].some((text) => text.textContent === "VIEW A"), undefined, { timeout: 20000 });
  await dialog.getByRole("button", { name: "Close", exact: true }).last().click();
  check((await onTop('[data-layer="SECTION"]').filter({ hasText: "A" }).count()) === 1, "the parent should carry the letter of the auxiliary view's arrow");
  check((await navigator.getByText('Auxiliary "ORTHO@2"', { exact: true }).count()) === 1, "the Part Navigator should list the auxiliary view");
  await page.mouse.move(5, 300);
  await settled(page);
  await shot("auxiliary");

  // SECTION B-B, Point to Point: from the lower edge through the small hole and the large one to the upper edge.
  const top = await extent('[data-view-name="TOP@1"] > g');
  const sheetOf = (/** @type {number} */ x, /** @type {number} */ y) => [top.left + x, top.bottom + y];
  await page.mouse.click(5, 300);
  await clickSheet(top.left + 5, top.bottom + 5);
  await button(page, "Section View").click();
  await page.getByRole("dialog", { name: "Section View" }).waitFor();
  await dialog.getByLabel("Method").selectOption("pointToPoint");
  for (const [x, y] of [
    [25, 2],
    [25, 15],
    [50, 30],
    [50, 58],
  ]) {
    const [sx, sy] = sheetOf(x, y);
    await clickSheet(sx, sy);
  }
  await dialog.locator("[data-section-points]").getByText("4 points").waitFor();
  await moveTo(330, 200);
  await moveTo(335, 205);
  await shot("point-to-point-placing");
  await clickSheet(335, 205);
  await page.waitForFunction(() => document.querySelectorAll('[data-testid="drawing-sheet"] [data-view-type="section"] [data-layer="HATCH"]').length > 5, undefined, { timeout: 20000 });
  await dialog.getByRole("button", { name: "Close", exact: true }).last().click();
  check((await sheet.locator('[data-view-type="section"] text').filter({ hasText: "SECTION B-B" }).count()) === 1, "the section should be labelled SECTION B-B");
  check((await onTop('[data-layer="SECTION"]').filter({ hasText: "B" }).count()) === 2, "the point to point line should carry two letters");
  check((await navigator.getByText('Point to Point Section "SECTION@3"', { exact: true }).count()) === 1, "the Part Navigator should list the point to point section");
  await page.mouse.move(5, 300);
  await settled(page);
  await shot("point-to-point");

  // The auxiliary view reopened from its right-click menu: a hinge of 120 degrees, OK.
  const aux = await extent('[data-view-name="ORTHO@2"] > g');
  const inside = await at((aux.left + aux.right) / 2, (aux.top + aux.bottom) / 2);
  await page.mouse.click(inside.x, inside.y, { button: "right" });
  await page.getByRole("menu", { name: "Context menu" }).getByRole("menuitem", { name: "Edit…" }).click();
  await page.getByRole("dialog", { name: "Projected View" }).waitFor();
  await dialog.locator("[data-hinge-angle]").fill("120");
  await dialog.getByRole("button", { name: "OK" }).click();
  await page.getByRole("dialog", { name: "Projected View" }).waitFor({ state: "detached" });
  await page.mouse.move(5, 300);
  await settled(page);
  await page.waitForFunction(() => document.querySelectorAll('[data-testid="drawing-sheet"] [data-view-name="ORTHO@2"] [data-category]').length > 3 && document.querySelectorAll('[data-testid="drawing-sheet"] [data-view-type="section"] [data-layer="HATCH"]').length > 5, undefined, { timeout: 30000 });
  const turned = await extent('[data-view-name="ORTHO@2"] > g');
  check(Math.abs(turned.right - turned.left - (aux.right - aux.left)) > 1, "a new hinge line should turn the auxiliary view");
  await shot("edited");

  await file(page, "Export");
  const saved = page.waitForEvent("download");
  await page.getByRole("menu", { name: "Context menu" }).getByRole("menuitem", { name: "SVG", exact: true }).click();
  const content = await readFile(await (await saved).path(), "utf8");
  check(content.includes(">VIEW A</text>") && content.includes(">SECTION B-B</text>"), "the SVG should hold both labels");
}
