// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { readFile } from "node:fs/promises";

import { button, check, expectStatus, field, file, more, okAndWait, settled, viewportBox } from "./helpers.js";

/**
 * File > Export > Image: the graphics window saved as PNG and JPEG, at the size of the window,
 * at twice and at a width typed, on the current background, white and transparent. The image
 * downloaded is decoded in the page and its size, its corners and its middle are read.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function exportimage(page, shot) {
  const navigator = page.getByLabel("Part Navigator");
  await navigator.getByText("The part is empty").waitFor();
  await settled(page);

  await more(page, "Block");
  await field(page, "Length (XC)", "80");
  await field(page, "Width (YC)", "60");
  await field(page, "Height (ZC)", "40");
  await okAndWait(page, "Block (1)");
  await settled(page);

  const window = await viewportBox(page);
  const view = { width: Math.round(window.width), height: Math.round(window.height) };

  /**
   * @param {{ type: string, size?: string, width?: string, background?: string }} choice
   * @returns {Promise<{ width: number, height: number, corner: number[], middle: number[], path: string }>}
   */
  const exported = async (choice) => {
    await file(page, "Export");
    await page.getByRole("menu", { name: "Context menu" }).getByRole("menuitem", { name: "Image…" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("File Type").selectOption(choice.type);
    if (choice.size) await dialog.getByLabel("Image Size").selectOption(choice.size);
    if (choice.width) await field(page, "Width", choice.width);
    if (choice.background) await dialog.getByLabel("Background").selectOption(choice.background);
    await page.waitForTimeout(300);
    if (choice.type === "png" && choice.size === undefined) await shot("image-dialog");
    const download = page.waitForEvent("download");
    await button(page, "OK").click();
    const saved = await download;
    const path = await saved.path();
    const bytes = (await readFile(path)).toString("base64");
    const pixels = await page.evaluate(async ([data, mime]) => {
      const blob = new window.Blob([Uint8Array.from(window.atob(data), (c) => c.charCodeAt(0))], { type: mime });
      const bitmap = await window.createImageBitmap(blob);
      const canvas = document.createElement("canvas");
      canvas.width = bitmap.width;
      canvas.height = bitmap.height;
      const context = canvas.getContext("2d");
      context.drawImage(bitmap, 0, 0);
      const at = (x, y) => Array.from(context.getImageData(x, y, 1, 1).data);
      return { width: bitmap.width, height: bitmap.height, corner: at(2, 2), middle: at(Math.floor(bitmap.width / 2), Math.floor(bitmap.height / 2)) };
    }, [bytes, choice.type === "png" ? "image/png" : "image/jpeg"]);
    check(saved.suggestedFilename().endsWith(choice.type === "png" ? ".png" : ".jpg"), `the file is named ${saved.suggestedFilename()}`);
    return { ...pixels, path };
  };

  const plain = await exported({ type: "png" });
  check(plain.width === view.width && plain.height === view.height, `window size expected ${view.width}x${view.height}, got ${plain.width}x${plain.height}`);
  check(plain.corner[3] === 255, "the current background should be opaque");
  check(plain.middle[3] === 255 && plain.middle.slice(0, 3).some((c, i) => c !== plain.corner[i]), "the block should be drawn in the middle");
  await expectStatus(page, ".png");

  const doubled = await exported({ type: "png", size: "x2", background: "transparent" });
  check(doubled.width === 2 * view.width && Math.abs(doubled.height - 2 * view.height) <= 1, `2x size expected ${2 * view.width}x${2 * view.height}, got ${doubled.width}x${doubled.height}`);
  check(doubled.corner[3] === 0, `transparent background expected alpha 0 at the corner, got ${doubled.corner[3]}`);
  check(doubled.middle[3] === 255, "the block should be opaque in the middle of a transparent image");

  const typed = await exported({ type: "png", size: "custom", width: "300", background: "white" });
  check(typed.width === 300 && Math.abs(typed.height - Math.round((300 * view.height) / view.width)) <= 1, `custom width 300 expected, got ${typed.width}x${typed.height}`);
  check(typed.corner[0] === 255 && typed.corner[1] === 255 && typed.corner[2] === 255 && typed.corner[3] === 255, `white background expected, got ${typed.corner}`);

  const jpeg = await exported({ type: "jpeg", size: "x4", background: "white" });
  check(jpeg.width === 4 * view.width, `4x JPEG expected ${4 * view.width} across, got ${jpeg.width}`);
  check(jpeg.corner[0] > 250 && jpeg.corner[3] === 255, `white JPEG corner expected, got ${jpeg.corner}`);

  // The window is back to what it was after the offscreen drawings.
  await settled(page);
  const after = await viewportBox(page);
  check(Math.round(after.width) === view.width && Math.round(after.height) === view.height, "the graphics window changed size");
  await shot("finished");
}
