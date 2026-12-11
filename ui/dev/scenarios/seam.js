// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { expectCue, field, hoverUntil, more, okAndWait, settled, typePoint } from "./helpers.js";

/**
 * The seam of a periodic face: a cylinder and a sphere side by side show their rims and no
 * generator line or meridian.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function seam(page, shot) {
  const navigator = page.getByLabel("Part Navigator");
  await navigator.getByText("The part is empty").waitFor();
  await settled(page);

  await more(page, "Cylinder");
  await expectCue(page, "Specify the dimensions, then click OK or MB2");
  await field(page, "Diameter", "40");
  await field(page, "Height", "60");
  await okAndWait(page, "Cylinder (1)");
  await page.waitForTimeout(500);
  await shot("cylinder");

  await more(page, "Sphere");
  await typePoint(page, "Specify Point", ["60", "0", null], page.getByRole("dialog"));
  await field(page, "Diameter", "30");
  await page.getByRole("dialog").getByLabel("Boolean", { exact: true }).selectOption("none");
  await okAndWait(page, "Sphere (2)");
  await page.waitForTimeout(500);
  await shot("cylinder-and-sphere");

  // A body with no edge to draw stays picked by its faces after another body has been hovered.
  await hoverUntil(page, /^face:cylinder/);
  await hoverUntil(page, /^face:sphere/);
}
