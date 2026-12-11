// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, check, expectCue, expectVolume, field, okAndWait, pick, settled, tab, typePoint, more } from "./helpers.js";

/**
 * Curves in space as the input of features: a rectangle extruded, a circle revolved about a line,
 * a circle swept along a guide, and a tube along a helix; each checked by the volume it adds.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function curvesection(page, shot) {
  const navigator = page.getByLabel("Part Navigator");
  const dialog = page.getByRole("dialog");
  const curve = async (/** @type {string} */ name) => {
    await tab(page, "Curve");
    await button(page, name).click();
    await page.getByRole("dialog", { name }).waitFor();
  };
  const fit = async () => {
    await button(page, "Fit").click();
    await settled(page);
  };
  /** A whole circle by its centre and its radius, on XC-YC. */
  const circle = async (/** @type {[number, number, number]} */ at, /** @type {number} */ radius, /** @type {string} */ name) => {
    await curve("Arc/Circle");
    await dialog.getByLabel("Type", { exact: true }).selectOption("centreRadius");
    await typePoint(page, "Specify Center Point", at);
    await field(page, "Radius", String(radius));
    await okAndWait(page, name);
  };
  /** A line from a typed point along an axis of the WCS. */
  const line = async (/** @type {[number, number, number]} */ from, /** @type {string} */ along, /** @type {number} */ length, /** @type {string} */ name) => {
    await curve("Line");
    await typePoint(page, "Specify Start Point", from);
    await dialog.getByLabel("End Option").selectOption("vector");
    await dialog.getByLabel("Specify Vector Type").selectOption(along);
    await field(page, "End Limit Distance", String(length));
    await okAndWait(page, name);
  };
  await navigator.getByText("The part is empty").waitFor();
  await settled(page);

  // Extrude: the section is a rectangle in space, 40 by 20, swept 10 along its normal.
  await tab(page, "Curve");
  await more(page, "Rectangle");
  await dialog.getByLabel("Type", { exact: true }).selectOption("originAndSize");
  await field(page, "Width", "40");
  await field(page, "Height", "20");
  await okAndWait(page, "Rectangle (1)");
  await fit();
  await tab(page, "Home");
  await button(page, "Extrude").click();
  await expectCue(page, "Select section geometry");
  await pick(page, /^curve:1:edge:side:1$/, 8);
  await dialog.getByText("Select Curve (1)").waitFor();
  await field(page, "End Distance", "10");
  await page.waitForTimeout(700);
  await shot("extrude-curve-section");
  await okAndWait(page, "Extrude (2)");
  await expectVolume(page, 8000);

  // Revolve: a circle of radius 5 turned about a line 20 away from its centre is a torus of 2 pi^2 x 20 x 25.
  await circle([80, 0, 0], 5, "Arc (3)");
  await line([60, 20, 0], "xc", 40, "Line (4)");
  await fit();
  await tab(page, "Home");
  await button(page, "Revolve").click();
  await expectCue(page, "Select section geometry");
  await pick(page, /^curve:3:edge:arc$/);
  await dialog.getByRole("button", { name: /Specify Vector/ }).click();
  await expectCue(page, "Select objects to infer vector");
  await pick(page, /^curve:4:edge:line$/, 8);
  await dialog.getByLabel("Boolean", { exact: true }).selectOption("none");
  await page.waitForTimeout(800);
  await shot("revolve-about-line");
  await okAndWait(page, "Revolve (5)");
  await expectVolume(page, 8000 + 9869.6, 0.5);

  // Sweep along Guide: a circle of radius 2 along a line of 30 is a bar of pi x 4 x 30.
  await circle([-30, 0, 0], 2, "Arc (6)");
  await line([-30, 0, 0], "zc", 30, "Line (7)");
  await fit();
  await tab(page, "Home");
  await more(page, "Sweep along Guide");
  // The circle is at the left of the part, under the dialog: Fit frames beside it.
  await fit();
  await pick(page, /^curve:6:edge:arc$/);
  await dialog.getByText("Select Curve (1)").first().waitFor();
  await dialog.getByRole("button", { name: /Select Curve \(0\)/ }).click();
  await expectCue(page, "Select the guide: one chain of curves");
  await pick(page, /^curve:7:edge:line$/, 8);
  await page.waitForTimeout(800);
  await shot("sweep-along-guide");
  await okAndWait(page, "Sweep along Guide (8)");
  await expectVolume(page, 8000 + 9869.6 + 376.99, 0.5);

  // Tube: a bar of diameter 2 along a helix of 5 turns of diameter 20 and pitch 5, 315.15 long.
  await curve("Helix");
  await typePoint(page, "Specify Point", [0, -50, 0]);
  await okAndWait(page, "Helix (9)");
  await fit();
  await tab(page, "Home");
  await more(page, "Tube");
  await pick(page, /^curve:9:edge:helix$/);
  await field(page, "Outer Diameter", "2");
  await page.waitForTimeout(1500);
  await shot("tube-along-helix");
  await okAndWait(page, "Tube (10)");
  await fit();
  await expectVolume(page, 8000 + 9869.6 + 376.99 + 990.08, 1.5);
  await shot("curves-as-feature-input");

  // The dialog of the extrusion reopens on its section of curves.
  await navigator.getByText("Extrude (2)", { exact: true }).dblclick();
  await page.getByRole("dialog", { name: "Extrude" }).getByText("Select Curve (1)").waitFor();
  await page.keyboard.press("Escape");
  check((await navigator.locator('[data-state="failed"]').count()) === 0, "a feature failed");
}
