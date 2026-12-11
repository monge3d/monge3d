// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, check, clickAt, expectCue, expectStatus, finishSketch, frames, persistentRelations, settled, sketchOn, typeDimension, viewportBox } from "./helpers.js";

/**
 * A slot drawn as one Profile chain: line, tangent arc, line, tangent arc back to the start.
 * Two dimensions fix its shape, and it is extruded: the volume tells that the arcs are true
 * half circles tangent to the lines.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function arcs(page, shot) {
  const navigator = page.getByLabel("Part Navigator");
  await sketchOn(page, /^datum:XY/);
  await persistentRelations(page);
  const { cx, cy } = await viewportBox(page);
  const at = (/** @type {number} */ x, /** @type {number} */ y) => /** @type {[number, number]} */ ([cx + x, cy - y]);
  const click = (/** @type {number} */ x, /** @type {number} */ y) => clickAt(page, ...at(x, y));
  /** Presses on the end of the chain and drags away: Profile switches to an arc. */
  const arcFrom = async (/** @type {number} */ x, /** @type {number} */ y, /** @type {number} */ dx) => {
    await page.mouse.move(...at(x, y));
    await page.mouse.down();
    await page.mouse.move(...at(x + dx, y), { steps: 4 });
    await page.mouse.up();
    await expectCue(page, "Move out of the symbol");
  };

  await button(page, "Profile").click();
  await click(-80, -140);
  await click(80, -140);
  await arcFrom(80, -140, 40);
  await page.mouse.move(...at(120, -100));
  await frames(page);
  await shot("first-arc-leaving-tangent");
  await click(80, -60);
  await page.mouse.move(...at(-78, -59));
  await page.getByRole("status", { name: "Inferred: tangent" }).waitFor();
  await click(-80, -60);
  await arcFrom(-80, -60, -40);
  await page.mouse.move(...at(-110, -110));
  await frames(page);
  await page.mouse.move(...at(-81, -139));
  await page.getByRole("status", { name: "Snap: End Point" }).waitFor();
  await shot("second-arc-closing-the-slot");
  await click(-81, -139);
  await expectCue(page, "Select the first point of the profile");
  await page.keyboard.press("Escape");

  // The closing arc met the first line without leaving from it: make them tangent from the selection.
  await click(-120, -100);
  await click(0, -140);
  const toolbar = page.getByRole("toolbar", { name: "Shortcut toolbar" });
  await toolbar.getByRole("button", { name: "Tangent" }).click();
  await page.keyboard.press("Escape");
  // Two tangent arcs do not make the sides parallel by themselves.
  await click(0, -60);
  await click(0, -140);
  await toolbar.getByRole("button", { name: "Parallel" }).click();
  await page.keyboard.press("Escape");

  // Both dimensions are placed first, then given their values.
  await button(page, "Quick Dimension").click();
  await click(0, -140);
  // Off the Y axis, which runs across the view and would be taken as a second object.
  await click(40, -200);
  await page.keyboard.press("Escape");
  await click(120, -100);
  await click(190, -40);
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  const placed = page.getByRole("button", { name: /^Dimension / });
  await placed.nth(0).dblclick();
  await typeDimension(page, "40");
  await placed.nth(1).dblclick();
  await typeDimension(page, "10");
  await page.getByRole("button", { name: "Dimension 10", exact: true }).waitFor();
  // Both dimensions stay selected: the status line counts them before the sketch's state.
  await expectStatus(page, /^2 objects selected {2}\| {2}Sketch needs 2 constraints/);
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await button(page, "Fit").click();
  await settled(page);
  await shot("slot-dimensioned");
  await finishSketch(page);

  await navigator.getByText("Sketch (1)", { exact: true }).click();
  await page.keyboard.press("x");
  await page.getByText("Select Curve (1)").waitFor();
  await page.getByLabel("End Distance").fill("5");
  await button(page, "OK").click();
  await navigator.getByText("Extrude (2)", { exact: true }).waitFor();
  await settled(page);
  await shot("slot-extruded");
  const volume = await navigator.getByTestId("volume").innerText();
  check(volume.startsWith("5570.80"), `a 40 by 20 slot with R10 ends, 5 thick, has a volume of 5570.80, not ${volume}`);
}
