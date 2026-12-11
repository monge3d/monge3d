// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { readFile } from "node:fs/promises";

import { button, check, field, more, okAndWait, orient, settled, tab } from "./helpers.js";

/**
 * Ray Traced Studio with its default settings: a finished, denoised image, timed; Save Image keeps
 * that image without tracing again. High Resolution
 * Image offers JPEG and a size in millimetres on a sheet size at a resolution.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function raytracesave(page, shot) {
  await page.setViewportSize({ width: 1280, height: 800 });
  const navigator = page.getByLabel("Part Navigator");
  const viewport = page.locator('[data-testid="viewport"]');
  await navigator.getByText("The part is empty").waitFor();
  await settled(page);
  await more(page, "Block");
  await field(page, "Length (XC)", "100");
  await field(page, "Width (YC)", "60");
  await field(page, "Height (ZC)", "15");
  await okAndWait(page, "Block (1)");
  await orient(page, "Trimetric");
  await page.keyboard.press("Control+f");
  await tab(page, "Render");
  await settled(page);

  const started = Date.now();
  await button(page, "Ray Traced Studio").click();
  await page.waitForFunction(() => document.querySelector('[data-testid="viewport"]')?.getAttribute("data-ray-traced") === "on", undefined, { timeout: 120000 });
  const bar = page.getByTestId("ray-trace-bar");
  const save = bar.getByRole("button", { name: "Save Image", exact: true });
  await page.waitForFunction(() => document.querySelector('[data-testid="viewport"]')?.getAttribute("data-ray-state") === "done", undefined, { timeout: 590000, polling: 1000 });
  const seconds = Math.round((Date.now() - started) / 1000);
  console.log(`Ray Traced Studio, default settings, 1280 x 800: finished image in ${seconds} s`);
  const samples = Number(await viewport.getAttribute("data-ray-samples"));
  check(samples === 64, `the default quality ends at 64 samples, at ${samples}`);
  await bar.getByText(/^Done: 64 \/ 64 samples/).waitFor();
  await shot("done-default");

  // Save Image: the image as shown, the samples untouched.
  check(await save.isEnabled(), "Save Image is offered once an image is shown");
  const download = page.waitForEvent("download");
  await save.click();
  const saved = await download;
  const bytes = await readFile((await saved.path()) ?? "");
  check(bytes.subarray(1, 4).toString("latin1") === "PNG", "a PNG file is saved");
  check(saved.suggestedFilename().endsWith(".png"), `named as a PNG: ${saved.suggestedFilename()}`);
  const canvas = await viewport.locator("canvas").first().evaluate((element) => [/** @type {HTMLCanvasElement} */ (element).width, /** @type {HTMLCanvasElement} */ (element).height]);
  check(bytes.readUInt32BE(16) === canvas[0] && bytes.readUInt32BE(20) === canvas[1], `the image has the window's size ${canvas.join(" x ")}: ${bytes.readUInt32BE(16)} x ${bytes.readUInt32BE(20)}`);
  // Kept beside the captures, to be looked at.
  await saved.saveAs(new URL("../../../.logs/captures/raytracesave/saved-image.png", import.meta.url).pathname);
  await page.waitForTimeout(500);
  check((await viewport.getAttribute("data-ray-state")) === "done" && Number(await viewport.getAttribute("data-ray-samples")) === 64, "nothing was traced again");
  await shot("after-save-image");

  // High Resolution Image: JPEG, a sheet size in millimetres at a resolution.
  await button(page, "High Resolution Image").click();
  const image = page.getByRole("dialog", { name: "High Resolution Image" });
  await image.getByLabel("Format").selectOption("jpeg");
  check(((await image.textContent()) ?? "").includes(".jpg"), "the file is named .jpg");
  check((await image.getByLabel("Background").locator('option[value="transparent"]').count()) === 0, "JPEG offers no transparent background");
  await image.getByLabel("Image Size").selectOption("frame");
  await image.getByLabel("Sheet Size").selectOption("A4");
  check((await image.getByLabel("Units").inputValue()) === "mm" && (await image.getByLabel("Width").inputValue()) === "297" && (await image.getByLabel("Height").inputValue()) === "210", "A4 is 297 x 210 mm");
  await image.getByLabel("Dots per Inch").selectOption("72");
  await shot("hires-a4");
  await image.getByRole("button", { name: "Cancel", exact: true }).click();
  await button(page, "Ray Traced Studio").click();
  await page.waitForFunction(() => document.querySelector('[data-testid="viewport"]')?.getAttribute("data-ray-traced") === "off");
}
