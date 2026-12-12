// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, check, expectCue, expectPreview, field, more, okAndWait, pick, settled, typePoint } from "./helpers.js";

/**
 * Delete Body: a block with a sphere and a cylinder beside it as helper bodies. Both are deleted,
 * one picked in the graphics window, the other by its feature in the Part Navigator, the preview
 * drawing the part without them. The feature reopens on its bodies; suppressed, it gives them
 * back, and a feature made on one of them meanwhile fails once it is not.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function deletebody(page, shot) {
  const navigator = page.getByLabel("Part Navigator");
  const bodies = navigator.getByTestId("bodies");
  const dialog = page.getByRole("dialog");
  const row = (name) => navigator.getByText(name, { exact: true });
  await navigator.getByText("The part is empty").waitFor();
  await settled(page);

  await more(page, "Block");
  await field(page, "Length (XC)", "40");
  await field(page, "Width (YC)", "40");
  await field(page, "Height (ZC)", "20");
  await okAndWait(page, "Block (1)");

  await more(page, "Sphere");
  await typePoint(page, "Specify Point", ["80", "20", "10"], dialog);
  await field(page, "Diameter", "20");
  await dialog.getByLabel("Boolean", { exact: true }).selectOption("none");
  await okAndWait(page, "Sphere (2)");

  await more(page, "Cylinder");
  await typePoint(page, "Specify Point", ["-30", "20", null], dialog);
  await field(page, "Diameter", "10");
  await field(page, "Height", "20");
  await dialog.getByLabel("Boolean", { exact: true }).selectOption("none");
  await okAndWait(page, "Cylinder (3)");
  await bodies.getByText("3", { exact: true }).waitFor();
  await button(page, "Fit").click();
  await settled(page);

  await more(page, "Delete Body");
  await expectCue(page, "Select the bodies to delete");
  await pick(page, /^face:sphere:2/);
  await dialog.getByText("Select Body (1)").first().waitFor();
  await expectPreview(page, "result");
  await row("Cylinder (3)").click();
  await dialog.getByText("Select Body (2)").first().waitFor();
  // Off the row, whose feature would be highlighted under the pointer.
  await page.mouse.move(150, 600);
  await page.waitForTimeout(600);
  await shot("delete-body-preview");
  await okAndWait(page, "Delete Body (4)");
  await bodies.getByText("1", { exact: true }).waitFor();
  await shot("delete-body-done");

  // Edit Parameters reopens it on the two bodies.
  await row("Delete Body (4)").dblclick();
  await page.getByRole("dialog", { name: "Delete Body" }).getByText("Select Body (2)").first().waitFor();
  await button(page, "Cancel").click();
  await settled(page);

  // Suppressed, it gives the bodies back; a Scale Body made on the sphere fails once it is not.
  await navigator.getByLabel("Suppress Delete Body (4)").click();
  await bodies.getByText("3", { exact: true }).waitFor();
  await more(page, "Scale Body");
  await pick(page, /^face:sphere:2/);
  await field(page, "Uniform", "2");
  await okAndWait(page, "Scale Body (5)");
  await navigator.getByLabel("Unsuppress Delete Body (4)").click();
  await navigator.locator('li[data-state="failed"]').getByText("Scale Body (5)").waitFor();
  await bodies.getByText("1", { exact: true }).waitFor();
  await settled(page);
  await shot("later-feature-fails");
  check((await navigator.locator('li[data-state="failed"]').count()) === 1, "only the feature on the deleted body should fail");
}
