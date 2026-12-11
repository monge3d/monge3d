// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, check, clickAt, expectVolume, finishSketch, okAndWait, settled, sketchOn, tab, viewportBox, volume } from "./helpers.js";

/**
 * A channel made in one go: an open profile of three lines sketched on XY, then Contour Flange on the Sheet Metal
 * tab sweeps it 50 wide, 1 thick, each corner a bend of radius 1. Flat Solid lays it out beside it; Flat Pattern
 * draws its outline and a centre line per bend. Checked by the volumes: the flat body differs from the formed
 * one by width x angle x T^2 x (K - 1/2) over the two quarter bends, whatever the lengths of the lines.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function sheetmetalContour(page, shot) {
  const navigator = page.getByLabel("Part Navigator");
  const row = (/** @type {string} */ name) => navigator.getByRole("list", { name: "Model History" }).getByText(name, { exact: true });
  const dialog = page.getByRole("dialog");
  await navigator.getByText("The part is empty").waitFor();
  await settled(page);

  await sketchOn(page, /^datum:XY/);
  const box = await viewportBox(page);
  const corners = [
    [box.cx - 140, box.cy - 100],
    [box.cx - 140, box.cy + 80],
    [box.cx + 140, box.cy + 80],
    [box.cx + 140, box.cy - 100],
  ];
  await page.keyboard.press("z");
  for (const [x, y] of corners) await clickAt(page, x ?? 0, y ?? 0);
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await finishSketch(page);

  await tab(page, "Application");
  await button(page, "Sheet Metal").click();
  await page.getByRole("tab", { name: "Sheet Metal", exact: true, selected: true }).waitFor();
  await row("Sketch (1)").click();
  await button(page, "Contour Flange").click();
  await dialog.getByText("1 mm (Sheet Metal Preferences)").first().waitFor();
  await dialog.getByText("Bend Parameters").waitFor();
  await page.waitForTimeout(400);
  await shot("sheetmetal-contour-dialog");
  await okAndWait(page, "SB Contour Flange (2)");
  await shot("sheetmetal-contour");
  const formed = await volume(page);
  check(formed > 50 * 20, `the contour flange weighs ${formed}, too little for three webs 50 wide`);

  await button(page, "Flat Solid").click();
  await dialog.getByText("Stationary Face").waitFor();
  await okAndWait(page, "Flat Solid (3)");
  await expectVolume(page, 2 * formed + 50 * Math.PI * (0.33 - 0.5), 1);
  await shot("sheetmetal-contour-flat-solid");

  await button(page, "Flat Pattern").click();
  await dialog.getByText("Upward Face").waitFor();
  await okAndWait(page, "Flat Pattern (4)");
  await shot("sheetmetal-contour-flat-pattern");
}
