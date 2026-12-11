// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, check, expectVolume, field, frames, hoverUntil, more, okAndWait, pick, probe, screenOf, settled } from "./helpers.js";

/**
 * Move Face as it opens: the face picked keeps the selection colour while the dialog is open, the
 * vector is the outward normal of that face without being asked for, and the Distance handle
 * stands on the face along it. Dragging the handle changes Distance and the preview; Distance-Angle
 * adds a sphere for the angle; the part built is the one the dragged value describes. Offset Region
 * gives the same arrow. Pulled into the part past zero and back a step at a time, the value follows the pointer and the arrow turns round once each way.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function movefacehandle(page, shot) {
  const navigator = page.getByLabel("Part Navigator");
  const dialog = page.getByRole("dialog");
  const viewport = page.locator('[data-testid="viewport"]');
  await navigator.getByText("The part is empty").waitFor();
  await settled(page);

  await more(page, "Block");
  await field(page, "Length (XC)", "60");
  await field(page, "Width (YC)", "40");
  await field(page, "Height (ZC)", "20");
  await okAndWait(page, "Block (1)");
  await button(page, "Fit").click();
  await settled(page);

  // Preselection: the face under the cursor is lit before it is picked.
  await button(page, "Move Face").click();
  await hoverUntil(page, /^face:/);
  await frames(page);
  check(((await viewport.getAttribute("data-highlight-bounds")) ?? "") !== "", "the face under the cursor is not preselected");
  await shot("preselected");

  const at = await pick(page, /^face:/);
  await dialog.getByLabel("Motion", { exact: true }).selectOption("distance");
  const area = await viewport.boundingBox();
  check(area !== null, "no graphics window");
  const empty = { x: area.x + area.width - 30, y: area.y + area.height - 30 };
  await page.mouse.move(empty.x, empty.y);
  await page.waitForTimeout(800);
  const bounds = ((await viewport.getAttribute("data-highlight-bounds")) ?? "").split(",").map(Number);
  check(bounds.length === 6, "the face picked is not highlighted once the cursor has left it");
  const extent = [0, 1, 2].map((k) => bounds[k + 3] - bounds[k]);
  const flat = extent.findIndex((size) => size < 1e-3);
  check(flat >= 0, `the highlight should be one planar face of the block, it spans ${extent}`);
  const middle = [30, 20, 10];
  const outward = [0, 0, 0];
  outward[flat] = bounds[flat] > middle[flat] ? 1 : -1;

  // The vector is the face, its outward normal; the handle stands on the face along it.
  check((await dialog.getByLabel("Specify Vector Type").inputValue()) === "inferred", "the vector of Move Face is not inferred");
  const shaft = await shaftOf(page, 31, 5);
  const direction = shaft.tip.map((v, k) => (v - shaft.tail[k]) / 5);
  check(direction.every((v, k) => Math.abs(v - outward[k]) < 1e-3), `the Distance handle should point along ${outward}, it points along ${direction}`);
  check(Math.abs(shaft.tail[flat] - bounds[flat]) < 1e-3, `the Distance handle should start on the face at ${bounds[flat]}, it starts at ${shaft.tail[flat]}`);
  check((await viewport.getAttribute("data-preview")) === "tool", "Move Face has no preview once the face is picked");
  const previewBefore = await viewport.getAttribute("data-preview-bounds");
  await shot("picked");

  await pullInSteps(page, 31, shaft, direction);
  await dragHandle(page, 31, at);
  const distance = Number(await page.getByLabel("Distance", { exact: true }).inputValue());
  check(Number.isInteger(distance) && distance !== 5, `the Distance handle dragged gave ${distance}`);
  await shaftOf(page, 31, Math.abs(distance));
  await page.waitForFunction((before) => {
    const host = document.querySelector('[data-testid="viewport"]');
    return host?.getAttribute("data-preview") === "tool" && host.getAttribute("data-preview-bounds") !== before;
  }, previewBefore);
  check(((await viewport.getAttribute("data-highlight-bounds")) ?? "") === bounds.join(","), "the face picked lost its highlight during the drag");
  await shot("dragged");
  // Distance-Angle: the vector of the turn is the face too, and a sphere turns the angle about it.
  await dialog.getByLabel("Motion", { exact: true }).selectOption("distanceAngle");
  await page.getByTestId("handle-label").filter({ hasText: "Angle 0" }).waitFor();
  await shaftOf(page, 31, Math.abs(distance));
  await shot("distance-angle");
  await button(page, "OK").click();
  await navigator.getByText("Move Face (2)", { exact: true }).waitFor();
  await expectVolume(page, volumeAfter(flat, distance));

  // Offset Region: the arrow along the normal of the face picked.
  await button(page, "Offset Region").click();
  await pick(page, /^face:/);
  await page.mouse.move(empty.x, empty.y);
  await page.waitForTimeout(600);
  check(((await viewport.getAttribute("data-highlight-bounds")) ?? "") !== "", "the face picked for Offset Region is not highlighted");
  await shaftOf(page, 31, 2);
  await shot("offset-region");
  await page.keyboard.press("Escape");
}

/**
 * The volume of the 60 x 40 x 20 block once the face across axis `flat` has moved out by `distance`.
 *
 * @param {number} flat
 * @param {number} distance
 */
