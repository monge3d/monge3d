// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, check, clickAt, expectCue, field, finishSketch, frames, okAndWait, pick, settled, sketchOn, viewportBox } from "./helpers.js";

/**
 * Selection in dialogs: a section of Revolve that does not take a plane, the Coordinate System
 * filter in a dialog, the absolute datum coordinate system as the reference of an offset one,
 * Tangent Curves round a slot, a rectangle that gives curves to a section, the menu of the Part
 * Navigator closed by a click elsewhere, and the preview of Move Face drawn as a preview.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function selectionfixes(page, shot) {
  const navigator = page.getByLabel("Part Navigator");
  const dialog = page.getByRole("dialog");
  const viewport = page.locator('[data-testid="viewport"]');
  await navigator.getByText("The part is empty").waitFor();
  await settled(page);

  // A slot: two lines and two arcs, each leaving the last tangentially.
  await sketchOn(page, /^datum:XY/);
  const { cx, cy } = await viewportBox(page);
  const at = (/** @type {number} */ x, /** @type {number} */ y) => /** @type {[number, number]} */ ([cx + x, cy - y]);
  const arcFrom = async (/** @type {number} */ x, /** @type {number} */ y, /** @type {number} */ dx) => {
    await page.mouse.move(...at(x, y));
    await page.mouse.down();
    await page.mouse.move(...at(x + dx, y), { steps: 4 });
    await page.mouse.up();
    await expectCue(page, "Move out of the symbol");
  };
  await button(page, "Profile").click();
  await clickAt(page, ...at(-80, -140));
  await clickAt(page, ...at(80, -140));
  await arcFrom(80, -140, 40);
  await page.mouse.move(...at(120, -100));
  await frames(page);
  await clickAt(page, ...at(80, -60));
  await clickAt(page, ...at(-80, -60));
  await arcFrom(-80, -60, -40);
  await page.mouse.move(...at(-110, -110));
  await frames(page);
  await clickAt(page, ...at(-80, -140));
  await page.keyboard.press("Escape");
  await finishSketch(page);
  await navigator.getByText("Sketch (1)", { exact: true }).waitFor();

  // Revolve: while the section is asked for, a plane is neither the section nor the axis.
  await button(page, "Revolve").click();
  await expectCue(page, "Select section geometry");
  // The plane is not even designated; were it, it must still be refused.
  await pick(page, /^datum:XZ/, 8).catch(() => {});
  await page.waitForTimeout(300);
  check((await dialog.getByText("Select Curve (0)").count()) === 1, "the section of Revolve took a plane");
  check((await dialog.getByText(/Specify Vector \(1\)/).count()) === 0, "a plane picked for the section of Revolve went to its axis");
  await page.keyboard.press("Escape");

  // Extrude, Tangent Curves: the bottom line takes the whole slot, its two arcs with it.
  await button(page, "Extrude").click();
  await expectCue(page, "Select section geometry");
  await page.getByLabel("Curve Rule").selectOption("tangent");
  await pick(page, /^sketch:1:curve:/, 8);
  await page.waitForTimeout(500);
  await shot("tangent-curves-of-slot");
  check((await dialog.getByText("Select Curve (4)").count()) === 1, `Tangent Curves from a line of the slot took ${await dialog.getByText(/^Select Curve \(\d+\)/).first().innerText()}, not its 4 curves`);
  await page.keyboard.press("Escape");

  // Extrude, Single Curve: a rectangle round the whole slot gives its four curves to the section.
  await button(page, "Extrude").click();
  await expectCue(page, "Select section geometry");
  await page.getByLabel("Curve Rule").selectOption("single");
  // Finishing the sketch left the trimetric view, where the slot spans about 540 by 200 pixels round the centre of the window.
  // From its lower right corner, so that the press is not on the dialog, which covers the left of the window.
  await page.mouse.move(...at(310, -135));
  await page.mouse.down();
  await page.mouse.move(...at(-275, 135), { steps: 8 });
  await page.mouse.up();
  await page.waitForTimeout(500);
  await shot("rectangle-into-section");
  check((await dialog.getByText("Select Curve (4)").count()) === 1, "a rectangle round the slot did not give its four curves to the section");
  await field(page, "End Distance", "10");
  await okAndWait(page, "Extrude (2)");

  // Datum CSYS offset from the absolute system, picked by its row in the Part Navigator.
  await button(page, "DCS").click();
  await dialog.getByLabel("Reference", { exact: true }).selectOption("selected");
  await expectCue(page, "Select the datum coordinate system to offset from");
  await navigator.getByText("DCS (0)").click();
  await dialog.getByText("Select CSYS (1)").waitFor();
  await field(page, "Z", "50");
  await okAndWait(page, "DCS (3)");

  // The same, by one of its axes in the graphics window, under the Coordinate System filter.
  const filter = page.getByLabel("Type Filter");
  await filter.selectOption("csys");
  await button(page, "DCS").click();
  await dialog.getByLabel("Reference", { exact: true }).selectOption("selected");
  await expectCue(page, "Select the datum coordinate system to offset from");
  await pick(page, /^axis:[XYZ]$/, 8);
  await dialog.getByText("Select CSYS (1)").waitFor();
  await page.keyboard.press("Escape");
  await filter.selectOption("none");

  // The menu of a feature closes on a click elsewhere in the panel, of either button; a right click
  // on the empty space opens the menu of the navigator in its place.
  for (const buttonName of /** @type {const} */ (["left", "right"])) {
    await navigator.getByText("Extrude (2)", { exact: true }).click({ button: "right" });
    const menu = page.getByRole("menu", { name: "Context menu" });
    await menu.getByRole("menuitem", { name: "Suppress" }).waitFor();
    await navigator.getByText(/^Model( History)?$/).click({ button: buttonName });
    await page.waitForTimeout(200);
    check((await menu.getByRole("menuitem", { name: "Suppress" }).count()) === 0, `a ${buttonName} click elsewhere in the Part Navigator left the menu of a feature open`);
    if (buttonName === "right") {
      check((await menu.getByRole("menuitem", { name: "Expand All" }).count()) === 1, "a right click on the empty space of the Part Navigator did not open its menu");
      await page.keyboard.press("Escape");
    }
    await menu.waitFor({ state: "detached" });
  }

  // Move Face: its preview is drawn as a preview, over the part as it is.
  await button(page, "Fit").click();
  await settled(page);
  await button(page, "Move Face").click();
  // An end face: a side face slides in its own plane along ZC, which leaves nothing to preview.
  await pick(page, /^face:extrude:2:end/, 8);
  await dialog.getByLabel("Specify Vector Type").selectOption("zc");
  await field(page, "Distance", "5");
  await page.waitForTimeout(800);
  await shot("move-face-preview");
  check((await viewport.getAttribute("data-preview")) === "tool", "the preview of Move Face is drawn as a result");
  await page.keyboard.press("Escape");
}
