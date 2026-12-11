// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, check, clickAt, field, frames, more, okAndWait, probe, screenOf, settled, viewportBox } from "./helpers.js";

/**
 * Extrude with Infer Curves: the top face of a block is offered under the pointer, and a click on it
 * starts the sketch of the section on that face. Through All with Boolean None is refused.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function extrudefacesketch(page, shot) {
  const navigator = page.getByLabel("Part Navigator");
  await navigator.getByText("The part is empty").waitFor();
  await settled(page);

  await more(page, "Block");
  await field(page, "Length (XC)", "100");
  await field(page, "Width (YC)", "60");
  await field(page, "Height (ZC)", "20");
  await okAndWait(page, "Block (1)");
  await button(page, "Fit").click();
  await settled(page);

  await button(page, "Extrude").click();
  const extrude = page.getByRole("dialog", { name: "Extrude" });
  await extrude.waitFor();
  const at = await screenOf(page, [50, 30, 20]);
  await page.mouse.move(at.x, at.y);
  await page.waitForTimeout(300);
  check(/zmax/.test((await probe(page)) ?? ""), `the top face is not offered under the pointer: ${await probe(page)}`);
  await shot("face-offered-for-section");
  await clickAt(page, at.x, at.y);
  const create = page.getByRole("dialog", { name: "Create Sketch" });
  await create.waitFor();
  await page.getByText("Select Planar Face or Plane (1)").waitFor();
  await shot("sketch-on-picked-face");
  await button(page, "OK").click();
  await button(page, "Finish Sketch").waitFor();
  await settled(page);
  await shot("sketching-on-face");
  const view = await viewportBox(page);
  await button(page, "Circle").click();
  await clickAt(page, view.cx, view.cy);
  await page.mouse.move(view.cx + 20, view.cy);
  await frames(page);
  await clickAt(page, view.cx + 30, view.cy);
  await page.keyboard.press("Escape");
  await button(page, "Finish Sketch").click();
  await extrude.waitFor();
  await extrude.getByText("Select Curve (1)").waitFor();

  await extrude.getByLabel("End", { exact: true }).selectOption("throughAll");
  await extrude.getByLabel("Boolean", { exact: true }).selectOption("none");
  await page.getByText("Through All goes through a body: choose a Boolean other than None").waitFor();
  check(await button(page, "OK").isDisabled(), "OK is offered for Through All with Boolean None");
  await shot("through-all-boolean-none");
}
