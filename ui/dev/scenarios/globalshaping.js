// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, expectVolume, field, more, okAndWait, settled, tab, typePoint } from "./helpers.js";

/**
 * Global Shaping By Curve, made as a user does: a square bar 10 x 10 x 60 along ZC, its centre line,
 * and a quarter arc as long as the bar leaving the bottom of that line in the XZ plane; the bar
 * carried from the line onto the arc keeps its volume, then is edited with a twist of 0 to 90
 * degrees along it, and with Keep Base Length off from the middle of the arc, compressed onto its second half.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function globalshaping(page, shot) {
  const navigator = page.getByLabel("Part Navigator");
  const row = (/** @type {string} */ name) => navigator.getByRole("list", { name: "Model History" }).getByText(name, { exact: true });
  const dialog = page.getByRole("dialog");
  await navigator.getByText("The part is empty").waitFor();
  await settled(page);

  await more(page, "Block");
  await field(page, "Length (XC)", "10");
  await field(page, "Width (YC)", "10");
  await field(page, "Height (ZC)", "60");
  await okAndWait(page, "Block (1)");
  await expectVolume(page, 6000, 0.01);

  // The centre line of the bar, then a quarter circle of radius 120/pi, 60 long, turning toward XC.
  const radius = 120 / Math.PI;
  await tab(page, "Curve");
  await button(page, "Line").click();
  await typePoint(page, "Specify Start Point", [5, 5, 0]);
  await typePoint(page, "Specify End Point", [5, 5, 60]);
  await okAndWait(page, "Line (2)");
  await button(page, "Arc/Circle").click();
  await typePoint(page, "Specify Start Point", [5, 5, 0]);
  await typePoint(page, "Specify End Point", [5 + radius, 5, radius]);
  await typePoint(page, "Specify Mid Point", [5 + radius * (1 - Math.SQRT1_2), 5, radius * Math.SQRT1_2]);
  await okAndWait(page, "Arc (3)");
  await button(page, "Fit").click();
  await settled(page);

  await tab(page, "Surface");
  await button(page, "Global Shaping").click();
  // The only body of the part is already the body to deform.
  await dialog.getByText("Select Body (1)").waitFor();
  await dialog.getByRole("button", { name: /^Select Curve/ }).first().click();
  await row("Line (2)").click();
  await dialog.getByText("Select Curve (1)").first().waitFor();
  await dialog.getByRole("button", { name: /^Select Curve/ }).nth(1).click();
  await row("Arc (3)").click();
  await dialog.getByText("Select Curve (1)").nth(1).waitFor();
  await page.waitForTimeout(1500);
  await shot("dialog");
  await okAndWait(page, "Global Shaping (4)");
  await button(page, "Fit").click();
  await settled(page);
  // Each section is symmetric about the centre line, whose length is kept.
  await expectVolume(page, 6000, 1);
  await shot("bent");

  // A twist growing from 0 to 90 degrees along the arc.
  await row("Global Shaping (4)").dblclick();
  await dialog.getByLabel("Law Type").selectOption("linear");
  await field(page, "Start", "0");
  await field(page, "End", "90");
  await page.waitForTimeout(1500);
  await shot("twist-dialog");
  await okAndWait(page, "Global Shaping (4)");
  await settled(page);
  await expectVolume(page, 6000, 1);
  await shot("twisted");

  // Without Keep Base Length, from the middle of the arc: the bar takes the half of the arc left, 30 long.
  await row("Global Shaping (4)").dblclick();
  await field(page, "% Arc Length", "50");
  await dialog.getByLabel("Keep Base Length").uncheck();
  await page.waitForTimeout(1500);
  await shot("compress-dialog");
  await okAndWait(page, "Global Shaping (4)");
  await settled(page);
  await expectVolume(page, 3000, 1);
  await shot("compressed");
}
