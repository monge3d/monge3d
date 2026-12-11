// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, expectVolume, field, more, okAndWait, pick, settled, tab, typePoint } from "./helpers.js";

/**
 * Direct edits driven by sizes: a hole drilled through a block is recognised from its wall and
 * widened by Resize Hole, then Linear Dimension drives the distance from a datum plane to the top,
 * the top moving and the hole following. Each step is checked by the volume of the part.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function directdimensions(page, shot) {
  const navigator = page.getByLabel("Part Navigator");
  const dialog = page.getByRole("dialog");
  await navigator.getByText("The part is empty").waitFor();
  await settled(page);

  await more(page, "Block");
  await okAndWait(page, "Block (1)");
  await tab(page, "Curve");
  await button(page, "Point").click();
  await typePoint(page, "Specify Point", [50, 50, 100]);
  await okAndWait(page, "Point (2)");
  await tab(page, "Home");
  await navigator.getByText("Point (2)", { exact: true }).click();
  await button(page, "Hole").click();
  await dialog.getByText("Specify Point (1)").waitFor();
  await field(page, "Diameter", "10");
  await dialog.getByLabel("Depth Limit").selectOption("throughBody");
  await okAndWait(page, "Simple Hole (3)");
  await expectVolume(page, 1_000_000 - Math.PI * 25 * 100, 1);

  // Resize Hole: the wall picked, the hole recognised as simple and through, its diameter typed.
  await page.keyboard.press("Escape");
  await button(page, "Resize Hole").click();
  await pick(page, /^face:hole:3:/, 8);
  await field(page, "Diameter", "16");
  await page.waitForTimeout(400);
  await shot("resize-hole");
  await okAndWait(page, "Resize Hole (4)");
  await expectVolume(page, 1_000_000 - Math.PI * 64 * 100, 1);

  // Linear Dimension: from a datum plane 30 below the top to the top, driven from 30 to 10 by the top.
  await button(page, "Datum Plane").click();
  await pick(page, /^face:box:1:zmax/);
  await field(page, "Distance", "-30");
  await okAndWait(page, "Datum Plane (5)");
  await button(page, "Linear Dimension").click();
  await pick(page, /^datum:feature:5/, 8);
  await dialog.getByText("Select Object (1)").first().waitFor();
  await pick(page, /^face:box:1:zmax/);
  await dialog.getByText("Select Object (1)").nth(1).waitFor();
  await pick(page, /^face:box:1:zmax/);
  await dialog.getByText("Select Face (1)").waitFor();
  await field(page, "Distance", "10");
  await page.waitForTimeout(400);
  await shot("linear-dimension");
  await okAndWait(page, "Linear Dimension (6)");
  await expectVolume(page, 800_000 - Math.PI * 64 * 80, 1);
  await shot("linear-dimension-done");
}
