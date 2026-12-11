// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, check, clickAt, expectStatus, expectVolume, finishSketch, frames, hoverUntil, pick, probe, screenOf, settled, sketchOn, typeDimension, viewportBox } from "./helpers.js";

/**
 * Drag handles on feature dialogs: the End arrow of Extrude and the Distance arrow of
 * Move Face are dragged in the graphics window, their on-screen value and the dialog field follow
 * on whole millimetres, and the part built is the one the dragged value describes. The End
 * sphere of Revolve turns its angle on whole degrees.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function handles(page, shot) {
  const navigator = page.getByLabel("Part Navigator");
  const dialog = page.getByRole("dialog");
  await navigator.getByText("The part is empty").waitFor();
  await settled(page);

  // A 50 by 80 rectangle on XY.
  await sketchOn(page, /^datum:XY/);
  const box = await viewportBox(page);
  await button(page, "Rectangle").click();
  await page.mouse.move(box.cx + 3, box.cy - 2);
  await frames(page);
  await page.getByRole("status", { name: "Snap: Existing Point" }).waitFor();
  await clickAt(page, box.cx + 3, box.cy - 2);
  await page.mouse.move(box.cx + 130, box.cy - 70);
  await frames(page);
  await clickAt(page, box.cx + 200, box.cy - 120);
  await button(page, "Quick Dimension").click();
  await clickAt(page, box.cx + 200, box.cy - 60);
  await clickAt(page, box.cx + 270, box.cy - 60);
  await typeDimension(page, "50");
  // The first dimension scales the sketch and fits the view again: the top side is found where it is drawn now,
  // clear of the X axis that runs along the bottom one.
  const side = await screenOf(page, [40, 50, 0]);
  const above = await screenOf(page, [40, 65, 0]);
  await clickAt(page, side.x, side.y);
  await clickAt(page, above.x, above.y);
  await typeDimension(page, "80");
  await expectStatus(page, "Sketch is fully constrained");
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await finishSketch(page);
  await navigator.getByText("Sketch (1)", { exact: true }).waitFor();

  // Extrude: the End handle is dragged up from 30.
  await navigator.getByText("Sketch (1)", { exact: true }).click();
  await button(page, "Extrude").click();
  await page.getByText("Select Curve (1)").waitFor();
  await page.getByLabel("End Distance").fill("30");
  await page.waitForTimeout(600);
  await button(page, "Fit").click();
  await settled(page);
  await page.getByTestId("handle-label").filter({ hasText: "End 30" }).waitFor();
  await shot("extrude-handle");
  const viewport = page.getByTestId("viewport");
  const atThirty = await shaftOf(page, 1, 30);
  // The preview and the field follow the drag before the button is released.
  check((await viewport.getAttribute("data-preview-extent")) !== null, "Extrude should show a preview before the drag");
  await dragHandle(page, "End", 1, -70, 0, {
    hovered: async () => {
      await page.waitForFunction(() => document.querySelector('[data-testid="viewport"]')?.getAttribute("data-hovered-handle") === "1");
      await frames(page);
      await shot("extrude-handle-hovered");
      await viewport.evaluate((node) => {
        const seen = /** @type {{ previewsWhileDragged?: number }} */ (window);
        seen.previewsWhileDragged = 0;
        new window.MutationObserver(() => seen.previewsWhileDragged++).observe(node, { attributes: true, attributeFilter: ["data-preview-extent"] });
      });
    },
    held: async (x, y) => {
      const previews = await page.evaluate(() => /** @type {{ previewsWhileDragged?: number }} */ (window).previewsWhileDragged ?? 0);
      console.log(`handles: ${previews} previews drawn during a drag of 24 moves in about 0.7 s`);
      check(previews >= 2, `the preview should follow the drag before release, it changed ${previews} times`);
      const during = Number(await page.getByLabel("End Distance").inputValue());
      check(during > 30, `the End Distance field should follow the drag before release, it reads ${during}`);
      // One more move, and the extent read in the same task: no engine answer can come in between,
      // so a change there is the tool body stretched in place.
      const [before, after] = await viewport.evaluate(
        (node, [px, py]) => {
          const was = node.getAttribute("data-preview-extent");
          node.ownerDocument.elementFromPoint(px, py)?.dispatchEvent(new window.PointerEvent("pointermove", { clientX: px, clientY: py - 20, buttons: 1, pointerId: 1, bubbles: true }));
          return [was, node.getAttribute("data-preview-extent")];
        },
        [x, y],
      );
      check(before !== after, `the preview should be stretched at the move itself, it stayed ${before}`);
      await frames(page);
      // The tool body is stretched to the field at once, without waiting for the engine.
      const height = Number((await viewport.getAttribute("data-preview-extent"))?.split(",")[2]);
      const field = Number(await page.getByLabel("End Distance").inputValue());
      check(Math.abs(height - field) < 0.05, `the preview held during the drag should be ${field} high, it is ${height}`);
      await shot("extrude-handle-dragging");
    },
  });
  const end = Number(await page.getByLabel("End Distance").inputValue());
  check(Number.isInteger(end) && end > 30, `the End handle dragged up gave ${end}`);
  await page.getByTestId("handle-label").filter({ hasText: `End ${end}` }).waitFor();
  await page.waitForTimeout(600);
  await shot("extrude-handle-dragged");
  const dragged = await shaftOf(page, 1, end);
  sameTail(atThirty, dragged, "End");

  // The value box of the handle takes a typed distance.
  await clickBox(page, "End");
  const typed = page.getByLabel("End handle value");
  check((await typed.inputValue()) === String(end), `the End handle box should start from the field's text ${end}, it reads ${await typed.inputValue()}`);
  await typed.fill("40");
  await typed.press("Enter");
  await page.getByTestId("handle-label").filter({ hasText: "End 40" }).waitFor();
  check((await page.getByLabel("End Distance").inputValue()) === "40", "the value typed in the handle box did not reach End Distance");
  sameTail(atThirty, await shaftOf(page, 1, 40), "End");
  await page.waitForTimeout(600);
  await shot("extrude-handle-typed");
  // Dragged down, the shaft shortens on the same tail.
  await dragHandle(page, "End", 1, 25);
  const shorter = Number(await page.getByLabel("End Distance").inputValue());
  check(Number.isInteger(shorter) && shorter > 0 && shorter < 40, `the End handle dragged down from 40 gave ${shorter}`);
  sameTail(atThirty, await shaftOf(page, 1, shorter), "End");
  await page.getByLabel("End Distance").fill(String(end));
  await page.getByTestId("handle-label").filter({ hasText: `End ${end}` }).waitFor();
  await button(page, "OK").click();
  await navigator.getByText("Extrude (2)", { exact: true }).waitFor();
  await settled(page);
  await expectVolume(page, 50 * 80 * end);

  // Move Face: the top face along ZC, its Distance handle dragged up from 5.
  await button(page, "Move Face").click();
  await pick(page, /^face:extrude:2:end/);
  await dialog.getByLabel("Specify Vector Type").selectOption("zc");
  await page.getByLabel("Distance", { exact: true }).fill("5");
  await page.waitForTimeout(600);
  await page.getByTestId("handle-label").filter({ hasText: "Distance 5" }).waitFor();
  await shot("move-face-handle");
  const atFive = await shaftOf(page, 31, 5);
  await dragHandle(page, "Distance", 31, -50);
  const distance = Number(await page.getByLabel("Distance", { exact: true }).inputValue());
  check(Number.isInteger(distance) && distance > 5, `the Distance handle dragged up gave ${distance}`);
  await page.waitForTimeout(600);
  await shot("move-face-handle-dragged");
  sameTail(atFive, await shaftOf(page, 31, distance), "Distance");
  // Over its value box the handle stays lit; Enter on the unchanged text closes the box and writes nothing.
  const distanceBox = await page.getByTestId("handle-label").filter({ hasText: /^Distance / }).boundingBox();
  check(distanceBox !== null, "no Distance handle label");
  await page.mouse.move(distanceBox.x + distanceBox.width / 2, distanceBox.y + distanceBox.height / 2);
  await page.waitForFunction(() => document.querySelector('[data-testid="viewport"]')?.getAttribute("data-hovered-handle") === "31");
  await clickBox(page, "Distance");
  const distanceTyped = page.getByLabel("Distance handle value");
  check((await distanceTyped.inputValue()) === String(distance), `the Distance handle box should start from ${distance}`);
  await frames(page);
  await shot("move-face-handle-box");
  await distanceTyped.press("Enter");
  await distanceTyped.waitFor({ state: "detached" });
  check(Number(await page.getByLabel("Distance", { exact: true }).inputValue()) === distance, "Enter on the unchanged handle box changed Distance");
  check(Math.abs(atFive.tail[2] - end) < 1e-3, `the Distance handle should start on the top face at ${end}, it starts at ${atFive.tail[2]}`);
  await button(page, "OK").click();
  await navigator.getByText("Move Face (3)", { exact: true }).waitFor();
  await settled(page);
  await expectVolume(page, 50 * 80 * (end + distance));
  // Once the dialog is closed, the handle is gone and the faces are designated again.
  check((await page.getByTestId("handle-label").count()) === 0, "a handle label outlived its dialog");
  await hoverUntil(page, /^face:/);
  await shot("handles-gone");

  // Revolve: a sphere on the arc of each limit; the End angle follows its drag on whole degrees.
  await navigator.getByText("Sketch (1)", { exact: true }).click();
  await button(page, "Revolve").click();
  await page.getByText("Select Curve (1)").waitFor();
  await dialog.getByLabel("Specify Vector Type").selectOption("yc");
  await page.getByLabel("End Angle").fill("90");
  await page.waitForTimeout(600);
  await page.getByTestId("handle-label").filter({ hasText: "End 90" }).waitFor();
  await shot("revolve-handle");
  await dragHandle(page, "End", 1, 0, 70);
  const angle = Number(await page.getByLabel("End Angle").inputValue());
  check(Number.isInteger(angle) && angle !== 90, `the End sphere of Revolve dragged gave ${angle}`);
  await page.getByTestId("handle-label").filter({ hasText: `End ${angle}` }).waitFor();
  await page.waitForTimeout(600);
  await shot("revolve-handle-dragged");
  await button(page, "Cancel").click();
}

