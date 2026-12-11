// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { readFile } from "node:fs/promises";

import { button, check, dialogAside, field, file, more, okAndWait, settled, newFile, typePoint } from "./helpers.js";

/**
 * View settings, View Break and Break-Out Section: a 300 mm bar with a blind hole near one
 * end; a front view with its hidden lines dashed (Base View Settings) and the view from above; a
 * horizontal break taking 120 mm out of the front view, propagated to the view below; a break-out
 * on the front view over the hole down to its axis, the depth snapped to the centre of the hole in
 * the view below; Rapid across the break still reads 300; the scale label from the view Settings;
 * the SVG export holds the hatch, the dimension, the scale label and the break lines.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function drawingbreak(page, shot) {
  const navigator = page.getByLabel("Part Navigator");
  const dialog = page.getByRole("dialog");
  const sheet = page.getByTestId("drawing-sheet");
  await navigator.getByText("The part is empty").waitFor();
  await settled(page);

  await more(page, "Block");
  await field(page, "Length (XC)", "300");
  await field(page, "Width (YC)", "30");
  await field(page, "Height (ZC)", "30");
  await okAndWait(page, "Block (1)");
  // A blind hole 12 across and 15 deep from the top, 40 from the right end.
  await more(page, "Cylinder");
  await field(page, "Diameter", "12");
  await field(page, "Height", "15");
  await typePoint(page, "Specify Point", ["260", "15", "15"], dialog);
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
  const rightClick = async (/** @type {number} */ x, /** @type {number} */ y, /** @type {string} */ item) => {
    await moveTo(x, y);
    const point = await at(x, y);
    await page.mouse.click(point.x, point.y, { button: "right" });
    await page.getByRole("menu", { name: "Context menu" }).getByRole("menuitem", { name: item }).click();
  };
  const extent = async (/** @type {string} */ selector) =>
    page.evaluate((query) => {
      const host = document.querySelector('[data-testid="drawing-sheet"]');
      const height = Number(host?.getAttribute("data-sheet-size")?.split("x")[1]);
      const box = /** @type {SVGGraphicsElement} */ (document.querySelector(`[data-testid="drawing-sheet"] ${query}`)).getBBox();
      return { left: box.x, right: box.x + box.width, bottom: height - box.y - box.height, top: height - box.y };
    }, selector);
  const widthOf = async (/** @type {string} */ name) => {
    const box = await extent(`[data-view-name="${name}"] > g`);
    return box.right - box.left;
  };

  // Base View, its Settings: hidden lines dashed. The front view, then the view from above below it.
  await button(page, "Base View").click();
  await page.getByRole("dialog", { name: "Base View" }).waitFor();
  await dialogAside(page, "Base View");
  await dialog.getByLabel("Model View to Use").selectOption("front");
  await dialog.getByLabel("Hidden Lines").selectOption("dashed");
  await moveTo(220, 210);
  await sheet.locator("[data-preview] [data-category]").first().waitFor({ state: "attached" });
  await clickSheet(220, 210);
  await page.getByRole("dialog", { name: "Projected View" }).waitFor();
  await moveTo(220, 135);
  await page.waitForTimeout(400);
  await moveTo(220, 140);
  await sheet.locator("[data-preview] [data-category]").first().waitFor({ state: "attached" });
  await clickSheet(220, 140);
  await page.waitForFunction(() => document.querySelectorAll('[data-testid="drawing-sheet"] [data-view-type="projected"] [data-category]').length > 4);
  await page.keyboard.press("Escape");
  await page.mouse.move(5, 300);
  await page.waitForFunction(() => document.querySelectorAll('[data-testid="drawing-sheet"] [data-view-name="FRONT@1"] [data-category^="hidden"]').length >= 3, undefined, { timeout: 15000 });
  const front = await extent('[data-view-name="FRONT@1"] > g');
  check(Math.abs(front.right - front.left - 300) < 0.5, `the front view should be 300 long, got ${front.right - front.left}`);
  await shot("hidden-dashed");

  // View Break from the right-click menu: two lines 80 and 200 from the left end.
  await rightClick(front.left + 30, front.top - 3, "Add View Break");
  await page.getByRole("dialog", { name: "View Break" }).waitFor();
  await dialog.locator("[data-break-view]").getByText("FRONT@1").waitFor();
  await clickSheet(front.left + 80, (front.top + front.bottom) / 2);
  await dialog.locator("[data-break-step]").getByText("Click the second line").waitFor();
  await moveTo(front.left + 200, (front.top + front.bottom) / 2);
  await sheet.locator("[data-break-preview] path").nth(1).waitFor({ state: "attached" });
  await shot("break-placing");
  await clickSheet(front.left + 200, (front.top + front.bottom) / 2);
  await page.waitForFunction(() => {
    const box = /** @type {SVGGraphicsElement | null} */ (document.querySelector('[data-testid="drawing-sheet"] [data-view-name="FRONT@1"] > g'))?.getBBox();
    return box !== undefined && box.width < 200;
  }, undefined, { timeout: 20000 });
  await dialog.getByRole("button", { name: "Close", exact: true }).last().click();
  await page.mouse.move(5, 300);
  await settled(page);
  const broken = await widthOf("FRONT@1");
  check(Math.abs(broken - (300 - 120 + 10)) < 0.5, `the broken front view should be 190 long, got ${broken}`);
  check(Math.abs((await widthOf("ORTHO@2")) - 190) < 0.5, "the break should propagate to the view below");
  check((await sheet.locator('[data-view-name="FRONT@1"] [data-view-items] path').count()) >= 2, "two break lines should be drawn");
  check((await navigator.getByText("Break 1 (Horizontal)", { exact: true }).count()) === 1, "the Part Navigator should list the break under its view");
  await shot("broken");

  // Break-Out Section over the hole, which now stands 150 from the left end; a polyline boundary closed on its first point.
  const shifted = (/** @type {number} */ x) => front.left + x - 110;
  await rightClick(shifted(285), front.top - 3, "Break-Out Section");
  await page.getByRole("dialog", { name: "Break-Out Section" }).waitFor();
  await dialog.getByLabel("Curve").selectOption("polyline");
  const corners = [
    [shifted(240), front.bottom + 6],
    [shifted(280), front.bottom + 6],
    [shifted(282), front.top + 4],
    [shifted(238), front.top + 4],
  ];
  for (const [x, y] of corners) await clickSheet(x, y);
  await moveTo(corners[0][0] + 1, corners[0][1]);
  await shot("boundary-drawing");
  await clickSheet(corners[0][0] + 0.3, corners[0][1]);
  await dialog.locator("[data-breakout-boundary]").getByText(/^Closed/).waitFor();
  // The depth: the centre of the hole in the view below.
  const below = await extent('[data-view-name="ORTHO@2"] > g');
  await clickSheet(below.left + 150 + 0.3, (below.top + below.bottom) / 2 + 0.2);
  await dialog.locator("[data-breakout-depth]").getByText("Arc centre").waitFor();
  await shot("breakout-depth");
  await dialog.getByRole("button", { name: "OK" }).click();
  await page.waitForFunction(() => document.querySelectorAll('[data-testid="drawing-sheet"] [data-view-name="FRONT@1"] [data-layer="HATCH"]').length > 5, undefined, { timeout: 20000 });
  check((await sheet.locator('[data-view-name="FRONT@1"] path[data-layer="VISIBLE"]').count()) >= 3, "the boundary and the break lines should be drawn thin");
  check((await navigator.getByText("Break-Out 1", { exact: true }).count()) === 1, "the Part Navigator should list the break-out under its view");
  await page.mouse.move(5, 300);
  await settled(page);
  await shot("breakout");

  // Rapid on the bottom edge, left of the break (the top edge now stops at the break-out): the length across the break reads 300.
  await button(page, "Quick").click();
  await page.getByRole("dialog", { name: "Quick Dimension" }).waitFor();
  await moveTo(front.left + 20, front.bottom);
  await sheet.locator('[data-pick="curve"]').waitFor({ state: "attached" });
  await clickSheet(front.left + 20, front.bottom);
  await moveTo(front.left + 95, front.bottom - 10);
  await moveTo(front.left + 95, front.bottom - 14);
  await sheet.locator("[data-dimension-preview] [data-arrow]").first().waitFor({ state: "attached" });
  await shot("dimension-across");
  await clickSheet(front.left + 95, front.bottom - 14);
  await sheet.locator('[data-dimension-type="horizontal"]').waitFor({ state: "attached" });
  const text = await sheet.locator('[data-dimension-type="horizontal"]').getAttribute("data-text");
  check(text === "300", `the length across the break should read 300, got ${text}`);
  await dialog.getByRole("button", { name: "Close", exact: true }).last().click();
  await page.mouse.move(5, 300);
  await settled(page);

  // Settings of the view below: its scale label.
  await rightClick(below.left + 20, below.top - 3, "Settings…");
  await page.getByRole("dialog", { name: /^Settings/ }).waitFor();
  await dialog.getByLabel("Show Scale Label").check();
  await shot("settings");
  await dialog.getByRole("button", { name: "OK" }).click();
  await page.waitForFunction(() => [...document.querySelectorAll('[data-testid="drawing-sheet"] [data-view-name="ORTHO@2"] text')].some((one) => one.textContent === "SCALE 1:1"), undefined, { timeout: 15000 });
  await page.mouse.move(5, 300);
  await settled(page);
  await shot("finished");

  // File > Export > SVG: the hatch, the break lines, the boundary and the dimension.
  await file(page, "Export");
  const saved = page.waitForEvent("download");
  await page.getByRole("menu", { name: "Context menu" }).getByRole("menuitem", { name: "SVG", exact: true }).click();
  const content = await readFile(await (await saved).path(), "utf8");
  check(content.includes('<g id="HATCH"'), "the SVG should hold the hatch of the break-out");
  check(content.includes(">300</text>"), "the SVG should hold the dimension across the break");
  check(content.includes(">SCALE 1:1</text>"), "the SVG should hold the scale label");
  check((content.match(/<path d="M[^"]*"/g) ?? []).length >= 5, "the SVG should hold the break lines and the boundary");
}
