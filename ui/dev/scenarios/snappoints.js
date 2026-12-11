// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, check, clickAt, field, frames, measure, more, okAndWait, settled, tab, viewportBox, typePoint } from "./helpers.js";

/**
 * Snap Point options while a dialog waits for a point: the scene bar floats over the graphics
 * window, and with one type alone enabled a Point goes to the middle of an edge, a quadrant of a
 * circular edge, the centre of an arc, a point of a face; a curve whose type is off gives nothing.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function snappoints(page, shot) {
  const navigator = page.getByLabel("Part Navigator");
  const dialog = page.getByRole("dialog");
  const bar = page.getByRole("toolbar", { name: "Snap Point" });
  await navigator.getByText("The part is empty").waitFor();

  // A block 80 by 60 by 40 with a cylinder of radius 10 on its top, centred at 40, 30.
  await more(page, "Block");
  await field(page, "Length (XC)", "80");
  await field(page, "Width (YC)", "60");
  await field(page, "Height (ZC)", "40");
  await okAndWait(page, "Block (1)");
  await more(page, "Cylinder");
  await field(page, "Diameter", "20");
  await field(page, "Height", "20");
  await typePoint(page, "Specify Point", ["40", "30", "40"], dialog);
  await dialog.getByLabel("Boolean", { exact: true }).selectOption("unite");
  await okAndWait(page, "Cylinder (2)");
  await button(page, "Fit").click();
  await settled(page);
  check((await bar.count()) === 0, "the Snap Point bar is shown while no point is expected");

  const only = async (/** @type {string} */ type) => {
    await bar.getByRole("button", { name: "Clear Snap Point" }).click();
    await bar.getByRole("button", { name: type, exact: true }).click();
    check((await bar.getByRole("button", { name: type, exact: true }).getAttribute("aria-pressed")) === "true", `${type} is not on after it was clicked`);
  };
  /** Moves the pointer outwards from the centre of the view until the glyph of a snap type shows, and clicks there. */
  const snapTo = async (/** @type {string} */ type, /** @type {string} */ name) => {
    const box = await viewportBox(page);
    const glyph = page.getByRole("status", { name: `Snap: ${type}` });
    for (let ring = 0; ring < 24; ring++) {
      for (let i = -ring; i <= ring; i++) {
        for (let j = -ring; j <= ring; j++) {
          if (Math.max(Math.abs(i), Math.abs(j)) !== ring) continue;
          await page.mouse.move(box.cx + i * 14, box.cy + j * 14);
          await frames(page);
          if ((await glyph.count()) === 0) continue;
          await shot(name);
          await clickAt(page, box.cx + i * 14, box.cy + j * 14);
          return;
        }
      }
    }
    throw new Error(`no ${type} snap point anywhere near the centre of the view`);
  };
  /** Creates the Point and reads its coordinates back with Measure. */
  const placed = async (/** @type {string} */ feature, /** @type {number} */ id) => {
    await okAndWait(page, feature);
    const text = await measure(page, [new RegExp(`^point:${id}$`)], /Point/);
    const found = /(-?[\d.]+), (-?[\d.]+), (-?[\d.]+) mm/.exec(text);
    check(found !== null, `no coordinates measured for ${feature}: ${text}`);
    return /** @type {[number, number, number]} */ (found.slice(1, 4).map(Number));
  };
  const point = async () => {
    await tab(page, "Curve");
    await button(page, "Point").click();
    await page.getByRole("dialog", { name: "Point" }).waitFor();
    await bar.waitFor();
  };
  const near = (/** @type {number} */ a, /** @type {number} */ b) => Math.abs(a - b) < 0.01;

  // Mid Point alone: the middle of an edge of the block.
  await point();
  await shot("snap-bar");
  await only("Mid Point");
  await snapTo("Mid Point", "snap-mid-glyph");
  let at = await placed("Point (3)", 3);
  const halves = [40, 30, 20];
  const fulls = [80, 60, 40];
  const middleOfEdge = at.filter((value, k) => near(value, halves[k])).length === 1 && at.every((value, k) => near(value, halves[k]) || near(value, 0) || near(value, fulls[k]));
  check(middleOfEdge, `the point snapped to a Mid Point is at ${at}, not the middle of an edge of the block`);

  // Quadrant Point alone: a quadrant of a circle of the cylinder.
  await point();
  await only("Quadrant Point");
  await snapTo("Quadrant Point", "snap-quadrant-glyph");
  at = await placed("Point (4)", 4);
  const quadrant = (near(at[2], 40) || near(at[2], 60)) && ((near(Math.abs(at[0] - 40), 10) && near(at[1], 30)) || (near(Math.abs(at[1] - 30), 10) && near(at[0], 40)));
  check(quadrant, `the point snapped to a Quadrant Point is at ${at}, not a quadrant of the cylinder`);

  // Arc Center alone: the centre of a circle of the cylinder, from anywhere on the circle.
  await point();
  await only("Arc Center");
  await snapTo("Arc Center", "snap-centre-glyph");
  at = await placed("Point (5)", 5);
  check(near(at[0], 40) && near(at[1], 30) && (near(at[2], 40) || near(at[2], 60)), `the point snapped to an Arc Center is at ${at}, not the centre of the cylinder`);

  // Point on Face alone: a point of a face of the block or of the cylinder.
  await point();
  await only("Point on Face");
  await snapTo("Point on Face", "snap-face-glyph");
  at = await placed("Point (6)", 6);
  const onBlock = at.some((value, k) => near(value, 0) || near(value, fulls[k])) && at.every((value, k) => value > -0.01 && value < fulls[k] + 0.01);
  const onCylinder = near(Math.hypot(at[0] - 40, at[1] - 30), 10) || (near(at[2], 60) && Math.hypot(at[0] - 40, at[1] - 30) <= 10.01);
  check(onBlock || onCylinder, `the point snapped to a Point on Face is at ${at}, not on a face`);

  // A type turned off is ignored: Arc Center alone, a straight edge of the block shows no glyph and its click takes nothing.
  await point();
  await only("Arc Center");
  const box = await viewportBox(page);
  let ignored = null;
  for (let k = -12; k <= 12 && !ignored; k++) {
    for (let j = -12; j <= 12 && !ignored; j++) {
      const where = { x: box.cx + k * 14, y: box.cy + j * 14 };
      await page.mouse.move(where.x, where.y);
      await frames(page);
      const hover = (await page.locator('[data-testid="viewport"]').getAttribute("data-hover")) ?? "";
      if (/^edge:/.test(hover) && (await page.getByRole("status", { name: /^Snap: / }).count()) === 0) ignored = where;
    }
  }
  check(ignored !== null, "no straight edge without a snap glyph was found with Arc Center alone");
  await clickAt(page, ignored.x, ignored.y);
  await page.waitForTimeout(400);
  await shot("snap-type-off-ignored");
  check((await dialog.getByText("Specify Point (1)").count()) === 0, "a click on a straight edge with Arc Center alone gave a point");
  // Enable Snap Point off: the options are greyed and no glyph shows.
  await bar.getByRole("button", { name: "Enable Snap Point" }).click();
  check(await bar.getByRole("button", { name: "Arc Center" }).isDisabled(), "the snap types stay available with Enable Snap Point off");
  await bar.getByRole("button", { name: "Enable Snap Point" }).click();
  await page.keyboard.press("Escape");
}
