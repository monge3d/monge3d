// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, check, clickAt, expectStatus, frames, hoverUntil, settled, viewportBox } from "./helpers.js";

/**
 * The first minutes of someone who opens the application for the first time and uses nothing but
 * the ribbon and the graphics window, at the pace of a person: a rectangle sketched on a datum
 * plane must still be there once the sketch is left, be picked as the section of Extrude by
 * clicking one of its curves, give a solid, and leave the application able to sketch again.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function firstpart(page, shot) {
  const navigator = page.getByLabel("Part Navigator");
  const pause = () => page.waitForTimeout(350);
  /** @param {number} x @param {number} y */
  const moveAndClick = async (x, y) => {
    await page.mouse.move(x, y, { steps: 12 });
    await pause();
    await page.mouse.down();
    await page.waitForTimeout(60);
    await page.mouse.up();
    await pause();
  };

  await navigator.getByText("The part is empty").waitFor();
  await settled(page);
  await pause();

  await button(page, "Sketch").click();
  await pause();
  const plane = await hoverUntil(page, /^datum:XY/);
  await moveAndClick(plane.x, plane.y);
  await page.getByText("Select Planar Face or Plane (1)").waitFor();
  await button(page, "OK").click();
  await button(page, "Finish Sketch").waitFor();
  await settled(page);
  await pause();

  // A rectangle away from the origin and from the axes, as a person draws it.
  const box = await viewportBox(page);
  await button(page, "Rectangle").click();
  await pause();
  await moveAndClick(box.cx + 60, box.cy - 40);
  await moveAndClick(box.cx + 260, box.cy - 170);
  await page.keyboard.press("Escape");
  await pause();
  await shot("rectangle-drawn");
  await button(page, "Finish Sketch").click();
  await button(page, "Sketch").waitFor();
  await settled(page);
  await pause();
  await navigator.getByText("Sketch (1)", { exact: true }).waitFor();
  await shot("sketch-left");

  // The sketch is still displayed: one of its curves is under the pointer somewhere.
  await page.mouse.move(box.x + 8, box.y + 8);
  await frames(page);
  const curve = await hoverUntil(page, /^sketch:1/, 10);
  await expectStatus(page, "Sketch (1)");

  // Extrude with nothing selected, then the section picked on a curve in the graphics window.
  await page.mouse.move(box.x + 8, box.y + 8, { steps: 5 });
  await button(page, "Extrude").click();
  await page.getByRole("dialog", { name: "Extrude" }).waitFor();
  await pause();
  await page.getByText("Select Curve (0)").waitFor();
  const again = await hoverUntil(page, /^sketch:1/, 10);
  void curve;
  await moveAndClick(again.x, again.y);
  await page.getByText("Select Curve (1)").waitFor();
  await page.waitForTimeout(800);
  await shot("section-picked");
  await button(page, "OK").click();
  await navigator.getByText("Extrude (2)", { exact: true }).waitFor();
  await settled(page);
  await pause();
  await shot("extruded");
  const volume = Number.parseFloat(await navigator.getByTestId("volume").innerText());
  check(volume > 0, "the extrusion gave no solid");
  await hoverUntil(page, /^face:extrude:2/);

  // The previous sketch can be edited, and a new one started.
  await navigator.getByText("Sketch (1)", { exact: true }).dblclick();
  await button(page, "Finish Sketch").waitFor();
  await settled(page);
  await pause();
  await shot("editing-the-sketch-again");
  await button(page, "Finish Sketch").click();
  await button(page, "Sketch").waitFor();
  await settled(page);
  await button(page, "Sketch").click();
  const top = await hoverUntil(page, /^face:extrude:2:end/);
  await moveAndClick(top.x, top.y);
  await page.getByText("Select Planar Face or Plane (1)").waitFor();
  await button(page, "OK").click();
  await button(page, "Finish Sketch").waitFor();
  await settled(page);
  await shot("a-new-sketch");
  const face = await viewportBox(page);
  await button(page, "Circle").click();
  await clickAt(page, face.cx + 20, face.cy + 10);
  await clickAt(page, face.cx + 60, face.cy + 10);
  await page.keyboard.press("Escape");
  await button(page, "Finish Sketch").click();
  await navigator.getByText("Sketch (3)", { exact: true }).waitFor();
  check((await page.getByRole("alertdialog").count()) === 0, "an alert is open at the end");
}
