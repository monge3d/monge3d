// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { check, clickAt, cue, frames, sketchOn, status, viewportBox } from "./helpers.js";

/**
 * Selection in a sketch, as the ergonomics review asked for it: a rectangle that takes what lies
 * inside rightwards and what it crosses leftwards, dimensions and symbols included; the status line
 * counting the selection and naming a symbol under the cursor; a corner's Coincident reached through
 * Select From List and deleted; the right-click menus of Line and Profile; double-clicks on a curve
 * and in a region; Hide and Show All; a right-click that adds to the selection.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function sketchselectionreview(page, shot) {
  const settle = async () => {
    await frames(page);
    await page.waitForTimeout(300);
  };
  const tree = page.getByRole("tree", { name: "Sketch Objects" });
  const selectedLines = async () => {
    await settle();
    return tree.locator('[role="treeitem"][aria-selected="true"]').evaluateAll((all) => all.map((row) => row.getAttribute("aria-label") ?? row.textContent ?? "").filter((name) => /^Line \d+/.test(name)));
  };
  const lineRows = () => tree.getByRole("treeitem", { name: /^Line \d+$/ });
  const dimensions = () => page.getByRole("button", { name: /^Dimension / });
  const coincidences = () => page.getByRole("button", { name: /Coincident constraint$/ });
  const menuItems = async () => (await page.getByRole("menuitem").allInnerTexts()).map((text) => text.replace(/\s+/g, " ").trim());
  const clear = async () => {
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    await settle();
  };

  await sketchOn(page, /^datum:XY/);
  const { cx, cy } = await viewportBox(page);
  /** A place on screen, from the centre of the graphics window, y upwards. */
  const at = (/** @type {number} */ x, /** @type {number} */ y) => /** @type {[number, number]} */ ([cx + x, cy - y]);
  const click = (/** @type {number} */ x, /** @type {number} */ y, /** @type {any} */ options = {}) => clickAt(page, ...at(x, y), options);
  const drag = async (/** @type {[number, number]} */ from, /** @type {[number, number]} */ to, /** @type {string} */ name) => {
    await page.mouse.move(...at(...from));
    await page.mouse.down();
    await page.mouse.move(...at((from[0] + to[0]) / 2, (from[1] + to[1]) / 2), { steps: 4 });
    await page.mouse.move(...at(...to), { steps: 4 });
    await settle();
    await shot(name);
    const outline = (await page.getByLabel("Crossing selection rectangle").count()) > 0 ? "crossing" : (await page.getByLabel("Selection rectangle", { exact: true }).count()) > 0 ? "inside" : "none";
    await page.mouse.up();
    await settle();
    return outline;
  };

  // A rectangle from (-200, -100) to (100, 80) on screen.
  await page.keyboard.press("r");
  await click(-200, -100);
  await click(100, 80);
  await clear();
  check((await lineRows().count()) === 4, `the rectangle should make four lines, the navigator lists ${await lineRows().count()}`);
  const corners = await coincidences().count();

  // Rightwards: only what lies wholly inside, a solid outline; leftwards: what it crosses too, dashed.
  check((await drag([-230, -80], [-20, -130], "box-inside-dragging")) === "inside", "a rectangle dragged rightwards should be drawn as an inside rectangle");
  check((await selectedLines()).length === 0, `a rectangle dragged rightwards across the bottom and left sides should take no line, took ${(await selectedLines()).join(", ")}`);
  await clear();
  check((await drag([-20, -130], [-230, -80], "box-crossing-dragging")) === "crossing", "a rectangle dragged leftwards should be drawn dashed, as a crossing rectangle");
  const crossed = await selectedLines();
  check(crossed.length === 2, `a rectangle dragged leftwards should take the bottom and left sides it crosses, took ${crossed.join(", ")}`);
  await shot("box-crossing-result");
  await clear();

  // A dimension on the bottom side, then a rectangle around everything takes it with the lines; the status line counts them.
  await click(-50, -100);
  await settle();
  await page.getByRole("button", { name: /^Proposed Dimension/ }).click();
  await settle();
  await clear();
  check((await dimensions().count()) === 1, "the proposed dimension of the bottom side should have been made");
  await drag([-280, 160], [200, -200], "box-all-dragging");
  check((await selectedLines()).length === 4, "a rectangle around the sketch should take its four lines");
  check((await page.locator('button[aria-pressed="true"][aria-label^="Dimension "]').count()) === 1, "a rectangle around the sketch should take its dimension too");
  check(/objects selected/.test(await status(page)), `the status line should count the selection, it reads "${await status(page)}"`);
  await shot("box-all-result");
  await page.keyboard.press("Delete");
  await settle();
  check((await lineRows().count()) === 0 && (await dimensions().count()) === 0, "Delete after the rectangle should remove the lines and the dimension");
  await page.keyboard.press("Control+z");
  await settle();
  check((await lineRows().count()) === 4 && (await dimensions().count()) === 1, "Undo should bring back the lines and the dimension");
  await clear();

  // A double-click inside the shaded rectangle takes its four sides.
  await page.mouse.dblclick(...at(-50, -10));
  await settle();
  check((await selectedLines()).length === 4, `a double-click in the shaded region should take the curves around it, took ${(await selectedLines()).join(", ")}`);
  await shot("region-double-click");
  await clear();

  // A double-click on the dimensioned side opens its dimension's value box; on a side with none, it makes one.
  await page.mouse.dblclick(...at(-50, -100));
  await settle();
  check(await page.getByLabel("Dimension value").isVisible(), "a double-click on the dimensioned bottom side should open its value box");
  await clear();
  await page.mouse.dblclick(...at(100, -10));
  await settle();
  check(await page.getByLabel("Dimension value").isVisible(), "a double-click on the right side should make its dimension and open its value box");
  await shot("curve-double-click");
  await page.getByLabel("Dimension value").press("Enter");
  await clear();
  check((await dimensions().count()) === 2, `the right side should keep the dimension its double-click made, ${await dimensions().count()} dimensions shown`);

  // The corner's Coincident: Delete on the point says how to reach it; Select From List reaches it; Delete removes it.
  await click(-200, -100);
  await settle();
  const toolbar = page.getByRole("toolbar", { name: "Shortcut toolbar" });
  check((await toolbar.getByRole("button", { name: "Delete", exact: true }).count()) === 0, "the shortcut toolbar of a curve's end point should not offer Delete");
  await page.keyboard.press("Delete");
  await settle();
  check(/right-click the point, choose Select From List/.test(await status(page)), `Delete on a joined corner should say how to reach its Coincident, the status line reads "${await status(page)}"`);
  await clear();
  await page.mouse.move(...at(-200, -100));
  await settle();
  await click(-200, -100, { button: "right" });
  await settle();
  check((await menuItems()).some((item) => item.startsWith("Select From List")), `the corner's right-click menu should offer Select From List: ${(await menuItems()).join(" | ")}`);
  await shot("corner-menu");
  await page.getByRole("menuitem", { name: /^Select From List/ }).click();
  const list = page.getByRole("dialog", { name: "Pick List" });
  await list.waitFor({ timeout: 3000 });
  const rows = (await list.getByRole("button").allInnerTexts()).map((text) => text.replace(/^\d+\s*/, "").trim());
  check(rows.some((row) => row.startsWith("Coincident")), `the Pick List of the corner should list its Coincident: ${rows.join(" | ")}`);
  await shot("corner-pick-list");
  await list.getByRole("button").filter({ hasText: /Coincident/ }).first().click();
  await settle();
  await page.keyboard.press("Delete");
  await settle();
  check((await coincidences().count()) === corners - 1, `Delete after choosing the Coincident from the list should remove it: ${corners} before, ${await coincidences().count()} after`);
  await page.keyboard.press("Control+z");
  await clear();

  // Hovering a symbol names it in the status line.
  const horizontal = page.getByRole("button", { name: /^Horizontal constraint$/ }).first();
  await horizontal.hover();
  await settle();
  check(/Horizontal/.test(await status(page)), `hovering the Horizontal symbol should name it in the status line, it reads "${await status(page)}"`);
  await shot("hover-symbol");

  // A right-click on a line not selected adds it to the two selected.
  await click(-50, -100);
  await click(100, -10);
  await click(-50, 80, { button: "right" });
  check((await selectedLines()).length === 3, `a right-click on a third line should add it to the selection, ${(await selectedLines()).length} selected`);

  // Hide from the menu, then Show All from the background's.
  await page.getByRole("menuitem", { name: "Hide" }).click();
  await settle();
  check((await dimensions().count()) === 0, "hiding the dimensioned sides should hide their dimensions");
  await shot("hidden");
  await click(250, 200, { button: "right" });
  await page.getByRole("menuitem", { name: "Show All" }).click();
  await settle();
  check((await dimensions().count()) === 2, "Show All should bring the dimensions back");
  await clear();

  // Edit Parameters from a dimension's menu lists every dimension, and a value typed there drives the sketch.
  await dimensions().first().click({ button: "right" });
  await page.getByRole("menuitem", { name: "Edit Parameters" }).click();
  const parameters = page.getByRole("dialog", { name: "Edit Parameters" });
  await parameters.waitFor({ timeout: 3000 });
  check((await parameters.getByRole("slider").count()) === 2, `Edit Parameters should list both dimensions with a slider, ${await parameters.getByRole("slider").count()} listed`);
  const value = parameters.getByRole("textbox").first();
  await value.fill("150");
  await value.press("Enter");
  await settle();
  check((await page.getByRole("button", { name: "Dimension 150" }).count()) === 1, "a value typed in Edit Parameters should drive its dimension");
  await shot("edit-parameters");
  await parameters.getByRole("button", { name: "Close" }).last().click();
  await page.keyboard.press("Control+z");
  await clear();

  // Inside Line, the right-click menu gives OK and Cancel; inside Profile with a chain, Line, Arc and Break Chain.
  await page.keyboard.press("l");
  await click(250, 200, { button: "right" });
  const lineMenu = await menuItems();
  check(lineMenu.some((item) => item.startsWith("OK")) && lineMenu.some((item) => item.startsWith("Cancel")), `the right-click menu inside Line should offer OK and Cancel: ${lineMenu.join(" | ")}`);
  await shot("line-menu");
  await page.keyboard.press("Escape");
  await clear();
  await page.keyboard.press("z");
  await click(150, -150);
  await click(250, -150);
  await settle();
  await click(250, -50, { button: "right" });
  const profileMenu = await menuItems();
  check(["Line", "Arc", "Break Chain"].every((label) => profileMenu.some((item) => item.startsWith(label))), `the right-click menu inside Profile should offer Line, Arc and Break Chain: ${profileMenu.join(" | ")}`);
  await shot("profile-menu");
  await page.getByRole("menuitem", { name: /^Break Chain/ }).click();
  await settle();
  check(/start|first/i.test(await cue(page)) || !/end of the line/.test(await cue(page)), `Break Chain should end the chain, the cue reads "${await cue(page)}"`);
  await clear();
}
