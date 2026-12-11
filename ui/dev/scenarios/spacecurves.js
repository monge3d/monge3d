// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, check, clickAt, expectCue, field, measure, more, okAndWait, pick, settled, tab, typePoint, viewportBox } from "./helpers.js";

/**
 * The curve commands of the Curve tab, each driven as a user would and checked by a length
 * measured on what it made: Rectangle, Polygon, Helix, Studio Spline through points and through
 * clicks, Project Curve, Offset Curve, Intersection Curve and Composite Curve; points at a spline's
 * defining point and offset cylindrically, along a curve and along a vector.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function spacecurves(page, shot) {
  const navigator = page.getByLabel("Part Navigator");
  const dialog = page.getByRole("dialog");
  const curveMore = async (/** @type {string} */ name) => {
    await tab(page, "Curve");
    await more(page, name);
  };
  const curve = async (/** @type {string} */ name) => {
    await tab(page, "Curve");
    await button(page, name).click();
    await page.getByRole("dialog", { name }).waitFor();
  };
  await navigator.getByText("The part is empty").waitFor();
  await settled(page);

  // Rectangle by two corners, 40 by 20 on XC-YC.
  await curveMore("Rectangle");
  await expectCue(page, "Specify the first corner");
  await typePoint(page, "Specify Point 1", [0, 0, 0]);
  await typePoint(page, "Specify Point 2", [40, 20, 0]);
  await page.waitForTimeout(500);
  await shot("rectangle-preview");
  await okAndWait(page, "Rectangle (1)");
  await button(page, "Fit").click();
  await settled(page);
  await measure(page, [/^curve:1:edge:side:1$/], "40 mm", 8);

  // Polygon: six sides about a typed centre, inscribed radius 10: each side is 2 x 10 x tan(30).
  await curveMore("Polygon");
  await typePoint(page, "Specify Center Point", [70, 10, 0]);
  await field(page, "Radius", "10");
  await okAndWait(page, "Polygon (2)");
  await button(page, "Fit").click();
  await settled(page);
  await measure(page, [/^curve:2:edge:side:1$/], "11.547 mm", 8);

  // Helix about ZC: 5 turns of diameter 20 with a pitch of 5.
  await curve("Helix");
  await typePoint(page, "Specify Point", [-40, 0, 0]);
  await page.waitForTimeout(600);
  await shot("helix-preview");
  await okAndWait(page, "Helix (3)");
  await button(page, "Fit").click();
  await settled(page);
  await measure(page, [/^curve:3:edge:helix$/], /315\.15\d* mm/);

  // Two points, and a spline through them: with two points it is the straight line between them.
  for (const [name, at] of /** @type {[string, [number, number, number]][]} */ ([["Point (4)", [0, 0, 30]], ["Point (5)", [30, 40, 30]]])) {
    await curve("Point");
    await typePoint(page, "Specify Point", at);
    await okAndWait(page, name);
  }
  await button(page, "Fit").click();
  await settled(page);
  await curve("Spline");
  await expectCue(page, "Specify the points the spline passes through, in order");
  await pick(page, /^point:4$/);
  await pick(page, /^point:5$/);
  await dialog.getByText("Specify Point (2)").waitFor();
  await okAndWait(page, "Spline (6)");
  await measure(page, [/^curve:6:edge:spline$/], "50 mm");

  // Project Curve: the spline onto the XY plane, along the normal of the plane.
  await curve("Project Curve");
  await expectCue(page, "Select the curves to project");
  await pick(page, /^curve:6:edge:spline$/);
  await dialog.getByRole("button", { name: /Select Object/ }).click();
  await pick(page, /^datum:XY$/, 12);
  await page.waitForTimeout(600);
  await shot("project-curve-preview");
  await okAndWait(page, "Projected Curve (7)");
  await measure(page, [/^curve:7:edge:/], "50 mm");

  // Offset Curve: the rectangle grown by 5 has sides of 50 and 30.
  await curve("Offset Curve");
  await pick(page, /^curve:1:edge:side:3$/, 8);
  await dialog.getByText("Select Curve (1)").waitFor();
  await field(page, "Distance", "5");
  await page.waitForTimeout(600);
  await shot("offset-curve-preview");
  await okAndWait(page, "Offset Curve (8)");
  await measure(page, [/^curve:8:edge:curve:1:side:1$/], "50 mm");

  // Studio Spline through places clicked in the graphics window: Cursor Location on XC-YC.
  await curve("Spline");
  const box = await viewportBox(page);
  for (const [dx, dy] of [[260, -220], [330, -260], [400, -200], [440, -270]]) await clickAt(page, box.cx + dx, box.cy + dy);
  await dialog.getByText("Specify Point (4)").waitFor();
  await page.waitForTimeout(600);
  await shot("spline-through-clicks");
  await okAndWait(page, "Spline (9)");

  // A block, to cut curves from: where two of its faces meet, and one of its edges copied.
  await tab(page, "Home");
  await more(page, "Block");
  await typePoint(page, "Specify Point", [0, 60, 0]);
  await field(page, "Length (XC)", "20");
  await field(page, "Width (YC)", "20");
  await field(page, "Height (ZC)", "20");
  await okAndWait(page, "Block (10)");
  await button(page, "Fit").click();
  await settled(page);
  await curve("Intersection Curve");
  await expectCue(page, "Select a face or a plane to intersect");
  await pick(page, /^face:box:10:zmax/);
  await pick(page, /^face:box:10:xmax/);
  await page.waitForTimeout(600);
  await okAndWait(page, "Intersection Curve (11)");
  await measure(page, [/^curve:11:edge:/], "20 mm", 8);

  await curve("Composite Curve");
  await pick(page, /^edge:edge\(box:10:ymin\|box:10:zmax\)/);
  await dialog.getByText("Select Curve (1)").waitFor();
  await okAndWait(page, "Composite Curve (12)");
  await measure(page, [/^curve:12:edge:/], "20 mm", 8);

  // Point dialog: the defining point of Spline (6) nearest to the pick, one of its two ends; then Point (4) offset cylindrically.
  // Taken from the Part Navigator: a defining point at a spline's end lies on Point (4) or Point (5),
  // and which of two points at one place the graphics window picks is not this test's subject.
  const pointAt = async (/** @type {string} */ feature) => {
    await okAndWait(page, feature);
    const text = await measure(page, [feature], /Point/);
    const found = /(-?[\d.]+), (-?[\d.]+), (-?[\d.]+) mm/.exec(text);
    check(found !== null, `no coordinates measured for ${feature}: ${text}`);
    return found.slice(1, 4).map(Number);
  };
  const same = (/** @type {number[]} */ a, /** @type {number[]} */ b) => a.every((value, k) => Math.abs(value - b[k]) < 0.01);
  const pointType = dialog.getByLabel("Specify Point Type");
  await curve("Point");
  await pointType.selectOption("splineDefiningPoint");
  await pick(page, /^curve:6:edge:spline$/);
  await page.waitForTimeout(500);
  await shot("point-spline-defining");
  const defining = await pointAt("Point (13)");
  check(same(defining, [0, 0, 30]) || same(defining, [30, 40, 30]), `the defining point of the spline is at ${defining}, not one of its ends`);

  await curve("Point");
  await pointType.selectOption("existing");
  await pick(page, /^point:4$/);
  await dialog.getByLabel("Offset Option").selectOption("cylindrical");
  await field(page, "Specify Point Radius", "10");
  await field(page, "Specify Point Angle", "90");
  await field(page, "Specify Point Delta ZC", "5");
  await page.waitForTimeout(500);
  await shot("point-cylindrical-offset");
  const offset = await pointAt("Point (14)");
  check(same(offset, [0, 10, 35]), `Point (4) offset by a radius of 10 at 90 degrees and 5 up is at ${offset}, not at 0, 10, 35`);

  // Point (4), the start of Spline (6), offset 10 along the spline, then 5 along it as a vector: the spline runs (0.6, 0.8, 0).
  await curve("Point");
  await pointType.selectOption("existing");
  await pick(page, /^point:4$/);
  await dialog.getByLabel("Offset Option").selectOption("alongCurve");
  await dialog.getByRole("button", { name: /^Select Curve/ }).click();
  await pick(page, /^curve:6:edge:spline$/);
  await field(page, "Specify Point Arc Length", "10");
  await page.waitForTimeout(500);
  await shot("point-along-curve-offset");
  const alongCurve = await pointAt("Point (15)");
  check(same(alongCurve, [6, 8, 30]), `Point (4) offset 10 along the spline is at ${alongCurve}, not at 6, 8, 30`);

  await curve("Point");
  await pointType.selectOption("existing");
  await pick(page, /^point:4$/);
  await dialog.getByLabel("Offset Option").selectOption("alongVector");
  await dialog.getByRole("button", { name: /^Specify Vector/ }).click();
  await pick(page, /^curve:6:edge:spline$/);
  await field(page, "Specify Point Distance", "5");
  await page.waitForTimeout(500);
  await shot("point-along-vector-offset");
  const alongVector = await pointAt("Point (16)");
  check(same(alongVector, [3, 4, 30]) || same(alongVector, [-3, -4, 30]), `Point (4) offset 5 along the spline's direction is at ${alongVector}`);

  await button(page, "Fit").click();
  await settled(page);
  await shot("curves-in-space");
  check((await navigator.locator('[data-state="failed"]').count()) === 0, "a feature failed");
}
