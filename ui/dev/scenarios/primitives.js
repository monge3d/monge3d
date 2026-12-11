// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, check, expectCue, field, more, okAndWait, pick, settled, typePoint } from "./helpers.js";

/**
 * Primitives, Booleans, datum planes and the features that cut, copy and scale bodies: a block
 * drilled by a cylinder, split by a datum plane and united again, trimmed, then a sphere as a
 * second body, mirrored and scaled, the mass of a body measured, and the block copied twice by
 * Move Object.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function primitives(page, shot) {
  const navigator = page.getByLabel("Part Navigator");
  const volume = navigator.getByTestId("volume");
  const bodies = navigator.getByTestId("bodies");
  const dialog = page.getByRole("dialog");
  await navigator.getByText("The part is empty").waitFor();
  await settled(page);

  // Block: Origin and Edge Lengths, at the origin.
  await more(page, "Block");
  await expectCue(page, "Specify the dimensions, then click OK or MB2");
  await field(page, "Length (XC)", "80");
  await field(page, "Width (YC)", "60");
  await field(page, "Height (ZC)", "40");
  await page.waitForTimeout(500);
  await shot("block-dialog");
  await okAndWait(page, "Block (1)");
  await volume.getByText("192000.00").waitFor();

  // Cylinder subtracted: its base centre given by coordinates, the tool shown translucent.
  await more(page, "Cylinder");
  await field(page, "Diameter", "20");
  await field(page, "Height", "40");
  await typePoint(page, "Specify Point", ["40", "30", null], dialog);
  await dialog.getByLabel("Boolean", { exact: true }).selectOption("subtract");
  await page.waitForTimeout(600);
  await shot("cylinder-tool-preview");
  await dialog.getByRole("button", { name: "Show Result" }).click();
  await page.waitForTimeout(600);
  await shot("cylinder-show-result");
  await okAndWait(page, "Cylinder (2)");
  await volume.getByText("179433.63").waitFor();

  // Datum Plane, Inferred: a planar face gives At Distance.
  await button(page, "Datum Plane").click();
  await expectCue(page, "Select objects to define plane");
  await pick(page, /^face:box:1:zmax/);
  await dialog.getByText("Inferred: At Distance").waitFor();
  await field(page, "Distance", "-20");
  await okAndWait(page, "Datum Plane (3)");
  await shot("datum-plane");

  // Split Body by the datum plane: two bodies; Unite brings them back to one.
  await more(page, "Split Body");
  await dialog.getByRole("button", { name: /Select Face or Plane/ }).click();
  await pick(page, /^datum:feature:3/, 12);
  await dialog.getByText("Select Face or Plane (1)").waitFor();
  await dialog.getByLabel("Tool Option", { exact: true }).waitFor();
  await shot("split-body-dialog");
  await okAndWait(page, "Split Body (4)");
  await bodies.getByText("2", { exact: true }).waitFor();
  await button(page, "Unite").click();
  await expectCue(page, "Select target body");
  await pick(page, /^face:box:1:zmax/);
  await expectCue(page, "Select tool bodies");
  // The other half is designated by the feature that made its body, in the Part Navigator.
  await navigator.getByText("Block (1)", { exact: true }).click();
  await dialog.getByText("Select Body (1)").first().waitFor();
  await page.waitForTimeout(400);
  await shot("unite-dialog");
  await okAndWait(page, "Unite (5)");
  await bodies.getByText("1", { exact: true }).waitFor();
  await volume.getByText("179433.63").waitFor();

  // Trim Body: the side the plane looks at goes; Reverse Direction keeps it instead.
  await button(page, "Trim Body").click();
  await dialog.getByRole("button", { name: /Select Face or Plane/ }).click();
  await pick(page, /^datum:feature:3/, 12);
  await page.waitForTimeout(500);
  await shot("trim-body-preview");
  await okAndWait(page, "Trim Body (6)");
  await volume.getByText("89716.81").waitFor();

  // A sphere beside it, as a body of its own; then its mirror image and a scale.
  await more(page, "Sphere");
  await typePoint(page, "Specify Point", ["130", "30", null], dialog);
  await field(page, "Diameter", "30");
  await dialog.getByLabel("Boolean", { exact: true }).selectOption("none");
  await okAndWait(page, "Sphere (7)");
  await bodies.getByText("2", { exact: true }).waitFor();
  await button(page, "Fit").click();
  await settled(page);

  await more(page, "Mirror Geometry");
  await pick(page, /^face:sphere:7/);
  await dialog.getByText(/^Select Object \(1\)/).first().waitFor();
  await dialog.getByRole("button", { name: /Specify Plane/ }).click();
  await pick(page, /^datum:YZ/, 12);
  await okAndWait(page, "Mirror Geometry (8)");
  await bodies.getByText("3", { exact: true }).waitFor();
  await button(page, "Fit").click();
  await settled(page);

  await more(page, "Scale Body");
  await pick(page, /^face:sphere:7/);
  await field(page, "Uniform", "2");
  await okAndWait(page, "Scale Body (9)");
  await button(page, "Fit").click();
  await settled(page);
  await shot("three-bodies");

  // Measure Body: the mass of the scaled sphere at the density of steel.
  await page.getByRole("tab", { name: "Analysis" }).click();
  await button(page, "Measure Body").click();
  await expectCue(page, "Select a body to measure");
  await pick(page, /^face:sphere:7/);
  const results = page.getByRole("dialog", { name: "Measure Body" }).getByLabel("Results", { exact: true });
  await results.getByText("113097.3355 mm³").waitFor();
  await shot("measure-body");
  check((await results.getByText(/kg$/).first().innerText()).startsWith("0.885"), "the mass of the sphere is not volume times density");
  await page.keyboard.press("Escape");
  await page.getByRole("tab", { name: "Home" }).click();

  // Move Object: two copies of the trimmed block along XC, each 100 further than the last.
  await more(page, "Move Object");
  await expectCue(page, "Select the body to move");
  await pick(page, /^face:box:1:/);
  await dialog.getByText(/^Select Object \(1\)/).first().waitFor();
  await dialog.getByLabel("Specify Vector Type").selectOption("xc");
  await field(page, "Distance", "100");
  await dialog.getByLabel("Result", { exact: true }).selectOption("copy");
  await field(page, "Number of Copies", "2");
  await page.waitForTimeout(600);
  await shot("move-object-dialog");
  await okAndWait(page, "Move Object (10)");
  await bodies.getByText("5", { exact: true }).waitFor();
  await button(page, "Fit").click();
  await settled(page);
  await shot("move-object-copies");
  check((await navigator.locator('[data-state="failed"]').count()) === 0, "a feature failed");
}
