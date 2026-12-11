// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, check, clickAt, field, finishSketch, frames, more, okAndWait, pick, probe, screenOf, settled, sketchOn, tab, typePoint, viewportBox } from "./helpers.js";

/**
 * The handles of the feature dialogs that size something, on a 100 by 100 by 20 block: Edge Blend
 * radius, Chamfer distances, Draft angle, Shell thickness, Datum Plane offset (dragged), Offset
 * Surface along the normal the engine gives the face (reversed by a double-click), Thicken, Hole
 * diameter and depth, Pattern Feature pitch and count. Each value box follows its field.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function featurehandles(page, shot) {
  const navigator = page.getByLabel("Part Navigator");
  const dialog = page.getByRole("dialog");
  const label = (/** @type {string} */ text) => page.getByTestId("handle-label").filter({ hasText: text }).first().waitFor();
  const cancel = async () => {
    await button(page, "Cancel").click();
    await dialog.waitFor({ state: "detached" });
  };
  const select = (/** @type {string} */ name, /** @type {string} */ value) => dialog.getByLabel(name, { exact: true }).selectOption(value);
  const apart = async () => {
    await frames(page);
    const boxes = await page.getByTestId("handle-label").evaluateAll((all) => all.map((one) => one.getBoundingClientRect()).map((r) => [r.left, r.top, r.right, r.bottom]));
    for (let a = 0; a < boxes.length; a++)
      for (let b = a + 1; b < boxes.length; b++) {
        const [p, q] = [boxes[a], boxes[b]];
        check(p[2] <= q[0] || q[2] <= p[0] || p[3] <= q[1] || q[3] <= p[1], `the value boxes ${a} and ${b} overlap: ${p} and ${q}`);
      }
  };
  await navigator.getByText("The part is empty").waitFor();
  await settled(page);
  await more(page, "Block");
  await field(page, "Height (ZC)", "20");
  await okAndWait(page, "Block (1)");
  await button(page, "Fit").click();
  await settled(page);

  await button(page, "Edge Blend").click();
  await pick(page, /^edge:edge\(box:1:xmax\|box:1:ymin\)/, 8);
  await label("Radius 1 3");
  await field(page, "Radius 1", "6");
  await label("Radius 1 6");
  await shot("edge-blend");
  // A conic blend: Boundary Radius and Rho, then Boundary and Center.
  await select("Shape", "conic");
  await label("Boundary Radius 6");
  await label("Rho 0.5");
  await apart();
  await shot("edge-blend-conic");
  await select("Conic Method", "boundaryAndCenter");
  await label("Center Radius 3");
  await apart();
  await cancel();

  await button(page, "Chamfer").click();
  await pick(page, /^edge:edge\(box:1:xmin\|box:1:ymin\)/, 8);
  await label("Distance 2");
  await dialog.getByLabel("Cross Section", { exact: true }).selectOption("asymmetric");
  await label("Distance 1 2");
  await label("Distance 2 4");
  await apart();
  await shot("chamfer");
  await cancel();

  await button(page, "Draft").click();
  await pick(page, /^face:box:1:zmax/);
  await dialog.getByText("Select Stationary Face (1)").waitFor();
  await pick(page, /^face:box:1:ymin/);
  await label("Angle 1 10");
  await shot("draft");
  await cancel();

  // Draft of Edge type: the sphere at the stationary edge, from the draw direction ZC.
  await button(page, "Draft").click();
  await select("Type", "edges");
  await pick(page, /^edge:edge\(box:1:ymin\|box:1:zmin\)/, 8);
  await label("Angle 1 10");
  await shot("draft-edge");
  await cancel();

  await button(page, "Shell").click();
  await pick(page, /^face:box:1:zmax/);
  await label("Thickness 2");
  await shot("shell");
  await cancel();

  // Datum Plane At Distance: the arrow on the normal of the face, dragged on the whole millimetre.
  await button(page, "Datum Plane").click();
  await dialog.getByLabel("Type", { exact: true }).selectOption("atDistance");
  await pick(page, /^face:box:1:zmax/);
  await field(page, "Distance", "15");
  const shaft = await shaftOf(page, 86, 15);
  check(same(direction(shaft), [0, 0, 1]), `the Distance arrow should point along +Z, it points along ${direction(shaft)}`);
  await label("Distance 15");
  const [tail, tip] = [await screenOf(page, /** @type {[number, number, number]} */ (shaft.tail)), await screenOf(page, /** @type {[number, number, number]} */ (shaft.tip))];
  const perMm = [(tip.x - tail.x) / 15, (tip.y - tail.y) / 15];
  const unit = Math.hypot(...perMm);
  const grip = { x: tip.x + (perMm[0] / unit) * 6, y: tip.y + (perMm[1] / unit) * 6 };
  await page.mouse.move(grip.x, grip.y);
  await frames(page);
  check((await probe(page)) === "handle:86", `the head of the Distance arrow is not under the pointer at ${grip.x}, ${grip.y}`);
  await page.mouse.down();
  await page.mouse.move(grip.x + perMm[0] * 10.2, grip.y + perMm[1] * 10.2, { steps: 10 });
  await frames(page);
  await page.mouse.up();
  const dragged = Number(await page.getByLabel("Distance", { exact: true }).inputValue());
  check(Number.isInteger(dragged) && dragged >= 20 && dragged <= 30, `dragged up by 10 mm from 15, the Distance is ${dragged}`);
  await shaftOf(page, 86, dragged);
  await shot("datum-plane");
  await cancel();

  // Hole on a point of a sketch on the top face: the diameter across the axis, the depth along it.
  const box = await viewportBox(page);
  await sketchOn(page, /^face:box:1:zmax/);
  await button(page, "Point").click();
  await clickAt(page, box.cx - 40, box.cy - 30);
  await finishSketch(page);
  await button(page, "Hole").click();
  await pick(page, /^sketch:2:point:/, 10);
  await label("Diameter 8");
  await dialog.getByLabel("Depth Limit", { exact: true }).selectOption("value");
  await label("Depth 10");
  await apart();
  await shot("hole");
  await select("Form", "counterbored");
  await label("C-Bore Diameter 14");
  await label("C-Bore Depth 5");
  await apart();
  await shot("hole-counterbore");
  await select("Form", "countersunk");
  await label("C-Sink Diameter 14");
  await label("C-Sink Angle 90");
  await apart();
  await shot("hole-countersink");
  await select("Form", "simple");
  await okAndWait(page, "Simple Hole (3)");

  // Pattern Feature of the hole along XC: the pitch on the last instance, the count one pitch past it.
  await navigator.getByText("Simple Hole (3)", { exact: true }).click();
  await button(page, "Pattern Feature").click();
  await dialog.getByLabel("Specify Vector Type").first().selectOption("xc");
  await label("Pitch 10");
  await label("Count 2");
  await field(page, "Count 1", "3");
  await shaftOf(page, 91, 20);
  await label("Count 3");
  await shot("pattern");
  // The same pattern about ZC: the span, then the count and the pitch.
  await select("Layout", "circular");
  await dialog.getByLabel("Specify Vector Type").first().selectOption("zc");
  await typePoint(page, "Specify Point", [0, 0, 0], dialog);
  await label("Span 360");
  await select("Spacing", "countAndPitch");
  await label("Pitch 90");
  await label("Count 4");
  await apart();
  await shot("pattern-circular");
  await cancel();
  // Offset Surface: the side is the normal of the face; a double-click on the head turns it round.
  await tab(page, "Surface");
  await more(page, "Offset Surface");
  await pick(page, /^face:box:1:zmax/);
  let offset = await shaftOf(page, 89, 5);
  check(same(direction(offset), [0, 0, 1]) && Math.abs(offset.tail[2] - 20) < 1e-3, `the Offset arrow should stand on the top face along +Z, it stands at ${offset.tail} along ${direction(offset)}`);
  await label("Offset 1 5");
  await shot("offset-surface");
  const [base, head] = [await screenOf(page, /** @type {[number, number, number]} */ (offset.tail)), await screenOf(page, /** @type {[number, number, number]} */ (offset.tip))];
  const away = [head.x - base.x, head.y - base.y];
  const awayLength = Math.hypot(...away) || 1;
  await page.mouse.dblclick(head.x + (away[0] / awayLength) * 6, head.y + (away[1] / awayLength) * 6);
  await page.getByRole("checkbox", { name: "Reverse Direction" }).and(page.locator('[aria-checked="true"]')).waitFor();
  offset = await shaftOf(page, 89, 5);
  check(same(direction(offset), [0, 0, -1]), `reversed, the Offset arrow should point along -Z, it points along ${direction(offset)}`);
  await page.getByRole("checkbox", { name: "Reverse Direction" }).click();
  await shaftOf(page, 89, 5);
  await okAndWait(page, "Offset Surface (4)");

  // Thicken the sheet made: two arrows along its normal, Offset 2 at zero.
  await more(page, "Thicken");
  await pick(page, /^face:offsetSurface:4:/);
  await label("Offset 1 2");
  await label("Offset 2 0");
  await apart();
  await shot("thicken");
  await cancel();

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
