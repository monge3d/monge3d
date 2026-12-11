// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, check, field, more, okAndWait, settled, newFile } from "./helpers.js";

/**
 * GD&T of Drafting on a drilled block: datum targets (a point on an edge, a hatched circular area
 * inside a face, a line), a composite position frame and stacked frames with the modifiers U, CZ,
 * F, P and a between indicator, listed in the Part Navigator and undone.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function drawinggdt(page, shot) {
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
  const count = async (/** @type {number} */ expected) => page.waitForFunction((n) => document.querySelectorAll('[data-testid="drawing-sheet"] [data-annotation]').length === n, expected, { timeout: 15000 });
  const closeDialog = async () => {
    await dialog.getByRole("button", { name: "Close", exact: true }).last().click();
    await page.mouse.move(5, 300);
  };

  await button(page, "Base View").click();
  await dialog.getByLabel("Model View to Use").selectOption("front");
  await moveTo(200, 170);
  await sheet.locator("[data-preview] [data-category]").first().waitFor({ state: "attached" });
  await clickSheet(200, 170);
  await page.getByRole("dialog", { name: "Projected View" }).waitFor();
  await page.keyboard.press("Escape");
  await page.mouse.move(5, 300);
  await page.waitForFunction(() => document.querySelectorAll('[data-testid="drawing-sheet"] [data-view-name="FRONT@1"] [data-category]').length >= 4);
  await page.waitForTimeout(300);
  const front = await extent('[data-view-name="FRONT@1"] > g');
  const middle = (front.left + front.right) / 2;

  // Datum targets: A1 a point on the bottom edge, A2 a circular area inside the face, A3 a line on the top edge.
  await button(page, "Datum Target").click();
  await page.getByRole("dialog", { name: "Datum Target" }).waitFor();
  // The edge highlighted under the cursor before the click, as a pick needs.
  await moveTo(front.left + 15, front.bottom);
  await sheet.locator('[data-annotation-command] [data-pick="curve"]').waitFor({ state: "attached" });
  await clickSheet(front.left + 15, front.bottom);
  await moveTo(front.left + 5, front.bottom - 25);
  await sheet.locator("[data-annotation-preview] [data-item]").first().waitFor({ state: "attached" });
  await clickSheet(front.left + 5, front.bottom - 25);
  await count(1);
  await dialog.getByLabel("Type", { exact: true }).selectOption("area");
  await field(page, "Diameter", "10");
  await field(page, "Target Number", "2");
  await clickSheet(middle, (front.bottom + front.top) / 2);
  await clickSheet(middle + 45, (front.bottom + front.top) / 2 + 40);
  await count(2);
  await dialog.getByLabel("Type", { exact: true }).selectOption("line");
  await field(page, "Length", "30");
  await field(page, "Target Number", "3");
  await clickSheet(front.right - 20, front.top);
  await clickSheet(front.right + 10, front.top + 22);
  await count(3);
  await dialog.getByLabel("Type", { exact: true }).selectOption("area");
  await field(page, "Target Number", "2");
  await field(page, "Diameter", "abc");
  await clickSheet(middle - 20, (front.bottom + front.top) / 2);
  await clickSheet(middle - 50, front.top + 30);
  await dialog.getByText(/a decimal number/).waitFor();
  await closeDialog();

  // A composite position: 0.5 to A B C over 0.1 to A B, then stacked frames with modifiers and a between indicator.
  await button(page, "Feature Control Frame").click();
  await page.getByRole("dialog", { name: "Feature Control Frame" }).waitFor();
  await dialog.getByLabel("Characteristic", { exact: true }).selectOption("position");
  await field(page, "Tolerance", "0.5");
  await dialog.getByLabel("Material Condition").selectOption("M");
  await dialog.getByLabel("Primary Datum", { exact: true }).fill("A");
  await dialog.getByLabel("Secondary Datum", { exact: true }).fill("B");
  await dialog.getByLabel("Tertiary Datum", { exact: true }).fill("C");
  await dialog.getByLabel("Frame", { exact: true }).selectOption("composite");
  await dialog.getByLabel("Row 2 Zone").selectOption("diameter");
  await dialog.getByLabel("Row 2 Tolerance").fill("0.1");
  await dialog.getByLabel("Row 2 Material").selectOption("M");
  await dialog.getByLabel("Row 2 Datum 1").fill("A");
  await dialog.getByLabel("Row 2 Datum 2").fill("B");
  await moveTo(290, 265);
  await sheet.locator("[data-annotation-preview] [data-item]").first().waitFor({ state: "attached" });
  await clickSheet(290, 265);
  await count(4);

  await dialog.getByLabel("Frame", { exact: true }).selectOption("single");
  await dialog.getByRole("button", { name: "Remove Row 2" }).click();
  await dialog.getByLabel("Characteristic", { exact: true }).selectOption("parallelism");
  await field(page, "Tolerance", "0.1");
  await dialog.getByLabel("Material Condition").selectOption("");
  await dialog.getByLabel("Secondary Datum", { exact: true }).fill("");
  await dialog.getByLabel("Tertiary Datum", { exact: true }).fill("");
  await field(page, "Offset Zone UZ", "-0.02");
  await dialog.getByLabel("Common Zone (CZ)").check();
  await dialog.getByLabel("Free State Ⓕ").check();
  await dialog.getByLabel("Projected Zone Ⓟ").check();
  await field(page, "Projected Length", "25");
  await dialog.getByLabel("Between From").fill("J");
  await dialog.getByLabel("Between To").fill("K");
  await dialog.getByRole("button", { name: "Add Row" }).click();
  await dialog.getByLabel("Row 2 Characteristic").selectOption("flatness");
  await dialog.getByLabel("Row 2 Tolerance").fill("0.05");
  await clickSheet(290, 235);
  await count(5);
  await closeDialog();

  const composite = sheet.locator('[data-annotation-kind="featureControlFrame"]').first();
  check((await sheet.locator('[data-annotation-kind="datumTarget"]').count()) === 3, "three datum targets should be on the sheet");
  check((await composite.locator('[data-item="text"]').count()) >= 7, "the composite frame should show its two tolerances and five datum letters");
  await navigator.getByText(/Datum Target A1 \(Point\)/).waitFor();
  await navigator.getByText(/Datum Target A2 \(Circular Area\)/).waitFor();
  await navigator.getByText(/2 rows composite/).waitFor();
  await shot("gdt");

  await page.keyboard.press("Control+z");
  await count(4);
  await page.keyboard.press("Control+y");
  await count(5);
}
