// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, check, expectCue, field, measure, okAndWait, pick, settled, tab, typePoint } from "./helpers.js";

/**
 * Bridge Curve between two lines, checked by its length, then a circle swept along it with
 * Sweep along Guide. The two lines run along X and along Y, 37.417 apart: the tangent bridge is
 * the cubic whose inner poles stand a third of that from each end, 40.871 long.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function bridgecurve(page, shot) {
  const navigator = page.getByLabel("Part Navigator");
  const dialog = page.getByRole("dialog");
  const curve = async (/** @type {string} */ name) => {
    await tab(page, "Curve");
    await button(page, name).click();
    await page.getByRole("dialog", { name }).waitFor();
  };
  await navigator.getByText("The part is empty").waitFor();
  await settled(page);

  for (const [name, from, to] of /** @type {[string, number[], number[]][]} */ ([["Line (1)", [0, 0, 0], [40, 0, 0]], ["Line (2)", [60, 30, 10], [60, 70, 10]]])) {
    await curve("Line");
    await typePoint(page, "Specify Start Point", from);
    await typePoint(page, "Specify End Point", to);
    await okAndWait(page, name);
  }
  await button(page, "Fit").click();
  await settled(page);

  await curve("Bridge Curve");
  await expectCue(page, "Select the curve the bridge starts from");
  await pick(page, /^curve:1:edge:line$/);
  await dialog.getByRole("button", { name: /^Select Curve/ }).nth(1).click();
  await expectCue(page, "Select the curve the bridge ends on");
  await pick(page, /^curve:2:edge:line$/);
  await page.waitForTimeout(600);
  await shot("bridge-preview");
  await okAndWait(page, "Bridge Curve (3)");
  await measure(page, [/^curve:3:edge:bridge$/], /40\.87\d* mm/);

  // A circle normal to the start of the bridge, swept along it.
  await curve("Arc/Circle");
  await dialog.getByLabel("Type", { exact: true }).selectOption("centreRadius");
  await typePoint(page, "Specify Center Point", [40, 0, 0]);
  await field(page, "Radius", "3");
  await dialog.getByRole("button", { name: /^Select Plane/ }).click();
  // The dialog stands over the origin, where the datum planes are: Fit frames beside it.
  await button(page, "Fit").click();
  await settled(page);
  await pick(page, /^datum:YZ$/, 12);
  await page.waitForTimeout(350);
  await button(page, "OK").click();
  await navigator.getByText(/^(Arc|Circle) \(4\)$/).waitFor();
  await settled(page);
  await tab(page, "Surface");
  await button(page, "Sweep along Guide").click();
  await page.getByRole("dialog", { name: "Sweep along Guide" }).waitFor();
  await pick(page, /^curve:4:edge:/);
  await dialog.getByRole("button", { name: /^Select Curve/ }).nth(1).click();
  await pick(page, /^curve:3:edge:bridge$/);
  await dialog.getByLabel("First Offset", { exact: true }).waitFor();
  await page.waitForTimeout(800);
  await shot("sweep-along-bridge-preview");
  await okAndWait(page, "Sweep along Guide (5)");
  await button(page, "Fit").click();
  await settled(page);
  await shot("sweep-along-bridge");
  check((await navigator.locator('[data-state="failed"]').count()) === 0, "a feature failed");
}