/**
 * The tail and tip of a linear handle as the viewport drew it, checked to be `length` apart.
 *
 * @param {import("playwright").Page} page
 * @param {number} id
 * @param {number} length
 * @returns {Promise<{ tail: number[], tip: number[] }>}
 */
async function shaftOf(page, id, length) {
  const handle = await page.waitForFunction(
    ([wanted, expected]) => {
      const shafts = JSON.parse(document.querySelector('[data-testid="viewport"]')?.getAttribute("data-handle-shafts") ?? "[]");
      const found = shafts.find((/** @type {{ id: number }} */ shaft) => shaft.id === wanted);
      return found && Math.abs(Math.hypot(...found.tip.map((/** @type {number} */ v, /** @type {number} */ k) => v - found.tail[k])) - expected) < 1e-3 ? found : null;
    },
    [id, length],
    { timeout: 5000 },
  ).catch(() => null);
  check(handle !== null, `the shaft of handle ${id} should be ${length} long`);
  return /** @type {{ tail: number[], tip: number[] }} */ (await handle.jsonValue());
}

/**
 * Opens the value box of a handle with a left click: the box lets the pointer through to the canvas, which takes that click.
 *
 * @param {import("playwright").Page} page
 * @param {string} name
 */
async function clickBox(page, name) {
  const box = await page.getByTestId("handle-label").filter({ hasText: new RegExp(`^${name} `) }).boundingBox();
  check(box !== null, `no ${name} handle label`);
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
}

