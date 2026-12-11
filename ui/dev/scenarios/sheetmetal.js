// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, check, field, file, more, okAndWait, pick, settled, tab, typePoint, volume } from "./helpers.js";

/**
 * Sheet metal as a user starts it: Application > Sheet Metal shows its tab; a rectangle 40 x 30
 * made a base Tab of the default thickness 1; a Flange on a top edge with the default values
 * (Material Inside, length 25 measured Inside, bend radius 1, neutral factor 0.33); then Sheet
 * Metal Preferences set the thickness to 2 and both features follow. Checked by the volume of the
 * part: the flange takes (R + T) x T off the web and adds the bend and its web over the edge it is on.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function sheetmetal(page, shot) {
  const navigator = page.getByLabel("Part Navigator");
  const row = (/** @type {string} */ name) => navigator.getByText(name, { exact: true });
  const dialog = page.getByRole("dialog");
  await navigator.getByText("The part is empty").waitFor();
  await settled(page);

  await tab(page, "Curve");
  await more(page, "Rectangle");
  await dialog.getByLabel("Type", { exact: true }).selectOption("originAndSize");
  await typePoint(page, "Specify Origin", [0, 0, 0]);
  await field(page, "Width", "40");
  await field(page, "Height", "30");
  await okAndWait(page, "Rectangle (1)");

  await tab(page, "Application");
  await button(page, "Sheet Metal").click();
  await page.getByRole("tab", { name: "Sheet Metal", exact: true, selected: true }).waitFor();
  await shot("sheetmetal-tab");

  await row("Rectangle (1)").click();
  await button(page, "Tab").click();
  await dialog.getByText("1 mm (Sheet Metal Preferences)").waitFor();
  await shot("sheetmetal-tab-dialog");
  await okAndWait(page, "SB Tab (2)");
  const plate = await volume(page);
  check(Math.abs(plate - 1200) < 0.02, `the base tab weighs ${plate}, not 40 x 30 x 1`);

  await button(page, "Flange").click();
  await pick(page, /^edge:edge\(.*tab:2:end/, 8);
  await dialog.getByText("Bend Relief").waitFor();
  await page.waitForTimeout(400);
  await shot("sheetmetal-flange-dialog");
  await okAndWait(page, "SB Flange (3)");
  await shot("sheetmetal-flange");
  // Per mm of edge, for a thickness t: the web loses (1 + t) x t, the bend is a quarter ring pi / 4 x ((1 + t)^2 - 1), the web of the flange 24 x t.
  const perWidth = (/** @type {number} */ t) => -(1 + t) * t + (Math.PI / 4) * ((1 + t) ** 2 - 1) + 24 * t;
  const formed = await volume(page);
  const width = [30, 40].find((w) => Math.abs(formed - (1200 + w * perWidth(1))) < 0.05);
  check(width !== undefined, `the flanged part weighs ${formed}, which no top edge of the plate gives`);

  await file(page, "Sheet Metal Preferences");
  await field(page, "Material Thickness", "2");
  await shot("sheetmetal-preferences");
  await button(page, "OK").click();
  await settled(page);
  const thicker = 2400 + (width ?? 0) * perWidth(2);
  const deadline = Date.now() + 8000;
  let found = await volume(page);
  while (Math.abs(found - thicker) > 0.05 && Date.now() < deadline) {
    await page.waitForTimeout(150);
    found = await volume(page);
  }
  check(Math.abs(found - thicker) <= 0.05, `with a thickness of 2 the part weighs ${found}, not ${thicker}`);
  await tab(page, "Sheet Metal");
  await shot("sheetmetal-thicker");
}
