// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, check, clickAt, frames, newFile, settled, sketchOn, viewportBox } from "./helpers.js";
import { measure, safe, start, zoom } from "./looktour.js";

/**
 * The visual review of the sketch task (its ribbon, the Top Border Bar holding the finder, the
 * dimensions and constraint symbols, a dimension being typed) and of a drawing sheet with a view.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string, options?: object) => Promise<void>} shot
 */
export default async function looksketch(page, shot) {
  await start(page);
  await sketchOn(page, /^face:box:1:zmax/);
  const box = await viewportBox(page);
  await button(page, "Rectangle").click();
  await clickAt(page, box.cx - 120, box.cy - 60);
  await page.mouse.move(box.cx + 40, box.cy + 40, { steps: 6 });
  await page.waitForTimeout(400);
  await shot("sketch-rubber");
  await zoom(page, shot, "sketch-rubber-zoom", { x: box.cx - 200, y: box.cy - 140, width: 400, height: 260 });
  await clickAt(page, box.cx + 40, box.cy + 40);
  await page.keyboard.press("Escape");
  await button(page, "Circle").click();
  await clickAt(page, box.cx + 160, box.cy - 20);
  await clickAt(page, box.cx + 200, box.cy - 20);
  await page.keyboard.press("Escape");
  await settled(page);
  await frames(page);
  await shot("sketch-window");
  await measure(page, "sketch");
  await zoom(page, shot, "sketch-top-left", { x: 0, y: 0, width: 720, height: 150 });
  await zoom(page, shot, "sketch-top-right", { x: 720, y: 0, width: 720, height: 150 });
  await zoom(page, shot, "sketch-topborder", page.getByRole("toolbar", { name: "Top Border Bar" }), { pad: 2, density: 3 });
  await zoom(page, shot, "sketch-geometry", { x: box.cx - 220, y: box.cy - 160, width: 480, height: 300 });
  await safe(page, "sketch-dim", async () => {
    await button(page, "Rapid Dimension").click();
    await page.waitForTimeout(300);
    await clickAt(page, box.cx - 40, box.cy - 60);
    await clickAt(page, box.cx - 40, box.cy - 110);
    await page.waitForTimeout(500);
    await zoom(page, shot, "sketch-dim-edit", { x: box.cx - 220, y: box.cy - 200, width: 480, height: 300 });
    await page.keyboard.press("Enter");
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
  });
  await safe(page, "sketch-nav", async () => {
    const nav = await page.getByLabel(/Sketch Navigator|Part Navigator/).first().boundingBox();
    if (nav) await zoom(page, shot, "sketch-navigator", { x: 0, y: nav.y - 30, width: Math.min(480, nav.x + nav.width + 10), height: 360 });
  });
  await button(page, "Finish Sketch").click();
  await button(page, "Sketch").waitFor();
  await settled(page);
  const modelLeft = (await page.locator("main").boundingBox())?.x;

  await newFile(page, "A3 - Size", "Drawing");
  const sheet = page.getByTestId("drawing-sheet");
  await sheet.waitFor();
  await settled(page);
  await frames(page);
  await shot("drawing-empty");
  await measure(page, "drawing");
  const drawingLeft = (await page.locator("main").boundingBox())?.x;
  check(drawingLeft === modelLeft, `the graphics window should start at one place in both applications: ${modelLeft} in modeling, ${drawingLeft} in drafting`);
  await zoom(page, shot, "drawing-top-left", { x: 0, y: 0, width: 720, height: 150 });
  await zoom(page, shot, "drawing-top-right", { x: 720, y: 0, width: 720, height: 150 });
  await safe(page, "base-view", async () => {
    await button(page, "Base View").click();
    const dialog = page.getByRole("dialog").first();
    await dialog.waitFor();
    await frames(page);
    await zoom(page, shot, "drawing-base-dialog", dialog, { pad: 12 });
    const at = await sheet.boundingBox();
    await page.mouse.move(at.x + at.width * 0.35, at.y + at.height * 0.45, { steps: 4 });
    await page.mouse.click(at.x + at.width * 0.35, at.y + at.height * 0.45);
    await page.waitForTimeout(1500);
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    await settled(page);
    await frames(page);
    await shot("drawing-view");
    const tree = await page.getByRole("tree", { name: "Drawing" }).boundingBox();
    if (tree) await zoom(page, shot, "drawing-navigator", { x: 0, y: tree.y - 40, width: Math.min(480, tree.x + tree.width + 10), height: 300 });
    await zoom(page, shot, "drawing-titleblock", { x: at.x + at.width - 520, y: at.y + at.height - 220, width: 520, height: 220 });
  });
}
