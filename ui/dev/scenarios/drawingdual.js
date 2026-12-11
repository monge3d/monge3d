// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, check, field, more, okAndWait, settled, newFile } from "./helpers.js";

/**
 * Cylindrical and dual dimensions, and a weld on both sides: a cylinder seen side on in a front
 * view; Linear with the Cylindrical method between its two silhouettes reads Ø30; Edit Dimension
 * writes the inches after it, then Edit Sheet puts them below every dimension by default; a weld
 * symbol on both sides carries a fillet above and below its reference line.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function drawingdual(page, shot) {
  const navigator = page.getByLabel("Part Navigator");
  const dialog = page.getByRole("dialog");
  const sheet = page.getByTestId("drawing-sheet");
  const menu = page.getByRole("menu", { name: "Context menu" });
  await navigator.getByText("The part is empty").waitFor();
  await settled(page);

  await more(page, "Cylinder");
  await field(page, "Diameter", "30");
  await field(page, "Height", "40");
  await okAndWait(page, "Cylinder (1)");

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
  const cylindrical = sheet.locator('[data-dimension-type="cylindrical"]');
  const secondary = cylindrical.locator("[data-dimension-part]").filter({ hasText: "[1.181]" });

  // The front view: the cylinder side on, its two silhouettes upright.
  await button(page, "Base View").click();
  await dialog.getByLabel("Model View to Use").selectOption("front");
  await moveTo(150, 170);
  await sheet.locator("[data-preview] [data-category]").first().waitFor({ state: "attached" });
  await clickSheet(150, 170);
  await page.getByRole("dialog", { name: "Projected View" }).waitFor();
  await page.keyboard.press("Escape");
  await page.mouse.move(5, 300);
  await page.waitForFunction(() => document.querySelectorAll('[data-testid="drawing-sheet"] [data-view-name="FRONT@1"] [data-category]').length > 2);
  const front = await extent('[data-view-name="FRONT@1"] > g');
  const middle = (front.bottom + front.top) / 2;

  // Linear, Cylindrical: the left silhouette, the right one, the text above.
  await button(page, "Linear").click();
  await page.getByRole("dialog", { name: "Linear Dimension" }).getByLabel("Method").first().selectOption("cylindrical");
  await moveTo(front.left, middle);
  await sheet.locator('[data-pick="curve"]').waitFor({ state: "attached" });
  await clickSheet(front.left, middle);
  await clickSheet(front.right, middle + 4);
  await moveTo((front.left + front.right) / 2, front.top + 12);
  await sheet.locator("[data-dimension-preview] [data-arrow]").first().waitFor({ state: "attached" });
  await clickSheet((front.left + front.right) / 2, front.top + 12);
  await cylindrical.waitFor({ state: "attached" });
  check((await cylindrical.getAttribute("data-text")) === "Ø30", `the cylinder should read Ø30, got ${await cylindrical.getAttribute("data-text")}`);
  await dialog.getByRole("button", { name: "Close", exact: true }).last().click();
  await page.mouse.move(5, 300);
  await settled(page);
  await shot("cylindrical");

  // Edit Dimension: the inches written after the millimetres.
  await cylindrical.locator("[data-dimension-text]").click({ button: "right" });
  await menu.getByRole("menuitem", { name: "Edit…", exact: true }).click();
  await page.getByRole("dialog", { name: "Edit Dimension" }).waitFor();
  await dialog.getByLabel("Secondary Units").selectOption("after");
  await shot("dual-dialog");
  await button(page, "OK").click();
  await secondary.waitFor({ state: "attached" });
  const textBox = await cylindrical.locator("[data-dimension-text]").boundingBox();
  const afterBox = await secondary.boundingBox();
  check(Boolean(textBox && afterBox && afterBox.x > textBox.x + textBox.width - 1 && Math.abs(afterBox.y - textBox.y) < 3), "the inches should be written after the millimetres, on their line");
  await page.mouse.move(5, 300);
  await settled(page);
  await shot("dual-after");

  // Edit Sheet: dual dimensions below by default; the dimension made to follow the sheet again.
  await button(page, "Edit Sheet").click();
  await page.getByRole("dialog", { name: "Edit Sheet" }).waitFor();
  await dialog.getByLabel("Dual Dimensions").selectOption("below");
  await button(page, "OK").click();
  await page.getByRole("dialog", { name: "Edit Sheet" }).waitFor({ state: "detached" });
  await cylindrical.locator("[data-dimension-text]").click({ button: "right" });
  await menu.getByRole("menuitem", { name: "Edit…", exact: true }).click();
  await page.getByRole("dialog", { name: "Edit Dimension" }).waitFor();
  await dialog.getByLabel("Secondary Units").selectOption("");
  await button(page, "OK").click();
  await page.waitForFunction(() => {
    const dimension = document.querySelector('[data-testid="drawing-sheet"] [data-dimension-type="cylindrical"]');
    const main = dimension?.querySelector("[data-dimension-text]")?.getBoundingClientRect();
    const part = [...(dimension?.querySelectorAll("[data-dimension-part]") ?? [])].find((one) => one.textContent === "[1.181]")?.getBoundingClientRect();
    // Font boxes overlap by their descent: below means its top under the middle of the value.
    return Boolean(main && part && part.top > (main.top + main.bottom) / 2);
  }, undefined, { timeout: 15000 });
  await page.mouse.move(5, 300);
  await settled(page);
  await shot("dual-below");

  // A weld on both sides: a fillet each side of the reference line, no dashed identification line.
  await button(page, "Weld Symbol").click();
  await page.getByRole("dialog", { name: "Weld Symbol" }).waitFor();
  await dialog.getByLabel("Side").selectOption("both");
  await field(page, "Other Side Size", "a4");
  await shot("weld-both-dialog");
  await clickSheet(260, 160);
  await moveTo(272, 175);
  await sheet.locator("[data-annotation-preview] [data-item]").first().waitFor({ state: "attached" });
  await clickSheet(272, 175);
  await page.waitForFunction(() => document.querySelectorAll('[data-testid="drawing-sheet"] [data-annotation-kind="weld"]').length === 1, undefined, { timeout: 15000 });
  await dialog.getByRole("button", { name: "Close", exact: true }).last().click();
  await page.mouse.move(5, 300);
  await settled(page);
  const weld = sheet.locator('[data-annotation-kind="weld"]');
  check((await weld.getByText("a4", { exact: true }).count()) === 1 && (await weld.getByText("a5", { exact: true }).count()) === 1, "the weld should carry the size of each side");
  await shot("weld-both");
}
