// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { check, clickAt, expectCue, frames, screenOf, sketchOn, status, typeDimension, viewportBox } from "./helpers.js";

/**
 * What a click takes where several objects of a sketch lie under the cursor. With the X axis
 * selected, a click on a rectangle's corner, where a coincident box is drawn, takes the corner point
 * and not the constraint, and Quick Dimension then dimensions the point to the axis. Resting on a
 * crowded corner shows the QuickPick cue; a click opens the Pick List with the two end points, the
 * coincident and the two lines named; hovering a row preselects it and choosing the coincident selects it.
 * Resting on a corner then dragging moves the corner and opens no list.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function sketchpicking(page, shot) {
  await sketchOn(page, /^datum:XY/);
  const { cx, cy } = await viewportBox(page);
  const at = (/** @type {number} */ x, /** @type {number} */ y) => /** @type {[number, number]} */ ([cx + x, cy - y]);
  const click = (/** @type {number} */ x, /** @type {number} */ y) => clickAt(page, ...at(x, y));
  const settle = async () => {
    await frames(page);
    await page.waitForTimeout(300);
  };
  const leave = async () => {
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    await settle();
  };
  const stored = async () => /** @type {any} */ (JSON.parse((await page.evaluate(() => window.localStorage.getItem("monge3d.sketch"))) ?? "{}").sketch ?? { entities: [], constraints: [], csys: {} });
  const selectedConstraints = () => page.locator('button[aria-pressed="true"][aria-label$=" constraint"]').count();

  await page.getByRole("button", { name: "Rectangle", exact: true }).click();
  await click(-260, 60);
  await click(-80, 160);
  await leave();
  check((await page.getByRole("button", { name: /^Coincident constraint$/ }).count()) >= 4, "the rectangle should carry a coincident box at each corner");

  // The X axis, then the corner: the point, not the coincident drawn on it.
  await click(150, 0);
  await settle();
  check(/^X Axis/.test(await status(page)), `the click should select the X axis: ${await status(page)}`);
  await click(-80, 60);
  await settle();
  await shot("axis-then-corner");
  check((await selectedConstraints()) === 0, "a click on the corner after the axis should not select the coincident");
  check(/^(Start|End) Point of Line \d+/.test(await status(page)), `the corner point should be selected: ${await status(page)}`);

  // Quick Dimension takes the two as its objects: the next click places the point-to-axis distance.
  await page.keyboard.press("d");
  await settle();
  await click(-20, 30);
  await settle();
  const measured = Number.parseFloat(await page.getByLabel("Dimension value").inputValue());
  check(Number.isFinite(measured) && measured > 0, `the proposed distance should be measured: ${measured}`);
  const typed = String(Math.round(measured) + 2);
  await typeDimension(page, typed);
  await settle();
  const dimension = page.getByRole("button", { name: new RegExp(`^Dimension ${typed}$`) });
  check((await dimension.count()) === 1, `a point-to-axis dimension of ${typed} should be created, found: ${(await page.getByRole("button", { name: /^Dimension / }).allInnerTexts()).join(", ")}`);
  const saved = await stored();
  const made = saved.constraints.find((/** @type {any} */ constraint) => constraint.value === Number(typed));
  const others = (made?.refs ?? []).filter((/** @type {number} */ ref) => ref !== saved.csys.x);
  check(made?.refs.includes(saved.csys.x) && others.length === 1 && saved.entities.find((/** @type {any} */ entity) => entity.id === others[0])?.type === "point", `the dimension should hold the X axis and the corner point: ${JSON.stringify(made)}`);
  await shot("point-to-axis-dimension");
  await leave();

  // The first dimension scaled the sketch and fitted the view (decision 656): the top corners of the rectangle, left of the origin, are found where they are now drawn.
  const points = (await stored()).entities.filter((/** @type {any} */ entity) => entity.type === "point" && entity.x < 0);
  const top = Math.max(...points.map((/** @type {any} */ point) => point.y));
  const cornerAt = async (/** @type {(xs: number[]) => number} */ side) => {
    const x = side(points.filter((/** @type {any} */ point) => Math.abs(point.y - top) < 1e-6).map((/** @type {any} */ point) => point.x));
    const drawn = await screenOf(page, [x, top, 0]);
    return /** @type {[number, number]} */ ([drawn.x, drawn.y]);
  };
  const topLeft = await cornerAt((xs) => Math.min(...xs));
  const topRight = await cornerAt((xs) => Math.max(...xs));

  // QuickPick at a crowded corner.
  await page.mouse.move(...topLeft);
  await page.mouse.move(topLeft[0], topLeft[1] - 0.5);
  await page.waitForTimeout(1300);
  await expectCue(page, "Several objects are here");
  await shot("quickpick-cue");
  await clickAt(page, topLeft[0], topLeft[1] - 0.5);
  const list = page.getByRole("dialog", { name: "Pick List" });
  await list.waitFor({ timeout: 3000 });
  const rows = (await list.getByRole("button").allInnerTexts()).map((text) => text.replace(/^\d+\s*/, "").trim());
  check(rows.filter((row) => /^(Start|End) Point of Line \d+$/.test(row)).length === 2, `the Pick List should hold the two end points: ${rows.join(" | ")}`);
  check(rows.some((row) => /^Coincident: /.test(row)), `the Pick List should hold the coincident: ${rows.join(" | ")}`);
  check(rows.filter((row) => /^Line \d+$/.test(row)).length === 2, `the Pick List should hold the two lines: ${rows.join(" | ")}`);
  check(/^End Point/.test(rows[0] ?? ""), `a point should come first, as a click takes it: ${rows.join(" | ")}`);
  const coincidentRow = list.getByRole("button", { name: /Coincident: / });
  await coincidentRow.hover();
  await settle();
  check((await page.locator('button[aria-label="Coincident constraint"]').evaluateAll((all) => all.filter((element) => /preselection/.test(element.getAttribute("style") ?? "")).length)) === 1, "hovering the row should preselect the coincident");
  await shot("quickpick-list");
  await coincidentRow.click();
  await settle();
  check(!(await list.isVisible()), "choosing a row should close the Pick List");
  check((await selectedConstraints()) === 1, "choosing the coincident should select it");
  await shot("quickpick-chosen");

  // Resting on a corner then dragging it moves the corner: QuickPick opens on a click only.
  await leave();
  const before = JSON.stringify((await stored()).entities);
  await page.mouse.move(...topRight);
  await page.mouse.move(topRight[0], topRight[1] - 0.5);
  await page.waitForTimeout(1300);
  await expectCue(page, "Several objects are here");
  await page.mouse.down();
  for (let step = 1; step <= 8; step += 1) await page.mouse.move(topRight[0] + step * 5, topRight[1] - 0.5 - step * 5);
  await page.mouse.up();
  await settle();
  await shot("rest-then-drag");
  check(!(await list.isVisible()), "a drag after a rest should not open the Pick List");
  check(JSON.stringify((await stored()).entities) !== before, "a drag after a rest should move the corner");
}
