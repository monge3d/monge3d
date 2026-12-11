// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, check, expectCue, expectVolume, field, okAndWait, settled, tab, typePoint } from "./helpers.js";

/**
 * A surface through a mesh of curves, made as a user does: three lines along XC crossed by three
 * along YC, picked in the Part Navigator as three primary and three cross curves of Through Curve
 * Mesh, reopened to check its sets and raise the tolerance, then the sheet thickened by 2 and checked
 * by the volume of the part: 30 x 20 x 2; its dialog shows the region's offsets apart from the feature's.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function surfacemesh(page, shot) {
  const navigator = page.getByLabel("Part Navigator");
  const row = (/** @type {string} */ name) => navigator.getByRole("list", { name: "Model History" }).getByText(name, { exact: true });
  const dialog = page.getByRole("dialog");
  const previewed = async () => {
    await expectCue(page, "Click OK or MB2 to make the surface through the mesh");
    await page.locator('[data-testid="viewport"][data-preview]').waitFor();
    await settled(page);
  };
  await navigator.getByText("The part is empty").waitFor();
  await settled(page);

  await tab(page, "Curve");
  let made = 0;
  const line = async (/** @type {number[]} */ from, /** @type {number[]} */ to) => {
    await button(page, "Line").click();
    await typePoint(page, "Specify Start Point", from);
    await typePoint(page, "Specify End Point", to);
    await okAndWait(page, `Line (${++made})`);
  };
  for (const y of [0, 10, 20]) await line([0, y, 0], [30, y, 0]);
  for (const x of [0, 15, 30]) await line([x, 0, 0], [x, 20, 0]);
  await button(page, "Fit").click();
  await settled(page);

  await tab(page, "Surface");
  await button(page, "Through Curve Mesh").click();
  const block = (/** @type {string} */ title) => dialog.locator("section", { has: page.getByRole("button", { name: title, exact: true }) });
  const primaries = block("Primary Curves");
  const crosses = block("Cross Curves");
  for (const [k, name] of ["Line (1)", "Line (2)", "Line (3)"].entries()) {
    if (k === 2) await primaries.getByRole("button", { name: "Add New Set" }).click();
    else if (k === 1) await primaries.getByText("Primary Curve 2  (0 curves)").click();
    await row(name).click();
    await primaries.getByText(`Primary Curve ${k + 1}  (1 curves)`).waitFor();
  }
  await crosses.getByRole("button", { name: /^Select Curves/ }).click();
  for (const [k, name] of ["Line (4)", "Line (5)", "Line (6)"].entries()) {
    if (k === 2) await crosses.getByRole("button", { name: "Add New Set" }).click();
    else if (k === 1) await crosses.getByText("Cross Curve 2  (0 curves)").click();
    await row(name).click();
    await crosses.getByText(`Cross Curve ${k + 1}  (1 curves)`).waitFor();
  }
  await previewed();
  await shot("mesh-dialog");
  await okAndWait(page, "Through Curve Mesh (7)");
  await button(page, "Fit").click();
  await settled(page);
  await shot("mesh");

  await row("Through Curve Mesh (7)").dblclick();
  await primaries.getByText("Primary Curve 3  (1 curves)").waitFor();
  await crosses.getByText("Cross Curve 3  (1 curves)").waitFor();
  await field(page, "Intersection Tolerance", "0.02");
  await dialog.getByLabel("Emphasis", { exact: true }).selectOption("primary");
  await previewed();
  await shot("mesh-emphasis-dialog");
  await button(page, "OK").click();
  await dialog.waitFor({ state: "hidden" });
  await settled(page);

  await button(page, "Thicken").click();
  await row("Through Curve Mesh (7)").click();
  await dialog.getByText("Select Sheet Body (1)").waitFor();
  await field(page, "Offset 1", "2");
  check(!(await dialog.getByLabel("Region Offset 1", { exact: true }).isVisible()), "Region Behavior should open folded, its offsets apart from those of the Thickness");
  await shot("thicken-dialog");
  await okAndWait(page, "Thicken (8)");
  await expectVolume(page, 1200, 0.05);
  await shot("thickened");
}
