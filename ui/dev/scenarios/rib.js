// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, check, expectCue, expectPreview, expectVolume, field, finishSketch, frames, more, okAndWait, settled, sketchOn, typePoint, viewportBox } from "./helpers.js";

/**
 * A gusset in an L bracket: the sloped edge sketched on XZ, the bracket made of two blocks
 * across that plane, then Rib with walls parallel to the section plane fills the corner up to
 * the line; editing it makes it thicker. Then a channel under the bracket, its wall tops on XY,
 * and a rib with walls perpendicular to a line sketched on XY runs down to its floor and out to
 * both walls; the Thickness handle is looked at symmetric and asymmetric with the side reversed.
 * Edited, that rib starts 10 below the wall tops and its sides are drafted 2 degrees from there.
 * Checked by the volume of the part.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function rib(page, shot) {
  const navigator = page.getByLabel("Part Navigator");
  const row = (/** @type {string} */ name) => navigator.getByText(name, { exact: true });
  const dialog = page.getByRole("dialog");
  await navigator.getByText("The part is empty").waitFor();
  await settled(page);

  // The section first, while no body hides the plane: from (5, 30) to (30, 5) in x and z.
  await sketchOn(page, /^datum:XZ/);
  const { cx, cy } = await viewportBox(page);
  await page.keyboard.press("l");
  await expectCue(page, "Select the first point of the line");
  await page.mouse.move(cx + 40, cy - 40);
  await frames(page);
  await page.keyboard.type("5");
  await page.keyboard.press("Tab");
  await page.keyboard.type("30");
  await page.keyboard.press("Enter");
  await expectCue(page, "Select the second point of the line");
  await page.mouse.move(cx + 90, cy);
  await frames(page);
  await page.keyboard.type(String(25 * Math.SQRT2));
  await page.keyboard.press("Tab");
  await page.keyboard.type("-45");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Escape");
  await finishSketch(page);

  // The section of the second rib, on XY: from (10, 0) along x, 40 long.
  await sketchOn(page, /^datum:XY/);
  await page.keyboard.press("l");
  await expectCue(page, "Select the first point of the line");
  await page.mouse.move(cx + 40, cy + 40);
  await frames(page);
  await page.keyboard.type("10");
  await page.keyboard.press("Tab");
  await page.keyboard.type("0");
  await page.keyboard.press("Enter");
  await expectCue(page, "Select the second point of the line");
  await page.mouse.move(cx + 90, cy + 40);
  await frames(page);
  await page.keyboard.type("40");
  await page.keyboard.press("Tab");
  await page.keyboard.type("0");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Escape");
  await finishSketch(page);

  // The bracket: a floor 50 x 20 x 5 and a leg 5 x 20 x 50, both from y = -10.
  const block = async (/** @type {string} */ length, /** @type {string} */ height, /** @type {number} */ id, /** @type {boolean} */ unite, at = [0, -10, 0]) => {
    await more(page, "Block");
    await field(page, "Length (XC)", length);
    await field(page, "Width (YC)", "20");
    await field(page, "Height (ZC)", height);
    await typePoint(page, "Specify Point", at);
    if (unite) await dialog.getByLabel("Boolean", { exact: true }).selectOption("unite");
    await page.waitForTimeout(500);
    await okAndWait(page, `Block (${id})`);
  };
  await block("50", "5", 3, false);
  await block("5", "50", 4, true);
  const bracket = 50 * 20 * 5 + 5 * 20 * 45;
  await expectVolume(page, bracket, 0.05);
  await button(page, "Fit").click();
  await settled(page);

  // Rib from the sketch selected beforehand: the corner filled up to the line, 4 thick about the plane.
  await row("Sketch (1)").click();
  await more(page, "Rib");
  await dialog.getByText("Select Curve (1)").waitFor();
  check((await dialog.getByLabel("Draft", { exact: true }).count()) === 1, "walls perpendicular to the section plane offer a draft");
  await dialog.getByLabel("Walls", { exact: true }).selectOption("parallel");
  check((await dialog.getByLabel("Draft", { exact: true }).count()) === 0, "walls parallel to the section plane have no draft");
  check((await dialog.getByLabel("Offset", { exact: true }).count()) === 0, "walls parallel to the section plane have no cap");
  await field(page, "Thickness", "4");
  await expectPreview(page);
  await shot("rib-dialog");
  await okAndWait(page, "Rib (5)");
  await expectVolume(page, bracket + 312.5 * 4, 0.05);
  await shot("rib-gusset");

  // Edited: 6 thick.
  await row("Rib (5)").dblclick();
  await page.getByRole("dialog", { name: "Rib" }).waitFor();
  await field(page, "Thickness", "6");
  // A preview of the previous value may still be up: the debounce is waited out first.
  await page.waitForTimeout(800);
  await expectPreview(page);
  await shot("rib-edit");
  await button(page, "OK").click();
  await page.getByRole("dialog", { name: "Rib" }).waitFor({ state: "hidden" });
  await settled(page);
  await expectVolume(page, bracket + 312.5 * 6, 0.05);
  check((await navigator.locator('[data-state="failed"]').count()) === 0, "a feature failed");
  await shot("rib-thicker");

  // A channel under the bracket, each block touching what is there: a wall 5 thick from z = -40 up to the bracket, a floor 60 x 20 x 5, the other wall.
  await block("5", "40", 6, true, [0, -10, -40]);
  await block("60", "5", 7, true, [0, -10, -40]);
  await block("5", "40", 8, true, [55, -10, -40]);
  const channel = 60 * 20 * 5 + 2 * 5 * 20 * 35;
  await expectVolume(page, bracket + 312.5 * 6 + channel, 0.05);
  await button(page, "Fit").click();
  await settled(page);

  // Rib with walls perpendicular to XY, the first choice of the dialog (it remembers parallel from the last rib): down from the line
  // to the floor, out to both walls, 4 thick.
  await row("Sketch (2)").click();
  await more(page, "Rib");
  await dialog.getByText("Select Curve (1)").waitFor();
  await dialog.getByLabel("Walls", { exact: true }).selectOption("perpendicular");
  await field(page, "Thickness", "4");
  await expectPreview(page);
  await shot("rib-perpendicular-handle");
  await dialog.getByLabel("Dimension", { exact: true }).selectOption("asymmetric");
  await dialog.getByLabel("Reverse Rib Side").click();
  // A preview of the previous value may still be up: the debounce is waited out first.
  await page.waitForTimeout(800);
  await expectPreview(page);
  await shot("rib-perpendicular-flipped");
  await okAndWait(page, "Rib (9)");
  await expectVolume(page, bracket + 312.5 * 6 + channel + 50 * 4 * 35, 0.05);
  check((await navigator.locator('[data-state="failed"]').count()) === 0, "a feature failed");
  await shot("rib-perpendicular");

  // Edited: the cap 10 below the wall tops, the sides drafted 2 degrees from it.
  await row("Rib (9)").dblclick();
  await page.getByRole("dialog", { name: "Rib" }).waitFor();
  await field(page, "Offset", "10");
  await dialog.getByLabel("Draft", { exact: true }).selectOption("useCap");
  await field(page, "Angle", "2");
  await page.waitForTimeout(800);
  await expectPreview(page);
  await shot("rib-cap-draft-dialog");
  await button(page, "OK").click();
  await page.getByRole("dialog", { name: "Rib" }).waitFor({ state: "hidden" });
  await settled(page);
  await expectVolume(page, bracket + 312.5 * 6 + channel + 50 * 25 * (4 + 25 * Math.tan((2 * Math.PI) / 180)), 0.05);
  check((await navigator.locator('[data-state="failed"]').count()) === 0, "a feature failed");
  await shot("rib-cap-draft");
}
