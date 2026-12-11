// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, check, field, frames, more, okAndWait, orient, settled, tab } from "./helpers.js";

/**
 * The floor's reflection in Studio, without ray tracing: a Mirror floor shows the part upside down under it,
 * in parallel and in perspective projection; Glossy a fainter one; the Shadow Catcher none. The time of a
 * frame is logged with and without it (software rendering: only the ratio means anything).
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function studiomirrorfloor(page, shot) {
  await page.setViewportSize({ width: 1200, height: 800 });
  const viewport = page.locator('[data-testid="viewport"]');
  await page.getByLabel("Part Navigator").getByText("The part is empty").waitFor();
  await settled(page);
  await more(page, "Block");
  await field(page, "Length (XC)", "80");
  await field(page, "Width (YC)", "60");
  await field(page, "Height (ZC)", "40");
  await okAndWait(page, "Block (1)");
  await more(page, "Cylinder");
  await field(page, "Diameter", "20");
  await field(page, "Height", "30");
  await okAndWait(page, "Cylinder (2)");
  await orient(page, "Trimetric");
  await page.keyboard.press("Control+f");
  await tab(page, "Render");
  await button(page, "Studio").click();
  await page.waitForFunction(() => document.querySelector('[data-testid="viewport"]')?.getAttribute("data-render-style") === "studio");
  await settled(page);

  const box = await viewport.boundingBox();
  if (!box) throw new Error("the graphics window is not shown");
  const capture = async () => {
    await frames(page);
    return page.screenshot({ clip: box });
  };
  /** How many pixels of the lower half of the window differ between two images, and by how much in all. */
  const changed = (/** @type {Buffer} */ a, /** @type {Buffer} */ b) =>
    page.evaluate(
      async (images) => {
        const [first, second] = await Promise.all(
          images.map(async (data) => {
            const image = document.createElement("img");
            image.src = `data:image/png;base64,${data}`;
            await image.decode();
            const canvas = document.createElement("canvas");
            [canvas.width, canvas.height] = [image.width, image.height];
            const context = /** @type {CanvasRenderingContext2D} */ (canvas.getContext("2d"));
            context.drawImage(image, 0, 0);
            return context.getImageData(0, 0, image.width, image.height);
          }),
        );
        if (!first || !second) return { pixels: 0, sum: 0 };
        let [pixels, sum] = [0, 0];
        for (let k = (first.data.length / 8) * 4; k < first.data.length; k += 4) {
          const difference = Math.abs(first.data[k] - second.data[k]) + Math.abs(first.data[k + 1] - second.data[k + 1]) + Math.abs(first.data[k + 2] - second.data[k + 2]);
          if (difference > 30) [pixels, sum] = [pixels + 1, sum + difference];
        }
        return { pixels, sum };
      },
      [a.toString("base64"), b.toString("base64")],
    );
  const timed = async () => /** @type {{ meanMs: number; renderMs: number }} */ (await page.evaluate(() => /** @type {any} */ (window).__monge3dView.probeFrames(20)));

  check((await viewport.getAttribute("data-floor-reflection")) === "false", "the Shadow Catcher reflects nothing");
  const catcher = await capture();
  const plain = await timed();
  await shot("shadow-catcher");

  await button(page, "Scene Preferences").click();
  const preferences = page.getByRole("dialog", { name: "Scene Preferences" });
  await preferences.waitFor();
  const reflects = (/** @type {string} */ want) => page.waitForFunction((value) => document.querySelector('[data-testid="viewport"]')?.getAttribute("data-floor-reflection") === value, want, { timeout: 30000 });
  await preferences.getByLabel("Ground Material").selectOption("mirror");
  await preferences.getByLabel("Roughness").fill("0");
  await preferences.getByLabel("Roughness").press("Enter");
  await reflects("true");
  await preferences.getByRole("button", { name: "Close", exact: true }).last().click();
  await settled(page);
  const mirror = await capture();
  const reflected = await timed();
  await shot("mirror-parallel");
  const mirrored = await changed(mirror, catcher);
  check(mirrored.pixels > 3000, `the mirror floor should show the part's reflection under it: ${mirrored.pixels} pixels changed`);
  console.log(`frame time, software rendering: shadow catcher ${plain.meanMs.toFixed(1)} ms, mirror ${reflected.meanMs.toFixed(1)} ms (${(reflected.meanMs / Math.max(plain.meanMs, 0.01)).toFixed(2)} times)`);

  // Before the round trip through perspective, which leaves the faces a shade lighter in parallel.
  await button(page, "Scene Preferences").click();
  await preferences.waitFor();
  await preferences.getByLabel("Ground Material").selectOption("glossy");
  await preferences.getByLabel("Roughness").fill("0.3");
  await preferences.getByLabel("Roughness").press("Enter");
  await page.waitForFunction(() => (document.querySelector('[data-testid="viewport"]')?.getAttribute("data-floor") ?? "").startsWith("glossy|"), undefined, { timeout: 30000 });
  await preferences.getByRole("button", { name: "Close", exact: true }).last().click();
  await settled(page);
  const glossy = await capture();
  await shot("glossy");
  const faint = await changed(glossy, catcher);
  // Summed rather than counted: a rough floor spreads a fainter reflection over more pixels.
  check(faint.sum > 0 && faint.sum < mirrored.sum, `the glossy floor should reflect less than the mirror: ${faint.sum} against ${mirrored.sum}`);

  await button(page, "Scene Preferences").click();
  await preferences.waitFor();
  await preferences.getByLabel("Ground Material").selectOption("mirror");
  await preferences.getByLabel("Roughness").fill("0");
  await preferences.getByLabel("Roughness").press("Enter");
  await page.waitForFunction(() => (document.querySelector('[data-testid="viewport"]')?.getAttribute("data-floor") ?? "").startsWith("mirror|"), undefined, { timeout: 30000 });
  await preferences.getByRole("button", { name: "Close", exact: true }).last().click();
  await settled(page);

  await tab(page, "View");
  await button(page, "Perspective").click();
  await settled(page);
  await page.keyboard.press("Control+f");
  await settled(page);
  await shot("mirror-perspective");
  check((await viewport.getAttribute("data-floor-reflection")) === "true", "the reflection stays in perspective");
  await button(page, "Perspective").click();
  await settled(page);
  await tab(page, "Render");

  // Seen from under the floor, nothing is reflected.
  await orient(page, "Bottom");
  await settled(page);
  await shot("mirror-from-below");
  await orient(page, "Trimetric");
  await page.keyboard.press("Control+f");
  await tab(page, "Render");
  await settled(page);

  await button(page, "Scene Preferences").click();
  await preferences.waitFor();
  await preferences.getByLabel("Ground Material").selectOption("matte");
  await reflects("false");
  await preferences.getByRole("button", { name: "Close", exact: true }).last().click();
}
