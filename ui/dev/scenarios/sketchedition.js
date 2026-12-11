// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, check, clickAt, expectCue, finishSketch, frames, persistentRelations, settled, sketchOn, status, screenOf, typeDimension } from "./helpers.js";

/**
 * Editing curves already drawn: Quick Trim lights only the portion that goes, stops at the curves of the sketch and
 * not at its axes, and says which dimension it removed; a stroke trims every curve it crosses on release, in one
 * step of undo; a fillet on a dimensioned corner keeps both dimensions, which still drive; Convert To/From Reference
 * is undone in one step; Mirror Curve with a curve selected beforehand asks for the centerline; Ctrl+C and Ctrl+V,
 * then Move Curve; a sketch reopened and finished untouched makes no step of undo. Positions are in millimetres of
 * the sketch, placed on the screen through the view.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function sketchedition(page, shot) {
  await sketchOn(page, /^datum:XY/);
  await persistentRelations(page);
  const on = (/** @type {number} */ x, /** @type {number} */ y) => screenOf(page, [x, y, 0]);
  const click = async (/** @type {number} */ x, /** @type {number} */ y) => {
    const at = await on(x, y);
    await clickAt(page, at.x, at.y);
    await settled(page);
  };
  const hover = async (/** @type {number} */ x, /** @type {number} */ y) => {
    const at = await on(x, y);
    await page.mouse.move(at.x, at.y);
    await frames(page);
    await page.waitForTimeout(150);
  };
  /** What the status line names under the pointer, with the select tool. */
  const under = async (/** @type {number} */ x, /** @type {number} */ y) => {
    await hover(x, y);
    return (await status(page)).split("|")[0]?.trim() ?? "";
  };
  const esc = async () => {
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    await settled(page);
  };
  const dims = () => page.getByRole("button", { name: /^Dimension / }).evaluateAll((all) => all.map((one) => one.getAttribute("aria-label")));
  const dimension = async (/** @type {[number, number]} */ edge, /** @type {[number, number]} */ place, /** @type {string} */ value) => {
    await page.keyboard.press("d");
    await click(...edge);
    await click(...place);
    await typeDimension(page, value);
    await esc();
  };
  const rectangle = async (/** @type {[number, number]} */ a, /** @type {[number, number]} */ b) => {
    await page.keyboard.press("r");
    await click(...a);
    await click(...b);
    await esc();
  };
  const line = async (/** @type {[number, number]} */ a, /** @type {[number, number]} */ b) => {
    await button(page, "Line").click();
    await click(...a);
    await click(...b);
    await esc();
  };

  // A rectangle above the X axis with its top dimensioned, and a vertical line through it from below the axis.
  await rectangle([20, 10], [64, 40]);
  await dimension([30, 40], [30, 50], "44");
  await line([42, -10], [42, 55]);
  check((await under(42, 25)).startsWith("Line"), `the vertical line should be under the pointer: ${await under(42, 25)}`);

  // Selecting the dimensioned edge proposes no second dimension of the same value.
  await click(52, 40);
  await page.waitForTimeout(300);
  check((await page.getByRole("button", { name: /^Proposed Dimension / }).count()) === 0, "a dimensioned edge should not be offered a second dimension");
  await esc();

  // Quick Trim: the portion below the rectangle is lit alone, and runs to the rectangle, not to the X axis.
  await page.keyboard.press("t");
  await hover(42, -5);
  await shot("trim-hover-portion");
  await click(42, -5);
  await esc();
  check(!(await under(42, 5)).startsWith("Line"), `the line should be trimmed back to the rectangle, not to the X axis: ${await under(42, 5)}`);
  check((await under(42, 20)).startsWith("Line"), `the line should remain inside the rectangle: ${await under(42, 20)}`);

  // Trimming the dimensioned top edge says which dimension went.
  await page.keyboard.press("t");
  await click(30, 40);
  const said = await status(page);
  check(/Quick Trim removed what no longer applies: Dimension 44/.test(said), `the status line should name the dimension the trim removed: ${said}`);
  await shot("trim-dimension-removed");
  await esc();

  // A stroke across four portions trims them all when released, in one step of undo.
  // Right of the rectangle: the dialogs open over the upper left of the graphics window, and x = 110 lies at its right edge.
  await line([62, 55], [102, 55]);
  await line([72, 42], [72, 68]);
  await line([92, 42], [92, 68]);
  await page.keyboard.press("t");
  const path = [await on(66, 60), await on(66, 50), await on(98, 50), await on(98, 60)];
  await page.mouse.move(path[0].x, path[0].y);
  await page.mouse.down();
  for (const at of path.slice(1)) await page.mouse.move(at.x, at.y, { steps: 3 });
  await frames(page);
  await shot("stroke-trace");
  await page.mouse.up();
  await settled(page);
  await shot("stroke-done");
  await esc();
  const after = { overhang: await under(65, 55), lower: await under(72, 45), kept: await under(82, 55), right: await under(99, 55), upper: await under(92, 63) };
  check(!after.overhang.startsWith("Line") && !after.lower.startsWith("Line") && !after.right.startsWith("Line"), `every portion the stroke crossed should be trimmed: ${JSON.stringify(after)}`);
  check(after.kept.startsWith("Line") && after.upper.startsWith("Line"), `what the stroke did not cross should stay: ${JSON.stringify(after)}`);
  await page.keyboard.press("Control+z");
  await settled(page);
  check((await under(65, 55)).startsWith("Line") && (await under(72, 45)).startsWith("Line"), "one Ctrl+Z should give back everything the stroke trimmed");
  await page.keyboard.press("Control+y");
  await settled(page);

  // A fillet on a corner whose two edges are dimensioned keeps both dimensions, and the width still drives.
  await rectangle([-90, -60], [-50, -30]);
  await dimension([-70, -60], [-70, -70], "40");
  await dimension([-90, -45], [-100, -45], "30");
  await page.keyboard.press("f");
  await click(-90, -60);
  await hover(-86, -56);
  await click(-86, -56);
  await esc();
  const kept = await dims();
  check(kept.includes("Dimension 40") && kept.includes("Dimension 30"), `the fillet should keep both dimensions: ${kept.join(", ")}`);
  await shot("fillet-keeps-dimensions");
  await page.getByRole("button", { name: "Dimension 40", exact: true }).dblclick();
  await typeDimension(page, "50");
  await settled(page);
  check((await dims()).includes("Dimension 50"), `the width should change to 50: ${(await dims()).join(", ")}`);
  check(!/conflicting/.test(await status(page)), `the sketch should solve: ${await status(page)}`);
  await shot("fillet-width-changed");
  await esc();

  // Convert To/From Reference, then one Ctrl+Z: the line is a plain line again.
  await click(42, 25);
  await page.getByRole("button", { name: "Convert To/From Reference", exact: true }).first().click();
  await esc();
  check((await under(42, 25)).startsWith("Reference Line"), `the line should be a reference line: ${await under(42, 25)}`);
  await page.keyboard.press("Control+z");
  await settled(page);
  check(/^Line \d+/.test(await under(42, 25)), `one Ctrl+Z should undo the conversion: ${await under(42, 25)}`);

  // Mirror Curve with the circle selected beforehand asks for the centerline at once.
  await page.keyboard.press("o");
  await click(80, -40);
  await click(85, -40);
  await esc();
  await click(85, -40);
  await button(page, "Mirror Curve").click();
  await expectCue(page, "Select the Centerline");
  await click(42, 25);
  const mirror = page.getByRole("dialog", { name: "Mirror Curve" });
  await mirror.getByText("Select Centerline (1)").waitFor();
  await shot("mirror-centerline");
  await mirror.getByRole("button", { name: "OK", exact: true }).click();
  await esc();
  check((await under(9, -40)).startsWith("Circle"), `the mirrored circle should be drawn about the line: ${await under(9, -40)}`);

  // Ctrl+C, Ctrl+V: the copy follows the cursor and a click places it; Ctrl+Z takes it away.
  await click(85, -40);
  await page.keyboard.press("Control+c");
  check(/1 object copied/.test(await status(page)), `the copy should be said: ${await status(page)}`);
  await page.keyboard.press("Control+v");
  await hover(80, -70);
  await shot("paste-follows");
  await click(80, -70);
  await esc();
  check((await under(85, -70)).startsWith("Circle"), `the pasted circle should be where the click was: ${await under(85, -70)}`);
  await page.keyboard.press("Control+z");
  await settled(page);
  check(!(await under(85, -70)).startsWith("Circle"), "Ctrl+Z should take the pasted circle away");

  // Move Curve: from the centre of the circle to a point below.
  await click(85, -40);
  await button(page, "Move Curve").click();
  await expectCue(page, "Specify From Point");
  await click(80, -40);
  await hover(60, -60);
  await shot("move-preview");
  await click(60, -60);
  check(/^Move Curve removed what no longer applies: Symmetric/.test(await status(page)), `the move should name the mirror relation it removed: ${await status(page)}`);
  await esc();
  check((await under(65, -60)).startsWith("Circle") && !(await under(85, -40)).startsWith("Circle"), "the circle should have moved");

  // Reopened and finished untouched, the sketch makes no step of undo: one Ctrl+Z takes the sketch itself away.
  await finishSketch(page);
  const sketches = page.getByText(/^Sketch \(\d+\)$/);
  await sketches.first().dblclick();
  await button(page, "Finish Sketch").waitFor();
  await settled(page);
  await finishSketch(page);
  await page.keyboard.press("Control+z");
  await settled(page);
  check((await sketches.count()) === 0, `one Ctrl+Z after an untouched reopen should undo the sketch, ${await sketches.count()} left`);
}
