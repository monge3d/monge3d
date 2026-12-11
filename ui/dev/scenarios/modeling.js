// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, check, clickAt, expectCue, expectStatus, finishSketch, frames, hoverUntil, screenOf, settled, sketchOn, typeDimension, viewportBox } from "./helpers.js";

/**
 * A part made from scratch as a user would: a dimensioned rectangle extruded into a block, a
 * pocket sketched on its top face whose direction is inferred, an edge blend, then a change of
 * the first sketch that everything downstream must follow.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function modeling(page, shot) {
  const navigator = page.getByLabel("Part Navigator");
  const volume = navigator.getByTestId("volume");

  await navigator.getByText("The part is empty").waitFor();
  await expectCue(page, "Select objects and use MB3, or double-click an object");
  await settled(page);
  await shot("empty-part");

  // Create Sketch: the plane is preselected in magenta, then shown selected with the sketch axes.
  await button(page, "Sketch").click();
  await expectCue(page, "Select a planar face or a datum plane for the sketch");
  const plane = await hoverUntil(page, /^datum:XY/);
  await expectStatus(page, "XY Plane of DCS (0)");
  await shot("create-sketch-preselection");
  await clickAt(page, plane.x, plane.y);
  await page.getByText("Select Planar Face or Plane (1)").waitFor();
  await page.mouse.move(plane.x + 200, plane.y + 150);
  await frames(page);
  await shot("create-sketch-plane-selected");
  await button(page, "OK").click();
  await button(page, "Finish Sketch").waitFor();
  await settled(page);
  await expectStatus(page, "Sketch is empty");
  await shot("sketch-entered");

  // A rectangle from the origin: its first corner is made coincident with the origin.
  const box = await viewportBox(page);
  await button(page, "Rectangle").click();
  await expectCue(page, "Select the first point of the rectangle");
  await page.mouse.move(box.cx + 3, box.cy - 2);
  await frames(page);
  await page.getByRole("status", { name: "Snap: Existing Point" }).waitFor();
  await clickAt(page, box.cx + 3, box.cy - 2);
  await page.mouse.move(box.cx + 130, box.cy - 70);
  await frames(page);
  await page.getByRole("textbox", { name: "Width" }).waitFor();
  await shot("drawing-a-rectangle");
  await clickAt(page, box.cx + 200, box.cy - 120);
  await expectStatus(page, "Sketch needs 2 constraints");

  await button(page, "Quick Dimension").click();
  await expectCue(page, "Select object to dimension or select dimension to edit");
  await clickAt(page, box.cx + 200, box.cy - 60);
  await page.mouse.move(box.cx + 270, box.cy - 60);
  await frames(page);
  await shot("placing-a-dimension");
  await clickAt(page, box.cx + 270, box.cy - 60);
  await typeDimension(page, "50");
  await expectStatus(page, "Sketch needs 1 constraint");
  // The first dimension scales the sketch and fits the view again: the top side is found where it is drawn now,
  // clear of the X axis that runs along the bottom one.
  const side = await screenOf(page, [40, 50, 0]);
  const above = await screenOf(page, [40, 65, 0]);
  await clickAt(page, side.x, side.y);
  await clickAt(page, above.x, above.y);
  await typeDimension(page, "80");
  await expectStatus(page, "Sketch is fully constrained");
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await button(page, "Fit").click();
  await settled(page);
  await shot("fully-constrained-sketch");
  await finishSketch(page);
  await navigator.getByText("Sketch (1)", { exact: true }).waitFor();
  await shot("sketch-finished");

  // Extrude it into a block.
  await navigator.getByText("Sketch (1)", { exact: true }).click();
  await button(page, "Extrude").click();
  await page.getByText("Select Curve (1)").waitFor();
  await page.getByLabel("End Distance").fill("30");
  await page.waitForTimeout(500);
  await shot("extrude-dialog-with-preview");
  await button(page, "OK").click();
  await volume.getByText("120000.00").waitFor();
  await settled(page);
  await shot("block");

  // A circle on the top face. The origin of the sketch is the corner of the face nearest to the pick.
  const top = await sketchOn(page, /^face:extrude:2:end/);
  void top;
  const face = await viewportBox(page);
  await shot("sketch-on-the-top-face");
  await button(page, "Circle").click();
  await clickAt(page, face.cx, face.cy);
  await page.mouse.move(face.cx + 30, face.cy + 10);
  await frames(page);
  await clickAt(page, face.cx + 50, face.cy);
  await button(page, "Quick Dimension").click();
  await clickAt(page, face.cx + 50, face.cy);
  await clickAt(page, face.cx + 110, face.cy - 70);
  await typeDimension(page, "20");
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await shot("circle-on-the-top-face");
  await finishSketch(page);
  await navigator.getByText("Sketch (3)", { exact: true }).waitFor();

  // Subtract: the direction is inferred into the material, no sign to guess.
  await navigator.getByText("Sketch (3)", { exact: true }).click();
  await button(page, "Extrude").click();
  await page.getByLabel("Boolean").selectOption("subtract");
  await page.getByLabel("End Distance").fill("15");
  for (let tries = 0; tries < 20 && !(await page.getByLabel("Reverse Direction").isChecked()); tries++) await page.waitForTimeout(250);
  check(await page.getByLabel("Reverse Direction").isChecked(), "the direction of the pocket was not inferred into the body");
  await shot("pocket-preview");
  // The same depth as a distance from a selected face: 15 past the top face.
  await page.getByLabel("End", { exact: true }).selectOption("untilSelected");
  await page.getByRole("button", { name: /^Select Object/ }).click();
  const limitFace = await hoverUntil(page, /^face:extrude:2:end/, 12);
  await clickAt(page, limitFace.x, limitFace.y);
  await page.getByText("Select Object (1)").waitFor();
  await page.getByLabel("End Offset").fill("15");
  await page.waitForTimeout(500);
  await shot("pocket-until-selected-offset");
  await button(page, "OK").click();
  await volume.getByText("115287.61").waitFor();

  // Blend an edge.
  await button(page, "Edge Blend").click();
  await expectCue(page, "Select edges for new set");
  const edge = await hoverUntil(page, /^edge:edge\(extrude:2:end\|extrude:2:side/, 12);
  await clickAt(page, edge.x, edge.y);
  await page.getByText("Select Edge (1)").waitFor();
  await page.getByLabel("Radius 1").fill("5");
  await page.waitForTimeout(500);
  await shot("edge-blend-preview");
  await button(page, "OK").click();
  await navigator.getByText("Edge Blend (5)", { exact: true }).waitFor();
  await page.mouse.move(box.x + 5, box.y + 5);
  await settled(page);
  await shot("part");

  // Change the first sketch: the block, the pocket and the blend all follow.
  const before = await volume.innerText();
  await navigator.getByText("Sketch (1)", { exact: true }).dblclick();
  await button(page, "Finish Sketch").waitFor();
  await settled(page);
  await page.getByRole("button", { name: "Dimension 80" }).dblclick();
  await typeDimension(page, "120");
  await expectStatus(page, "Sketch is fully constrained");
  await button(page, "Fit").click();
  await settled(page);
  await shot("editing-the-first-sketch");
  await finishSketch(page);
  await navigator.getByText("Edge Blend (5)", { exact: true }).waitFor();
  await shot("part-after-the-change");
  check((await navigator.locator('[data-state="failed"]').count()) === 0, "a feature failed after the sketch changed");
  check((await volume.innerText()) !== before, "the solid did not follow the sketch");
}
