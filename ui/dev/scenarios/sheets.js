// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, check, expectVolume, field, more, okAndWait, pick, settled, tab, typePoint } from "./helpers.js";

/**
 * Sheet bodies as a user makes them: the sides of a rectangle extruded with Body Type Sheet, a
 * Bounded Plane sewn to them, a plane thickened into a plate, and a solid Through Curves between
 * two rectangles; each checked by its area or its volume, and sheets told apart in the navigator.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function sheets(page, shot) {
  const navigator = page.getByLabel("Part Navigator");
  const row = (/** @type {string} */ name) => navigator.getByRole("list", { name: "Model History" }).getByText(name, { exact: true });
  const dialog = page.getByRole("dialog");
  await navigator.getByText("The part is empty").waitFor();
  await settled(page);

  const rectangle = async (/** @type {number} */ z, /** @type {string} */ name) => {
    await tab(page, "Curve");
    await more(page, "Rectangle");
    await dialog.getByLabel("Type", { exact: true }).selectOption("originAndSize");
    await typePoint(page, "Specify Origin", [0, 0, z]);
    await field(page, "Width", "40");
    await field(page, "Height", "30");
    await okAndWait(page, name);
    await tab(page, "Home");
  };
  /** Measure Body on the body of a face: what its Results list says. */
  const measureBody = async (/** @type {RegExp} */ face, /** @type {string} */ expected) => {
    await tab(page, "Analysis");
    await button(page, "Measure Body").click();
    await pick(page, face, 8);
    const results = page.getByRole("dialog", { name: "Measure Body" }).getByLabel("Results", { exact: true });
    await results.getByText(expected).first().waitFor({ timeout: 8000 });
    const text = await results.innerText();
    await page.keyboard.press("Escape");
    await tab(page, "Home");
    return text;
  };
  await rectangle(0, "Rectangle (1)");

  // Extrude, Body Type Sheet: the sides alone, 140 x 10.
  await row("Rectangle (1)").click();
  await button(page, "Extrude").click();
  await dialog.getByRole("button", { name: "Settings" }).click();
  await dialog.getByLabel("Body Type").selectOption("sheet");
  await field(page, "End Distance", "10");
  await dialog.getByText("None", { exact: true }).first().waitFor();
  await okAndWait(page, "Extrude (2)");
  check((await measureBody(/^face:extrude:2:/, "1400 mm²")).includes("Sheet"), "Measure Body does not say the extrusion is a sheet");

  // Bounded Plane in the rectangle, sewn to the sides: one sheet, 1400 + 1200.
  await row("Rectangle (1)").click();
  await tab(page, "Surface");
  await button(page, "Bounded Plane").click();
  await okAndWait(page, "Bounded Plane (3)");
  await button(page, "Sew").click();
  await pick(page, /^face:extrude:2:/, 8);
  await pick(page, /^face:boundedPlane:3:/, 8);
  await okAndWait(page, "Sew (4)");
  await tab(page, "Home");
  await measureBody(/^face:extrude:2:/, "2600 mm²");

  // A plane 50 up thickened by 2: a plate of 40 x 30 x 2.
  await rectangle(50, "Rectangle (5)");
  await row("Rectangle (5)").click();
  await tab(page, "Surface");
  await button(page, "Bounded Plane").click();
  await okAndWait(page, "Bounded Plane (6)");
  await button(page, "Thicken").click();
  await row("Bounded Plane (6)").click();
  await dialog.getByText("Select Sheet Body (1)").waitFor();
  // Thicken also names the offsets of a region set "Offset 1": the first is the sheet's.
  await page.getByRole("dialog").getByLabel("Offset 1", { exact: true }).first().fill("2");
  await okAndWait(page, "Thicken (7)");
  await expectVolume(page, 2400, 0.05);

  // Through Curves, ruled, from the first rectangle to the second: a solid 40 x 30 x 50.
  await button(page, "Through Curves").click();
  await row("Rectangle (1)").click();
  await dialog.getByText("Section 1  (1 curves)").waitFor();
  await dialog.getByText("Section 2  (0 curves)").click();
  await row("Rectangle (5)").click();
  await dialog.getByLabel("Ruled: straight between sections").check();
  await page.waitForTimeout(400);
  await shot("through-curves");
  await okAndWait(page, "Through Curves (8)");
  await expectVolume(page, 2400 + 60000, 0.05);

  // The navigator by bodies: sheets are named as such.
  await navigator.getByLabel("Timestamp Order").uncheck();
  await navigator.getByText('Sheet Body "Extrude (2)"', { exact: false }).first().waitFor();
  await navigator.getByText('Solid Body "Through Curves (8)"', { exact: false }).first().waitFor();
  await shot("sheets-and-solids");
  await navigator.getByLabel("Timestamp Order").check();
}
