// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, check, clickAt, expectCue, expectStatus, field, hoverUntil, measure, more, okAndWait, pick, settled, tab, typePoint } from "./helpers.js";

/**
 * Points, curves in space and reference geometry in the graphics window: a point typed in, a line
 * from it, a circle edited by a double-click on it, a datum coordinate system whose planes are
 * picked, a datum plane previewed before OK, the WCS moved and typed coordinates read in it, a
 * point on a curve, and Point dialog opened from another command.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function wireframe(page, shot) {
  const navigator = page.getByLabel("Part Navigator");
  const dialog = page.getByRole("dialog");
  await navigator.getByText("The part is empty").waitFor();
  await settled(page);

  // Point: its coordinates typed in.
  await tab(page, "Curve");
  await button(page, "Point").click();
  await expectCue(page, "Select object to infer point");
  await typePoint(page, "Specify Point", ["10", "20", null], dialog);
  await page.waitForTimeout(500);
  await shot("point-preview");
  await okAndWait(page, "Point (1)");

  // Line: from the point, along ZC, 30 long. The point is designated in the graphics window.
  await button(page, "Line").click();
  await expectCue(page, "Specify the start point");
  await pick(page, /^point:1$/);
  await dialog.getByLabel("End Option").selectOption("vector");
  await dialog.getByLabel("Specify Vector Type").selectOption("zc");
  await field(page, "End Limit Distance", "30");
  await page.waitForTimeout(500);
  await shot("line-preview");
  await okAndWait(page, "Line (2)");
  check((await measure(page, [/^curve:2:edge:line$/], "30 mm", 8)).includes("Length"), "the line is not 30 long");

  // Arc/Circle: a whole circle by its centre and its radius, on XC-YC.
  await tab(page, "Curve");
  await button(page, "Arc/Circle").click();
  await dialog.getByLabel("Type", { exact: true }).selectOption("centreRadius");
  await field(page, "Radius", "15");
  await okAndWait(page, "Arc (3)");
  await button(page, "Fit").click();
  await settled(page);
  await shot("point-line-circle");
  await measure(page, [/^curve:3:edge:arc$/], "94.2478 mm");

  // A double-click on the curve reopens its dialog, as for any feature.
  const onCircle = await hoverUntil(page, /^curve:3:edge:arc$/);
  await expectStatus(page, "Arc (3)");
  await page.mouse.dblclick(onCircle.x, onCircle.y);
  const arc = page.getByRole("dialog", { name: "Arc/Circle" });
  await arc.waitFor();
  check((await arc.getByLabel("Radius").inputValue()) === "15", "the dialog of the circle did not reopen with its radius");
  await arc.getByLabel("Radius").fill("10");
  await page.waitForTimeout(350);
  await button(page, "OK").click();
  await expectStatus(page, "Arc (3) updated");
  await settled(page);
  await measure(page, [/^curve:3:edge:arc$/], "62.8319 mm");

  // Datum CSYS, 40 along X: its origin, axes and planes are objects of their own.
  await button(page, "DCS").first().click();
  await page.getByRole("dialog", { name: "DCS" }).waitFor();
  await field(page, "X", "40");
  await page.waitForTimeout(600);
  await shot("datum-csys-preview");
  await okAndWait(page, "DCS (4)");
  await button(page, "Fit").click();
  await settled(page);

  // Datum Plane from the XY plane of that system, previewed before OK.
  await button(page, "Datum Plane").click();
  await expectCue(page, "Select objects to define plane");
  await pick(page, /^datum:feature:4:XY$/, 10);
  await dialog.getByText("Inferred: At Distance").waitFor();
  await field(page, "Distance", "12");
  await page.waitForTimeout(600);
  await shot("datum-plane-preview");
  await okAndWait(page, "Datum Plane (5)");
  await measure(page, ["Datum Plane (5)", "Point (1)"], "12 mm");

  // A sketch goes on a plane of the system.
  await button(page, "Sketch").click();
  await page.getByRole("dialog", { name: "Create Sketch" }).waitFor();
  await pick(page, /^datum:feature:4:XZ$/, 10);
  await page.getByText("Select Planar Face or Plane (1)").waitFor();
  await shot("sketch-on-csys-plane");
  await page.keyboard.press("Escape");

  // The WCS: moved to a point, typed coordinates are then read from there.
  await tab(page, "Tools");
  await button(page, "WCS Origin").click();
  await page.getByRole("dialog", { name: "WCS Origin" }).waitFor();
  await typePoint(page, "Specify Origin", ["5", "5", null], dialog);
  await button(page, "OK").click();
  await expectStatus(page, "WCS origin (5, 5, 0 mm)");
  await shot("wcs-moved");
  await tab(page, "Curve");
  await button(page, "Point").click();
  await typePoint(page, "Specify Point", ["0", "0", "10"], dialog);
  await okAndWait(page, "Point (6)");
  check((await measure(page, [/^point:6$/], "5, 5, 10 mm")).includes("Point"), "coordinates typed in the WCS were not read from its origin");
  await tab(page, "Tools");
  await button(page, "Display WCS").click();
  await expectStatus(page, "WCS hidden");
  await shot("wcs-hidden");
  await button(page, "Display WCS").click();
  await button(page, "Set WCS to Absolute").click();
  await expectStatus(page, "WCS origin (0, 0, 0 mm)");

  // Point on Curve: half-way along the line.
  await tab(page, "Curve");
  await button(page, "Point").click();
  await dialog.getByLabel("Specify Point Type").selectOption("onCurve");
  await expectCue(page, "Select the curve or the edge the point lies on");
  await pick(page, /^curve:2:edge:line$/, 8);
  await page.waitForTimeout(500);
  await shot("point-on-curve");
  await okAndWait(page, "Point (7)");
  await measure(page, [/^point:7$/], "10, 20, 15 mm");

  // The Point dialog, from another command: the base of a cylinder half-way between two points.
  await more(page, "Cylinder");
  const cylinder = page.getByRole("dialog", { name: "Cylinder" });
  await cylinder.getByRole("button", { name: "Specify Point: Point Dialog" }).click();
  const point = page.getByRole("dialog", { name: "Point", exact: true });
  await point.getByLabel("Specify Point Type").selectOption("between");
  await expectCue(page, "Select the first point");
  await pick(page, /^point:1$/);
  await expectCue(page, "Select the second point");
  await pick(page, /^point:6$/);
  await point.getByLabel("Point found").getByText("7.5, 12.5, 5").waitFor();
  await shot("point-dialog");
  await point.getByRole("button", { name: "OK", exact: true }).click();
  await cylinder.getByLabel("Diameter").fill("4");
  await cylinder.getByLabel("Height").fill("6");
  await okAndWait(page, "Cylinder (8)");
  await navigator.getByTestId("volume").getByText("75.40").waitFor();
  await tab(page, "Analysis");
  await button(page, "Measure Body").click();
  await page.getByRole("dialog", { name: "Measure Body" }).getByLabel("Results", { exact: true }).getByText("7.5, 12.5, 8 mm").waitFor();
  await page.keyboard.press("Escape");
  await tab(page, "Home");
  await button(page, "Fit").click();
  await settled(page);
  await shot("wireframe-and-cylinder");

  // What is designated says what it is.
  const onLine = await hoverUntil(page, /^curve:2:edge:line$/, 8);
  await expectStatus(page, "Line (2)");
  await clickAt(page, onLine.x, onLine.y);
  await shot("line-selected");
  check((await navigator.locator('[data-state="failed"]').count()) === 0, "a feature failed");
}
