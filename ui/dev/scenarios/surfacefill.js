// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, expectStatus, expectVolume, field, more, okAndWait, settled, tab, typePoint } from "./helpers.js";

/**
 * Filling and bridging, made as a user does: the sides of a rectangle extruded as a sheet, a Fill
 * Surface over the rectangle pulled down through a point, Patch Openings closing both ends of the
 * sides into a solid checked by its volume, a Bridge Surface between two lines, edited to G2, and a
 * Law Extension of one of them, and a triangular N-Sided Surface over the rectangle.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function surfacefill(page, shot) {
  const navigator = page.getByLabel("Part Navigator");
  const row = (/** @type {string} */ name) => navigator.getByRole("list", { name: "Model History" }).getByText(name, { exact: true });
  const dialog = page.getByRole("dialog");
  await navigator.getByText("The part is empty").waitFor();
  await settled(page);

  await tab(page, "Curve");
  await more(page, "Rectangle");
  await dialog.getByLabel("Type", { exact: true }).selectOption("originAndSize");
  await typePoint(page, "Specify Origin", [0, 0, 0]);
  await field(page, "Width", "40");
  await field(page, "Height", "30");
  await okAndWait(page, "Rectangle (1)");

  // The sides alone, 20 high: a sheet open at both ends.
  await tab(page, "Home");
  await row("Rectangle (1)").click();
  await button(page, "Extrude").click();
  await dialog.getByRole("button", { name: "Settings" }).click();
  await dialog.getByLabel("Body Type").selectOption("sheet");
  await field(page, "End Distance", "20");
  await okAndWait(page, "Extrude (2)");
  await button(page, "Fit").click();
  await settled(page);

  // Fill Surface over the rectangle, through a point 8 below its middle.
  await tab(page, "Surface");
  await button(page, "Fill Surface").click();
  await row("Rectangle (1)").click();
  await dialog.getByText("Select Curve (1)").waitFor();
  await typePoint(page, "Specify Point", [20, 15, -8]);
  await page.waitForTimeout(1500);
  await shot("fill-dialog");
  await okAndWait(page, "Fill Surface (3)");
  await button(page, "Fit").click();
  await settled(page);
  await shot("fill");

  // Patch Openings on the sides: both ends closed, a solid of 40 x 30 x 20.
  await button(page, "Patch Openings").click();
  await row("Extrude (2)").click();
  await dialog.getByText("Select Sheet Body (1)").waitFor();
  await page.waitForTimeout(1500);
  await shot("patch-dialog");
  await okAndWait(page, "Patch Openings (4)");
  await expectVolume(page, 24000, 1);
  await shot("patch");

  // Two lines, one above and beside the other, bridged.
  await tab(page, "Curve");
  await button(page, "Line").click();
  await typePoint(page, "Specify Start Point", [60, 0, 0]);
  await typePoint(page, "Specify End Point", [60, 30, 0]);
  await okAndWait(page, "Line (5)");
  await button(page, "Line").click();
  await typePoint(page, "Specify Start Point", [90, 30, 20]);
  await typePoint(page, "Specify End Point", [90, 0, 20]);
  await okAndWait(page, "Line (6)");
  await tab(page, "Surface");
  await button(page, "Bridge").click();
  await row("Line (5)").click();
  await dialog.getByText("Select Edge 1 (1)").waitFor();
  await dialog.getByRole("button", { name: /^Select Edge 2/ }).click();
  await row("Line (6)").click();
  await dialog.getByText("Select Edge 2 (1)").waitFor();
  await page.waitForTimeout(1500);
  await shot("bridge-dialog");
  await okAndWait(page, "Bridge Surface (7)");
  await button(page, "Fit").click();
  await settled(page);
  await shot("bridge");

  // The bridge again, curvature continuous at both ends: on curves the dialog takes G2, the result as at G0.
  await row("Bridge Surface (7)").dblclick();
  await dialog.getByLabel("Edge 1 Continuity", { exact: true }).selectOption("G2");
  await dialog.getByLabel("Edge 2 Continuity", { exact: true }).selectOption("G2");
  await page.waitForTimeout(1500);
  await shot("bridge-g2-dialog");
  await okAndWait(page, "Bridge Surface (7)");
  // The edited feature is listed already: the edit is over only once its status says so.
  await expectStatus(page, "Bridge Surface (7) updated");
  await settled(page);

  // A Law Extension of the first line straight up along ZC, its length from 10 to 30.
  await button(page, "Law Extension").click();
  await dialog.getByLabel("Type", { exact: true }).selectOption("vector");
  await row("Line (5)").click();
  await dialog.getByText("Select Curve (1)").waitFor();
  await dialog.getByLabel("Specify Vector Type").selectOption("zc");
  await dialog.getByLabel("Law Type").first().selectOption("linear");
  await field(page, "Start", "10");
  await field(page, "End", "30");
  await page.waitForTimeout(1500);
  await shot("lawextension-dialog");
  await okAndWait(page, "Law Extension (8)");
  await button(page, "Fit").click();
  await settled(page);
  await shot("lawextension");

  // N-Sided Surface, Triangular, over the rectangle: one face per side round a centre raised 8 above its middle.
  await button(page, "N-Sided Surface").click();
  await dialog.getByLabel("Type", { exact: true }).selectOption("triangular");
  await row("Rectangle (1)").click();
  await dialog.getByText("Select Curve (1)").waitFor();
  await typePoint(page, "Specify Point", [20, 15, 28]);
  await page.waitForTimeout(1500);
  await shot("nsided-dialog");
  await okAndWait(page, "N-Sided Surface (9)");
  await button(page, "Fit").click();
  await settled(page);
  await shot("nsided");
}
