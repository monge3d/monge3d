// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, check, expectVolume, field, frames, more, okAndWait, pick, probe, screenOf, settled } from "./helpers.js";

/**
 * Move Object as it opens on the only body: the inferred vector is ZC, its Distance arrow stands on
 * the top of the block and reaches where the top goes. Dragging the head changes Distance by whole
 * millimetres, typing a Distance moves the arrow, a double-click on the head reverses it, Angle
 * shows a sphere on an arc about ZC; OK moves the block by the value dragged. Offset Face gets the
 * same arrow on its face.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function moveobjecthandle(page, shot) {
  const navigator = page.getByLabel("Part Navigator");
  const dialog = page.getByRole("dialog");
  await navigator.getByText("The part is empty").waitFor();
  await settled(page);

  await more(page, "Block");
  await field(page, "Length (XC)", "60");
  await field(page, "Width (YC)", "40");
  await field(page, "Height (ZC)", "20");
  await okAndWait(page, "Block (1)");
  await button(page, "Fit").click();
  await settled(page);

  await more(page, "Move Object");
  check((await dialog.getByLabel("Specify Vector Type").inputValue()) === "inferred", "the vector of Move Object is not inferred");
  let shaft = await shaftOf(page, 31, 10);
  check(same(shaft.tail, [30, 20, 20]), `the Distance arrow should stand on the top of the block at 30, 20, 20, it stands at ${shaft.tail}`);
  check(same(direction(shaft), [0, 0, 1]), `the Distance arrow should point along ZC, it points along ${direction(shaft)}`);
  await page.getByTestId("handle-label").filter({ hasText: "Distance 10" }).waitFor();
  await shot("opened");

  // Dragged up by about 15 mm on screen: the Distance follows on the whole millimetre.
  const distance = page.getByLabel("Distance", { exact: true });
  const [tail, tip] = [await screenOf(page, /** @type {[number, number, number]} */ (shaft.tail)), await screenOf(page, /** @type {[number, number, number]} */ (shaft.tip))];
  const perMm = [(tip.x - tail.x) / 10, (tip.y - tail.y) / 10];
  const unit = Math.hypot(...perMm);
  check(unit * 10 > 4, `the Distance arrow is ${unit * 10} px long on screen, too short to drag`);
  const grip = { x: tip.x + (perMm[0] / unit) * 6, y: tip.y + (perMm[1] / unit) * 6 };
  await page.mouse.move(grip.x, grip.y);
  await frames(page);
  check((await probe(page)) === "handle:31", `the head of the Distance arrow is not under the pointer at ${grip.x}, ${grip.y}`);
  await page.mouse.down();
  await page.mouse.move(grip.x + perMm[0] * 15.2, grip.y + perMm[1] * 15.2, { steps: 10 });
  await frames(page);
  await page.mouse.up();
  const dragged = Number(await distance.inputValue());
  check(Number.isInteger(dragged) && dragged >= 22 && dragged <= 28, `dragged up by 15 mm from 10, the Distance is ${dragged}`);
  await shaftOf(page, 31, dragged);
  await shot("dragged");

  // Typed, the arrow follows the field.
  await field(page, "Distance", "12");
  shaft = await shaftOf(page, 31, 12);
  await page.getByTestId("handle-label").filter({ hasText: "Distance 12" }).waitFor();

  // A double-click on the head reverses the vector: the arrow stands under the block, pointing down.
  const head = await screenOf(page, /** @type {[number, number, number]} */ (shaft.tip));
  const base = await screenOf(page, /** @type {[number, number, number]} */ (shaft.tail));
  const away = [head.x - base.x, head.y - base.y];
  const awayLength = Math.hypot(...away) || 1;
  await page.mouse.dblclick(head.x + (away[0] / awayLength) * 6, head.y + (away[1] / awayLength) * 6);
  await page.getByRole("checkbox", { name: "Reverse Direction" }).and(page.locator('[aria-checked="true"]')).waitFor();
  shaft = await shaftOf(page, 31, 12);
  check(same(direction(shaft), [0, 0, -1]) && same(shaft.tail, [30, 20, 0]), `reversed, the arrow should stand at 30, 20, 0 along -ZC, it stands at ${shaft.tail} along ${direction(shaft)}`);
  await shot("reversed");

  // Angle: a sphere on an arc about ZC through the middle of the block.
  await dialog.getByLabel("Motion", { exact: true }).selectOption("angle");
  await page.getByTestId("handle-label").filter({ hasText: "Angle 90" }).waitFor();
  await shot("angle");
  await dialog.getByLabel("Motion", { exact: true }).selectOption("distance");
  await shaftOf(page, 31, 12);
  await button(page, "OK").click();
  await navigator.getByText("Move Object (2)", { exact: true }).waitFor();
  await expectVolume(page, 48000);

  // Offset Face: the arrow on the face picked, along its normal.
  await more(page, "Offset Face");
  const area = await page.locator('[data-testid="viewport"]').boundingBox();
  check(area !== null, "no graphics window");
  await pick(page, /^face:/);
  await page.mouse.move(area.x + area.width - 30, area.y + area.height - 30);
  await shaftOf(page, 31, 1);
  await page.getByTestId("handle-label").filter({ hasText: "Offset 1" }).waitFor();
  await shot("offset-face");
  await page.keyboard.press("Escape");
}

/** @param {{ tail: number[], tip: number[] }} shaft */
function direction(shaft) {
  const length = Math.hypot(...shaft.tip.map((v, k) => v - shaft.tail[k])) || 1;
  return shaft.tip.map((v, k) => (v - shaft.tail[k]) / length);
}

/** @param {number[]} a @param {number[]} b */
function same(a, b) {
  return a.every((v, k) => Math.abs(v - b[k]) < 1e-3);
}

/**
 * Waits for the shaft of a distance handle to be `length` long, and returns it in model units.
 *
 * @param {import("playwright").Page} page
 * @param {number} id
 * @param {number} length
 */
async function shaftOf(page, id, length) {
  const handle = await page
    .waitForFunction(
      ([wanted, expected]) => {
        const shafts = JSON.parse(document.querySelector('[data-testid="viewport"]')?.getAttribute("data-handle-shafts") ?? "[]");
        const found = shafts.find((/** @type {{ id: number }} */ shaft) => shaft.id === wanted);
        return found && Math.abs(Math.hypot(...found.tip.map((/** @type {number} */ v, /** @type {number} */ k) => v - found.tail[k])) - expected) < 1e-3 ? found : null;
      },
      [id, length],
      { timeout: 5000 },
    )
    .catch(() => null);
  check(handle !== null, `the shaft of handle ${id} should be ${length} long`);
  return /** @type {{ tail: number[], tip: number[] }} */ (await handle.jsonValue());
}
