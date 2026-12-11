// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, expectVolume, field, more, okAndWait, settled, tab, typePoint } from "./helpers.js";

/**
 * Holes whose sizes come from the ISO tables, at point features: a Screw Clearance Hole for M6,
 * normal fit, and a Threaded Hole M8 drilled at its tap drill, chamfered out to M8 at both mouths;
 * checked by the volume.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function holetypes(page, shot) {
  const navigator = page.getByLabel("Part Navigator");
  const row = (/** @type {string} */ name) => navigator.getByRole("list", { name: "Model History" }).getByText(name, { exact: true });
  const dialog = page.getByRole("dialog");
  await navigator.getByText("The part is empty").waitFor();
  await settled(page);

  await more(page, "Block");
  await field(page, "Height (ZC)", "20");
  await okAndWait(page, "Block (1)");
  for (const [at, name] of [[[30, 50, 20], "Point (2)"], [[70, 50, 20], "Point (3)"]]) {
    await tab(page, "Curve");
    await button(page, "Point").click();
    await typePoint(page, "Specify Point", at);
    await okAndWait(page, name);
  }
  await tab(page, "Home");

  const drill = async (/** @type {string} */ point, /** @type {string} */ type, /** @type {string} */ feature) => {
    await row(point).click();
    await button(page, "Hole").click();
    await dialog.getByText("Specify Point (1)").waitFor();
    await dialog.getByLabel("Type", { exact: true }).selectOption(type);
    if (type === "threaded") {
      await dialog.getByLabel("Size", { exact: true }).selectOption("M8");
      await dialog.getByRole("button", { name: "Chamfer", exact: true }).click();
      await dialog.getByLabel("Start Chamfer").check();
      await dialog.getByLabel("End Chamfer").check();
    } else await dialog.getByLabel("Screw Size").selectOption("M6");
    await page.waitForTimeout(400);
    await shot(type);
    await okAndWait(page, feature);
  };
  // ISO 273, normal series: 6.6 for M6.
  await drill("Point (2)", "screwClearance", "Screw Clearance Hole (4)");
  await expectVolume(page, 200000 - Math.PI * 3.3 * 3.3 * 20, 0.05);
  // ISO 2306: the tap drill of M8 is 6.8; each 45 degree chamfer from 6.8 to 8 takes 1.296 pi more.
  await drill("Point (3)", "threaded", "Threaded Hole (5)");
  await expectVolume(page, 200000 - Math.PI * (3.3 * 3.3 + 3.4 * 3.4) * 20 - 2 * 1.296 * Math.PI, 0.05);
}
