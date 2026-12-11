// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, check, expectCue, expectStatus, field, frames, hoverUntil, measure, more, okAndWait, pick, settled, status, tab, typePoint } from "./helpers.js";

/**
 * The types of Datum Plane, Datum Axis and Datum CSYS beyond the first ones, each checked by a
 * distance or an angle measured to it, and the WCS commands: Orient, Rotate, Dynamics by a typed
 * distance and by a dragged arrow, Set to Absolute.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function datums(page, shot) {
  const navigator = page.getByLabel("Part Navigator");
  const dialog = page.getByRole("dialog");
  const type = (/** @type {string} */ value) => dialog.getByLabel("Type", { exact: true }).selectOption(value);
  const stepButton = (/** @type {RegExp} */ name) => dialog.getByRole("button", { name }).first().click();
  await navigator.getByText("The part is empty").waitFor();
  await settled(page);

  await more(page, "Block");
  await field(page, "Length (XC)", "40");
  await field(page, "Width (YC)", "30");
  await field(page, "Height (ZC)", "20");
  await okAndWait(page, "Block (1)");

  // Datum Plane by its equation: Z = 25, which is 5 above the top of the block.
  await button(page, "Datum Plane").click();
  await type("byCoefficients");
  await field(page, "d", "25");
  await page.waitForTimeout(600);
  await shot("plane-by-equation-preview");
  await okAndWait(page, "Datum Plane (2)");
  await measure(page, ["Datum Plane (2)", /^face:box:1:zmax/], "5 mm");

  // Bisector between two parallel planes, 30 % of the way from the top face to that plane.
  await button(page, "Datum Plane").click();
  await type("bisector");
  await pick(page, /^face:box:1:zmax/);
  // The second plane is designated by its feature, in the Part Navigator.
  await navigator.getByText("Datum Plane (2)", { exact: true }).click();
  await dialog.getByText("Select Planar Object (1)").nth(1).waitFor();
  await field(page, "% Between Parallel Planes", "30");
  await okAndWait(page, "Datum Plane (3)");
  await measure(page, ["Datum Plane (3)", /^face:box:1:zmax/], "1.5 mm");

  // Curves and Points, Point and Plane/Face: through a typed point, parallel to the top face.
  await button(page, "Datum Plane").click();
  await type("threePoints");
  await dialog.getByLabel("Subtype").selectOption("pointAndPlane");
  await typePoint(page, "Specify Point", [0, 0, 50]);
  await stepButton(/Select Planar Object/);
  await pick(page, /^face:box:1:zmax/);
  await okAndWait(page, "Datum Plane (4)");
  await button(page, "Fit").click();
  await settled(page);
  await shot("datum-planes");
  await measure(page, ["Datum Plane (4)", /^face:box:1:zmax/], "30 mm");

  // Datum Axis through a typed point, normal to the top face: 30 away from the face at X = 40.
  await button(page, "Datum Axis").click();
  await type("normalToFace");
  await typePoint(page, "Specify Point", [10, 10, 0]);
  await stepButton(/Select Face/);
  await pick(page, /^face:box:1:zmax/);
  await page.waitForTimeout(600);
  await shot("axis-normal-to-face-preview");
  await okAndWait(page, "Datum Axis (5)");
  await measure(page, ["Datum Axis (5)", /^face:box:1:xmax/], "30 mm");

  // Datum Axis from the origin, perpendicular to the top edge at X = 40: it leans by atan(40 / 20) from Z, so 90 less that from the top face.
  await button(page, "Datum Axis").click();
  await type("pointPerpendicular");
  await typePoint(page, "Specify Point", [0, 0, 0]);
  await stepButton(/Select Linear Object/);
  await pick(page, /^edge:edge\(box:1:xmax\|box:1:zmax\)/);
  await okAndWait(page, "Datum Axis (6)");
  await measure(page, ["Datum Axis (6)", /^face:box:1:zmax/], "26.5651 deg");

  // Datum CSYS by three points, then by three planes: their origins are 53.8516 apart.
  await button(page, "DCS").first().click();
  await type("originXPointYPoint");
  await typePoint(page, "Specify Origin", [0, 0, 40]);
  await typePoint(page, "Specify X-Axis Point", [10, 0, 40]);
  await typePoint(page, "Specify Y Point", [0, 10, 40]);
  await page.waitForTimeout(600);
  await shot("csys-three-points-preview");
  await okAndWait(page, "DCS (7)");
  await button(page, "DCS").first().click();
  await type("threePlanes");
  await expectCue(page, "Select the plane whose normal is the X axis");
  await pick(page, /^face:box:1:xmax/);
  await pick(page, /^face:box:1:ymin/);
  await pick(page, /^face:box:1:zmax/);
  await okAndWait(page, "DCS (8)");
  await button(page, "Fit").click();
  await settled(page);
  await shot("datum-systems");
  await measure(page, ["DCS (7)", "DCS (8)"], "44.7214 mm");

  // WCS Orient on the top face: its origin is the origin of the part projected on the face.
  await tab(page, "Tools");
  await button(page, "WCS Orient").click();
  await type("plane");
  await pick(page, /^face:box:1:zmax/);
  await button(page, "OK").click();
  await expectStatus(page, "WCS origin (0, 0, 20 mm), XC (1, 0, 0), ZC (0, 0, 1)");

  // Rotate WCS about +ZC by 90: XC now runs along Y.
  await button(page, "Rotate WCS").click();
  await page.getByRole("dialog", { name: "Rotate WCS about" }).waitFor();
  await button(page, "OK").click();
  await expectStatus(page, "WCS origin (0, 0, 20 mm), XC (0, 1, 0), ZC (0, 0, 1)");

  // WCS Dynamics: 10 typed along XC moves it along Y.
  await button(page, "WCS Dynamics").click();
  const dynamics = page.getByRole("dialog", { name: "WCS Dynamics" });
  await dynamics.getByLabel("Distance XC").fill("10");
  await page.waitForTimeout(400);
  await shot("wcs-dynamics");
  await button(page, "OK").click();
  await expectStatus(page, "WCS origin (0, 10, 20 mm), XC (0, 1, 0)");

  // WCS Dynamics: an arrow dragged moves it along that axis, by whole steps of Snap.
  await button(page, "WCS Dynamics").click();
  await dynamics.getByLabel("Snap", { exact: true }).fill("5");
  const arrow = await hoverUntil(page, /^handle:13$/, 8);
  await page.mouse.down();
  await page.mouse.move(arrow.x, arrow.y - 90, { steps: 6 });
  await page.mouse.up();
  await frames(page);
  const dragged = Number(await dynamics.getByLabel("Distance ZC").inputValue());
  check(dragged > 0 && dragged % 5 === 0, `dragging the ZC arrow gave ${dragged}, not a positive multiple of the snap`);
  await shot("wcs-arrow-dragged");
  await button(page, "OK").click();
  await expectStatus(page, `WCS origin (0, 10, ${20 + dragged} mm)`);

  await button(page, "Set WCS to Absolute").click();
  await expectStatus(page, "WCS origin (0, 0, 0 mm), XC (1, 0, 0), ZC (0, 0, 1)");
  check((await status(page)).includes("WCS origin"), "the Status line does not say where the WCS is");
  await tab(page, "Home");
  check((await navigator.locator('[data-state="failed"]').count()) === 0, "a feature failed");
}
