// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, check, clickAt, frames, hoverUntil, more, settled, tab, typePoint, viewportBox } from "./helpers.js";

/**
 * A command started from inside a dialog, left without finishing it, gives that dialog back as it
 * was left. A Point dialog cancelled inside a Plane dialog, each in place of the one before, leaves
 * the Plane dialog as it was. Sketch
 * Section from Extrude, left by Cancel, Escape, the close box, the radial and the right-click menus
 * of the Create Sketch dialog, and Exit Sketch: Extrude keeps its distance and a section picked
 * before, and nothing is added to the part. A finished sketch becomes the section; Extrude's own
 * Cancel, another command or Measure then take it away, leaving Undo nothing to bring back. Then a
 * sketch made this way is extruded, the Extrude edited onto a second one, which goes before it in
 * the history, and Hole's Sketch Section gives its points and is taken away by its Cancel.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function nestedcancel(page, shot) {
  const navigator = page.getByLabel("Part Navigator");
  const extrude = page.getByRole("dialog", { name: "Extrude" });
  const createSketch = page.getByRole("dialog", { name: "Create Sketch" });
  const distance = extrude.getByLabel("End Distance");
  const sketches = navigator.getByText(/^Sketch \(\d+\)$/);
  await navigator.getByText("The part is empty").waitFor();
  await settled(page);
  const box = await viewportBox(page);
  const empty = { x: box.cx - 300, y: box.cy + 200 };

  const undoBefore = await button(page, "Undo").isDisabled();
  const expectExtrudeIntact = async (/** @type {string} */ after, sections = 0) => {
    await extrude.waitFor({ timeout: 5000 }).catch(() => {
      throw new Error(`Extrude should still be open after ${after}`);
    });
    check((await distance.inputValue()) === "42", `Extrude should keep its distance of 42 after ${after}: ${await distance.inputValue()}`);
    await extrude.getByText(`Select Curve (${sections})`).waitFor({ timeout: 3000 }).catch(() => {
      throw new Error(`Extrude should keep ${sections} section curves after ${after}`);
    });
    check((await sketches.count()) === sections, `no sketch should be added to the part after ${after}`);
  };
  const sketchSection = async (/** @type {import("playwright").Locator} */ dialog = extrude) => {
    await dialog.getByRole("button", { name: "Sketch Section" }).click();
    await createSketch.waitFor();
  };
  // Once there is a solid it covers the datum plane: its top face then.
  const onXY = async (/** @type {RegExp} */ which = /^datum:XY/) => {
    const plane = await hoverUntil(page, which);
    await clickAt(page, plane.x, plane.y);
    await page.getByText("Select Planar Face or Plane (1)").waitFor();
    await createSketch.getByRole("button", { name: "OK", exact: true }).click();
    await button(page, "Finish Sketch").waitFor();
    await settled(page);
  };
  const rectangle = async (dx = 0) => {
    await button(page, "Rectangle").click();
    await clickAt(page, box.cx - 80 + dx, box.cy - 50);
    await clickAt(page, box.cx + 80 + dx, box.cy + 50);
    await page.keyboard.press("Escape");
    await frames(page);
  };
  const sketchedSection = async (sections = 1, which = /^datum:XY/) => {
    await sketchSection();
    await onXY(which);
    await rectangle();
    await button(page, "Finish Sketch").click();
    await button(page, "Sketch").waitFor();
    await settled(page);
    await extrude.getByText(`Select Curve (${sections})`).waitFor();
  };
  const startExtrude = async () => {
    await button(page, "Extrude").click();
    await extrude.waitFor();
    await distance.fill("42");
    await frames(page);
  };
  const leftEmpty = async (/** @type {string} */ after) => {
    await navigator.getByText("The part is empty").waitFor({ timeout: 5000 }).catch(() => {
      throw new Error(`the sketch made from Extrude should be removed by ${after}`);
    });
    check((await button(page, "Undo").isDisabled()) === undoBefore, `${after} should leave Undo nothing of the sketch to bring back`);
  };

  await startExtrude();

  // Cancel in the Create Sketch dialog.
  await sketchSection();
  await createSketch.getByRole("button", { name: "Cancel", exact: true }).click();
  await createSketch.waitFor({ state: "hidden" });
  await expectExtrudeIntact("Cancel in Create Sketch");

  // Escape, with a plane already picked.
  await sketchSection();
  const plane = await hoverUntil(page, /^datum:XY/);
  await clickAt(page, plane.x, plane.y);
  await page.getByText("Select Planar Face or Plane (1)").waitFor();
  await page.mouse.move(5, 5);
  await page.keyboard.press("Escape");
  await createSketch.waitFor({ state: "hidden" });
  await expectExtrudeIntact("Escape in Create Sketch");
  await shot("extrude-after-create-sketch-cancelled");

  // The close box.
  await sketchSection();
  await createSketch.getByRole("button", { name: "Close", exact: true }).click();
  await createSketch.waitFor({ state: "hidden" });
  await expectExtrudeIntact("the close box of Create Sketch");

  // The radial menu: the right button held in empty space, released down on Cancel.
  await sketchSection();
  await page.mouse.move(empty.x, empty.y);
  await page.mouse.down({ button: "right" });
  await page.getByRole("menu", { name: /^Radial menu: Create Sketch/ }).getByRole("menuitem").first().waitFor();
  await page.mouse.move(empty.x, empty.y + 70, { steps: 4 });
  await frames(page);
  await page.mouse.up({ button: "right" });
  await createSketch.waitFor({ state: "hidden" });
  await expectExtrudeIntact("Cancel of the radial menu in Create Sketch");

  // The right-click menu.
  await sketchSection();
  await clickAt(page, empty.x, empty.y, { button: "right" });
  await page.getByRole("menu", { name: "Context menu" }).getByRole("menuitem", { name: /^Cancel/ }).click();
  await createSketch.waitFor({ state: "hidden" });
  await expectExtrudeIntact("Cancel of the right-click menu in Create Sketch");

  // Exit Sketch, discarding a rectangle.
  await sketchSection();
  await onXY();
  await rectangle();
  await button(page, "Exit Sketch").click();
  await page.getByRole("alertdialog", { name: "Exit Sketch" }).getByRole("button", { name: "Discard the Changes" }).click();
  await button(page, "Sketch").waitFor();
  await settled(page);
  await expectExtrudeIntact("Exit Sketch");
  await shot("extrude-after-sketch-discarded");

  // Exit Sketch at once, nothing drawn: no question asked.
  await sketchSection();
  await onXY();
  await button(page, "Exit Sketch").click();
  await button(page, "Sketch").waitFor();
  await settled(page);
  await expectExtrudeIntact("Exit Sketch with nothing drawn");

  // A finished sketch is the section, the distance kept; a nested sketch cancelled then keeps that section.
  await sketchedSection();
  await expectExtrudeIntact("a finished sketch", 1);
  await page.waitForFunction(() => ["tool", "solid"].includes(document.querySelector('[data-testid="viewport"]')?.getAttribute("data-preview") ?? ""), undefined, { timeout: 10000 }).catch(() => {});
  await settled(page);
  await shot("extrude-with-sketched-section");
  await sketchSection();
  await page.keyboard.press("Escape");
  await createSketch.waitFor({ state: "hidden" });
  await expectExtrudeIntact("Escape in Create Sketch with a section picked", 1);

  // Extrude's own Cancel takes the sketch away.
  await extrude.getByRole("button", { name: "Cancel", exact: true }).click();
  await extrude.waitFor({ state: "hidden" });
  await leftEmpty("Cancel of Extrude");
  await settled(page);
  await shot("extrude-cancelled-sketch-removed");

  // So does another command started over it.
  await startExtrude();
  await sketchedSection();
  await button(page, "Datum Plane").click();
  const datumPlane = page.getByRole("dialog", { name: "Datum Plane" });
  await datumPlane.waitFor();
  await leftEmpty("starting Datum Plane");
  await page.keyboard.press("Escape");
  await datumPlane.waitFor({ state: "hidden" });

  // Again, then OK: the sketch and the extrusion are kept.
  await startExtrude();
  await sketchedSection();
  check((await distance.inputValue()) === "42", `Extrude should keep its distance of 42: ${await distance.inputValue()}`);
  await page.waitForTimeout(350);
  await extrude.getByRole("button", { name: "OK", exact: true }).click();
  const extruded = navigator.getByText(/^Extrude \(\d+\)$/);
  await extruded.waitFor();
  // The sketch made from Extrude is internal to it: folded under its row.
  await navigator.getByRole("button", { name: /^Expand Extrude \(\d+\)$/ }).waitFor();
  check((await sketches.count()) === 0, "the internal sketch of the Extrude should not be a row of its own");
  await settled(page);
  const boundsOf = async () => ((await page.locator('[data-testid="viewport"]').getAttribute("data-bounds")) ?? "").split(",").map(Number);
  const first = await boundsOf();
  if (first.length === 6) check(Math.abs(first[5] - first[2] - 42) < 0.01, `the solid should be 42 high: ${first.join(",")}`);
  await shot("sketched-section-extruded");

  // And Measure, once there is a solid to measure.
  await startExtrude();
  await sketchedSection(1, /^face:extrude:\d+:end/);
  check((await sketches.count()) === 1, "the sketch made from Extrude should be in the part while Extrude is open");
  await tab(page, "Analysis");
  await button(page, "Measure").click();
  await page.getByRole("dialog", { name: "Measure" }).waitFor();
  await extrude.waitFor({ state: "hidden" });
  await sketches.first().waitFor({ state: "detached", timeout: 5000 }).catch(() => {});
  await settled(page);
  check((await sketches.count()) === 0, "starting Measure should take away the sketch made from Extrude");
  await page.keyboard.press("Escape");
  await tab(page, "Home");

  // A Point dialog cancelled inside the Plane dialog of Mirror Geometry: the Plane dialog as it was.
  await more(page, "Mirror Geometry");
  const mirror = page.getByRole("dialog", { name: "Mirror Geometry" });
  await mirror.getByRole("button", { name: "Plane Dialog", exact: true }).click();
  const planeDialog = page.getByRole("dialog", { name: "Plane", exact: true });
  const pointDialog = page.getByRole("dialog", { name: "Point", exact: true });
  await planeDialog.getByLabel("Specify Plane Type", { exact: true }).selectOption("pointAndDirection");
  await typePoint(page, "Specify Point", [10, null, null], planeDialog);
  await planeDialog.getByText("Specify Point (1)").waitFor();
  await planeDialog.getByRole("button", { name: "Specify Point: Point Dialog" }).click();
  await pointDialog.waitFor();
  check((await planeDialog.count()) === 0 && (await mirror.count()) === 0, "the Point dialog should stand in place of the Plane dialog");
  check((await pointDialog.getByLabel("Specify Point XC", { exact: true }).inputValue()) === "10", "the Point dialog should reopen on the point typed");
  await pointDialog.getByLabel("Specify Point Type", { exact: true }).selectOption("between");
  await shot("point-in-plane");
  await pointDialog.getByRole("button", { name: "Cancel", exact: true }).click();
  await pointDialog.waitFor({ state: "hidden" });
  await planeDialog.waitFor();
  check((await planeDialog.getByLabel("Specify Point Type", { exact: true }).inputValue()) === "coordinates", "the Plane dialog should keep its point given by coordinates once the Point dialog is cancelled");
  check((await planeDialog.getByLabel("Specify Plane Type", { exact: true }).inputValue()) === "pointAndDirection", "the Plane dialog should keep its type once the Point dialog is cancelled");
  await planeDialog.getByRole("button", { name: "Cancel", exact: true }).click();
  await mirror.waitFor();
  check((await mirror.getByLabel("Specify Plane Type", { exact: true }).inputValue()) === "inferred", "Cancel of the Plane dialog should leave Mirror Geometry as it was");
  await page.keyboard.press("Escape");
  await mirror.waitFor({ state: "hidden" });

  // Edit with rollback: a second sketch made from the dialog goes before the Extrude, which then uses it.
  await extruded.dblclick();
  await extrude.waitFor();
  await extrude.getByText("Select Curve (1)").waitFor();
  await sketchSection();
  await onXY();
  await rectangle(260);
  await button(page, "Finish Sketch").click();
  await button(page, "Sketch").waitFor();
  // A section is of one sketch: the new one takes the place of the first.
  await extrude.getByText("Select Curve (1)").waitFor();
  await page.waitForTimeout(350);
  await extrude.getByRole("button", { name: "OK", exact: true }).click();
  await extrude.waitFor({ state: "hidden" });
  await settled(page);
  check((await page.getByRole("alertdialog").count()) === 0, `the edited Extrude should be updated: ${await page.getByRole("alertdialog").allInnerTexts()}`);
  check((await navigator.locator('[data-state="failed"]').count()) === 0, "a feature failed after the edit");
  const rows = (await navigator.getByText(/^(Sketch|Extrude) \(\d+\)$/).allInnerTexts()).map((text) => text.split(" ")[0]);
  // The first sketch, no longer used, is a row of its own; the second is folded under the Extrude.
  check(rows.join(",") === "Sketch,Extrude", `the second sketch should be internal to the Extrude: ${rows.join(",")}`);
  await navigator.getByRole("button", { name: /^Expand Extrude \(\d+\)$/ }).click();
  const shown = (await navigator.getByText(/^(Sketch|Extrude) \(\d+\)$/).allInnerTexts()).map((text) => text.split(" ")[0]);
  check(shown.join(",") === "Sketch,Extrude,Sketch", `the Extrude should fold its sketch under it: ${shown.join(",")}`);
  const second = await boundsOf();
  if (first.length === 6 && second.length === 6) check(second[0] > first[0] + 1 && Math.abs(second[5] - second[2] - 42) < 0.01, `the Extrude should stand on the second sketch, 42 high: ${first.join(",")} then ${second.join(",")}`);
  await shot("extrude-edited-with-sketched-section");

  // Hole: Sketch Section cancelled, then a point sketched, which its Cancel takes away.
  const before = await sketches.count();
  const hole = page.getByRole("dialog", { name: "Hole" });
  await button(page, "Hole").click();
  await hole.waitFor();
  await sketchSection(hole);
  await page.keyboard.press("Escape");
  await createSketch.waitFor({ state: "hidden" });
  await hole.waitFor();
  await sketchSection(hole);
  await onXY(/^face:extrude:\d+:end/);
  await button(page, "Point").click();
  await clickAt(page, box.cx, box.cy);
  await page.keyboard.press("Escape");
  await button(page, "Finish Sketch").click();
  await button(page, "Sketch").waitFor();
  await hole.getByText("Specify Point (1)").waitFor();
  check((await sketches.count()) === before + 1, "the sketch of the Hole should be in the part while the Hole is open");
  await shot("hole-with-sketched-points");
  await hole.getByRole("button", { name: "Cancel", exact: true }).click();
  await hole.waitFor({ state: "hidden" });
  await sketches.nth(before).waitFor({ state: "detached", timeout: 5000 }).catch(() => {});
  await settled(page);
  check((await sketches.count()) === before, "Cancel of Hole should take its sketch away");
  await shot("hole-cancelled-sketch-removed");
}
