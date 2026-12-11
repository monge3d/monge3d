// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, check, clickAt, expectCue, expectStatus, finishSketch, frames, persistentRelations, settled, sketchOn, status, viewportBox } from "./helpers.js";

/**
 * The sketch environment as a user drives it: a Profile chain of lines and an arc with
 * inferred constraints, snap points, constraints applied from a selection and from the Geometric
 * Constraints dialog, on-screen input, dragging, deleting, undo and redo, reference curves, the
 * display of constraints and their list.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function sketching(page, shot) {
  const navigator = page.getByLabel("Part Navigator");
  const needs = async () => {
    await frames(page);
    await page.waitForTimeout(250);
    const found = /Sketch needs (\d+) constraint/.exec(await status(page));
    if (!found) throw new Error(`the status line does not count constraints: ${await status(page)}`);
    return Number(found[1]);
  };
  const glyphs = () => page.getByRole("button", { name: / constraint$/ }).count();

  await sketchOn(page, /^datum:XY/);
  await persistentRelations(page);
  const { cx, cy } = await viewportBox(page);
  /** A position given in pixels from the origin of the sketch, y upwards. */
  const at = (/** @type {number} */ x, /** @type {number} */ y) => /** @type {[number, number]} */ ([cx + x, cy - y]);
  const click = (/** @type {number} */ x, /** @type {number} */ y) => clickAt(page, ...at(x, y));
  const move = async (/** @type {number} */ x, /** @type {number} */ y) => {
    await page.mouse.move(...at(x, y));
    await frames(page);
  };

  // Profile, started by its shortcut: two lines, a tangent arc, a tangent line, and back to the start.
  await page.keyboard.press("z");
  await expectCue(page, "Select the first point of the profile");
  await click(60, 40);
  await move(258, 43);
  await page.getByRole("status", { name: "Inferred: horizontal" }).waitFor();
  await page.getByRole("textbox", { name: "Length" }).waitFor();
  await shot("profile-horizontal-inferred");
  await click(258, 43);
  await move(262, 138);
  await page.getByRole("status", { name: "Inferred: vertical" }).waitFor();
  await click(262, 138);
  // Pressing on the last point and dragging away switches Profile to an arc.
  await page.mouse.move(...at(260, 140));
  await page.mouse.down();
  await page.mouse.move(...at(260, 180), { steps: 4 });
  await page.mouse.up();
  await expectCue(page, "Move out of the symbol to choose how the arc leaves");
  await move(200, 225);
  await shot("profile-tangent-arc");
  await click(160, 240);
  await expectCue(page, "Select the end of the line");
  await move(62, 241);
  await page.getByRole("status", { name: "Inferred: tangent" }).waitFor();
  // As long as the vertical side, to a few pixels: it takes that length, and the relation is stored.
  await page.getByRole("status", { name: "Inferred: equal length" }).waitFor();
  await shot("profile-line-tangent-to-the-arc");
  await click(62, 241);
  await move(62, 44);
  await page.getByRole("status", { name: "Snap: End Point" }).waitFor();
  await click(62, 44);
  // The chain closed on its start: Profile waits for a new chain.
  await expectCue(page, "Select the first point of the profile");
  await page.keyboard.press("Escape");
  await expectCue(page, "Select objects and use MB3");
  const closed = await needs();
  check(closed === 5, `a closed profile of four lines and a tangent arc, two of them of equal length, should need 5 constraints, it needs ${closed}`);
  await shot("profile-closed");

  // Selection first: the shortcut toolbar offers what the selection can receive, greyed when it is already there.
  await click(160, 40);
  const toolbar = page.getByRole("toolbar", { name: "Shortcut toolbar" });
  await toolbar.waitFor();
  check(await toolbar.getByRole("button", { name: "Horizontal" }).isDisabled(), "Horizontal should be greyed on a line that is already horizontal");
  check((await toolbar.getByRole("button", { name: "Tangent" }).count()) === 0, "Tangent is offered for a single line");
  await shot("shortcut-toolbar-one-line");
  await page.keyboard.press("Escape");
  await click(260, 90);
  await click(60, 140);
  await toolbar.getByRole("button", { name: "Equal Length" }).waitFor();
  await shot("shortcut-toolbar-two-lines");
  await toolbar.getByRole("button", { name: "Equal Length" }).click();
  check((await needs()) === closed - 1, "Equal Length did not remove a degree of freedom");
  check(await toolbar.getByRole("button", { name: "Equal Length" }).isDisabled(), "Equal Length should be greyed once applied");
  await page.keyboard.press("Escape");
  // Undone: with the right side held equal to the tangent line since it was drawn (decision 161), it pulls the profile off the positions clicked below.
  await page.keyboard.press("Control+z");
  check((await needs()) === closed, "Undo did not take Equal Length away");

  // The Geometric Constraints dialog: the type, the object to constrain, then the object to constrain to.
  await page.keyboard.press("c");
  const dialog = page.getByRole("dialog", { name: "Geometric Constraints" });
  await dialog.getByRole("button", { name: "Point on Curve" }).click();
  await expectCue(page, "Select the object to constrain");
  await dialog.getByText("Select Object to Constrain (0)").waitFor();
  await click(60, 40);
  await dialog.getByText("Select Object to Constrain (1)").waitFor();
  await expectCue(page, "Select the object to constrain to");
  await shot("geometric-constraints-dialog");
  await click(0, 35);
  check((await needs()) === closed - 1, "Point on Curve to the Y axis did not remove a degree of freedom");
  await dialog.getByRole("button", { name: "Point on Curve" }).click();
  // The corner went down 30 to the Y axis: the top side grew by 60, and the right side, equal to it, by as much on both of its ends.
  await click(0, 10);
  await click(35, 0);
  check((await needs()) === closed - 2, "Point on Curve to the X axis did not remove a degree of freedom");
  await dialog.getByText("Close", { exact: true }).click();
  await button(page, "Fit").click();
  await settled(page);
  await shot("anchored-to-the-sketch-axes");

  // On-screen input: a line from typed length and angle, which become dimensions.
  await page.keyboard.press("l");
  await expectCue(page, "Select the first point of the line");
  await page.mouse.move(cx + 300, cy + 200);
  await frames(page);
  await page.keyboard.type("120");
  await page.keyboard.press("Tab");
  await page.keyboard.type("-30");
  await page.keyboard.press("Enter");
  await expectCue(page, "Select the second point of the line");
  await page.mouse.move(cx + 340, cy + 180);
  await frames(page);
  await page.keyboard.type("50");
  await page.keyboard.press("Tab");
  await page.keyboard.type("30");
  await frames(page);
  await shot("on-screen-input-length-and-angle");
  await page.keyboard.press("Enter");
  await page.getByRole("button", { name: "Dimension 50" }).waitFor();
  await page.getByRole("button", { name: "Dimension 30" }).waitFor();
  // Alt held: nothing is inferred, even for a line drawn flat.
  const before = await needs();
  await page.keyboard.down("Alt");
  await clickAt(page, cx + 300, cy + 260);
  await clickAt(page, cx + 420, cy + 261);
  await page.keyboard.up("Alt");
  check((await needs()) === before + 4, "a line drawn with Alt held should be free of any constraint");
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await shot("typed-line-and-free-line");

  // Undo and redo inside the sketch.
  await page.keyboard.press("Control+z");
  check((await needs()) === before, "Undo did not take the free line away");
  await page.keyboard.press("Control+y");
  check((await needs()) === before + 4, "Redo did not bring the free line back");

  // Dragging a line moves it with what follows it; Delete removes the selection; Ctrl+A selects everything.
  await page.mouse.move(cx + 360, cy + 260);
  await page.mouse.down();
  await page.mouse.move(cx + 380, cy + 300, { steps: 6 });
  await page.mouse.up();
  await frames(page);
  check((await needs()) === before + 4, "dragging a line changed the constraints");
  await shot("after-dragging-a-line");
  await page.keyboard.press("Delete");
  check((await needs()) === before, "Delete did not remove the dragged line");
  await page.keyboard.press("Control+a");
  await page.keyboard.press("Delete");
  await expectStatus(page, "Sketch is empty");
  await page.keyboard.press("Control+z");
  check((await needs()) === before, "Undo did not bring the sketch back");

  // Reference curves, the display of constraints, and their list.
  await page.keyboard.press("Escape");
  const shown = await glyphs();
  await button(page, "Display Persistent Relations").click();
  await frames(page);
  check((await glyphs()) < shown, "turning Display Persistent Relations off should hide the horizontal and vertical symbols");
  await shot("constraints-display-reduced");
  await button(page, "Display Persistent Relations").click();
  await button(page, "Show/Remove Constraints").click();
  const list = page.getByRole("list", { name: "Constraints" });
  await list.getByRole("button", { name: /^Equal Length/ }).last().click();
  await shot("show-remove-constraints");
  await page.getByRole("button", { name: "Remove Highlighted" }).click();
  check((await needs()) === before + 1, "removing Equal Length from the list did not free a degree of freedom");
  await page.getByRole("dialog", { name: "Show/Remove Constraints" }).getByRole("button", { name: "Close", exact: true }).last().click();

  // The context menu of a curve, and Convert To/From Reference.
  await page.keyboard.press("Escape");
  await button(page, "Fit").click();
  await settled(page);
  const typed = page.getByRole("button", { name: "Dimension 50" });
  const label = await typed.boundingBox();
  if (!label) throw new Error("the dimension of the typed line is not shown");
  await page.mouse.click(label.x + label.width / 2, label.y + label.height / 2, { button: "right" });
  const menu = page.getByRole("menu", { name: "Context menu" });
  await menu.getByRole("menuitem", { name: "Convert to Reference" }).click();
  await page.getByRole("button", { name: "Reference Dimension 50" }).waitFor();
  check((await needs()) === before + 2, "a reference dimension should no longer drive the sketch");
  await shot("reference-dimension");

  await finishSketch(page);
  await navigator.getByText("Sketch (1)", { exact: true }).waitFor();
  await shot("finished");
  // The sketch comes back as it was left.
  await navigator.getByText("Sketch (1)", { exact: true }).dblclick();
  await button(page, "Finish Sketch").waitFor();
  await settled(page);
  await page.getByRole("button", { name: "Reference Dimension 50" }).waitFor();
  check((await needs()) === before + 2, "the sketch did not come back as it was left");
  await shot("reopened");
}
