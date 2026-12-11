// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, field, frames, hoverUntil, more, okAndWait, settled, tab, viewportBox } from "./helpers.js";

/**
 * In perspective the coordinate system keeps the pixel size it has in parallel projection:
 * far away and close up its axes span the same height on screen.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function csysperspective(page, shot) {
  const navigator = page.getByLabel("Part Navigator");
  await navigator.getByText("The part is empty").waitFor();
  await settled(page);

  await more(page, "Block");
  await field(page, "Length (XC)", "40");
  await field(page, "Width (YC)", "30");
  await field(page, "Height (ZC)", "20");
  await okAndWait(page, "Block (1)");
  await button(page, "Fit").click();
  await settled(page);
  await shot("parallel");

  await tab(page, "View");
  await button(page, "Perspective").click();
  await frames(page);
  await shot("perspective-far");

  const { cx, cy } = await viewportBox(page);
  await hoverUntil(page, /^(datum:(XY|XZ|YZ)|axis:[XYZ])$/, 12);
  await page.mouse.wheel(0, -500);
  await frames(page);
  await shot("perspective-close");
  await page.mouse.move(cx, cy);
  for (let turn = 0; turn < 4; turn++) await page.mouse.wheel(0, 400);
  await frames(page);
  await shot("perspective-farther");
}
