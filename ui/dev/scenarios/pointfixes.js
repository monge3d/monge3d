// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, check, clickAt, expectStatus, field, finishSketch, hoverUntil, more, okAndWait, settled, sketchOn, tab, typePoint, viewportBox } from "./helpers.js";

/**
 * Points as met on an imported part: three point features made with one Apply then
 * the middle mouse button, which Monge3D makes Apply once Apply has been pressed; the points of a sketch
 * drawn as plus signs like them outside the sketch; the sketch preselected and selected by one of
 * its points; and a rectangle dragged in the Hole dialog that takes every point it holds.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function pointfixes(page, shot) {
  const navigator = page.getByLabel("Part Navigator");
  const row = (/** @type {string} */ name) => navigator.getByRole("list", { name: "Model History" }).getByText(name, { exact: true });
  const dialog = page.getByRole("dialog");
  const viewport = page.locator('[data-testid="viewport"]');
  await navigator.getByText("The part is empty").waitFor();
  await settled(page);

  await more(page, "Block");
  await field(page, "Height (ZC)", "20");
  await okAndWait(page, "Block (1)");
  const box = await viewportBox(page);
  const background = /** @type {[number, number]} */ ([box.cx + box.width / 2 - 30, box.cy - box.height / 2 + 30]);

  // One Apply, then the middle button twice: three points, the dialog still open.
  await tab(page, "Curve");
  await button(page, "Point").click();
  const point = page.getByRole("dialog", { name: "Point" });
  await typePoint(page, "Specify Point", [45, 50, 20]);
  check((await point.getByRole("button", { name: "OK" }).innerText()).includes("OK ↵"), "OK is not the default action of a fresh dialog");
  await point.getByRole("button", { name: "Apply" }).click();
  await row("Point (2)").waitFor();
  await point.locator("button[data-default]", { hasText: "Apply" }).waitFor();
  for (const [x, name] of [[50, "Point (3)"], [55, "Point (4)"]]) {
    await typePoint(page, "Specify Point", [x, 50, 20]);
    await clickAt(page, ...background, { button: "middle" });
    await row(String(name)).waitFor();
    check(await point.isVisible(), "the middle button closed the dialog after Apply: it should have applied");
  }
  await page.waitForTimeout(300);
  await shot("points-applied-with-mb2");
  await point.getByRole("button", { name: "Cancel" }).click();
  await tab(page, "Home");

  // Sketch points on the top face, around the centre of the window.
  await sketchOn(page, /^face:box:1:zmax/);
  await button(page, "Point").click();
  for (const [x, y] of [[40, 40], [80, 40], [40, 80]]) await clickAt(page, box.cx + x, box.cy + y);
  await finishSketch(page);
  await row("Sketch (5)").waitFor();
  await page.mouse.move(...background);
  await page.waitForTimeout(300);
  await shot("sketch-points-as-plus");

  // The sketch, preselected then selected by one of its points: it has no curve to be picked by.
  const at = await hoverUntil(page, /^sketch:5$/, 10);
  await page.waitForTimeout(300);
  await shot("sketch-preselected-by-point");
  await clickAt(page, at.x, at.y);
  await navigator.locator('[aria-selected="true"]', { hasText: "Sketch (5)" }).waitFor();
  await page.mouse.move(...background);
  await page.waitForTimeout(300);
  await shot("sketch-selected-by-point");
  await page.keyboard.press("Escape");

  // A rectangle in a sketch of its own: its corners are ends of lines, marked by no plus sign.
  await sketchOn(page, /^face:box:1:zmax/);
  await button(page, "Rectangle").click();
  await clickAt(page, box.cx + 100, box.cy - 140);
  await clickAt(page, box.cx + 140, box.cy - 100);
  await page.keyboard.press("Escape");
  await finishSketch(page);
  await row("Sketch (6)").waitFor();
  check((await viewport.getAttribute("data-sketch-points")) === "3", `only the three standalone points should be marked, not the corners: ${await viewport.getAttribute("data-sketch-points")}`);
  await page.mouse.move(...background);
  await page.waitForTimeout(300);
  await shot("rectangle-corners-unmarked");
  // A body edge still picked where the plus signs are near: the edge of the block nearest the centre.
  const edge = await hoverUntil(page, /^edge:/, 10);
  await clickAt(page, edge.x, edge.y);
  await expectStatus(page, "Edge of Block (1)");
  await page.keyboard.press("Escape");

  // Hole: a rectangle round the corners of the rectangle takes each corner once, though two line ends meet at each.
  const hole = page.getByRole("dialog", { name: "Hole" });
  await button(page, "Hole").click();
  await hole.getByText("Specify Point (0)").waitFor();
  await page.mouse.move(box.cx + 105, box.cy - 80);
  await page.mouse.down();
  await page.mouse.move(box.cx + 195, box.cy - 20, { steps: 6 });
  await page.waitForTimeout(200);
  await page.mouse.up();
  await hole.getByText("Specify Point (4)").waitFor({ timeout: 8000 });
  await hole.getByText("4 holes", { exact: true }).waitFor();
  await page.waitForTimeout(400);
  await shot("hole-one-per-corner");
  await hole.getByRole("button", { name: "Cancel" }).click();

  // Hole: a rectangle round the six points takes them all, and no vertex of the block, which lie outside it.
  await button(page, "Hole").click();
  await hole.getByText("Specify Point (0)").waitFor();
  await page.mouse.move(box.cx - 40, box.cy - 45);
  await page.mouse.down();
  await page.mouse.move(box.cx + 60, box.cy + 40, { steps: 6 });
  await page.waitForTimeout(200);
  await page.mouse.up();
  await hole.getByText("Specify Point (6)").waitFor({ timeout: 8000 });
  await page.waitForTimeout(400);
  await shot("hole-points-by-rectangle");
  await okAndWait(page, "Simple Hole (7)");
  check((await navigator.locator('[data-state="failed"]').count()) === 0, "a hole failed");
  check((await dialog.count()) === 0, "a dialog stayed open after the hole");
}
