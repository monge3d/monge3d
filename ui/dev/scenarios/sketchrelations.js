// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, check, clickAt, finishSketch, frames, settled, sketchOn, typeDimension, viewportBox } from "./helpers.js";

/**
 * Found and persistent relations, as sketch has them. A line drawn horizontal stores nothing
 * while Create Persistent Relations is off: selected, it shows a found Horizontal relation, which a
 * drag of its end honours. Clicking the symbol relaxes it and the same drag tilts the line.
 * Convert to Persistent Relation stores one; with Create Persistent Relations on, drawing stores it.
 * Constraint keys apply to the selection or start Geometric Constraints; Command Finder shows them.
 * A Make command stores its relation whatever the setting, even on a line already found so, and the
 * relation survives a dimension, Finish Sketch and the sketch opened again.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function sketchrelations(page, shot) {
  await sketchOn(page, /^datum:XY/);
  const { cx, cy } = await viewportBox(page);
  const at = (/** @type {number} */ x, /** @type {number} */ y) => /** @type {[number, number]} */ ([cx + x, cy - y]);
  const click = (/** @type {number} */ x, /** @type {number} */ y) => clickAt(page, ...at(x, y));
  const settle = async () => {
    await frames(page);
    await page.waitForTimeout(300);
  };
  const drag = async (/** @type {[number, number]} */ from, /** @type {[number, number]} */ to) => {
    await page.mouse.move(...at(...from));
    await page.mouse.down();
    await page.mouse.move(...at(...to), { steps: 8 });
    await page.mouse.up();
    await settle();
  };
  const line = async (/** @type {[number, number]} */ from, /** @type {[number, number]} */ to) => {
    await page.keyboard.press("l");
    await click(...from);
    await click(...to);
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    await settle();
  };
  const background = () => click(260, 160);
  const found = page.getByRole("button", { name: "Found Horizontal relation" });
  const relaxed = page.getByRole("button", { name: "Relaxed Horizontal relation" });
  const persistent = page.getByRole("button", { name: "Horizontal constraint" });

  const setting = button(page, "Create Persistent Relations");
  check((await setting.getAttribute("aria-pressed")) === "false", "Create Persistent Relations should be off by default");

  // Drawn horizontal, the line stores no relation: it is found when the line is selected.
  await line([-160, -60], [-20, -60]);
  check((await persistent.count()) === 0, "a line drawn with the setting off should store no Horizontal relation");
  check((await found.count()) === 0, "found relations should show only for the objects selected");
  await click(-90, -60);
  await settle();
  check((await found.count()) === 1, "the selected line should show its found Horizontal relation");
  await shot("found-horizontal");

  // A drag of its end honours the found relation: the line stays horizontal, the solver moving its
  // other end along with it rather than tilting it.
  await drag([-20, -60], [20, -40]);
  await background();
  await click(-60, -40);
  await settle();
  check((await found.count()) === 1, "dragging the end should have kept the line horizontal, moved to the height of the pointer");
  await shot("drag-honours-found");

  // Relaxed by a click on its symbol, the relation no longer holds the drag.
  await found.click();
  await settle();
  check((await relaxed.count()) === 1, "a click on the found symbol should relax it, drawn magenta");
  await shot("relaxed");
  await drag([20, -40], [40, 80]);
  await background();
  await click(-60, 20);
  await settle();
  check((await page.getByRole("toolbar", { name: "Shortcut toolbar" }).count()) === 1, "the tilted line should be where the relaxed drag put it");
  check((await found.count()) + (await relaxed.count()) === 0, "with its relation relaxed, the drag should have tilted the line");
  await shot("drag-breaks-relaxed");
  await background();

  // Convert to Persistent Relation, from the found symbol's menu, stores it.
  await line([-160, 80], [-20, 80]);
  await click(-90, 80);
  await settle();
  await found.click({ button: "right" });
  await page.getByRole("menuitem", { name: "Convert to Persistent Relation" }).click();
  await settle();
  check((await persistent.count()) === 1, "Convert to Persistent Relation should store the Horizontal relation");
  check((await found.count()) === 0, "a relation made persistent is no longer a found one");
  await shot("converted");
  await background();

  // The Sketch Navigator lists the found relations beside the persistent ones.
  await line([40, -120], [180, -120]);
  const navigator = page.getByRole("region", { name: "Sketch Navigator" });
  await navigator.getByLabel("Top Level Node Objects").selectOption("constraints");
  await settle();
  check((await navigator.locator("[data-found]").count()) > 0, "the Sketch Navigator should list the found relations");
  await shot("navigator");
  await navigator.getByLabel("Top Level Node Objects").selectOption("objects");

  // With Create Persistent Relations on, drawing stores the relation.
  await setting.click();
  await line([40, 120], [180, 120]);
  check((await persistent.count()) === 2, "with Create Persistent Relations on, a line drawn horizontal should store its relation");
  await shot("drawn-persistent");

  await setting.click();
  check((await setting.getAttribute("aria-pressed")) === "false", "Create Persistent Relations should be off again");

  // Constraint keys, with the setting off: K makes the two lines selected parallel, V the one selected vertical; with
  // nothing selected, H opens Geometric Constraints on Horizontal, waiting for picks.
  const parallel = page.getByRole("button", { name: "Parallel constraint" });
  const vertical = page.getByRole("button", { name: "Vertical constraint" });
  await line([240, -100], [290, -30]);
  await line([320, -110], [400, -80]);
  await line([240, 40], [300, 90]);
  check((await parallel.count()) + (await vertical.count()) === 0, "the slanted lines should be drawn with no Parallel or Vertical relation");
  await background();
  await click(265, -65);
  await click(360, -95);
  await settle();
  await page.keyboard.press("k");
  await settle();
  check((await parallel.count()) > 0, "K should make the two selected lines parallel");
  await background();
  await click(270, 65);
  await settle();
  await page.keyboard.press("v");
  await settle();
  check((await vertical.count()) === 1, "V should make the selected line vertical");
  await shot("constraint-keys");
  await background();
  await page.keyboard.press("h");
  const constraints = page.getByRole("dialog", { name: "Geometric Constraints" });
  await constraints.waitFor();
  check((await constraints.getByRole("button", { name: "Horizontal", exact: true }).getAttribute("aria-pressed")) === "true", "H with nothing selected should start Geometric Constraints on Horizontal");
  check((await constraints.getByRole("button", { name: "Horizontal", exact: true }).getAttribute("title")) === "Horizontal (H)", "the Horizontal button should name its key");
  await shot("constraint-key-command");
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");

  // Command Finder lists a constraint with its key.
  await page.getByRole("combobox", { name: "Command Search" }).fill("perpendicular");
  const result = page.getByRole("listbox", { name: "Commands found" }).getByRole("option", { name: "Perpendicular", exact: true });
  await result.waitFor();
  check((await result.locator("kbd").innerText()) === "N", "Command Finder should show the key of Perpendicular");
  await shot("finder-constraint-key");
  await page.keyboard.press("Escape");

  // Make Vertical on a line drawn vertical, whose Vertical relation is already found, stores it.
  const verticalFound = page.getByRole("button", { name: "Found Vertical relation" });
  const verticalStored = page.getByRole("button", { name: "Vertical constraint" });
  const storedBefore = await verticalStored.count();
  await line([-240, -100], [-240, 60]);
  check((await verticalStored.count()) === storedBefore, "a line drawn vertical with the setting off should store no Vertical relation");
  await click(-240, -20);
  await settle();
  check((await verticalFound.count()) === 1, "the selected vertical line should show its found Vertical relation");
  await page.getByRole("toolbar", { name: "Shortcut toolbar" }).getByRole("button", { name: "Vertical", exact: true }).click();
  await settle();
  check((await verticalStored.count()) === storedBefore + 1, "Make Vertical should store the Vertical relation with Create Persistent Relations off");
  check((await verticalFound.count()) === 0, "a Vertical relation made persistent is no longer a found one");
  await shot("make-vertical-stored");
  await page.keyboard.press("Escape");
  await background();

  // A dimension added afterwards leaves it in place, and so do Finish Sketch and opening the sketch again.
  await page.keyboard.press("d");
  await click(-240, -20);
  // Placed low enough to clear the Quick Dimension dialog.
  await click(-300, -90);
  await typeDimension(page, "40");
  await page.getByRole("button", { name: "Dimension 40", exact: true }).waitFor();
  await page.keyboard.press("Escape");
  await settle();
  check((await verticalStored.count()) === storedBefore + 1, "a dimension should leave the Vertical relation stored");
  await finishSketch(page);
  await page.getByLabel("Part Navigator").getByText("Sketch (1)", { exact: true }).dblclick();
  await button(page, "Finish Sketch").waitFor();
  await settled(page);
  check((await verticalStored.count()) === storedBefore + 1, "the Vertical relation should still be stored once the sketch is opened again");
  check((await persistent.count()) === 2, "the Horizontal relations stored should still be there once the sketch is opened again");
  await shot("reopened-vertical-kept");
}
