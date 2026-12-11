// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { readFile } from "node:fs/promises";

import { button, check, clickAt, field, more, okAndWait, orient, screenOf, settled, tab } from "./helpers.js";

/**
 * The floor of Ray Traced Studio laid on a pick while the window is ray traced: Preferences opened
 * from Scene Preferences, Ground Plane Face or Plane, a click on the side face of a block; then a datum plane
 * taken from the Part Navigator; then a face of a component of an assembly opened from a STEP file.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function studiofloorpick(page, shot) {
  await page.setViewportSize({ width: 960, height: 640 });
  const navigator = page.getByLabel("Part Navigator");
  const viewport = page.locator('[data-testid="viewport"]');
  await navigator.getByText("The part is empty").waitFor();
  await settled(page);
  await more(page, "Block");
  await field(page, "Length (XC)", "80");
  await field(page, "Width (YC)", "60");
  await field(page, "Height (ZC)", "40");
  await okAndWait(page, "Block (1)");
  await orient(page, "Trimetric");
  await page.keyboard.press("Control+f");
  await tab(page, "Render");
  await settled(page);

  const floorIs = (/** @type {string} */ want) => page.waitForFunction((value) => document.querySelector('[data-testid="viewport"]')?.getAttribute("data-floor") === value, want, { timeout: 30000 });
  const rayTraced = button(page, "Ray Traced Studio");
  await rayTraced.click();
  await page.waitForFunction(() => document.querySelector('[data-testid="viewport"]')?.getAttribute("data-ray-traced") === "on", undefined, { timeout: 120000 });
  await page.waitForFunction(() => Number(document.querySelector('[data-testid="viewport"]')?.getAttribute("data-ray-samples") ?? -1) >= 1, undefined, { timeout: 240000, polling: "raf" });
  await button(page, "Scene Preferences").click();
  const preferences = page.getByRole("dialog", { name: "Scene Preferences" });
  await preferences.waitFor();
  await preferences.getByLabel("Ground Plane").selectOption("face");
  const step = preferences.getByRole("button", { name: /Select Face or Plane/ });
  check((await step.getAttribute("aria-current")) === "step", "the step is active once Face or Plane is chosen");
  await shot("step-active");

  // The front face of the block, at YC = 0: the floor's up is its inside, +YC. Picked near its left
  // edge, since Scene Preferences covers the right of the window.
  const front = await screenOf(page, [8, 0, 20]);
  const under = await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.closest('[data-testid="viewport"]') !== null, front);
  check(under, "the front face is not covered by a dialog");
  await clickAt(page, front.x, front.y);
  await floorIs("shadowCatcher|0,1,0");
  check((await viewport.getAttribute("data-ray-traced")) === "on", "the window stays ray traced");
  check((await step.getAttribute("aria-current")) === null, "the step is answered");
  check((await step.textContent())?.includes("1") ?? false, "the step holds the face");
  await page.waitForFunction(() => Number(document.querySelector('[data-testid="viewport"]')?.getAttribute("data-ray-samples") ?? -1) >= 1, undefined, { timeout: 240000, polling: "raf" });
  await page.getByTestId("ray-trace-bar").getByRole("button", { name: "Pause" }).click();
  await shot("floor-on-face");

  // The XC-YC plane of the absolute coordinate system, from the Part Navigator.
  await step.click();
  check((await step.getAttribute("aria-current")) === "step", "the step is active again when pressed");
  await navigator.getByText("DCS (0)", { exact: true }).click();
  await floorIs("shadowCatcher|0,0,1");
  check((await step.getAttribute("aria-current")) === null, "the plane of the navigator answers the step");
  await shot("floor-on-datum");

  await preferences.getByLabel("Ground Plane").selectOption("xy");
  await preferences.getByRole("button", { name: "Close", exact: true }).last().click();
  await rayTraced.click();
  await page.waitForFunction(() => document.querySelector('[data-testid="viewport"]')?.getAttribute("data-ray-traced") === "off");

  // A face of a component: the bottom of the base plate of an assembly, seen from below.
  const rig = await readFile(new URL("../fixtures/rig.step", import.meta.url));
  await page.getByRole("tab", { name: "File", exact: true }).click();
  await page.getByLabel("STEP file").setInputFiles({ name: "rig.step", mimeType: "model/step", buffer: rig });
  const importing = page.getByRole("dialog", { name: "Import STEP" });
  await importing.getByLabel("Import To", { exact: true }).selectOption("newPart");
  await importing.getByRole("button", { name: "OK" }).click();
  await page.getByLabel("Status", { exact: true }).getByText(/^rig\.step opened as an assembly/).waitFor({ timeout: 120000 });
  await orient(page, "Bottom");
  await page.keyboard.press("Control+f");
  await tab(page, "Render");
  await button(page, "Studio").click();
  await settled(page);
  await button(page, "Scene Preferences").click();
  await preferences.waitFor();
  await preferences.getByLabel("Ground Plane").selectOption("face");
  check((await step.getAttribute("aria-current")) === "step", "the step is active in the assembly");
  const box = await viewport.boundingBox();
  if (!box) throw new Error("no graphics window");
  await clickAt(page, box.x + box.width * 0.3, box.y + box.height / 2);
  await page.waitForFunction(() => /\|face:/.test(document.querySelector('[data-testid="viewport"]')?.getAttribute("data-studio-scene") ?? ""), undefined, { timeout: 30000 });
  check((await step.getAttribute("aria-current")) === null, "the face of the component answers the step");
  await orient(page, "Trimetric");
  await settled(page);
  await step.scrollIntoViewIfNeeded();
  await shot("floor-on-component-face");
}
