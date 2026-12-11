// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
// Generated from a synthetic history.
import { button, check, clickAt, expectVolume, field, finishSketch, frames, hoverUntil, okAndWait, orient, probe, screenOf, settled, sketchOn, viewportBox } from "./helpers.js";

/**
 * The part of a recorded history built through the dialogs, as a user does: each sketch on a datum plane
 * with its lines typed in the on-screen boxes, each feature from its command with its references picked in
 * the graphics window and its values typed, the volume checked after each one against the record.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function replayshaft(page, shot) {
  const navigator = page.getByLabel("Part Navigator");
  const row = (/** @type {string} */ text) => navigator.getByText(text, { exact: true });
  const dialog = page.getByRole("dialog").first();
  /** Hovers the place where a point of the model is drawn, a little around it until what is under the pointer matches, and clicks; where it is hidden, turns the view as a user does, never to a view along the edge. @param {import("playwright").Page} page @param {number[]} at @param {RegExp} what @param {number[]} [along] */
  const pickAt = async (page, at, what, along = [0, 0, 0]) => {
    const views = { Trimetric: null, Isometric: null, Back: 1, Front: 1, Left: 0, Right: 0, Top: 2, Bottom: 2 };
    const seen = [];
    for (const view of [null, ...Object.keys(views)]) {
      if (view && views[view] !== null && Math.abs(along[views[view]]) > 0.99) continue;
      if (view) {
        await orient(page, view);
        await settled(page);
      }
      const { x, y } = await screenOf(page, /** @type {[number, number, number]} */ (at));
      for (const [dx, dy] of [[0, 0], [3, 0], [-3, 0], [0, 3], [0, -3], [6, 6], [-6, -6], [6, -6], [-6, 6]]) {
        await page.mouse.move(x + dx, y + dy);
        await frames(page);
        const under = (await probe(page)) ?? "";
        if (what.test(under)) return clickAt(page, x + dx, y + dy);
        seen.push(`${view}:${under}`);
      }
    }
    throw new Error(`nothing like ${what} under the pointer at ${at} in any view: ${[...new Set(seen)].join(" ")}`);
  };
  /** @param {import("playwright").Page} page @param {RegExp} what @param {number} step */
  const pick = async (page, what, step) => {
    const at = await hoverUntil(page, what, step);
    await clickAt(page, at.x, at.y);
  };
  /** Each line by the Line command: its start typed as XC, YC, its end as a length and an angle. @param {import("playwright").Page} page @param {number[][][]} lines */
  const drawLines = async (page, lines) => {
    const { cx, cy } = await viewportBox(page);
    await page.keyboard.press("l");
    for (const [[x1, y1], [x2, y2]] of lines) {
      await page.mouse.move(cx + 40, cy + 40);
      await frames(page);
      await page.keyboard.type(String(x1));
      await page.keyboard.press("Tab");
      await page.keyboard.type(String(y1));
      await page.keyboard.press("Enter");
      await page.mouse.move(cx + 80, cy + 60);
      await frames(page);
      await page.keyboard.type(String(Math.round(Math.hypot(x2 - x1, y2 - y1) * 1e9) / 1e9));
      await page.keyboard.press("Tab");
      await page.keyboard.type(String(Math.round((Math.atan2(y2 - y1, x2 - x1) * 180) / Math.PI * 1e9) / 1e9));
      await page.keyboard.press("Enter");
    }
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    await button(page, "Fit").click();
    await settled(page);
  };

  await navigator.getByText("The part is empty").waitFor();
  await settled(page);

  // SKETCH on the XZ datum plane, its lines typed in the on-screen boxes.
  await sketchOn(page, /^datum:XZ/);
  await drawLines(page, [[[0,0],[20,0]],[[20,0],[20,30]],[[20,30],[12,30]],[[12,30],[12,60]],[[12,60],[0,60]],[[0,60],[0,0]]]);
  await shot("01-sketch");
  await finishSketch(page);
  await row("Sketch (1)").waitFor();

  await button(page, "Revolve").click();
  await dialog.getByText("Select Curve (0)").waitFor();
  await pick(page, /^sketch:1:/, 10);
  await dialog.getByText(/Select Curve \([1-9]/).waitFor();
  await dialog.getByLabel("Specify Vector Type").selectOption("zc");
  await field(page, "Start Angle", "0");
  await field(page, "End Angle", "360");
  await shot("02-revolve");
  await okAndWait(page, "Revolve (2)");
  await expectVolume(page, 51270.792106585, 0.01);

  await button(page, "Chamfer").click();
  await pickAt(page, [-12,0,60], /^edge:/, [0,0,0]);
  await dialog.getByText("Select Edge (1)").waitFor();
  await field(page, "Distance", "2");
  await shot("03-chamfer");
  await okAndWait(page, "Chamfer (3)");
  await expectVolume(page, 51128.373239623, 0.01);

  await button(page, "Edge Blend").click();
  await pickAt(page, [-20,0,30], /^edge:/, [0,0,0]);
  await dialog.getByText("Select Edge (1)").waitFor();
  await field(page, "Radius 1", "3");
  await shot("04-blend");
  await okAndWait(page, "Edge Blend (4)");
  await expectVolume(page, 50893.796290425, 0.01);
  await orient(page, "Trimetric");
  await settled(page);
  await shot("part");
  check((await navigator.locator('[data-state="failed"]').count()) === 0, "a feature failed");
}
