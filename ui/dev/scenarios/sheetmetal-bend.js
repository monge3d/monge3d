// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, check, clickAt, expectVolume, field, finishSketch, more, okAndWait, screenOf, settled, sketchOn, tab, typePoint, volume } from "./helpers.js";

/**
 * A plate 40 x 30 x 1 bent along a sketch line and jogged along another. Both lines are sketched on its top face
 * before either feature, short of its edges, so that Extend Section runs them across. Bend turns the narrow side
 * beyond x = 28 up by 90 degrees; Jog lifts the side before x = 10 by 5. Checked by the volumes: each bend of
 * radius 1 takes out its flat length 1.33 x pi / 2 and puts in a quarter ring, and Flat Solid gives the plate back.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function sheetmetalBend(page, shot) {
  const navigator = page.getByLabel("Part Navigator");
  const row = (/** @type {string} */ name) => navigator.getByRole("list", { name: "Model History" }).getByText(name, { exact: true });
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
  await row("Rectangle (1)").click();
  await button(page, "Tab").click();
  await dialog.getByText("1 mm (Sheet Metal Preferences)").waitFor();
  await okAndWait(page, "SB Tab (2)");

  for (const x of [28, 10]) {
    await sketchOn(page, /^face:tab:2:end/);
    await page.keyboard.press("z");
    for (const y of [6, 24]) {
      const at = await screenOf(page, [x, y, 1]);
      await clickAt(page, at.x, at.y);
    }
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    await finishSketch(page);
  }
  await tab(page, "Sheet Metal");

  const perBend = (Math.PI / 4) * 3 - (1.33 * Math.PI) / 2;
  await row("Sketch (3)").click();
  await button(page, "Bend").click();
  await dialog.getByText("Bend Properties").waitFor();
  await dialog.getByLabel("Extend Section").check();
  await page.waitForTimeout(400);
  await shot("sheetmetal-bend-dialog");
  await okAndWait(page, "SB Bend (5)");
  await expectVolume(page, 1200 + 30 * perBend, 0.05);
  await shot("sheetmetal-bend");

  await row("Sketch (4)").click();
  await button(page, "Jog").click();
  await dialog.getByText("Jog Properties").waitFor();
  await field(page, "Height", "5");
  await dialog.getByLabel("Extend Section").check();
  await page.waitForTimeout(400);
  await shot("sheetmetal-jog-dialog");
  await okAndWait(page, "SB Jog (6)");
  await expectVolume(page, 1200 + 3 * 30 * perBend, 0.05);
  await shot("sheetmetal-jog");
  const formed = await volume(page);

  await button(page, "Flat Solid").click();
  await dialog.getByText("Stationary Face").waitFor();
  await okAndWait(page, "Flat Solid (7)");
  await expectVolume(page, formed + 1200, 0.05);
  check(formed > 1200, `the bent plate weighs ${formed}, no more than the flat one`);
  await shot("sheetmetal-bend-flat-solid");
}
