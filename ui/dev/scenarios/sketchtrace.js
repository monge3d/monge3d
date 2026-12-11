// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { check, clickAt, cue, field, frames, more, okAndWait, orient, screenOf, settled, sketchOn, status, viewportBox } from "./helpers.js";

/**
 * Drawing in a sketch: formulas typed in the on-screen boxes, which stay at the pointer and in the
 * window; a Profile started on typed coordinates and closed there, Undo and the arc's Radius and
 * Sweep Angle in its chain; the diameter a circle keeps; the Intersection snap; a dimension placed by
 * the dimension command rounded, and a proposed one drawn as a preview; then curves drawn on a face.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function sketchtrace(page, shot) {
  /** @type {number} */
  let z = 0;
  const at = async (/** @type {number} */ x, /** @type {number} */ y) => {
    const p = await screenOf(page, [x, y, z]);
    return /** @type {[number, number]} */ ([p.x, p.y]);
  };
  const moveTo = async (/** @type {number} */ x, /** @type {number} */ y) => {
    await page.mouse.move(...(await at(x, y)), { steps: 3 });
    await frames(page);
  };
  const clickModel = async (/** @type {number} */ x, /** @type {number} */ y) => clickAt(page, ...(await at(x, y)));
  const input = page.getByLabel("On-screen input");
  const fields = async () => ((await input.count()) > 0 ? (await input.innerText()).replace(/\s+/g, " ").trim() : "");
  const curves = async () => Number((await page.getByLabel("Sketch Navigator").innerText()).match(/Curves and Points\s*\((\d+)\)/)?.[1] ?? "0");
  const dimension = (/** @type {string} */ text) => page.getByRole("button", { name: `Dimension ${text}`, exact: true });
  const escape2 = async () => {
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    await frames(page);
  };

  await page.getByLabel("Part Navigator").getByText("The part is empty").waitFor();
  await sketchOn(page, /^datum:XY/);
  const view = await viewportBox(page);

  // A formula in a box is computed: 50/2 is a diameter of 25; the box stays by the pointer, which is in the window.
  await page.keyboard.press("o");
  await moveTo(-20, 30);
  await page.keyboard.type("-40");
  await page.keyboard.press("Tab");
  await page.keyboard.type("30");
  await page.keyboard.press("Enter");
  await page.keyboard.type("50/2");
  await frames(page);
  check((await fields()).includes("50/2"), `the Diameter box should read the formula as typed: ${await fields()}`);
  const box = await input.boundingBox();
  check(box !== null && box.x < view.x + view.width && box.y < view.y + view.height, `the boxes should be in the window: ${JSON.stringify(box)}`);
  await page.keyboard.press("Enter");
  await dimension("25").waitFor({ timeout: 4000 });

  // The diameter is kept and shown; a click on the centre of a circle asks for another one, never a circle laid over it.
  await moveTo(40, 30);
  check(/Diameter 25\.000/.test(await fields()), `the kept diameter should show in its box: ${await fields()}`);
  await shot("kept-diameter-shown");
  await clickModel(40, 30);
  await settled(page);
  check((await curves()) === 1 + 1, `a click away from any centre should make a second Ø25: ${await curves()} curves`);
  await clickModel(40, 30);
  await frames(page);
  check(/^Diameter/.test(await fields()) && (await curves()) === 2, `a click on the centre of a circle should ask for a diameter: ${await fields()}, ${await curves()} curves`);
  await moveTo(46, 30);
  await page.keyboard.type("6");
  await page.keyboard.press("Enter");
  await dimension("6").waitFor({ timeout: 4000 });
  await shot("concentric-hole");
  await page.keyboard.press("Escape");
  await frames(page);
  check(!/Diameter/.test(await fields()), `Escape should release the kept diameter: ${await fields()}`);
  await escape2();

  // A Profile started by typing 0, 0 starts on the origin and closes on it.
  await page.keyboard.press("z");
  await moveTo(-60, -20);
  await page.keyboard.type("0");
  await page.keyboard.press("Tab");
  await page.keyboard.type("0");
  await page.keyboard.press("Enter");
  await page.keyboard.type("100");
  await page.keyboard.press("Tab");
  await page.keyboard.type("0");
  await frames(page);
  const typed = await input.boundingBox();
  check(typed !== null && typed.x + typed.width <= view.x + view.width, `the Length and Angle boxes should stay in the window: ${JSON.stringify(typed)}`);
  await shot("typed-length-boxes-in-window");
  await page.keyboard.press("Enter");
  await page.keyboard.type("60");
  await page.keyboard.press("Tab");
  await page.keyboard.type("90");
  await page.keyboard.press("Enter");
  await frames(page);
  check(/^Length -?\d+\.\d{3} Angle \d+\.\d{3}$/.test(await fields()), `the live values should show three decimals: ${await fields()}`);
  await clickModel(0, 0);
  await settled(page);
  check(/first point/.test(await cue(page)), `the click on the start should close the chain: ${await cue(page)}`);
  await shot("plate-closed-on-origin");
  await escape2();

  // Undo inside a chain takes the last curve away and goes on from the end before it.
  const before = await curves();
  await page.keyboard.press("z");
  await clickModel(-80, -60);
  await clickModel(-50, -60);
  await settled(page);
  await clickModel(-50, -40);
  await settled(page);
  await page.keyboard.press("Control+z");
  await settled(page);
  check((await curves()) === before + 1 && !/first point/.test(await cue(page)), `Undo should keep the chain: ${await curves()} curves, ${await cue(page)}`);
  await moveTo(-70, -40);
  await shot("undo-in-chain");

  // The arc of the chain takes a radius and a sweep angle; the quadrant it leaves by is shown.
  await page.getByRole("group", { name: "Object Type" }).getByRole("button", { name: "Arc" }).click();
  await moveTo(-70, -40);
  check(!/^Radius \d/.test(await fields()), `no arc should be chosen before the cursor has left the symbol: ${await fields()}`);
  await moveTo(-50, -60);
  await moveTo(-44, -60);
  await moveTo(-44, -54);
  check(/^Radius .* Sweep Angle /.test(await fields()), `the arc should ask for its radius and sweep angle: ${await fields()}`);
  await shot("arc-quadrant-and-sweep");
  await page.keyboard.type("10");
  await page.keyboard.press("Tab");
  await page.keyboard.type("180");
  await page.keyboard.press("Enter");
  await dimension("10").waitFor({ timeout: 4000 });
  await shot("arc-typed-radius-sweep");
  await escape2();

  // A negative length gives the direction; the dimension is positive. The first point is clear of the dialog, open at the top left (decision 668).
  await page.keyboard.press("l");
  await clickModel(-40, 60);
  await page.keyboard.type("-20");
  await page.keyboard.press("Tab");
  await page.keyboard.type("0");
  await page.keyboard.press("Enter");
  await dimension("20").waitFor({ timeout: 4000 });
  check((await dimension("-20").count()) === 0, "a negative length should not show a negative dimension");

  // Two lines crossing at (-43.75, -18.125): the crossing attracts as an Intersection.
  await clickModel(-60, -10);
  await clickModel(-20, -30);
  await clickModel(-55, -35);
  await clickModel(-35, -5);
  await moveTo(-43.6, -18.0);
  await frames(page);
  const snap = page.getByRole("status", { name: "Snap: Intersection" });
  check((await snap.count()) === 1, "the crossing of two lines should be an Intersection snap");
  await escape2();

  // A dimension placed by the dimension command takes the rounded value; a click on the Y axis places it.
  await page.keyboard.press("d");
  await clickModel(-50, -10 - 5);
  await clickModel(0, -60);
  await settled(page);
  const valueBox = page.getByLabel("Dimension value");
  await valueBox.waitFor({ timeout: 4000 });
  const value = await valueBox.inputValue();
  check(/^\d+(\.\d)?$/.test(value), `the placed dimension should be rounded: ${value}`);
  await page.keyboard.press("Escape");
  await escape2();

  // A proposed dimension is drawn as a preview, with the value a click gives it.
  const [sx, sy] = await at(-40, -12.5);
  await clickAt(page, sx, sy);
  const proposed = page.getByRole("button", { name: /^Proposed Dimension / });
  await proposed.waitFor({ timeout: 4000 });
  const label = (await proposed.getAttribute("aria-label")) ?? "";
  check(/^Proposed Dimension \d+(\.\d)?$/.test(label), `the proposal should show its rounded value: ${label}`);
  await shot("proposed-dimension-preview");
  await page.keyboard.press("Escape");
  check(/if the found relations are kept|fully constrained|needs \d+ constraints?$/.test(await status(page)), `status: ${await status(page)}`);
  await page.keyboard.press("Control+q");
  await settled(page);

  // Curves drawn on the top face of a block keep their contrast; the dialog leaves the curves clear.
  await more(page, "Block");
  await field(page, "Length (XC)", "80");
  await field(page, "Width (YC)", "60");
  await field(page, "Height (ZC)", "40");
  await okAndWait(page, "Block (2)");
  await orient(page, "Trimetric");
  await settled(page);
  await sketchOn(page, /^face:box:\d+:zmax/);
  z = 40;
  await page.keyboard.press("z");
  await clickModel(10, 10);
  await clickModel(50, 10);
  const last = await at(50, 10);
  await page.mouse.move(last[0], last[1]);
  await page.mouse.down();
  await page.mouse.move(last[0] + 25, last[1], { steps: 5 });
  await page.mouse.up();
  await moveTo(58, 20);
  await moveTo(50, 30);
  await shot("tangent-arc-on-face");
  await clickModel(50, 30);
  await settled(page);
  check((await curves()) === 2, `the press and drag on the end of the line should have made an arc: ${await curves()} curves`);
  await moveTo(50.4, 55);
  check((await page.getByRole("status", { name: "Inferred: vertical" }).count()) === 1, "a line drawn upwards should show the inferred vertical");
  await shot("line-on-face-vertical-glyph");
  await escape2();
}
