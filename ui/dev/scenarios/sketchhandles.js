// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { check, clickAt, expectCue, frames, persistentRelations, sketchOn, status, viewportBox } from "./helpers.js";

/**
 * The arrowheads of a dimension, dragged to change its value by whole millimetres in one undo step,
 * and the sketch axes as infinite lines, picked far from the origin as constraint references.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function sketchhandles(page, shot) {
  await sketchOn(page, /^datum:XY/);
  await persistentRelations(page);
  const { cx, cy } = await viewportBox(page);
  const at = (/** @type {number} */ x, /** @type {number} */ y) => /** @type {[number, number]} */ ([cx + x, cy - y]);
  const click = (/** @type {number} */ x, /** @type {number} */ y) => clickAt(page, ...at(x, y));
  const needs = async () => {
    await frames(page);
    await page.waitForTimeout(250);
    return Number(/Sketch needs (\d+) constraint/.exec(await status(page))?.[1]);
  };
  const leave = async () => {
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
  };
  const dimension = page.getByRole("button", { name: /^Dimension / });
  const valueOf = async () => Number((await dimension.first().getAttribute("aria-label"))?.replace("Dimension ", ""));

  // A free line, given the dimension Monge3D proposes for it.
  await page.keyboard.press("l");
  await page.keyboard.down("Alt");
  await click(-260, -120);
  await click(-80, -150);
  await page.keyboard.up("Alt");
  await leave();
  await click(-170, -135);
  const proposed = page.getByRole("button", { name: /^Proposed Dimension / });
  await proposed.waitFor({ timeout: 4000 });
  await proposed.click();
  await dimension.first().waitFor({ timeout: 4000 });
  const before = await valueOf();
  check(Number.isInteger(before), `the accepted dimension is not rounded: ${before}`);

  // Its arrowheads are handles: dragging one away lengthens the line, by whole millimetres.
  const handles = page.getByRole("slider", { name: /^Dimension Handle / });
  check((await handles.count()) === 2, `a linear dimension should have two handles, not ${await handles.count()}`);
  await dimension.first().hover();
  await frames(page);
  await shot("handles-shown");
  const boxes = await Promise.all([0, 1].map(async (k) => (await handles.nth(k).boundingBox())));
  const far = /** @type {{ x: number, y: number, width: number, height: number }} */ (boxes[0] && boxes[1] && boxes[1].x > boxes[0].x ? boxes[1] : boxes[0]);
  const grip = [far.x + far.width / 2, far.y + far.height / 2];
  await page.mouse.move(grip[0], grip[1]);
  await page.mouse.down();
  await page.mouse.move(grip[0] + 40, grip[1] - 5, { steps: 6 });
  await page.waitForTimeout(250);
  const midway = await valueOf();
  await page.mouse.move(grip[0] + 90, grip[1] - 10, { steps: 6 });
  await frames(page);
  await page.waitForTimeout(300);
  await shot("handle-dragging");
  await page.mouse.up();
  await frames(page);
  await page.waitForTimeout(300);
  const after = await valueOf();
  check(midway > before && after > midway, `the value did not follow the handle: ${before}, ${midway}, ${after}`);
  check(Number.isInteger(after), `the dragged value is not a whole millimetre: ${after}`);
  await shot("handle-dragged");
  await page.keyboard.press("Control+z");
  await frames(page);
  await page.waitForTimeout(300);
  check((await valueOf()) === before, `one undo did not give the value back: ${before} then ${await valueOf()}`);
  // Without its dimension the line is free, so constraining one end leaves the other where it is.
  await page.keyboard.press("Control+z");
  await frames(page);
  check((await dimension.count()) === 0, "a second undo did not take the dimension away");
  await leave();
  await click(250, 150);

  // The axes run across the view: picked far beyond their arrows.
  await page.mouse.move(...at(0, 230));
  await frames(page);
  await shot("y-axis-preselected-far");
  const free = await needs();
  await page.keyboard.press("c");
  const dialog = page.getByRole("dialog", { name: "Geometric Constraints" });
  await dialog.getByRole("button", { name: "Point on Curve" }).click();
  await expectCue(page, "Select the object to constrain");
  await click(-80, -150);
  await expectCue(page, "Select the object to constrain to");
  await click(0, 230);
  check((await needs()) === free - 1, "Point on Curve to the Y axis, far from the origin, did not remove a degree of freedom");
  await dialog.getByRole("button", { name: "Point on Curve" }).click();
  await click(-260, -120);
  // Right of the origin: on the left, the dialog covers the axis.
  await click(330, 0);
  check((await needs()) === free - 2, "Point on Curve to the X axis, far from the origin, did not remove a degree of freedom");
  await dialog.getByText("Close", { exact: true }).click();
  await shot("points-on-infinite-axes");
}
