// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, check, clickAt, expectCue, field, finishSketch, frames, measure, more, okAndWait, orient, persistentRelations, settled, screenOf, sketchOn, tab, typePoint, viewportBox } from "./helpers.js";

/**
 * The Snap Point types beyond the ends, middles and centres. In a sketch: where two lines cross,
 * the point where a line drawn from a point touches a circle, which ends it tangent to the
 * circle, and Control Point taking the end of a line with End Point off. On a part: where a
 * rectangle drawn in space crosses an edge of a block, and Control Point alone giving the corner
 * of the block.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function snaptypes(page, shot) {
  const navigator = page.getByLabel("Part Navigator");
  await navigator.getByText("The part is empty").waitFor();

  await sketchOn(page, /^datum:XY/);
  await persistentRelations(page);
  const { cx, cy } = await viewportBox(page);
  const at = (/** @type {number} */ x, /** @type {number} */ y) => /** @type {[number, number]} */ ([cx + x, cy - y]);
  const click = (/** @type {number} */ x, /** @type {number} */ y) => clickAt(page, ...at(x, y));
  const move = async (/** @type {number} */ x, /** @type {number} */ y) => {
    await page.mouse.move(...at(x, y));
    await frames(page);
  };
  const glyph = (/** @type {string} */ name) => page.getByRole("status", { name: `Snap: ${name}` });

  // A circle of 80 pixels about the origin, and two lines crossing away from their middles.
  await button(page, "Circle").click();
  await click(0, 0);
  await click(56.57, 56.57);
  await page.keyboard.press("Escape");
  await button(page, "Line").click();
  await click(-250, -120);
  await click(10, -120);
  await click(-150, -220);
  await click(-150, -60);

  // Intersection: the glyph shows over the crossing.
  await move(-147, -118);
  await glyph("Intersection").waitFor();
  await shot("sketch-intersection");

  // Tangent Point: a line from a point beside the circle ends where it touches it.
  const from = [240, -10];
  const d = Math.hypot(from[0], from[1]);
  const angle = Math.atan2(from[1], from[0]) + Math.acos(80 / d);
  const touch = [80 * Math.cos(angle), 80 * Math.sin(angle)];
  await click(from[0], from[1]);
  await move(touch[0] + 3, touch[1] - 2);
  await glyph("Tangent Point").waitFor();
  await page.getByRole("status", { name: "Inferred: tangent" }).waitFor();
  await shot("sketch-tangent-point");
  await click(touch[0] + 3, touch[1] - 2);
  await page.keyboard.press("Escape");
  await expectCue(page, "Select objects and use MB3");
  check((await page.getByRole("button", { name: /^Tangent.* constraint$/ }).count()) > 0, "the line ended on the tangent point stores no Tangent relation");
  await shot("sketch-tangent-line");

  // Control Point with End Point off: the end of a line still snaps, named Control Point.
  await page.getByRole("button", { name: "End Point", exact: true }).click();
  await page.getByRole("button", { name: "Control Point", exact: true }).click();
  await button(page, "Line").click();
  await move(8, -117);
  await glyph("Control Point").waitFor();
  await shot("sketch-control-point");
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "End Point", exact: true }).click();
  await page.getByRole("button", { name: "Control Point", exact: true }).click();
  await finishSketch(page);

  // A block, and a rectangle in space on its top that crosses its edges along XC.
  await more(page, "Block");
  await field(page, "Length (XC)", "80");
  await field(page, "Width (YC)", "60");
  await field(page, "Height (ZC)", "20");
  await okAndWait(page, "Block (2)");
  await tab(page, "Curve");
  await more(page, "Rectangle");
  await typePoint(page, "Specify Point 1", [-10, 20, 20]);
  await typePoint(page, "Specify Point 2", [90, 40, 20]);
  await okAndWait(page, "Rectangle (3)");
  await orient(page, "Trimetric");
  await button(page, "Fit").click();
  await settled(page);

  const bar = page.getByRole("toolbar", { name: "Snap Point" });
  const only = async (/** @type {string} */ type) => {
    await bar.getByRole("button", { name: "Clear Snap Point" }).click();
    await bar.getByRole("button", { name: type, exact: true }).click();
  };
  const placed = async (/** @type {string} */ feature, /** @type {number} */ id) => {
    await okAndWait(page, feature);
    const text = await measure(page, [new RegExp(`^point:${id}$`)], /Point/);
    const found = /(-?[\d.]+), (-?[\d.]+), (-?[\d.]+) mm/.exec(text);
    check(found !== null, `no coordinates measured for ${feature}: ${text}`);
    return /** @type {number[]} */ (found.slice(1, 4).map(Number));
  };
  const point = async () => {
    await tab(page, "Curve");
    await button(page, "Point").click();
    await page.getByRole("dialog", { name: "Point" }).waitFor();
    await bar.waitFor();
  };
  const near = (/** @type {number[]} */ a, /** @type {number[]} */ b) => a.every((value, k) => Math.abs(value - b[k]) < 0.05);

  // Intersection Point alone: the crossing of a side of the rectangle with the edge of the block at XC 0.
  await point();
  await only("Intersection");
  const crossing = await screenOf(page, [0, 20, 20]);
  await page.mouse.move(crossing.x + 4, crossing.y + 3);
  await frames(page);
  await glyph("Intersection").waitFor();
  await shot("part-intersection");
  await clickAt(page, crossing.x + 4, crossing.y + 3);
  const crossed = await placed("Point (4)", 4);
  check(near(crossed, [0, 20, 20]), `the point snapped to an Intersection is at ${crossed}, not where the rectangle crosses the edge at 0, 20, 20`);

  // Control Point alone: the corner of the block.
  await point();
  await only("Control Point");
  const corner = await screenOf(page, [80, 0, 20]);
  await page.mouse.move(corner.x + 5, corner.y - 3);
  await frames(page);
  await glyph("Control Point").waitFor();
  await shot("part-control-point");
  await clickAt(page, corner.x + 5, corner.y - 3);
  const cornered = await placed("Point (5)", 5);
  check(near(cornered, [80, 0, 20]), `the point snapped to a Control Point is at ${cornered}, not the corner 80, 0, 20`);
}
