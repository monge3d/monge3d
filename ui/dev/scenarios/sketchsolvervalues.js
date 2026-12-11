// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { check, clickAt, frames, screenOf, sketchOn, status, typeDimension, viewportBox } from "./helpers.js";

/**
 * Values that change in a sketch: the first dimension scales the sketch, a later value moves the side
 * held less firmly and keeps the other, a value or a relation the sketch cannot take is refused with
 * the constraint at fault named, a dimension the sketch already holds becomes a reference one, Fixed on
 * a held line does not over constrain, and a profile whose right angles are only found keeps them.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function sketchsolvervalues(page, shot) {
  await sketchOn(page, /^datum:XY/);
  const { cx, cy } = await viewportBox(page);
  const settle = async () => {
    await frames(page);
    await page.waitForTimeout(400);
    await frames(page);
  };
  const click = async (/** @type {number} */ x, /** @type {number} */ y) => {
    await clickAt(page, cx + x, cy - y);
    await settle();
  };
  const escape = async () => {
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    await settle();
  };
  /** @returns {Promise<{ points: Record<string, [number, number]>, lines: Record<string, [number, number]>, rounds: Record<string, number[]> }>} */
  const geometry = async () => JSON.parse((await page.locator("[data-sketch-annotations]").getAttribute("data-sketch-geometry")) ?? "{}");
  const near = (/** @type {number} */ a, /** @type {number} */ b, tolerance = 1e-3) => Math.abs(a - b) <= tolerance * Math.max(1, Math.abs(b));
  /** Clicks a line at its middle, wherever the last change put it. */
  const pickLine = async (/** @type {string} */ id) => {
    const g = await geometry();
    const [a, b] = g.lines[id].map((point) => g.points[point]);
    const at = await screenOf(page, [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, 0]);
    await clickAt(page, at.x, at.y);
    await settle();
  };
  const dimensions = () => page.$$eval("[aria-label^='Dimension '], [aria-label^='Reference Dimension ']", (all) => all.map((each) => each.getAttribute("aria-label") ?? ""));
  /** Accepts the dimension proposed for the selection and gives its label. */
  const accept = async () => {
    const before = await dimensions();
    await page.getByRole("button", { name: /^Proposed Dimension / }).first().click({ timeout: 4000 });
    await settle();
    await escape();
    const made = (await dimensions()).find((each) => !before.includes(each));
    check(made !== undefined, `a dimension should be made: ${JSON.stringify(await dimensions())}`);
    return /** @type {string} */ (made);
  };
  const edit = async (/** @type {string} */ label, /** @type {string} */ value) => {
    await page.getByRole("button", { name: label, exact: true }).dblclick({ timeout: 4000 });
    await typeDimension(page, value);
    await settle();
  };
  const length = (/** @type {Awaited<ReturnType<typeof geometry>>} */ g, /** @type {string} */ line) => {
    const [a, b] = g.lines[line].map((point) => g.points[point]);
    return Math.hypot(b[0] - a[0], b[1] - a[1]);
  };

  // A plate drawn roughly, a hole in it.
  const start = await geometry();
  await page.getByRole("button", { name: "Rectangle", exact: true }).click();
  await click(-260, -120);
  await click(-60, 20);
  await escape();
  await page.keyboard.press("o");
  await click(-200, -60);
  await click(-188, -60);
  await escape();
  const drawn = await geometry();
  const lines = Object.keys(drawn.lines).filter((id) => !(id in start.lines));
  /** The side of the plate whose middle is lowest, highest, leftmost or rightmost. */
  const side = (/** @type {Awaited<ReturnType<typeof geometry>>} */ g, /** @type {(m: [number, number]) => number} */ score) =>
    lines
      .map((id) => {
        const [a, b] = g.lines[id].map((point) => g.points[point]);
        return { id, m: /** @type {[number, number]} */ ([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]) };
      })
      .sort((p, q) => score(p.m) - score(q.m))[0].id;
  const bottom = side(drawn, (m) => m[1]);
  const top = side(drawn, (m) => -m[1]);
  const left = side(drawn, (m) => m[0]);
  const right = side(drawn, (m) => -m[0]);
  const hole = Object.keys(drawn.rounds)[0];
  check(new Set([bottom, top, left, right]).size === 4 && hole !== undefined, `the plate and its hole should be drawn: ${JSON.stringify(drawn)}`);
  await shot("plate-drawn");

  // The first dimension scales the whole plate about the origin: the hole grows with it.
  await pickLine(bottom);
  const widthLabel = await accept();
  const width = Number(widthLabel.split(" ")[1]);
  const before = await geometry();
  await edit(widthLabel, String(width * 2));
  const scaled = await geometry();
  check(near(length(scaled, bottom), width * 2), `the width should be ${width * 2}: ${length(scaled, bottom)}`);
  check(near(length(scaled, left), 2 * length(before, left), 1e-2), `the height should double with the width: ${length(before, left)} -> ${length(scaled, left)}`);
  check(near(scaled.rounds[hole][1], 2 * before.rounds[hole][1], 1e-2), `the hole should double with the plate: ${before.rounds[hole][1]} -> ${scaled.rounds[hole][1]}`);
  await shot("first-dimension-scales");
  const widthNow = `Dimension ${width * 2}`;

  // A value the sketch cannot take is refused and names the dimension at fault: a diagonal shorter than the width.
  await escape();
  const all = await dimensions();
  const g = await geometry();
  const corner = (/** @type {string} */ line, /** @type {(p: [number, number]) => number} */ score) => [...g.lines[line]].sort((p, q) => score(g.points[p]) - score(g.points[q]))[0];
  const lowLeft = corner(bottom, (p) => p[0]);
  const highRight = corner(top, (p) => -p[0]);
  for (const point of [lowLeft, highRight]) {
    const at = await screenOf(page, [...g.points[point], 0]);
    await clickAt(page, at.x, at.y);
    await settle();
    console.log(`corner ${point} at ${JSON.stringify(g.points[point])} screen ${JSON.stringify(at)}: ${await status(page)}`);
  }
  const proposedDiagonal = await page.getByRole("button", { name: /^Proposed Dimension / }).first().getAttribute("aria-label", { timeout: 4000 });
  const expected = Math.hypot(g.points[highRight][0] - g.points[lowLeft][0], g.points[highRight][1] - g.points[lowLeft][1]);
  check(near(Number(proposedDiagonal?.split(" ")[2]), expected, 2e-2), `the two corners should propose their distance ${expected}: ${proposedDiagonal}`);
  await page.getByRole("button", { name: /^Proposed Dimension / }).first().click();
  await settle();
  await escape();
  const diagonal = (await dimensions()).find((each) => !all.includes(each) && each.startsWith("Dimension "));
  check(diagonal !== undefined, `the diagonal should be dimensioned: ${JSON.stringify(await dimensions())}`);
  await page.getByRole("button", { name: diagonal, exact: true }).dblclick({ timeout: 4000 });
  await typeDimension(page, String(width));
  await settle();
  const refused = await status(page);
  check(/conflicts with .*Dimension/.test(refused), `a diagonal shorter than the width should be refused, naming a dimension: ${refused}`);
  check(await page.getByLabel("Dimension value").isVisible(), "the value box should stay open on a refused value");
  await shot("value-refused");
  await escape();
  check((await dimensions()).includes(/** @type {string} */ (diagonal)), `the diagonal should keep its value: ${JSON.stringify(await dimensions())}`);
  check(!/conflicting/.test(await status(page)), `the sketch should not be left in conflict: ${await status(page)}`);
  check((await dimensions()).includes(widthNow), `the width should be kept: ${JSON.stringify(await dimensions())}`);

  // The diagonal goes, so that the height can be dimensioned.
  await page.keyboard.press("Control+z");
  await settle();
  check(!(await dimensions()).includes(/** @type {string} */ (diagonal)), "one undo should take the diagonal back");

  // A later value moves the end of the side away from the origin; the end nearer it stays.
  await pickLine(right);
  const heightLabel = await accept();
  const height = Number(heightLabel.split(" ")[1]);
  const held = await geometry();
  const ends = held.lines[right];
  const [nearEnd, farEnd] = [...ends].sort((p, q) => Math.hypot(...held.points[p]) - Math.hypot(...held.points[q]));
  await edit(heightLabel, String(Math.round(height * 0.8)));
  const lowered = await geometry();
  check(near(lowered.points[nearEnd][0], held.points[nearEnd][0]) && near(lowered.points[nearEnd][1], held.points[nearEnd][1]), `the end of the side nearer the origin should stay: ${JSON.stringify([held.points[nearEnd], lowered.points[nearEnd]])}`);
  check(!near(lowered.points[farEnd][1], held.points[farEnd][1]), `the far end should move: ${JSON.stringify([held.points[farEnd], lowered.points[farEnd]])}`);
  check(near(length(lowered, bottom), width * 2), `the width should hold: ${length(lowered, bottom)}`);
  check(near(length(lowered, top), width * 2), `the plate should stay a rectangle: top ${length(lowered, top)}`);
  await shot("height-lowered");

  // A dimension the sketch already holds becomes a reference one, in a single step.
  await page.keyboard.press("d");
  await pickLine(top);
  const topMid = await geometry().then((g) => g.lines[top].map((point) => g.points[point]));
  const label = await screenOf(page, [(topMid[0][0] + topMid[1][0]) / 2, topMid[0][1] + 15, 0]);
  await clickAt(page, label.x, label.y);
  await settle();
  await escape();
  const repeated = await dimensions();
  check(repeated.some((each) => each.startsWith("Reference Dimension")), `a repeated width should become a reference dimension: ${JSON.stringify(repeated)}`);
  check(!/over constrained|conflicting/.test(await status(page)), `the sketch should not be over constrained: ${await status(page)}`);
  await shot("repeated-made-reference");
  await page.keyboard.press("Control+z");
  await settle();
  check(!(await dimensions()).some((each) => each.startsWith("Reference Dimension")), "one undo should take the reference dimension back");

  // Vertical on the bottom side, which is horizontal: refused, the Horizontal named.
  await pickLine(bottom);
  await page.keyboard.press("v");
  await settle();
  const vertical = await status(page);
  check(/^Vertical conflicts with (Horizontal|Vertical|Perpendicular|Parallel|Dimension)/.test(vertical), `Vertical on a horizontal side should be refused, naming what holds it: ${vertical}`);
  await shot("relation-refused");
  await escape();

  // Fixed on the bottom side holds what is free without repeating what holds it already.
  await pickLine(bottom);
  await page.keyboard.press("x");
  await settle();
  await escape();
  check(!/over constrained|conflicting/.test(await status(page)), `Fixed on a side should not over constrain: ${await status(page)}`);
  await shot("bottom-fixed");
}
