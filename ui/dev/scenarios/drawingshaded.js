// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { readFile } from "node:fs/promises";

import { button, check, field, file, more, okAndWait, settled, newFile, typePoint } from "./helpers.js";

/**
 * A shaded drawing view: a block with a blind hole, its isometric view and a front view on an A3
 * drawing; the isometric view's Settings switch its Rendering Style to Fully Shaded with a blue
 * visible wire colour; the faces are filled in tints of the body colour under the lines, in its
 * frame; the SVG and PDF exports hold the shading.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function drawingshaded(page, shot) {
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
  await more(page, "Cylinder");
  await field(page, "Diameter", "24");
  await field(page, "Height", "20");
  await typePoint(page, "Specify Point", ["50", "30", "10"], dialog);
  await dialog.getByLabel("Boolean", { exact: true }).selectOption("subtract");
  await okAndWait(page, "Cylinder (2)");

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

  // Base View: the isometric view, alone.
  await button(page, "Base View").click();
  await dialog.getByLabel("Model View to Use").selectOption("isometric");
  await moveTo(280, 170);
  await sheet.locator("[data-preview] [data-category]").first().waitFor({ state: "attached" });
  await clickSheet(280, 170);
  await page.getByRole("dialog", { name: "Projected View" }).waitFor();
  await page.keyboard.press("Escape");
  await page.mouse.move(5, 300);
  await page.waitForFunction(() => document.querySelectorAll('[data-testid="drawing-sheet"] [data-view-type="base"] [data-category]').length > 8, undefined, { timeout: 15000 });
  await settled(page);
  const outline = await extent('[data-view-type="base"] > g');
  check((await sheet.locator("[data-shading]").count()) === 0, "a new view should be wireframe");

  // Its Settings: Fully Shaded, the visible wires blue.
  await moveTo(outline.left + 3, outline.top + 2);
  const point = await at(outline.left + (outline.right - outline.left) / 2, outline.top - 2);
  await page.mouse.move(point.x, point.y, { steps: 3 });
  await page.mouse.click(point.x, point.y, { button: "right" });
  await page.getByRole("menu", { name: "Context menu" }).getByRole("menuitem", { name: "Settings…" }).click();
  await page.getByRole("dialog", { name: /^Settings/ }).waitFor();
  await dialog.getByLabel("Rendering Style").selectOption("shaded");
  await dialog.getByLabel("Visible Wire Color").fill("#1f4fbf");
  await shot("settings");
  await dialog.getByRole("button", { name: "OK" }).click();
  await sheet.locator("[data-shading]").waitFor({ state: "attached", timeout: 20000 });
  await page.mouse.move(5, 300);
  await settled(page);

  const polygons = Number(await sheet.locator("[data-shading]").getAttribute("data-shading"));
  check(polygons > 10, `the shaded view should be filled with polygons, got ${polygons}`);
  const tints = await sheet.locator("[data-shading] > *").evaluateAll((all) => new Set(all.map((one) => one.getAttribute("fill"))).size);
  check(tints >= 3, `the faces should be shaded in several tints, got ${tints}`);
  const shaded = await extent("[data-shading]");
  check(shaded.left > outline.left - 0.5 && shaded.right < outline.right + 0.5 && shaded.bottom > outline.bottom - 0.5 && shaded.top < outline.top + 0.5, "the shading should lie within the outline of the view");
  const wire = await sheet.locator('[data-view-type="base"] [data-category="visibleSharp"]').first().getAttribute("stroke");
  check(wire === "#1f4fbf", `the visible lines should be drawn in the wire colour, got ${wire}`);
  await shot("shaded");

  // File > Export: SVG and PDF hold the shading.
  await file(page, "Export");
  const savedSvg = page.waitForEvent("download");
  await page.getByRole("menu", { name: "Context menu" }).getByRole("menuitem", { name: "SVG", exact: true }).click();
  const svg = await readFile(await (await savedSvg).path(), "utf8");
  check(svg.includes('<g id="SHADING"'), "the SVG should hold the shading layer");
  const layer = svg.slice(svg.indexOf('<g id="SHADING"'), svg.indexOf("</g>", svg.indexOf('<g id="SHADING"')));
  const filled = (layer.match(/<(polygon|path) [^>]*fill="#[0-9a-f]{6}"[^>]* stroke="#[0-9a-f]{6}"/g) ?? []).length;
  check(filled === polygons, `the SVG should hold every polygon of the shading, ${filled} of ${polygons}`);
  check(svg.indexOf('<g id="SHADING"') < svg.indexOf('<g id="VISIBLE"'), "the shading should lie under the lines");
  await file(page, "Export");
  const savedPdf = page.waitForEvent("download");
  await page.getByRole("menu", { name: "Context menu" }).getByRole("menuitem", { name: /^PDF/ }).first().click();
  const pdf = await readFile(await (await savedPdf).path(), "latin1");
  const painted = (pdf.match(/h B\*?\n/g) ?? []).length;
  check(painted === polygons, `the PDF should paint every polygon of the shading, ${painted} of ${polygons}`);
}
