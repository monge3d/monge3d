// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, check, clickAt, expectVolume, field, finishSketch, more, okAndWait, pick, screenOf, settled, sketchOn, tab, typePoint, volume } from "./helpers.js";

/**
 * A plate 40 x 30 x 1 bent up along x = 28, its line the middle of the bend in the flat, then unbent, drilled through
 * the middle of the flat bend with a hole 1 across, and bent again. Checked by the volumes: the bend of radius 1 takes
 * out its flat length L = 1.33 x pi / 2 and puts in a quarter ring; the hole drilled flat takes pi / 4 out, and once
 * rebent, wrapped round the bend at the neutral radius 1.33, takes pi / 4 / 1.33 x (2^2 - 1^2) / 2 out of the bend;
 * Flat Solid gives the drilled plate back.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function sheetmetalUnbend(page, shot) {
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

  await sketchOn(page, /^face:tab:2:end/);
  await page.keyboard.press("z");
  for (const y of [6, 24]) {
    const at = await screenOf(page, [28, y, 1]);
    await clickAt(page, at.x, at.y);
  }
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await finishSketch(page);
  await tab(page, "Sheet Metal");

  const strip = (1.33 * Math.PI) / 2;
  const formed = 1200 + 30 * ((Math.PI / 4) * 3 - strip);
  await row("Sketch (3)").click();
  await button(page, "Bend").click();
  await dialog.getByText("Bend Properties").waitFor();
  await dialog.getByLabel("Inset", { exact: true }).selectOption("bendCenterLine");
  await dialog.getByLabel("Extend Section").check();
  await okAndWait(page, "SB Bend (4)");
  await expectVolume(page, formed, 0.05);

  await button(page, "Unbend").click();
  await dialog.getByText("Stationary Face").waitFor();
  await pick(page, /^face:bend:4:bend/, 8);
  await page.waitForTimeout(400);
  await shot("sheetmetal-unbend-dialog");
  await okAndWait(page, "SB Unbend (5)");
  await expectVolume(page, 1200, 0.05);
  await shot("sheetmetal-unbend");

  // The middle of the flat bend, on the top face.
  await tab(page, "Curve");
  await button(page, "Point").click();
  await typePoint(page, "Specify Point", [28, 15, 1]);
  await okAndWait(page, "Point (6)");
  await tab(page, "Sheet Metal");
  await row("Point (6)").click();
  await button(page, "Hole").click();
  await dialog.getByText("Specify Point (1)").waitFor();
  await field(page, "Diameter", "1");
  await dialog.getByLabel("Depth Limit").selectOption("throughBody");
  await okAndWait(page, "Simple Hole (7)");
  const hole = Math.PI / 4;
  await expectVolume(page, 1200 - hole, 0.05);
  await shot("sheetmetal-unbend-hole");

  await button(page, "Rebend").click();
  await dialog.getByLabel("Unbend", { exact: true }).waitFor();
  await shot("sheetmetal-rebend-dialog");
  await okAndWait(page, "SB Rebend (8)");
  const rebent = formed - (hole / 1.33) * 1.5;
  await expectVolume(page, rebent, 0.05);
  await shot("sheetmetal-rebend");
  const bent = await volume(page);
  check(bent < formed, `the rebent part weighs ${bent}, no less than without its hole`);

  await button(page, "Flat Solid").click();
  await dialog.getByText("Stationary Face").waitFor();
  await okAndWait(page, "Flat Solid (9)");
  await expectVolume(page, rebent + 1200 - hole, 0.05);
  await shot("sheetmetal-rebend-flat-solid");
}