/**
 * @param {{ tail: number[] }} before
 * @param {{ tail: number[] }} after
 * @param {string} name
 */
function sameTail(before, after, name) {
  check(before.tail.every((v, k) => Math.abs(v - after.tail[k]) < 1e-3), `the tail of the ${name} handle moved from ${before.tail} to ${after.tail}`);
}

/**
 * Finds the head of the handle whose label starts with `name`, near the label, and drags it by `dy` pixels down and `dx` right.
 *
 * @param {import("playwright").Page} page
 * @param {string} name
 * @param {number} id
 * @param {number} dy
 * @param {number} [dx]
 * @param {{ hovered?: () => Promise<void>, held?: () => Promise<void> }} [steps] run with the pointer on the handle, then moved with the button still down
 */
async function dragHandle(page, name, id, dy, dx = 0, { hovered, held } = {}) {
  const label = await page.getByTestId("handle-label").filter({ hasText: new RegExp(`^${name} `) }).boundingBox();
  check(label !== null, `no ${name} handle label`);
  const [tipX, tipY] = [label.x - 14, label.y - 8];
  for (let r = 0; r <= 30; r += 3) {
    for (let k = 0; k < Math.max(1, r * 2); k++) {
      const [x, y] = [tipX + r * Math.cos((k * Math.PI) / Math.max(1, r)), tipY + r * Math.sin((k * Math.PI) / Math.max(1, r))];
      await page.mouse.move(x, y);
      await frames(page);
      if ((await probe(page)) !== `handle:${id}`) continue;
      await hovered?.();
      await page.mouse.down();
      if (held) {
        // At the pace of a hand: a pointer event every 30 ms, never a pause long enough for a debounce to end.
        for (let k = 1; k <= 24; k++) {
          await page.mouse.move(x + (dx * k) / 24, y + (dy * k) / 24);
          await page.waitForTimeout(30);
        }
        await held(x + dx, y + dy);
      } else await page.mouse.move(x + dx, y + dy, { steps: 12 });
      await frames(page);
      await page.mouse.up();
      return;
    }
  }
  check(false, `the ${name} handle could not be found near its label`);
}