function volumeAfter(flat, distance) {
  const sizes = [60, 40, 20];
  sizes[flat] += distance;
  return sizes[0] * sizes[1] * sizes[2];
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

/**
 * Finds the head of a handle near its label and drags it away from the face, `from` being a point of that face on screen.
 *
 * @param {import("playwright").Page} page
 * @param {number} id
 * @param {{ x: number, y: number }} from
 */
async function dragHandle(page, id, from) {
  const label = await page.getByTestId("handle-label").filter({ hasText: /^Distance / }).boundingBox();
  check(label !== null, "no Distance handle label");
  const [tipX, tipY] = [label.x - 14, label.y - 8];
  for (let r = 0; r <= 30; r += 3) {
    for (let k = 0; k < Math.max(1, r * 2); k++) {
      const [x, y] = [tipX + r * Math.cos((k * Math.PI) / Math.max(1, r)), tipY + r * Math.sin((k * Math.PI) / Math.max(1, r))];
      await page.mouse.move(x, y);
      await frames(page);
      if ((await probe(page)) !== `handle:${id}`) continue;
      const away = [x - from.x, y - from.y];
      const norm = Math.hypot(...away) || 1;
      await page.mouse.down();
      await page.mouse.move(x + (away[0] / norm) * 60, y + (away[1] / norm) * 60, { steps: 12 });
      await frames(page);
      await page.mouse.up();
      return;
    }
  }
  check(false, "the Distance handle could not be found near its label");
}

/**
 * Pulls the Distance handle into the part past zero and back out to where it was, in small steps
 * without letting go, and checks that every value read and every arrow drawn meanwhile follows the
 * pointer: down, then up, the arrow turning round where the value changes sign and nowhere else.
 *
 * @param {import("playwright").Page} page
 * @param {number} id
 * @param {{ tail: number[], tip: number[] }} shaft
 * @param {number[]} direction
 */
async function pullInSteps(page, id, shaft, direction) {
  const viewport = page.locator('[data-testid="viewport"]');
  const distance = page.getByLabel("Distance", { exact: true });
  const start = Number(await distance.inputValue());
  check(start > 0, `the pull starts from a positive Distance, not ${start}`);
  const [tail, tip] = [await screenOf(page, /** @type {[number, number, number]} */ (shaft.tail)), await screenOf(page, /** @type {[number, number, number]} */ (shaft.tip))];
  const length = Math.hypot(tip.x - tail.x, tip.y - tail.y);
  check(length > 4, `the Distance handle is ${length} px long on screen, too short to pull`);
  // One step is one and a half millimetre on screen; fourteen of them take the face 16 mm in.
  const step = [((tip.x - tail.x) / start) * 1.5, ((tip.y - tail.y) / start) * 1.5];
  const stepLength = Math.hypot(...step);
  // Every arrow drawn during the pull, not only those seen between steps, as its signed length along `direction`.
  await viewport.evaluate(
    (host, [wanted, axis]) => {
      const seen = /** @type {number[]} */ ([]);
      /** @type {any} */ (window).__pullSeen = seen;
      /** @type {any} */ (window).__pullObserver = new window.MutationObserver(() => {
        const found = JSON.parse(host.getAttribute("data-handle-shafts") ?? "[]").find((/** @type {{ id: number }} */ one) => one.id === wanted);
        if (found) seen.push(found.tip.reduce((/** @type {number} */ sum, /** @type {number} */ v, /** @type {number} */ k) => sum + (v - found.tail[k]) * axis[k], 0));
      });
      /** @type {any} */ (window).__pullObserver.observe(host, { attributes: true, attributeFilter: ["data-handle-shafts"] });
    },
    /** @type {[number, number[]]} */ ([id, direction]),
  );
  const grip = { x: tip.x + (step[0] / stepLength) * 6, y: tip.y + (step[1] / stepLength) * 6 };
  await page.mouse.move(grip.x, grip.y);
  await frames(page);
  check((await probe(page)) === `handle:${id}`, `the head of the Distance handle is not under the pointer at ${grip.x}, ${grip.y}`);
  await page.mouse.down();
  const values = [];
  for (const k of [...Array.from({ length: 14 }, (_, n) => -(n + 1)), ...Array.from({ length: 14 }, (_, n) => n - 13)]) {
    await page.mouse.move(grip.x + step[0] * k, grip.y + step[1] * k);
    if (k % 4 === 0) await page.waitForTimeout(150);
    else await frames(page);
    values.push(Number(await distance.inputValue()));
  }
  await page.waitForTimeout(400);
  await frames(page);
  values.push(Number(await distance.inputValue()));
  await page.mouse.up();
  await frames(page);
  const drawn = /** @type {number[]} */ (
    await page.evaluate(() => {
      /** @type {any} */ (window).__pullObserver.disconnect();
      return /** @type {any} */ (window).__pullSeen;
    })
  );
  const downThenUp = (/** @type {number[]} */ list) => {
    const lowest = list.indexOf(Math.min(...list));
    return list.every((value, k) => k === 0 || (k <= lowest ? value <= list[k - 1] + 1e-6 : value >= list[k - 1] - 1e-6));
  };
  const said = (/** @type {number[]} */ list) => list.map((value) => Number(value.toFixed(2))).join(", ");
  check(downThenUp(values), `pulled in and out again from ${start}, the Distance went ${said(values)}`);
  check(Math.min(...values) < 0 && values[values.length - 1] === start, `pulled 21 mm in from ${start} and back, the Distance went ${said(values)}`);
  check(drawn.length > 0 && downThenUp(drawn), `during the pull the arrow went ${said(drawn)}`);
  check(Math.min(...drawn) < 0, `the arrow did not turn round when the Distance went below zero: ${said(drawn)}`);
}
