// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, check, clickAt, expectCue, field, finishSketch, hoverUntil, okAndWait, orient, settled, sketchOn, typePoint, viewportBox } from "./helpers.js";

/**
 * One sketch feeding two extrusions by Region Boundary Curves, a counterbored hole patterned
 * round the axis with an instance left out, and a revolve about a datum axis as a second body.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function sweeps(page, shot) {
  const navigator = page.getByLabel("Part Navigator");
  const row = (/** @type {string} */ name) => navigator.getByText(name, { exact: true });
  const bodies = navigator.getByTestId("bodies");
  const dialog = page.getByRole("dialog");
  const rule = page.getByLabel("Curve Rule");

  // A plate outline with a circle in its middle, both centred on the origin.
  await sketchOn(page, /^datum:XY/);
  const { cx, cy } = await viewportBox(page);
  await button(page, "Rectangle").click();
  await clickAt(page, cx - 150, cy + 100);
  await clickAt(page, cx + 150, cy - 100);
  await button(page, "Circle").click();
  await clickAt(page, cx, cy);
  await clickAt(page, cx + 40, cy);
  await page.keyboard.press("Escape");
  await finishSketch(page);
  await orient(page, "Top");
  await button(page, "Fit").click();
  await settled(page);
  const view = await viewportBox(page);

  // Region Boundary Curves: the plate is the region between the outline and the circle.
  await button(page, "Extrude").click();
  await expectCue(page, "Select section geometry");
  await rule.selectOption("region");
  await clickAt(page, view.cx + 150, view.cy);
  await dialog.getByText("Select Curve (1)").waitFor();
  await dialog.getByLabel("Selected objects").getByText("Region of Sketch (1)").waitFor();
  await field(page, "End Distance", "5");
  await page.waitForTimeout(600);
  await shot("region-picked");
  await okAndWait(page, "Extrude (2)");

  // The disc inside the circle, taller: Inferred unites it with the plate it touches.
  await button(page, "Extrude").click();
  await clickAt(page, view.cx, view.cy);
  await dialog.getByText("Select Curve (1)").waitFor();
  await field(page, "End Distance", "20");
  await page.waitForTimeout(600);
  await okAndWait(page, "Extrude (3)");
  await bodies.getByText("1", { exact: true }).waitFor();
  await rule.waitFor({ state: "hidden" });
  await orient(page, "Trimetric");
  await button(page, "Fit").click();
  await settled(page);
  await shot("plate-and-boss");

  // A point on the boss, off its centre, for a counterbored hole.
  await sketchOn(page, /^face:extrude:3:end/);
  const face = await viewportBox(page);
  await button(page, "Point").click();
  await clickAt(page, face.cx + 18, face.cy);
  await page.keyboard.press("Escape");
  await finishSketch(page);
  await row("Sketch (4)").click();
  await button(page, "Hole").click();
  await dialog.getByText("Specify Point (1)").waitFor();
  await dialog.getByLabel("Form", { exact: true }).selectOption("counterbored");
  await field(page, "Diameter", "3");
  await field(page, "C-Bore Diameter", "6");
  await field(page, "C-Bore Depth", "2");
  await dialog.getByLabel("Depth Limit").selectOption("value");
  await field(page, "Depth", "8");
  await page.waitForTimeout(600);
  await shot("counterbored-hole");
  await okAndWait(page, "Counterbored Hole (5)");

  // Pattern Feature, Circular about ZC: four round the circle, one left out by clicking its instance point.
  await row("Counterbored Hole (5)").click();
  await button(page, "Pattern Feature").click();
  await dialog.getByText("Select Feature (1)").waitFor();
  await dialog.getByLabel("Layout").selectOption("circular");
  await dialog.getByLabel("Specify Vector Type").selectOption("zc");
  await typePoint(page, "Specify Point", [0, 0, 0], dialog);
  await field(page, "Count A", "4");
  await page.waitForTimeout(600);
  const instance = await hoverUntil(page, /^handle:10[0-9]/, 6);
  await shot("pattern-instance-points");
  await clickAt(page, instance.x, instance.y);
  await dialog.getByText(/Suppressed instances: \(\d, 0\)/).waitFor();
  await okAndWait(page, "Pattern Feature [Circular] (6)");
  await shot("pattern-with-an-instance-left-out");

  // Edit the pattern: every instance again.
  await row("Pattern Feature [Circular] (6)").dblclick();
  await page.getByRole("dialog", { name: "Pattern Feature" }).waitFor();
  await dialog.getByRole("button", { name: "Unsuppress All" }).click();
  await page.waitForTimeout(400);
  await button(page, "OK").click();
  await page.getByLabel("Status", { exact: true }).getByText("Pattern Feature [Circular] (6) updated").waitFor();

  // Revolve: a profile on the XZ plane turned about the Z datum axis, kept as a body of its own.
  // Datum planes keep their size on screen: zoomed out, they stand clear of the boss that hides them.
  const side = await viewportBox(page);
  await page.mouse.move(side.cx, side.cy);
  for (let turn = 0; turn < 4; turn++) await page.mouse.wheel(0, 400);
  await settled(page);
  await sketchOn(page, /^datum:XZ/);
  await page.mouse.move(side.cx, side.cy);
  for (let turn = 0; turn < 4; turn++) await page.mouse.wheel(0, -400);
  await settled(page);
  await button(page, "Rectangle").click();
  await clickAt(page, side.cx + 40, side.cy - 150);
  await clickAt(page, side.cx + 90, side.cy - 190);
  await page.keyboard.press("Escape");
  await finishSketch(page);
  await row("Sketch (7)").click();
  await button(page, "Revolve").click();
  await dialog.getByText("Select Curve (1)").waitFor();
  await expectCue(page, "Select objects to infer vector");
  // The Z axis of the datum coordinate system is inside the boss: the vector is given by its type instead.
  await dialog.getByLabel("Specify Vector Type").selectOption("zc");
  await field(page, "End Angle", "270");
  await dialog.getByLabel("Boolean", { exact: true }).selectOption("none");
  await page.waitForTimeout(700);
  await shot("revolve-preview");
  await okAndWait(page, "Revolve (8)");
  await bodies.getByText("2", { exact: true }).waitFor();
  await button(page, "Fit").click();
  await settled(page);
  await shot("part");
  check((await navigator.locator('[data-state="failed"]').count()) === 0, "a feature failed");
}
