// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, check, clickAt, expectCue, finishSketch, frames, settled, sketchOn, viewportBox } from "./helpers.js";

/**
 * Studio Spline in a sketch: an open spline through points finished with Enter and closed by a
 * line between its ends, then a spline closed on its first point. A point of the first is
 * dragged: the curve follows. The Sketch Navigator names them. A line is made tangent to the end
 * of the first, then deleted; the closed one is mirrored about the Y axis. The three regions are
 * extruded.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function sketchspline(page, shot) {
  const navigator = page.getByLabel("Part Navigator");
  await sketchOn(page, /^datum:XY/);
  const { cx, cy } = await viewportBox(page);
  const at = (/** @type {number} */ x, /** @type {number} */ y) => /** @type {[number, number]} */ ([cx + x, cy - y]);
  const click = (/** @type {number} */ x, /** @type {number} */ y) => clickAt(page, ...at(x, y));

  await button(page, "Studio Spline").click();
  const dialog = page.getByRole("dialog", { name: "Studio Spline" });
  await dialog.waitFor();
  await expectCue(page, "Select the first point of the spline");
  await click(-200, 120);
  await click(-140, 170);
  await click(-80, 110);
  await page.mouse.move(...at(-20, 160));
  await frames(page);
  await shot("open-spline-preview");
  await page.keyboard.press("Enter");
  await expectCue(page, "Select the first point of the spline");

  // By Poles shows the degree; back to Through Points for the closed one.
  await dialog.getByRole("button", { name: "By Poles" }).click();
  await dialog.getByLabel("Degree").waitFor();
  await shot("by-poles-options");
  await dialog.getByRole("button", { name: "Through Points" }).click();

  await click(60, -40);
  await click(160, -60);
  await click(180, -150);
  await click(80, -170);
  await click(60, -40);
  await expectCue(page, "Select the first point of the spline");
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await dialog.waitFor({ state: "detached" });

  await button(page, "Line").click();
  await click(-200, 120);
  await click(-80, 110);
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");

  // A defining point dragged: the open spline follows it.
  await page.mouse.move(...at(-140, 170));
  await page.mouse.down();
  await page.mouse.move(...at(-140, 210), { steps: 6 });
  await page.mouse.up();
  await settled(page);
  await shot("splines-drawn-point-dragged");
  const tree = page.getByRole("region", { name: "Sketch Navigator" }).getByRole("tree", { name: "Sketch Objects" });
  const splines = tree.getByRole("treeitem", { name: /^Studio Spline \d+$/ });
  check((await splines.count()) === 2, `the Sketch Navigator should list two Studio Splines, not ${await splines.count()}`);

  // A line from the end of the open spline, made tangent to it: the symbol is drawn beside the spline.
  await button(page, "Line").click();
  await click(-80, 110);
  await click(-10, 60);
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await splines.first().click();
  await click(-45, 85);
  const toolbar = page.getByRole("toolbar", { name: "Shortcut toolbar" });
  await toolbar.getByRole("button", { name: "Tangent" }).click();
  await settled(page);
  await shot("spline-end-tangent-to-line");
  // The line would branch the profile: deleted, with its tangency.
  await page.keyboard.press("Escape");
  await click(-45, 85);
  await page.keyboard.press("Delete");
  await settled(page);

  // The closed spline mirrored about the Y axis: a whole spline, its points kept symmetric.
  await splines.nth(1).click();
  await button(page, "Mirror Curve").click();
  const mirror = page.getByRole("dialog", { name: "Mirror Curve" });
  await mirror.getByText("Select Curve (1)").waitFor();
  await clickAt(page, cx + 400, cy + 250, { button: "middle" });
  await expectCue(page, "Select the Centerline");
  await click(0, 35);
  await mirror.getByText("Select Centerline (1)").waitFor();
  await mirror.getByRole("button", { name: "OK", exact: true }).click();
  await mirror.waitFor({ state: "detached" });
  await settled(page);
  check((await splines.count()) === 3, `the mirror should add a third Studio Spline, the navigator lists ${await splines.count()}`);
  await shot("closed-spline-mirrored");
  await finishSketch(page);

  await navigator.getByText("Sketch (1)", { exact: true }).click();
  await page.keyboard.press("x");
  await page.getByLabel("End Distance").fill("5");
  await button(page, "OK").click();
  await navigator.getByText("Extrude (2)", { exact: true }).waitFor();
  await settled(page);
  await shot("closed-spline-extruded");
  const volume = Number.parseFloat(await navigator.getByTestId("volume").innerText());
  check(volume > 0, `the spline regions extruded have a volume, not ${volume}`);
}
