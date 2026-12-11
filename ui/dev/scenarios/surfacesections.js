// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, check, expectVolume, field, more, okAndWait, pick, settled, tab, typePoint } from "./helpers.js";

/**
 * Surfaces driven by sections, made as a user does: a Ruled solid By Points between a rectangle
 * picked in the Part Navigator and a smaller one picked in the graphics window, then a circle
 * Swept along a quarter arc with Orientation Vector Direction. Each is checked by the volume of
 * the part. The Through Curves dialog shows its origin curve, continuity, alignment, patch,
 * split and rebuild options, Preserve Shape, Adjacent Edges, Match String, Construction and Normal to End Sections.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function surfacesections(page, shot) {
  const navigator = page.getByLabel("Part Navigator");
  const row = (/** @type {string} */ name) => navigator.getByRole("list", { name: "Model History" }).getByText(name, { exact: true });
  const dialog = page.getByRole("dialog");
  await navigator.getByText("The part is empty").waitFor();
  await settled(page);

  const rectangle = async (/** @type {number[]} */ origin, /** @type {number} */ width, /** @type {number} */ height, /** @type {string} */ name) => {
    await tab(page, "Curve");
    await more(page, "Rectangle");
    await dialog.getByLabel("Type", { exact: true }).selectOption("originAndSize");
    await typePoint(page, "Specify Origin", origin);
    await field(page, "Width", String(width));
    await field(page, "Height", String(height));
    await okAndWait(page, name);
  };
  await rectangle([0, 0, 0], 40, 30, "Rectangle (1)");
  await rectangle([10, 7.5, 40], 20, 15, "Rectangle (2)");
  await button(page, "Fit").click();
  await settled(page);

  // Ruled By Points: corner to corner, a frustum of a pyramid, 40 / 3 (1200 + 300 + 600).
  await tab(page, "Surface");
  await button(page, "Ruled").click();
  await row("Rectangle (1)").click();
  await dialog.getByText("Select Curve or Point (1)").waitFor();
  await dialog.getByRole("button", { name: /^Select Curve/ }).nth(1).click();
  await pick(page, /^curve:2:/, 8);
  await dialog.getByText("Select Curve or Point (1)").nth(1).waitFor();
  await dialog.getByLabel("Alignment", { exact: true }).selectOption("byPoints");
  await page.waitForTimeout(1500);
  await shot("ruled-dialog");
  await okAndWait(page, "Ruled (3)");
  await expectVolume(page, 28000, 0.5);
  await shot("ruled");

  // A quarter arc of radius 40 about ZC, and a circle of radius 5 across its start, on XC-ZC.
  await tab(page, "Curve");
  await button(page, "Arc/Circle").click();
  await dialog.getByLabel("Type", { exact: true }).selectOption("centreRadius");
  await field(page, "Radius", "40");
  await dialog.getByLabel("Full Circle").uncheck();
  await field(page, "Start Angle", "0");
  await field(page, "End Angle", "90");
  await okAndWait(page, "Arc (4)");
  await button(page, "Arc/Circle").click();
  await dialog.getByLabel("Type", { exact: true }).selectOption("centreRadius");
  await typePoint(page, "Specify Center Point", [40, 0, 0]);
  await field(page, "Radius", "5");
  await dialog.getByRole("button", { name: /^Select Plane/ }).click();
  await pick(page, /^datum:XZ$/, 8);
  await dialog.getByText("Select Plane (1)").waitFor();
  await okAndWait(page, "Arc (5)");
  await button(page, "Fit").click();
  await settled(page);

  // Swept, Vector Direction ZC: the circle turns with the arc, 25 pi times a quarter of 80 pi.
  await tab(page, "Surface");
  await button(page, "Swept").click();
  await row("Arc (5)").click();
  await dialog.getByText("Section 1  (1 curves)").waitFor();
  await dialog.getByRole("button", { name: /^Select Curve \(Guide 1\)/ }).click();
  await row("Arc (4)").click();
  await dialog.getByText("Select Curve (Guide 1) (1)").waitFor();
  await dialog.getByLabel("Orientation", { exact: true }).selectOption("vector");
  await dialog.getByLabel("Specify Vector Type").selectOption("zc");
  await page.waitForTimeout(1500);
  await shot("swept-dialog");
  await okAndWait(page, "Swept (6)");
  await expectVolume(page, 28000 + 500 * Math.PI * Math.PI, 1);
  await button(page, "Fit").click();
  await settled(page);
  await shot("swept");

  // The other options of one guide: an angular law twisting the section, a blending function scaling it.
  await button(page, "Swept").click();
  await row("Arc (5)").click();
  await dialog.getByText("Section 1  (1 curves)").waitFor();
  await dialog.getByRole("button", { name: /^Select Curve \(Guide 1\)/ }).click();
  await row("Arc (4)").click();
  await dialog.getByText("Select Curve (Guide 1) (1)").waitFor();
  await dialog.getByLabel("Section Location", { exact: true }).selectOption("ends");
  await dialog.getByLabel("Orientation", { exact: true }).selectOption("angularLaw");
  await dialog.getByLabel("End", { exact: true }).first().waitFor();
  await dialog.getByLabel("Scaling", { exact: true }).selectOption("blend");
  await dialog.getByLabel("Blending Function", { exact: true }).selectOption("cubic");
  await page.waitForTimeout(1500);
  await shot("swept-laws-dialog");
  // A second guide takes the place of the orientation and offers Uniform and Lateral scaling.
  await dialog.getByRole("button", { name: /^Select Curve \(Guide 2\)/ }).click();
  await row("Arc (5)").click();
  await dialog.getByText("Select Curve (Guide 2) (1)").waitFor();
  await dialog.getByText("Spine", { exact: true }).waitFor();
  check((await dialog.getByLabel("Orientation", { exact: true }).count()) === 0, "two guides orient the section: no Orientation list");
  await dialog.getByLabel("Scaling", { exact: true }).selectOption("lateral");
  await shot("swept-guides-dialog");
  await button(page, "Cancel").click();

  // Through Curves offers continuity to faces, the alignments, the patch type
  // and Rebuild; closed in V it has no ends to hold a continuity.
  await button(page, "Through Curves").click();
  await dialog.getByText("Normal to End Sections").waitFor();
  await dialog.getByLabel("First Section", { exact: true }).selectOption("G1");
  await dialog.getByRole("button", { name: /^Select Face \(First Section\)/ }).waitFor();
  await dialog.getByLabel("Flow Direction", { exact: true }).selectOption("perpendicular");
  await dialog.getByLabel("Alignment", { exact: true }).selectOption("angle");
  await dialog.getByText("Specify Axis").first().waitFor();
  await dialog.getByLabel("Rebuild", { exact: true }).selectOption("degree");
  await dialog.getByLabel("Degree", { exact: true }).waitFor();
  await dialog.getByLabel("Patch Type", { exact: true }).selectOption("single");
  await shot("through-curves-options-dialog");
  await dialog.getByRole("button", { name: /^Specify Origin Curve \(Section 1\)/ }).waitFor();
  await dialog.getByLabel("Rebuild", { exact: true }).selectOption("autoFit");
  await dialog.getByLabel("Maximum Degree", { exact: true }).waitFor();
  await dialog.getByLabel("Maximum Segments", { exact: true }).waitFor();
  await dialog.getByLabel("Split Output along Boundary Curves").check();
  await shot("through-curves-autofit-dialog");
  // Preserve Shape with Parameter, Adjacent Edges, Match String, and the constructions past Normal, which take no Rebuild.
  await dialog.getByLabel("Alignment", { exact: true }).selectOption("automatic");
  await dialog.getByLabel("Preserve Shape").uncheck();
  await dialog.getByLabel("Flow Direction", { exact: true }).selectOption("adjacentEdges");
  await dialog.getByLabel("Patch Type", { exact: true }).selectOption("matchString");
  await dialog.getByLabel("Construction", { exact: true }).selectOption("splinePoints");
  check((await dialog.getByLabel("Rebuild", { exact: true }).count()) === 0, "Rebuild stays offered with the Spline Points construction");
  await dialog.getByRole("button", { name: /^Select Curve or Point \(Section 1\)/ }).waitFor();
  await shot("through-curves-construction-dialog");
  await dialog.getByLabel("Construction", { exact: true }).selectOption("normal");
  await dialog.getByLabel("Rebuild", { exact: true }).waitFor();
  await dialog.getByLabel("Alignment", { exact: true }).selectOption("byPoints");
  await dialog.getByRole("button", { name: /^Specify Point \(Section 1\)(?!:)/ }).waitFor();
  await dialog.getByLabel("Closed in V").check();
  check((await dialog.getByLabel("Flow Direction", { exact: true }).count()) === 0, "a surface closed in V still offers a continuity");
  await shot("through-curves-closed-dialog");
  await dialog.getByLabel("Closed in V").uncheck();
  await dialog.getByLabel("Ruled: straight between sections").check();
  check((await dialog.getByText("Normal to End Sections").count()) === 0, "Normal to End Sections stays offered on a ruled surface");
  await shot("through-curves-dialog");
  await page.keyboard.press("Escape");
}
