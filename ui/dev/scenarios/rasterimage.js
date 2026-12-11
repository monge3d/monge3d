// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, clickAt, field, okAndWait, pick, settled, tab, viewportBox } from "./helpers.js";

/**
 * Raster Image: a checkerboard made here as a PNG is placed on XY at 100 x 50 mm, half translucent,
 * a sketch line is drawn over it, then the image is edited from the Part Navigator to 60 mm wide,
 * its height following by the locked aspect.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function rasterimage(page, shot) {
  const navigator = page.getByLabel("Part Navigator");
  const dialog = page.getByRole("dialog");
  const viewport = page.getByTestId("viewport");
  const images = async () => JSON.parse((await viewport.getAttribute("data-raster-images")) || "[]");
  await navigator.getByText("The part is empty").waitFor();
  await settled(page);

  // A 200 x 100 pixel board of 25 pixel squares, copper and white, drawn by the page itself.
  const url = await page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 200;
    canvas.height = 100;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("no 2D context");
    for (let x = 0; x < 8; x += 1) {
      for (let y = 0; y < 4; y += 1) {
        context.fillStyle = (x + y) % 2 === 0 ? "#b87333" : "#ffffff";
        context.fillRect(x * 25, y * 25, 25, 25);
      }
    }
    return canvas.toDataURL("image/png");
  });
  const buffer = Buffer.from(url.slice(url.indexOf(",") + 1), "base64");

  await tab(page, "Tools");
  await button(page, "Raster Image").click();
  const at = await pick(page, /^datum:XY/);
  // The first click is taken by the Pick List when the pointer rested over overlapping objects: click again until the plane is held.
  const held = dialog.getByText(/Specify Plane \(1\)/);
  if (!(await held.waitFor({ timeout: 3000 }).then(() => true, () => false))) await clickAt(page, at.x, at.y);
  await held.waitFor();
  await dialog.getByLabel("Browse").setInputFiles({ name: "board.png", mimeType: "image/png", buffer });
  await dialog.getByText("board.png (200 x 100 px)").waitFor();
  await dialog.getByLabel("Basepoint").selectOption("bottomLeft");
  await field(page, "Width", "100");
  if ((await dialog.getByLabel("Height").inputValue()) !== "50") throw new Error("the locked aspect did not give a height of 50");
  await field(page, "Overall Translucency", "50");
  await okAndWait(page, "Raster Image (1)");
  const placed = await images();
  if (placed.length !== 1 || Math.abs(placed[0].corners[2][0] - 100) > 1e-6 || Math.abs(placed[0].corners[2][1] - 50) > 1e-6 || placed[0].opacity !== 0.5) {
    throw new Error(`the image is not drawn at 100 x 50 mm, half translucent: ${JSON.stringify(placed)}`);
  }
  await button(page, "Fit").click();
  await settled(page);
  await shot("image-placed");

  // A sketch on the same plane: the image stays under its curves.
  await tab(page, "Home");
  await button(page, "Sketch").click();
  await pick(page, /^datum:XY/);
  await button(page, "OK").click();
  await button(page, "Finish Sketch").waitFor();
  await settled(page);
  const box = await viewportBox(page);
  await button(page, "Line").click();
  await clickAt(page, box.cx - 120, box.cy + 40);
  await page.waitForTimeout(300);
  await clickAt(page, box.cx + 120, box.cy - 40);
  await page.keyboard.press("Escape");
  await settled(page);
  await shot("line-over-image");
  await button(page, "Finish Sketch").click();
  await button(page, "Sketch").waitFor();
  await settled(page);

  // Edited from the Part Navigator: 60 mm wide, 30 high by the locked aspect.
  await navigator.getByText("Raster Image (1)", { exact: true }).dblclick();
  await dialog.getByText("board.png (200 x 100 px)").waitFor();
  await field(page, "Width", "60");
  if ((await dialog.getByLabel("Height").inputValue()) !== "30") throw new Error("the locked aspect did not give a height of 30");
  await button(page, "OK").click();
  await page.waitForFunction(() => document.querySelector('[data-testid="viewport"]')?.getAttribute("data-raster-images")?.includes("[60,30,"));
  await settled(page);
  await shot("image-resized");
}
