// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, check, clickAt, frames, sketchOn, status, viewportBox } from "./helpers.js";

/**
 * Relax Relations and Relax Dimensions, two toggles of the Solve group, off by default. Off, the
 * found Vertical relation of a line holds a drag of its end. On, it is shown relaxed once the line
 * is selected, the drag lets go of it, and the line tilts; a persistent Vertical relation is let go of
 * too, and deleted since the drag broke it, which the status line says. A click on a persistent symbol relaxes it alone, and
 * the Sketch Navigator lists it as relaxed. With Relax Dimensions on, the length dimension gives way,
 * drawn magenta with an approximate value, and keeps the length the drag left.
 *
 * Then, on a cleared sketch, what the real solver does at the end of a drag: a rectangle dragged by a
 * corner with Relax Relations on is torn there, its coincident and the shaping relation of the side
 * deleted and said in the status line, the corner left where it was released, and Undo mends it; a
 * broken Equal Length does not pull the line back; Relax Dimensions on a fully dimensioned rectangle
 * leaves it fully constrained with nothing in conflict; a relaxed Parallel the drag left satisfied
 * stays stored. Ignore Relation turns the found Vertical relation of the first line into an ignored
 * one, listed by the Sketch Navigator, until it is deleted.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function sketchrelax(page, shot) {
  await sketchOn(page, /^datum:XY/);
  const { cx, cy } = await viewportBox(page);
  const at = (/** @type {number} */ x, /** @type {number} */ y) => /** @type {[number, number]} */ ([cx + x, cy - y]);
  const click = (/** @type {number} */ x, /** @type {number} */ y) => clickAt(page, ...at(x, y));
  const settle = async () => {
    await frames(page);
    await page.waitForTimeout(300);
  };
  /** Presses on `from` and moves to `to`, leaving the button down so that the drag can be looked at. */
  const hold = async (/** @type {[number, number]} */ from, /** @type {[number, number]} */ to) => {
    await page.mouse.move(...at(...from));
    await page.mouse.down();
    await page.mouse.move(...at(...to), { steps: 8 });
    await settle();
  };
  const release = async () => {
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
  const found = page.getByRole("button", { name: "Found Vertical relation" });
  const relaxedFound = page.getByRole("button", { name: "Relaxed Vertical relation" });
  const stored = page.getByRole("button", { name: "Vertical constraint", exact: true });
  const relaxedStored = page.getByRole("button", { name: "Relaxed Vertical constraint" });
  /** The label of the button a click at the centre of this one would reach: the shortcut toolbar must not cover it. */
  const reached = async (/** @type {import("playwright").Locator} */ glyph) => {
    const box = await glyph.boundingBox();
    if (!box) return null;
    return page.evaluate(([x, y]) => document.elementFromPoint(x, y)?.closest("button")?.getAttribute("aria-label") ?? null, [box.x + box.width / 2, box.y + box.height / 2]);
  };

  const relations = button(page, "Relax Relations");
  const dimensions = button(page, "Relax Dimensions");
  check((await relations.getAttribute("aria-pressed")) === "false", "Relax Relations should be off by default");
  check((await dimensions.getAttribute("aria-pressed")) === "false", "Relax Dimensions should be off by default");

  // Off: the found Vertical relation holds the drag, the line moves along without tilting.
  await line([-200, -80], [-200, 60]);
  await click(-200, -10);
  await settle();
  check((await found.count()) === 1, "the selected line should show its found Vertical relation");
  await hold([-200, 60], [-160, 70]);
  await release();
  await background();
  await click(-160, -10);
  await settle();
  check((await found.count()) === 1, "with Relax Relations off, the drag should have kept the line vertical");
  await shot("off-holds");

  // Ignore Relation: the found symbol clicked is ignored, marked with an asterisk, until that is deleted.
  const ignore = button(page, "Ignore Relation");
  const ignored = page.getByRole("button", { name: "Ignored Vertical relation" });
  await ignore.click();
  check((await ignore.getAttribute("aria-pressed")) === "true", "Ignore Relation should be in progress");
  await found.click();
  await settle();
  check((await found.count()) === 0 && (await ignored.count()) === 1, "the clicked Vertical relation should be ignored, no longer found");
  await shot("ignored-relation");
  await page.keyboard.press("Escape");
  await settle();
  check((await ignore.getAttribute("aria-pressed")) === "false", "Escape should end Ignore Relation");
  const navigator = page.getByRole("region", { name: "Sketch Navigator" });
  await navigator.getByLabel("Top Level Node Objects").selectOption("constraints");
  await settle();
  check((await navigator.locator('[data-state="ignored"]').count()) === 1, "the Sketch Navigator should list the ignored relation");
  await shot("ignored-relation-navigator");
  await navigator.getByLabel("Top Level Node Objects").selectOption("objects");
  await ignored.click();
  await page.getByRole("menuitem", { name: "Delete" }).click();
  await settle();
  check((await ignored.count()) === 0 && (await found.count()) === 1, "deleting the ignored relation should let the Vertical relation be found again");
  await background();

  // On: the drag lets go of it, drawn magenta, and the line tilts.
  await relations.click();
  check((await relations.getAttribute("aria-pressed")) === "true", "Relax Relations should toggle on");
  await click(-160, -10);
  await settle();
  check((await relaxedFound.count()) === 1, "with Relax Relations on, the found Vertical relation of the selected line should be shown relaxed");
  check((await reached(relaxedFound)) === "Relaxed Vertical relation", `the shortcut toolbar should leave the relation symbol clickable, a click reaches ${await reached(relaxedFound)}`);
  await shot("relax-relations-selected");
  await hold([-160, 70], [-100, 70]);
  await shot("relax-relations-dragging");
  await release();
  await background();
  await click(-130, -5);
  await settle();
  check((await page.getByRole("toolbar", { name: "Shortcut toolbar" }).count()) === 1, "the tilted line should be where the drag put it");
  check((await found.count()) + (await relaxedFound.count()) === 0, "the line should be tilted, its Vertical relation gone");
  await shot("relax-relations-tilted");
  await background();

  // A persistent Vertical relation is let go of too, and deleted once broken.
  await line([200, -80], [200, 60]);
  await click(200, -10);
  await settle();
  await page.getByRole("toolbar", { name: "Shortcut toolbar" }).getByRole("button", { name: "Vertical", exact: true }).click();
  await settle();
  check((await relaxedStored.count()) === 1, "Make Vertical should store the relation, shown relaxed on the selected line while Relax Relations is on");
  await hold([200, 60], [250, 60]);
  check((await relaxedStored.count()) === 1, "during the drag, the persistent Vertical relation should be shown relaxed");
  await shot("relax-persistent-dragging");
  await release();
  check((await stored.count()) + (await relaxedStored.count()) === 0, "the drag should have broken and deleted the persistent Vertical relation");
  check(/^Vertical: Line \d+ deleted, the drag broke it; Undo restores it$/.test(await status(page)), `the status line should say the Vertical relation was deleted: ${await status(page)}`);
  await background();
  await relations.click();
  check((await relations.getAttribute("aria-pressed")) === "false", "Relax Relations should toggle off");

  // A click on a persistent symbol relaxes it alone; the Sketch Navigator lists it as relaxed.
  await line([340, -80], [340, 60]);
  await click(340, -10);
  await settle();
  await page.getByRole("toolbar", { name: "Shortcut toolbar" }).getByRole("button", { name: "Vertical", exact: true }).click();
  await settle();
  check((await reached(stored)) === "Vertical constraint", `the shortcut toolbar should leave the persistent symbol clickable, a click reaches ${await reached(stored)}`);
  await stored.click();
  await settle();
  check((await relaxedStored.count()) === 1, "a click on the persistent symbol should relax it, drawn magenta");
  await navigator.getByLabel("Top Level Node Objects").selectOption("constraints");
  await settle();
  check((await navigator.locator('[data-state="relaxed"]').count()) === 1, "the Sketch Navigator should list the relaxed persistent relation");
  await shot("persistent-relaxed-navigator");
  await navigator.getByLabel("Top Level Node Objects").selectOption("objects");
  await stored.or(relaxedStored).click();
  await settle();
  check((await stored.count()) === 1 && (await relaxedStored.count()) === 0, "a second click should honour it again");
  await background();

  // Relax Dimensions: the length gives way, drawn magenta and approximate, and keeps the dragged length.
  await line([-200, -160], [-60, -160]);
  await click(-130, -160);
  await settle();
  await page.getByRole("button", { name: /^Proposed Dimension/ }).click();
  await page.keyboard.press("Escape");
  await settle();
  const length = page.getByRole("button", { name: /^Dimension \d/ });
  const before = await length.textContent();
  await dimensions.click();
  check((await dimensions.getAttribute("aria-pressed")) === "true", "Relax Dimensions should toggle on");
  await hold([-60, -160], [-10, -150]);
  const relaxedLength = page.getByRole("button", { name: /^Relaxed Dimension/ });
  check((await relaxedLength.count()) === 1, "during the drag, the length dimension should be relaxed");
  check(((await relaxedLength.textContent()) ?? "").startsWith("≈"), "a relaxed dimension should show an approximate value");
  await shot("relax-dimensions-dragging");
  await release();
  await background();
  await settle();
  check((await relaxedLength.count()) === 0, "once nothing is selected, the dimension should no longer be shown relaxed");
  const after = await length.textContent();
  check(after !== before && Number(after) > Number(before), `the dimension should keep the longer length the drag left (${before} then ${after})`);
  await shot("relax-dimensions-released");
  await dimensions.click();

  // The real solver: a rectangle dragged by a corner with Relax Relations on is torn there, and says so.
  await page.keyboard.press("Control+a");
  await page.keyboard.press("Delete");
  await settle();
  const viewport = page.locator('[data-testid="viewport"]');
  const regions = async () => Number(await viewport.getAttribute("data-sketch-regions"));
  const glyphs = (/** @type {string} */ kinds) => page.getByRole("button", { name: new RegExp(`^(Relaxed )?(${kinds}) constraint$`) }).count();
  const leave = async () => {
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    await settle();
  };
  /** What the status line names under the pointer at this point, the message of the last edit cleared first. */
  const under = async (/** @type {number} */ x, /** @type {number} */ y) => {
    await background();
    await page.mouse.move(...at(x + 30, y + 30));
    await page.mouse.move(...at(x, y), { steps: 4 });
    await settle();
    return status(page);
  };
  await button(page, "Rectangle").click();
  await click(-300, -200);
  await click(-140, -80);
  await leave();
  check((await regions()) === 1, `the rectangle should be one shaded region, ${await regions()} are`);
  const joined = await glyphs("Coincident");
  const shaped = await glyphs("Horizontal|Vertical");
  await relations.click();
  await hold([-140, -80], [-100, -40]);
  await release();
  const torn = await status(page);
  check(/^Coincident: .*; (Horizontal|Vertical): Line \d+ deleted, the drag broke them; Undo restores them$|^(Horizontal|Vertical): Line \d+; Coincident: .* deleted, the drag broke them; Undo restores them$/.test(torn), `the status line should name the coincident and the side relation the drag broke: ${torn}`);
  check((await glyphs("Coincident")) === joined - 1, `one coincident should be deleted, ${joined} then ${await glyphs("Coincident")}`);
  check((await glyphs("Horizontal|Vertical")) === shaped - 1, `the shaping relation of the dragged side should be deleted, ${shaped} then ${await glyphs("Horizontal|Vertical")}`);
  check((await regions()) === 0, "the torn rectangle should no longer be a shaded region");
  await shot("real-corner-torn");
  const corner = await under(-100, -40);
  check(/^(Start|End) Point of Line \d+/.test(corner), `the dragged corner should stay where it was released, not snap back: ${corner}`);
  await page.keyboard.press("Control+z");
  await settle();
  check((await glyphs("Coincident")) === joined && (await regions()) === 1, "Undo should mend the corner in one step");

  // A broken Equal Length is deleted: kept, it would pull the dragged end back.
  await page.keyboard.press("l");
  await click(60, -200);
  await click(200, -200);
  await leave();
  await page.keyboard.press("l");
  await click(60, -120);
  await click(170, -120);
  await leave();
  await click(130, -200);
  await click(130, -120);
  await settle();
  await page.getByRole("toolbar", { name: "Shortcut toolbar" }).getByRole("button", { name: "Equal Length", exact: true }).click();
  await settle();
  check((await glyphs("Equal Length")) > 0, "Make Equal Length should store the relation");
  await background();
  await hold([200, -200], [240, -180]);
  await release();
  check(/Equal Length: Line \d+, Line \d+/.test(await status(page)), `the status line should name the broken Equal Length: ${await status(page)}`);
  check((await glyphs("Equal Length")) === 0, "the broken Equal Length should be deleted");
  const end = await under(240, -180);
  check(/^(Start|End) Point of Line \d+/.test(end), `the dragged end should stay where it was released: ${end}`);
  await relations.click();
  check((await relations.getAttribute("aria-pressed")) === "false", "Relax Relations should toggle off");

  // Relax Dimensions on a fully dimensioned rectangle: once released, still fully constrained, nothing in conflict.
  await page.keyboard.press("Control+a");
  await page.keyboard.press("Delete");
  await settle();
  await button(page, "Rectangle").click();
  await click(0, 0);
  await click(160, 100);
  await leave();
  for (const [x, y] of /** @type {[number, number][]} */ ([[80, 0], [160, 50]])) {
    await click(x, y);
    await settle();
    await page.getByRole("button", { name: /^Proposed Dimension/ }).click();
    await page.keyboard.press("Escape");
    await settle();
  }
  await background();
  check((await status(page)) === "Sketch is fully constrained", `the dimensioned rectangle should be fully constrained: ${await status(page)}`);
  await dimensions.click();
  await hold([160, 100], [200, 130]);
  await release();
  await background();
  await settle();
  check((await status(page)) === "Sketch is fully constrained", `after the drag the rectangle should still be fully constrained: ${await status(page)}`);
  const conflicting = await page.locator('button[style*="var(--g-curveConflicting)"]').evaluateAll((all) => all.map((element) => element.outerHTML.slice(0, 160)));
  check(conflicting.length === 0, `nothing should be drawn in the conflict colour after the drag: ${conflicting.join(" | ")}`);
  await shot("real-dimensions-released");
  await dimensions.click();

  // A relaxed Parallel the drag leaves satisfied, to the solver's tolerance, stays stored.
  await page.keyboard.press("l");
  await click(-300, 150);
  await click(-140, 150);
  await leave();
  await page.keyboard.press("l");
  await click(-300, 200);
  await click(-140, 200);
  await leave();
  await click(-220, 150);
  await click(-220, 200);
  await settle();
  await page.getByRole("toolbar", { name: "Shortcut toolbar" }).getByRole("button", { name: "Parallel", exact: true }).click();
  await settle();
  const parallels = await glyphs("Parallel");
  check(parallels > 0, "Make Parallel should store the relation");
  await page.getByRole("button", { name: "Parallel constraint", exact: true }).first().click();
  await settle();
  check((await page.getByRole("button", { name: "Relaxed Parallel constraint" }).count()) > 0, "a click on the Parallel symbol should relax it");
  await hold([-140, 150], [-100, 150]);
  await release();
  check((await glyphs("Parallel")) === parallels, `the Parallel the drag left satisfied should stay stored, ${parallels} then ${await glyphs("Parallel")}`);
  check(!/conflicting|over constrained/.test(await status(page)), `the sketch should solve once the drag ends: ${await status(page)}`);
  await shot("real-parallel-kept");
  await background();
}
