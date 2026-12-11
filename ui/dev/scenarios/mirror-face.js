// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, expectVolume, field, more, okAndWait, pick, settled } from "./helpers.js";

/**
 * Mirror Face: a pocket of a block, given by its faces, reflected in a datum plane through the middle of the block.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function mirrorFace(page, shot) {
  const navigator = page.getByLabel("Part Navigator");
  const dialog = page.getByRole("dialog");
  await navigator.getByText("The part is empty").waitFor();
  await settled(page);
  const pocket = Math.PI * 100 * 10;

  await more(page, "Block");
  await field(page, "Height (ZC)", "20");
  await okAndWait(page, "Block (1)");
  await more(page, "Pocket");
  await pick(page, /^face:box:1:zmax/);
  await okAndWait(page, "Pocket (2)");
  await expectVolume(page, 200000 - pocket, 0.05);

  // The pocket sits at the centroid of the face, x = 50: a plane through the middle would map it onto itself.
  await button(page, "Datum Plane").click();
  await pick(page, /^face:box:1:xmax/);
  await field(page, "Distance", "-35");
  await okAndWait(page, "Datum Plane (3)");

  await button(page, "Mirror Face").click();
  await dialog.getByText("Mirror Face", { exact: true }).first().waitFor();
  await settled(page);
  await shot("mirror-face-dialog");
  await page.getByLabel("Face Rule").selectOption("featureFaces");
  await pick(page, /^face:pocket:2:/, 8);
  await dialog.getByRole("button", { name: /^Select Plane/ }).click();
  await navigator.getByText("Datum Plane (3)", { exact: true }).click();
  await page.waitForTimeout(400);
  await shot("mirror-face-preview");
  await okAndWait(page, "Mirror Face (4)");
  await expectVolume(page, 200000 - 2 * pocket, 0.05);
  await shot("mirror-face-done");
}
